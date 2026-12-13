import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { supabase } from "../../config/supabase.js";
import { ecrire } from "../../lib/basile.js";
import { dire, direPlans } from "../../lib/elevenlabs.js";
import { mediaBanni } from "../../lib/medias-bannis.js";
import { createHash } from "node:crypto";
import { demander, informer, noter, passage, tacheFinie, tachesAFaire, type Tache } from "../../lib/qg.js";
import { OBJET_POUR, ouvrirAtelier } from "../../lib/visuels/atelier.js";

/**
 * Oscar, monteur des reels Instagram (04/12/2026). Choix d'Hippolyte : programme d'un candidat (un thème par
 * reel, même égalité de traitement que les carrousels), 60 s, voix ElevenLabs « Choisie », « l'atelier animé »
 * (palettes, polices et objets de son atelier ; gabarit Remotion dans oscar/).
 *
 * Il travaille sur TÂCHE (qg_taches, agent OSCAR) : le créneau « reel » du calendrier de Noémie
 * (instagram-production --preparer) ou une demande au co-CEO. Paramètres facultatifs : { slug, theme, heure,
 * consigne, test }. Étapes :
 *   1. sujet : le candidat (avec portrait validé) dont le dernier reel est le plus ancien, et un thème de son
 *      programme (4 propositions au moins) pas encore traité en reel ;
 *   2. script : Gemini gratuit (comme Basile), propositions du site SEULEMENT ; chiffres contrôlés ;
 *   3. voix : une prise par passage, avec l'heure de chaque mot (sous-titres) ; la fin est en cache ;
 *   4. images : portrait détouré, objets de la bibliothèque de l'atelier, palette profonde la moins récente ;
 *   5. rendu Remotion (1080×1920, 30 i/s), couverture, envoi dans le stockage ;
 *   6. demande « publier_instagram » (format reel) : la vidéo arrive sur WhatsApp ; ✅ → publiée à l'heure
 *      (instagram-production --publier), test → Instagram la contrôle sans publier.
 */
const OSCAR = "tache:back:instagram-oscar.yml";
const NOEMIE = "tache:back:publications-reseaux.yml";
const RACINE = join(process.cwd(), "oscar");
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
const NAV = process.env.CI ? {} : { channel: "chrome" };
const plat = (x: string) => x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const FIN = "Tout son programme, mesure par mesure, est sur La politique, c'est simple. Le lien est dans la bio.";
const jourIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/* ─────────────────────────── 1. Le sujet ─────────────────────────── */

type Sujet = { g: { id: string; slug: string; full_name: string; party: string | null }; theme: string; props: string[] };

async function choisirSujet(p: Record<string, any>): Promise<Sujet> {
  const { data: fichiers } = await B.list("portraits", { limit: 1000 });
  const avecPortrait = new Set((fichiers ?? []).filter(f => f.name.endsWith(".png")).map(f => f.name.replace(/\.png$/, "")));
  const { data: gens } = await supabase.from("presidential_candidates").select("id, slug, full_name, party").eq("status", "declared");
  const { data: faits } = await supabase.from("instagram_fiches").select("fiche, cree_le").eq("fiche->>gabarit", "reel").order("cree_le", { ascending: false }).limit(200);
  const dernier = new Map<string, number>(), themesFaits = new Map<string, Set<string>>();
  for (const f of faits ?? []) {
    const fi = f.fiche as any;
    if (!dernier.has(fi.slug)) dernier.set(fi.slug, Date.parse(f.cree_le));
    (themesFaits.get(fi.slug) ?? themesFaits.set(fi.slug, new Set()).get(fi.slug))!.add(fi.theme);
  }
  let candidats = (gens ?? []).filter((g: any) => avecPortrait.has(g.slug));
  if (p.slug) {
    candidats = candidats.filter((g: any) => g.slug === p.slug);
    if (!candidats.length) throw new Error(`${p.slug} : candidat introuvable ou sans portrait validé (valide d'abord sa demande de portrait)`);
  }
  candidats.sort((a: any, b: any) => (dernier.get(a.slug) ?? 0) - (dernier.get(b.slug) ?? 0));
  for (const g of candidats as any[]) {
    const { data: lignes } = await supabase.from("candidate_proposals").select("theme, subsection, text").eq("candidate_id", g.id).limit(2000);
    const parTheme = new Map<string, string[]>();
    for (const l of lignes ?? []) if (l.subsection !== "__contexte__") (parTheme.get(l.theme) ?? parTheme.set(l.theme, []).get(l.theme))!.push(l.text);
    const deja = themesFaits.get(g.slug) ?? new Set();
    let themes = [...parTheme.entries()].filter(([t, l]) => l.length >= 4 && !deja.has(t));
    if (p.theme) {
      const voulu = plat(String(p.theme));
      const proches = themes.filter(([t]) => plat(t).includes(voulu) || voulu.includes(plat(t)));
      if (!proches.length && p.slug) throw new Error(`thème « ${p.theme} » introuvable (ou déjà fait) dans le programme de ${g.full_name}`);
      if (proches.length) themes = proches;
    }
    themes.sort((a, b) => b[1].length - a[1].length);
    if (themes.length) return { g, theme: themes[0][0], props: themes[0][1].slice(0, 40) };
  }
  throw new Error("aucun candidat n'a de thème de programme pas encore traité en reel");
}

/* ─────────────────────────── 2. Le script ─────────────────────────── */

const T = { type: "string" };
const SCHEMA = { type: "object", properties: {
  accroche: T, theme_court: T, legende: T, hashtags: { type: "array", items: T },
  mesures: { type: "array", items: { type: "object", properties: { titre: T, dit: T, ref: { type: "integer" } } } },
} };

const CONSIGNE = (nom: string) => `Tu écris le script PARLÉ d'un reel Instagram de 60 secondes pour « La Politique, c'est simple », média politique NON PARTISAN qui explique la politique aux 18-34 ans.
Sujet : ce que propose ${nom} sur un thème de son programme officiel.
RÈGLES ABSOLUES :
- Uniquement les propositions fournies : aucune invention, aucun chiffre, aucune date qui n'y figure pas.
- Neutralité totale : « propose », « veut » ; jamais « promet », jamais d'adjectif de jugement, aucune critique, aucun éloge.
- Choisis les 4 mesures les plus concrètes (5 si elles sont très courtes) parmi les propositions numérotées.
- Pour chaque mesure : "titre" écrit à l'écran (verbe à l'infinitif, 46 signes au plus, majuscule initiale seulement), "dit" = ce que dit la voix (1 ou 2 phrases simples, 18 à 28 mots, qui expliquent ce que ça change concrètement, première mesure introduite par « D'abord, », dernière par « Enfin, »), "ref" = le numéro de la proposition source.
- "accroche" dite au début : 14 mots au plus, commence par « Ce que propose ${nom} ».
- "theme_court" : le thème en 1 à 3 mots, en minuscules, avec son article (« la santé », « l'école », « l'agriculture »), 20 signes au plus.
- "legende" Instagram : 2 ou 3 phrases neutres qui résument, puis « Tout son programme, mesure par mesure, sur lapolitiquecestsimple.fr (lien en bio). » ; "hashtags" : 5 au plus, neutres, sans #.
- À l'oral : phrases courtes, mots simples, pas de sigle non expliqué. Total parlé (accroche + mesures) : 110 à 135 mots.`;

const nombres = (t: string) => (t.match(/\d[\d\s.,]*/g) ?? []).map(n => n.replace(/[\s.,]/g, "")).filter(Boolean);

async function ecrireScript(s: Sujet, consigne?: string) {
  const liste = s.props.map((t, i) => `${i + 1}. ${t}`).join("\n");
  const r = await ecrire(CONSIGNE(s.g.full_name), `CANDIDAT : ${s.g.full_name}${s.g.party ? ` (${s.g.party})` : ""}\nTHÈME DU PROGRAMME : ${s.theme}\n\nPROPOSITIONS (programme officiel, tel que sur notre site) :\n${liste}${consigne ? `\n\nCONSIGNE D'HIPPOLYTE (prioritaire) : ${consigne}` : ""}`, SCHEMA, "Oscar : script de reel");
  const j = r.json;
  if (!j?.accroche || !Array.isArray(j.mesures)) return null;
  // Garde-fou : un chiffre de la mesure doit figurer dans sa proposition source, sinon la mesure saute.
  const mesures = (j.mesures as any[]).filter(m => m?.titre && m?.dit).filter(m => {
    const source = s.props[(Number(m.ref) || 0) - 1] ?? s.props.join(" ");
    const ok = nombres(`${m.titre} ${m.dit}`).every(n => source.replace(/[\s.,]/g, "").includes(n));
    if (!ok) console.log(`::notice::mesure écartée (chiffre absent de la source) : ${m.titre}`);
    return ok;
  }).slice(0, 5).map(m => ({ titre: String(m.titre).trim().slice(0, 60), dit: String(m.dit).trim(), source: s.props[(Number(m.ref) || 0) - 1] ?? "" }));
  if (mesures.length < 3) return null;
  return { accroche: String(j.accroche).trim(), theme: String(j.theme_court || s.theme).trim().slice(0, 24), mesures, legende: [String(j.legende ?? "").trim(), (j.hashtags ?? []).slice(0, 5).map((h: string) => `#${String(h).replace(/^#/, "").replace(/\s+/g, "")}`).join(" ")].filter(Boolean).join("\n\n") };
}

/* ─────────────────────────── 4. Les images de l'atelier ─────────────────────────── */

async function imagesAtelier(textes: string[], theme: string, dossier: string) {
  const { page, fermer } = await ouvrirAtelier(NAV);
  try {
    const r: any = await page.evaluate(`(function(){
      ${OBJET_POUR}
      var pris = [];
      // Rien de précis pour une mesure : l'objet du thème (déjà pris ou non), jamais un vide à l'écran.
      var duTheme = objetPour(${JSON.stringify(theme)}, [], '01');
      var objets = ${JSON.stringify(textes)}.map(function(t){ var id = objetPour(t, pris, '') || duTheme; if (id) pris.push(id); var o = id && assets.objects[id]; return o ? { id: id, src: o.src || o } : null; });
      var claires = palettes.filter(function(p){ return parseInt(p.ink.slice(1,3),16) > 150; }).map(function(p){ return { nom: p.name, hi: p.hi, lo: p.lo, ink: p.ink, accent: p.accent, onAccent: p.onAccent }; });
      return { objets: objets, palettes: claires, logo: assets.logo || null };
    })()`);
    const ecrireData = (uri: string, nom: string) => {
      const m = /^data:image\/(png|webp|jpeg|svg\+xml);base64,(.+)$/.exec(uri);
      if (!m) return null;
      const f = `${nom}.${m[1] === "svg+xml" ? "svg" : m[1]}`;
      writeFileSync(join(dossier, f), Buffer.from(m[2], "base64"));
      return f;
    };
    return {
      objets: (r.objets as any[]).map((o, i) => (o?.src ? ecrireData(o.src, `objet-${i + 1}`) : null)),
      palettes: r.palettes as { nom: string; hi: string; lo: string; ink: string; accent: string; onAccent: string }[],
      logo: r.logo ? ecrireData(typeof r.logo === "string" ? r.logo : r.logo.src, "logo") : null,
    };
  } finally {
    await fermer();
  }
}

/** La palette profonde la moins récemment utilisée en reel (jamais utilisée d'abord). */
async function choisirPalette<P extends { nom: string }>(palettes: P[]): Promise<P> {
  const { data } = await supabase.from("instagram_fiches").select("fiche").eq("fiche->>gabarit", "reel").order("cree_le", { ascending: false }).limit(30);
  const recentes: string[] = (data ?? []).map((f: any) => f.fiche?.palette);
  const jamais = palettes.filter(p => !recentes.includes(p.nom));
  if (jamais.length) return jamais[0];
  return [...palettes].sort((a, b) => recentes.indexOf(b.nom) - recentes.indexOf(a.nom))[0];
}

/* ─────────────────────────── 5. Le rendu ─────────────────────────── */

/** Remotion, lancé depuis oscar/ avec des chemins RELATIFS (le dossier du PC contient des espaces). */
function remotion(args: string[]) {
  const cli = join(RACINE, "node_modules", "@remotion", "cli", "remotion-cli.js");
  execFileSync(process.execPath, [cli, ...args], { cwd: RACINE, stdio: "inherit" });
}

async function fabriquer(t: Tache) {
  const p = (t.parametres ?? {}) as Record<string, any>;
  const sujet = await choisirSujet(p);
  const [prenom, ...reste] = sujet.g.full_name.split(" ");
  console.log(`Oscar : ${sujet.g.full_name} — ${sujet.theme} (${sujet.props.length} propositions).`);
  // Le script est gardé dans la tâche : un nouvel essai réutilise le même texte, donc la voix en cache (0 crédit).
  const script = (p.script as Awaited<ReturnType<typeof ecrireScript>>) ?? (await ecrireScript(sujet, p.consigne));
  if (script && !p.script) await supabase.from("qg_taches").update({ parametres: { ...p, script, slug: sujet.g.slug, theme: sujet.theme } }).eq("id", t.id);
  if (!script) return { attendre: "script impossible (IA gratuite saturée ou réponse inutilisable) : nouvel essai au prochain passage" };

  const ref = `reel-${t.id.slice(0, 8)}`;
  const dossier = join(RACINE, "public", "rendu", ref);
  rmSync(dossier, { recursive: true, force: true });
  mkdirSync(dossier, { recursive: true });
  const rel = (f: string | null) => (f ? `rendu/${ref}/${f}` : null);

  // Voix : une prise par passage ; la fin vient du cache.
  let caracteres = 0;
  const voix = async (texte: string, nom: string) => {
    const v = await dire(texte);
    caracteres += v.caracteres;
    writeFileSync(join(dossier, `${nom}.mp3`), v.mp3);
    return { audio: `rendu/${ref}/${nom}.mp3`, duree: v.duree, mots: v.mots };
  };
  const accroche = { ...(await voix(script.accroche, "voix-0")), texte: script.accroche };
  const passages = [];
  for (const [i, m] of script.mesures.entries()) passages.push(await voix(m.dit, `voix-${i + 1}`));
  const fin = { ...(await voix(FIN, "voix-fin")), texte: FIN };

  // Portrait détouré (Rose), objets et palette de l'atelier.
  const { data: portrait } = await B.download(`portraits/${sujet.g.slug}.png`);
  if (portrait) writeFileSync(join(dossier, "portrait.png"), Buffer.from(await portrait.arrayBuffer()));
  const atelier = await imagesAtelier(script.mesures.map(m => `${m.titre} ${m.dit} ${sujet.theme}`), sujet.theme, dossier);
  const palette = await choisirPalette(atelier.palettes);

  const donnees = {
    palette, theme: script.theme, musique: Math.random() < 0.5 ? "musique/house_a.mp3" : "musique/afro_house_a.mp3", logo: rel(atelier.logo),
    candidat: { prenom, nom: reste.join(" ") || prenom, parti: sujet.g.party, portrait: portrait ? `rendu/${ref}/portrait.png` : null },
    accroche, fin,
    mesures: script.mesures.map((m, i) => ({ ...passages[i], titre: m.titre, objet: rel(atelier.objets[i] ?? null) })),
  };
  writeFileSync(join(dossier, "donnees.json"), JSON.stringify(donnees));
  const fichierDonnees = `public/rendu/${ref}/donnees.json`;
  const video = join(dossier, "reel.mp4"), couverture = join(dossier, "couverture.jpg");
  const videoRel = `public/rendu/${ref}/reel.mp4`, couvertureRel = `public/rendu/${ref}/couverture.jpg`;
  remotion(["render", "src/index.ts", "ReelAtelier", videoRel, `--props=${fichierDonnees}`]);
  // Trop lourde pour WhatsApp (16 Mo) : une passe plus compressée.
  if (statSync(video).size > 15.5e6) remotion(["render", "src/index.ts", "ReelAtelier", videoRel, `--props=${fichierDonnees}`, "--crf=29"]);
  remotion(["still", "src/index.ts", "ReelAtelier", couvertureRel, `--props=${fichierDonnees}`, "--frame=75", "--image-format=jpeg"]);

  const base = `reels/${jourIso()}/${ref}-${Date.now().toString(36)}`;
  await B.upload(`${base}/reel.mp4`, readFileSync(video), { contentType: "video/mp4", upsert: true });
  await B.upload(`${base}/couverture.jpg`, readFileSync(couverture), { contentType: "image/jpeg", upsert: true });
  const urlVideo = pub(`${base}/reel.mp4`), urlCouverture = pub(`${base}/couverture.jpg`);

  // L'heure de publication : celle de la tâche, sinon dans 30 min.
  const quand = typeof p.heure === "string" && Date.parse(p.heure) > Date.now() + 10 * 60e3 ? new Date(p.heure) : new Date(Date.now() + 30 * 60e3);
  const hp = quand.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  const essai = !!p.test;
  if (!essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { gabarit: "reel", slug: sujet.g.slug, theme: sujet.theme, palette: palette.nom, accroche: script.accroche, mesures: script.mesures.map(m => m.titre), prepare_le: new Date().toISOString(), heure: hp } });
  const quandTexte = quand.toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const d = await demander({
    agent: NOEMIE, equipe: "marketing", action: "publier_instagram", cle: `ig-reel-${t.id.slice(0, 8)}`,
    titre: `Reel ${hp} : ${essai ? "🧪 TEST — " : ""}${sujet.g.full_name}, ${script.theme}`,
    resume: `${essai ? "TEST : RIEN n'est publié · " : ""}${script.mesures.length} mesures · ${Math.round((accroche.duree + fin.duree + passages.reduce((s, x) => s + x.duree, 0)) + 3)} s · palette ${palette.nom} · voix ${caracteres} caractères ElevenLabs`,
    apercu: {
      format: "reel", video: urlVideo, image: urlCouverture, legende: script.legende, heure: quand.toISOString(), ref,
      sujet: { type: "reel", slug: sujet.g.slug, nom: sujet.g.full_name, theme: sujet.theme, essai },
      creneau: { heure: hp, format: "reel", contenu: "Reel programme d'un candidat" }, parametres: p,
      texte: `LÉGENDE\n${script.legende}\n\nSCRIPT\n${[script.accroche, ...script.mesures.map((m, i) => `${i + 1}. ${m.titre} — ${m.dit}`)].join("\n")}\n\nSOURCES (programme sur le site)\n${script.mesures.map((m, i) => `${i + 1}. ${m.source}`).join("\n")}`,
      effet: essai
        ? "✅ = Instagram contrôle le reel, RIEN n'est publié (test)\n✏️ puis une consigne = Oscar le refait\n❌ = reel abandonné"
        : `✅ = publié ${quandTexte} (reel, aussi dans le fil)\n✏️ puis une consigne = Oscar le refait\n❌ = reel abandonné, rien n'est publié`,
    },
    risque: "faible", expire_dans_heures: essai ? 48 : Math.max(6, (quand.getTime() - Date.now()) / 3600e3 + 12),
  });
  await noter({ agent: OSCAR, equipe: "marketing", genre: "succes", demande: d?.id, lien: urlVideo, message: `Reel prêt : ${sujet.g.full_name}, ${sujet.theme} (${caracteres} caractères ElevenLabs).` });
  return { demande: d?.id, resultat: `Reel ${sujet.g.full_name} — ${script.theme}, prévu ${quandTexte} : il attend ta validation sur WhatsApp.` };
}

/* ─────────── Reels « sur mesure » par Claude Code (Opus 5.5) sur le PC d'Hippolyte (04/12, sa décision) ───────────
 * Le gabarit ci-dessus (« l'atelier animé ») a été refusé. Désormais Claude Code suit motion-lpcs/OSCAR-CONSIGNE.md :
 *   --a-faire                 code de sortie 0 s'il y a une tâche Oscar en attente, 3 sinon (pour la tâche planifiée) ;
 *   --sujet <motion-lpcs>     prend une tâche, choisit candidat et thème, écrit oscar/<id>/sujet.json + le portrait ;
 *   --deposer <tâche> <ig.mp4> <wa.mp4> <couverture.jpg> <meta.json>   envoie le reel en validation sur WhatsApp.
 */
const slugTexte = (t: string) => plat(t).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

async function sujetPourClaude(racine: string) {
  const [t] = await tachesAFaire([OSCAR]);
  if (!t) return;
  const p = (t.parametres ?? {}) as Record<string, any>;
  // 06/12 : reel « biographie » (l'histoire d'un candidat) — parametres { type: "biographie", slug, script? (Edgar), heure?, test? }.
  if (p.type === "biographie") return sujetBiographie(racine, t, p);
  try {
    const s = await choisirSujet(p);
    const { data: toutes } = await supabase.from("candidate_proposals").select("theme, subsection, text").eq("candidate_id", s.g.id).eq("theme", s.theme).limit(500);
    const contexte = (toutes ?? []).find((x: any) => x.subsection === "__contexte__")?.text ?? null;
    const props = (toutes ?? []).filter((x: any) => x.subsection !== "__contexte__").map((x: any) => x.text);
    const id = `${s.g.slug}-${slugTexte(s.theme)}-${jourIso()}`;
    mkdirSync(join(racine, "oscar", id), { recursive: true });
    mkdirSync(join(racine, "public", "oscar", id), { recursive: true });
    const { data: portrait } = await B.download(`portraits/${s.g.slug}.png`);
    if (portrait) writeFileSync(join(racine, "public", "oscar", id, "portrait.png"), Buffer.from(await portrait.arrayBuffer()));
    const sujet = {
      id, tache: t.id, candidat: { nom: s.g.full_name, slug: s.g.slug, parti: s.g.party }, theme: s.theme, contexte,
      propositions: props.map((x, i) => ({ n: i + 1, texte: x })),
      page: `https://lapolitiquecestsimple.fr/presidentielles-2027/?candidat=${s.g.slug}`,
      portrait: portrait ? `oscar/${id}/portrait.png` : null,
      heure: p.heure ?? null, test: !!p.test, consigne_hippolyte: p.consigne ?? null,
      type: "programme", script_edgar: p.script ?? null,
    };
    await supabase.from("qg_taches").update({ parametres: { ...p, slug: s.g.slug, theme: s.theme, id_episode: id } }).eq("id", t.id);
    writeFileSync(join(racine, "oscar", id, "sujet.json"), JSON.stringify(sujet, null, 1));
    await noter({ agent: OSCAR, equipe: "marketing", genre: "info", message: `Oscar (Claude Opus 5.5) commence le reel ${s.g.full_name} — ${s.theme}.` });
    console.log(join(racine, "oscar", id, "sujet.json"));
  } catch (e) {
    await tacheFinie(t, false, (e as Error).message, "marketing");
    throw e;
  }
}

/** Reel « biographie » : la fiche du candidat (bio, résumé, parti, affaires établies, sources) + le script d'Edgar s'il y en a un. */
async function sujetBiographie(racine: string, t: Tache, p: Record<string, any>) {
  try {
    const { data: g } = await supabase.from("presidential_candidates").select("id, slug, full_name, party, status, declared_at, summary, bio, legal_issues, source_urls").eq("slug", String(p.slug ?? "")).maybeSingle();
    if (!g) throw new Error(`reel biographie : candidat « ${p.slug ?? "?"} » introuvable (parametres.slug obligatoire)`);
    const id = `${g.slug}-biographie-${jourIso()}`;
    mkdirSync(join(racine, "oscar", id), { recursive: true });
    mkdirSync(join(racine, "public", "oscar", id), { recursive: true });
    const { data: portrait } = await B.download(`portraits/${g.slug}.png`);
    if (portrait) writeFileSync(join(racine, "public", "oscar", id, "portrait.png"), Buffer.from(await portrait.arrayBuffer()));
    const sujet = {
      id, tache: t.id, type: "biographie", candidat: { nom: g.full_name, slug: g.slug, parti: g.party, statut: g.status, declare_le: g.declared_at },
      theme: "Son parcours", resume: g.summary ?? null, bio: g.bio ?? null, affaires: g.legal_issues ?? null, sources: g.source_urls ?? [],
      page: `https://lapolitiquecestsimple.fr/presidentielles-2027/?candidat=${g.slug}`,
      portrait: portrait ? `oscar/${id}/portrait.png` : null,
      heure: p.heure ?? null, test: !!p.test, consigne_hippolyte: p.consigne ?? null, script_edgar: p.script ?? null,
    };
    await supabase.from("qg_taches").update({ parametres: { ...p, slug: g.slug, theme: "Son parcours", id_episode: id } }).eq("id", t.id);
    writeFileSync(join(racine, "oscar", id, "sujet.json"), JSON.stringify(sujet, null, 1));
    await noter({ agent: OSCAR, equipe: "marketing", genre: "info", message: `Rose (Claude Opus 5.5) commence le reel biographie de ${g.full_name}.` });
    console.log(join(racine, "oscar", id, "sujet.json"));
  } catch (e) {
    await tacheFinie(t, false, (e as Error).message, "marketing");
    throw e;
  }
}

async function deposer(tacheId: string, ig: string, wa: string, couv: string, metaFichier: string) {
  const { data: t } = await supabase.from("qg_taches").select("*").eq("id", tacheId).maybeSingle();
  if (!t) throw new Error(`tâche ${tacheId} introuvable`);
  const p = (t.parametres ?? {}) as Record<string, any>;
  const meta = JSON.parse(readFileSync(metaFichier, "utf8"));
  if (statSync(wa).size > 16e6) throw new Error("la version WhatsApp dépasse 16 Mo : la ré-encoder plus compressée");
  if (statSync(ig).size > 50e6) throw new Error("la version Instagram dépasse 50 Mo (limite du stockage) : la ré-encoder");
  const base = `reels/${jourIso()}/${p.id_episode ?? tacheId.slice(0, 8)}-${Date.now().toString(36)}`;
  for (const [f, nom, type] of [[ig, "reel.mp4", "video/mp4"], [wa, "reel-whatsapp.mp4", "video/mp4"], [couv, "couverture.jpg", "image/jpeg"]] as const) {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: type, upsert: true });
    if (error) throw new Error(`Stockage (${nom}) : ${error.message}`);
  }
  const quand = typeof p.heure === "string" && Date.parse(p.heure) > Date.now() + 10 * 60e3 ? new Date(p.heure) : new Date(Date.now() + 30 * 60e3);
  const hp = quand.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  const quandTexte = quand.toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const essai = !!p.test;
  const ref = `reel-${tacheId.slice(0, 8)}`;
  if (!essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { gabarit: "reel", slug: meta.slug ?? p.slug, theme: meta.theme ?? p.theme, musique: meta.musique ?? null, accroche: meta.titre, mesures: meta.mesures ?? [], prepare_le: new Date().toISOString(), heure: hp, par: "claude-opus-5.5" } });
  const d = await demander({
    agent: NOEMIE, equipe: "marketing", action: "publier_instagram", cle: `ig-reel-${tacheId.slice(0, 8)}`,
    titre: `Reel ${hp} : ${essai ? "🧪 TEST — " : ""}${meta.titre ?? "programme d'un candidat"}`,
    resume: `${essai ? "TEST : RIEN n'est publié · " : ""}Monté par Claude Opus 5.5 selon la consigne fixe d'Oscar · ${(meta.mesures ?? []).length} mesures`,
    apercu: {
      format: "reel", video: pub(`${base}/reel-whatsapp.mp4`), video_ig: pub(`${base}/reel.mp4`), image: pub(`${base}/couverture.jpg`),
      legende: meta.legende ?? "", heure: quand.toISOString(), ref,
      sujet: { type: "reel", slug: meta.slug ?? p.slug, nom: meta.titre, theme: meta.theme ?? p.theme, essai },
      creneau: { heure: hp, format: "reel", contenu: "Reel programme d'un candidat" }, parametres: p,
      texte: `LÉGENDE\n${meta.legende ?? ""}\n\nMESURES\n${(meta.mesures ?? []).map((m: string, i: number) => `${i + 1}. ${m}`).join("\n")}\n\nSOURCES (programme sur le site)\n${(meta.sources ?? []).map((m: string, i: number) => `${i + 1}. ${m}`).join("\n")}`,
      effet: essai
        ? "✅ = Instagram contrôle le reel, RIEN n'est publié (test)\n✏️ puis une consigne = Oscar le refait\n❌ = reel abandonné"
        : `✅ = publié ${quandTexte} (reel, aussi dans le fil)\n✏️ puis une consigne = Oscar le refait\n❌ = reel abandonné, rien n'est publié`,
    },
    risque: "faible", expire_dans_heures: essai ? 48 : Math.max(6, (quand.getTime() - Date.now()) / 3600e3 + 12),
  });
  await tacheFinie({ id: t.id, agent: OSCAR, consigne: t.consigne }, true, `Reel « ${meta.titre} » prêt (Claude Opus 5.5), prévu ${quandTexte} : il attend ta validation sur WhatsApp.`, "marketing", d?.id);
  await passage(OSCAR, "ok");
  console.log(`Déposé : ${d?.id}`);
}

/* ─────────── Reel « kit v4 » AUTOMATIQUE sur GitHub (09/12/2026, demande d'Hippolyte) ───────────
 * « Je choisis parmi les sujets qui ont surperformé, je donne mon accord, et go, le reel se fait. » Plus besoin du PC :
 *   1. Iris propose la sélection (iris-chasse.ts), Hippolyte choisit sur WhatsApp ;
 *   2. Edgar (serveur) écrit le script en JSON (oscar/SPEC-REEL-V4.md), faits vérifiés, puis
 *      `npx tsx src/scripts/marketing/oscar.ts --deposer-v4 <script.json> [--tache <id>]` : contrôle + tâche Oscar v4 +
 *      lancement du rendu ;
 *   3. GitHub (instagram-oscar.yml, mode v4) : voix ElevenLabs plan par plan, rendu Remotion « ReelV4 » (kit v4 intact),
 *      couverture, demande « publier_instagram » → la vidéo arrive sur WhatsApp ; ✅ → Instagram (+ TikTok).
 */
const OSCAR_V4 = `${OSCAR}#v4`;
const TYPES_V4 = ["accroche", "sommaire", "idee", "vote", "question", "fin", "extrait", "image"];
// 10/12/2026 : vrais extraits de discours, seulement depuis des sources dont la réutilisation est AUTORISÉE et vérifiée :
//  - Sénat (videos.senat.fr) : travaux parlementaires libres de droits ; logo/mention « images fournies par le Sénat
//    français », aucun recadrage ni retouche (senat.fr/mentions-legales.html) ;
//  - Parlement européen (europarl.europa.eu) : réutilisation autorisée, même commerciale, source citée
//    (« © European Union, [année] – Source : European Parliament ») ;
//  - Wikimedia Commons : vidéos sous licence libre (CC BY, CC BY-SA, domaine public), auteur et licence cités.
// L'Assemblée nationale et l'Élysée : conditions introuvables le 10/12 → pas encore. Jamais d'extrait de télévision.
const SOURCES_EXTRAITS = /^https:\/\/(videos\.senat\.fr|www\.senat\.fr|[a-z0-9.-]*europarl\.europa\.eu|commons\.wikimedia\.org|upload\.wikimedia\.org)\//;
// 12/12/2026 (Hippolyte : « reprends des extraits des chaînes sur YouTube etc. ! On s'en fout, ça sera sur Insta ou
// TikTok ») : toute vidéo en ligne (YouTube, Dailymotion, X, Facebook, Instagram, TikTok…) est acceptée, sauf les médias
// bannis. Garde-fous : 2 à 12 s, 3 extraits au plus, crédit de la chaîne à l'écran, chaînes officielles d'abord. Ces
// vidéos sont téléchargées par le PC d'Hippolyte (YouTube bloque GitHub et le serveur) : table extraits_video.
const SOURCES_PC = /^https:\/\/([a-z0-9-]+\.)*(youtube\.com|youtu\.be|dailymotion\.com|dai\.ly|x\.com|twitter\.com|facebook\.com|fb\.watch|instagram\.com|tiktok\.com|vimeo\.com|twitch\.tv|rumble\.com)\//i;
const viaPC = (source: string) => SOURCES_PC.test(source);
const idExtrait = (p: any) => createHash("sha1").update(`${p.source}|${p.citation ?? ""}|${p.debut_s ?? ""}|${p.fin_s ?? ""}`).digest("hex").slice(0, 16);
class ExtraitsEnAttente extends Error {}
const ILLUS_V4 = ["avant_apres", "regle", "flux", "frise", "pictos", "compteur", "barres", "jauge", "photo"];
const ACCENTS_V4 = ["bleu", "rose", "rouge", "or", "vert", "violet"];
// 10/12/2026 — plan de rythme d'Iris (validé par Hippolyte, ~/lpcs/iris/rythme-reels.md) : plans de 4,5 s visés (6 s au
// plus), accroche ≤ 2,5 s, 0,16 s de silence entre deux plans, une relance au milieu. Couleurs, polices, textes : inchangés.
const MIN_V4: Record<string, number> = { accroche: 2.2, sommaire: 3.2, idee: 3.0, vote: 4.0, question: 3.6, fin: 3.2, image: 2.6, extrait: 2.0 };
const SILENCE_PLANS = 0.16;
const SIGNES_PAR_S = 17;   // ~175 mots/min en français
const RELANCE_FORMATS = ["loi", "theme", "budget", "programme", "biographie"];
// Le ton de chaque plan (balise eleven_v3, en anglais : c'est ce que le modèle comprend le mieux). Le script peut le
// choisir (« ton ») ; sinon celui-ci. Accroche : jamais neutre (retour d'Hippolyte, 09/12 : « mauvais ton, robotique »).
const TON_V4: Record<string, string> = { accroche: "[excited, urgent]", sommaire: "[confident]", idee: "[confident]", vote: "[serious]", question: "[curious]", fin: "[warmly, inviting]" };
// Accroches interdites (09/12 : « l'accroche est NULLE ») : une ouverture plate, une date, une présentation.
const ACCROCHE_PLATE = /^(ce document|ce texte|le \d+ \w+|aujourd'hui,? (on|nous|je)|dans cette vid[ée]o|bonjour|salut|savez-vous|vous (le )?savie[sz]|on (va|vous) (parler|expliquer)|petit rappel|voici)/i;

/** Les erreurs d'un script v4 (vide = bon). Les règles viennent de DA-REELS-v4.md. */
export function verifierSpecV4(sp: any): string[] {
  const e: string[] = [];
  if (!sp || typeof sp !== "object") return ["le fichier n'est pas un objet JSON"];
  if (!sp.titre) e.push("titre manquant");
  if (!sp.legende || String(sp.legende).length < 80) e.push("legende manquante ou trop courte (80 signes au moins, sources et crédits compris)");
  if (!Array.isArray(sp.sources) || !sp.sources.length) e.push("sources manquantes (URL officielles ou fiches du site)");
  const plans: any[] = Array.isArray(sp.plans) ? sp.plans : [];
  if (plans.length < 4) e.push("4 plans au moins (accroche, idées, question, fin)");
  if (plans[0]?.type !== "accroche") e.push("le premier plan doit être l'accroche");
  if (plans[plans.length - 1]?.type !== "fin") e.push("le dernier plan doit être la fin");
  if (plans.length >= 2 && plans[plans.length - 2]?.type !== "question" && sp.format !== "vote" && sp.format !== "amendement") e.push("la question Pour / Contre vient juste avant la fin");
  let prec = "";
  plans.forEach((p, i) => {
    const ou = `plan ${i + 1} (${p?.type ?? "?"})`;
    if (!TYPES_V4.includes(p?.type)) { e.push(`${ou} : type inconnu (${TYPES_V4.join(", ")})`); return; }
    if (p.type !== "fin" && p.type !== "extrait" && !String(p.voix ?? "").trim()) e.push(`${ou} : voix manquante (le texte dit)`);
    if (p.type === "extrait") {
      if (p.voix) e.push(`${ou} : pas de voix off sur un extrait (on entend l'orateur)`);
      const src = String(p.source ?? "");
      if (!SOURCES_EXTRAITS.test(src) && !viaPC(src)) e.push(`${ou} : source de l'extrait inconnue (une page YouTube, Dailymotion, X, Facebook, Instagram, TikTok, Vimeo, ou Sénat / Parlement européen / Commons) : « ${src || "?"} »`);
      if (mediaBanni(src, p.chaine, p.credit)) e.push(`${ou} : média banni comme source (Valeurs actuelles, Frontières)`);
      if (viaPC(src)) {
        // Le PC retrouve la phrase dans les sous-titres : la citation EXACTE suffit ; debut_s/fin_s si on les connaît.
        if (String(p.citation ?? "").split(/\s+/).filter(Boolean).length < 4) e.push(`${ou} : citation exacte de 4 mots au moins (le PC la retrouve dans les sous-titres de la vidéo)`);
        if (p.debut_s != null && p.fin_s != null && !(Number(p.fin_s) - Number(p.debut_s) >= 2 && Number(p.fin_s) - Number(p.debut_s) <= 12)) e.push(`${ou} : extrait de 2 à 12 s`);
        if (String(p.citation ?? "").split(/\s+/).length > 40) e.push(`${ou} : citation trop longue (40 mots au plus, ~12 s)`);
      } else {
        const dur = Number(p.fin_s) - Number(p.debut_s);
        if (!(dur >= 2 && dur <= 12)) e.push(`${ou} : extrait de 2 à 12 s (debut_s / fin_s en secondes dans la vidéo source)`);
      }
      if (!p.citation || !p.orateur || !p.credit) e.push(`${ou} : citation (mots exacts), orateur (« Nom, fonction ») et credit (« Source : <chaîne>, <date> » ; Sénat : « Images fournies par le Sénat français ») obligatoires`);
      if (/senat/.test(String(p.source)) && !/s[ée]nat/i.test(String(p.credit ?? ""))) e.push(`${ou} : le crédit d'un extrait du Sénat doit dire « Images fournies par le Sénat français »`);
    }
    if (p.type === "image" && (!p.photo || !p.credit)) e.push(`${ou} : photo (licence libre) et credit obligatoires`);
    if (p.voix && p.type !== "accroche" && String(p.voix).length > 120) e.push(`${ou} : voix trop longue (${String(p.voix).length} signes ; 120 au plus = 6 s ; vise 70 à 100 signes, un plan de ~4,5 s : coupe en deux plans)`);
    if (p.accent && !ACCENTS_V4.includes(p.accent)) e.push(`${ou} : accent inconnu (${ACCENTS_V4.join(", ")})`);
    if (["accroche", "sommaire", "idee", "vote", "image"].includes(p.type) && !(Array.isArray(p.lignes) && p.lignes.length && p.lignes.length <= 3)) e.push(`${ou} : lignes du titre (1 à 3)`);
    if (p.type === "accroche" && (!p.photo || !p.credit)) e.push(`${ou} : photo (URL d'une image sous licence libre) et credit obligatoires`);
    if (p.type === "accroche") {
      const v = String(p.voix ?? "").trim();
      if (v.length > 70) e.push(`${ou} : accroche trop longue (${v.length} signes ; 70 au plus = 2,5 s : l'enjeu tout de suite, le premier fait au plan suivant)`);
      if (ACCROCHE_PLATE.test(v)) e.push(`${ou} : accroche plate (« ${v.slice(0, 30)}… ») : commence par l'enjeu, le conflit ou ce que ça change pour le spectateur, jamais par une date, « ce document » ou une présentation`);
    }
    if (p.ton && !/^\[[a-z ,'-]{3,40}\]$/.test(String(p.ton))) e.push(`${ou} : ton = une balise eleven_v3 en anglais entre crochets, ex. « [excited] », « [confident] », « [serious] »`);
    if (p.type === "idee") {
      if (!ILLUS_V4.includes(p.illustration?.type)) e.push(`${ou} : illustration obligatoire (${ILLUS_V4.join(", ")})`);
      else if (p.illustration.type === prec) e.push(`${ou} : jamais deux fois de suite la même animation (${prec})`);
      if (p.illustration?.type === "photo" && !p.illustration.credit) e.push(`${ou} : credit de la photo`);
      // 10/12 : à 4 éléments ou plus, les légendes d'une frise ou d'un flux se chevauchent au-delà de ~16 signes.
      const etapes: any[] = ["frise", "flux"].includes(p.illustration?.type) ? p.illustration.etapes ?? [] : [];
      if (etapes.length >= 4 && etapes.some((x: any) => String(x.label ?? "").length > 16)) e.push(`${ou} : légendes trop longues pour ${etapes.length} étapes (16 signes au plus chacune, sinon elles se chevauchent)`);
      prec = p.illustration?.type ?? "";
    } else prec = "";
    if (p.type === "vote" && (typeof p.pour !== "number" || typeof p.contre !== "number" || !p.issue)) e.push(`${ou} : pour, contre et issue obligatoires (chiffres du scrutin officiel)`);
    if (p.type === "question" && !p.question) e.push(`${ou} : question manquante`);
    if (JSON.stringify(p).match(/"logo"\s*:/)) e.push(`${ou} : ne pas donner de logo à la main (il vient du sigle et de public/illus/partis)`);
  });
  if (sp.miniature) {
    const m = sp.miniature;
    if (!Array.isArray(m.lignes) || !m.lignes.length || m.lignes.length > 3) e.push("miniature.lignes : 1 à 3 lignes (titre de la couverture, « [[mot]] » surligné)");
    if (m.choc && /[0-9]/.test(String(m.choc))) e.push("miniature.choc : pas de chiffre (le « 1 » de Staatliches se lit « I ») — « Ce vendredi », « Dès janvier »…");
    if (m.chiffres && (!Array.isArray(m.chiffres) || m.chiffres.length > 2 || m.chiffres.some((c: any) => !c.valeur || !c.legende || !c.icone))) e.push("miniature.chiffres : 0 à 2 { valeur, legende, icone Lucide }");
  } else e.push("miniature manquante : { choc, pastille, lignes, chiffres } (couverture au design du reel, cf. SPEC-REEL-V4.md)");
  if (!sp.accroche_modele || !String(sp.accroche_modele.hook ?? "").trim()) e.push("accroche_modele manquant : { hook, url, chiffres } = l'accroche d'une vidéo qui a surperformé (sélection d'Iris, ~/lpcs/iris/playbook.md) dont la tienne reprend la mécanique");
  if (RELANCE_FORMATS.includes(sp.format)) {
    const idees = plans.map((p, i) => ({ p, i })).filter(x => x.p.type === "idee");
    const r = idees.find(x => x.p.relance);
    if (!r) e.push(`relance manquante : marque "relance": true sur le plan idée du MILIEU (une condition, un seuil ou une preuve qui change la lecture, ex. « Mais il y a un détail : … »)`);
    else if (idees.length >= 4 && (idees.indexOf(r) < idees.length * 0.3 || idees.indexOf(r) > idees.length * 0.7)) e.push(`relance mal placée : elle doit tomber vers le milieu (plan idée ${idees.length >> 1} sur ${idees.length})`);
  }
  if (plans.filter(p => p.type === "extrait").length > 3) e.push("3 extraits au plus par reel");
  // 10/12 (montage plus vivant) : pas trois plans « idée » d'affilée sans une vraie image (photo plein écran, photo, extrait).
  let seche = 0;
  for (const p of plans) {
    const reel = p.type === "image" || p.type === "extrait" || p.illustration?.type === "photo";
    seche = p.type === "idee" && !reel ? seche + 1 : 0;
    if (seche >= 3) { e.push("trois plans idée d'affilée sans vraie image : intercale une photo plein écran (« image »), une photo ou un extrait officiel"); break; }
  }
  const estime = plans.reduce((t, p) => t + (p.type === "extrait" ? Number(p.fin_s) - Number(p.debut_s) : Math.max(MIN_V4[p.type] ?? 3.6, String(p.voix ?? "").length / SIGNES_PAR_S + SILENCE_PLANS)), 0);
  if (estime > 70) e.push(`trop long : environ ${Math.round(estime)} s (60 s au plus ; DA : vote 30 s, loi et thème 45 s, budget 50 s, programme 60 s)`);
  return e;
}

/** Edgar dépose son script : contrôle, puis tâche Oscar v4 et lancement immédiat du rendu sur GitHub. */
async function deposerV4(fichier: string, tacheOrigine?: string) {
  const sp = JSON.parse(readFileSync(fichier, "utf8"));
  const erreurs = verifierSpecV4(sp);
  if (erreurs.length) { console.log(`Script refusé :\n- ${erreurs.join("\n- ")}`); process.exitCode = 2; return; }
  // Le créneau de l'agenda (09/12) : si le script n'a pas d'heure, celle de la tâche d'Edgar (sélection d'Iris ou agenda).
  if (!sp.heure && tacheOrigine) {
    const { data: o } = await supabase.from("qg_taches").select("parametres").eq("id", tacheOrigine).maybeSingle();
    const h = (o?.parametres as any)?.heure;
    if (h && Date.parse(h) > Date.now()) sp.heure = h;
  }
  const extraitsPC = (sp.plans as any[]).filter(p => p.type === "extrait" && viaPC(String(p.source)));
  const { data, error } = await supabase.from("qg_taches").insert({
    agent: OSCAR_V4, consigne: `Reel v4 : ${sp.titre}`, donnee_par: "claude:redacteur",
    parametres: { type: "v4", spec: sp, origine: tacheOrigine ?? null, heure: sp.heure ?? null, test: !!sp.test, choix: sp.choix ?? null, extraits_pc: extraitsPC.length },
  }).select("id").single();
  if (error) throw new Error(`qg_taches : ${error.message}`);
  if (extraitsPC.length) {
    for (const p of extraitsPC) {
      await supabase.from("extraits_video").upsert({ id: idExtrait(p), source: p.source, citation: p.citation ?? null, vers_s: p.vers_s ?? null,
        debut_s: p.debut_s ?? null, fin_s: p.fin_s ?? null, chaine: p.chaine ?? null, tache: data.id, statut: "a_telecharger", maj_le: new Date().toISOString() }, { onConflict: "id", ignoreDuplicates: true });
      await supabase.from("extraits_video").update({ tache: data.id }).eq("id", idExtrait(p));
    }
    console.log(`Tâche Oscar v4 ${data.id} : ${extraitsPC.length} extrait(s) à télécharger par le PC d'Hippolyte (toutes les 5 min) ; le rendu part sur GitHub dès qu'ils sont prêts.`);
    return;
  }
  const { error: e2 } = await supabase.rpc("gh_declencher", { fichier: "instagram-oscar.yml", entrees: { mode: "v4" } });
  console.log(`Tâche Oscar v4 ${data.id} : ${e2 ? `lancement raté (${e2.message}), elle partira au prochain passage` : "rendu lancé sur GitHub (5 à 10 min), puis la vidéo arrive sur WhatsApp"}.`);
}

/**
 * L'extrait officiel, coupé à la seconde (10/12/2026). Page du Sénat → fichier MP4 qu'elle publie ; Parlement européen
 * et Wikimedia Commons → lien direct du fichier. Réencodé (H.264/AAC) pour un rendu exact. ffmpeg : celui de Remotion.
 */
async function couperExtrait(source: string, debut: number, fin: number, dossier: string, nom: string, ref: string): Promise<string> {
  if (!SOURCES_EXTRAITS.test(source)) throw new Error(`source d'extrait non autorisée : ${source}`);
  let fichier = source;
  if (!/\.(mp4|webm|mov|m4v)(\?|$)/i.test(source)) {
    const html = await (await fetch(source, { headers: { "user-agent": "Mozilla/5.0 (lpcs-oscar)" } })).text();
    fichier = html.match(/https?:\/\/[^"' ]+\.mp4[^"' ]*/)?.[0] ?? "";
    if (!fichier) throw new Error(`aucune vidéo trouvée dans ${source}`);
  }
  const sortie = join(dossier, `${nom}.mp4`);
  remotion(["ffmpeg", "-v", "error", "-y", "-ss", String(debut), "-i", fichier, "-t", String(fin - debut),
    "-vf", "scale=1280:-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", sortie]);
  return `rendu/${ref}/${nom}.mp4`;
}

/* ───────────── Le PC d'Hippolyte télécharge les extraits (12/12/2026) ─────────────
 * `oscar.ts --extraits-pc` (tâche planifiée Windows « LPCS extraits vidéo », toutes les 5 min) : pour chaque extrait en
 * attente, les sous-titres de la vidéo (yt-dlp, mot par mot) → la citation d'Edgar retrouvée → minutage exact (marges de
 * 0,25 s / 0,35 s, 12 s au plus) → coupe (yt-dlp --download-sections + ffmpeg, H.264) → stockage publications/extraits/ →
 * quand tous les extraits d'un reel sont prêts, le rendu part sur GitHub. Introuvable : WhatsApp + Edgar corrige.
 */
type MotSousTitre = { mot: string; debut: number; fin: number };
const sansAcc = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim();
function lireVtt(vtt: string): MotSousTitre[] {
  // Sous-titres automatiques YouTube : « mot<00:00:17.800><c> mot</c> » donne l'heure de chaque mot.
  const mots: MotSousTitre[] = [];
  const t = (h: string) => { const [a, b, c] = h.split(":"); return Number(a) * 3600 + Number(b) * 60 + Number(c); };
  for (const bloc of vtt.split(/\n\n+/)) {
    const m = bloc.match(/^(\d\d:\d\d:\d\d\.\d+) --> (\d\d:\d\d:\d\d\.\d+)/m);
    if (!m) continue;
    const lignes = bloc.split("\n").slice(1).filter(l => /<\d\d:\d\d:\d\d\.\d+>/.test(l));
    for (const l of lignes) {
      let cur = t(m[1]);
      const morceaux = l.split(/<(\d\d:\d\d:\d\d\.\d+)>/);
      for (let i = 0; i < morceaux.length; i += 2) {
        const texte = morceaux[i].replace(/<\/?c[^>]*>/g, "").trim();
        const suivant = morceaux[i + 1] ? t(morceaux[i + 1]) : t(m[2]);
        if (texte) for (const w of texte.split(/\s+/)) mots.push({ mot: w, debut: cur, fin: suivant });
        cur = suivant;
      }
    }
  }
  return mots;
}
/** La meilleure fenêtre des sous-titres pour la citation (mots communs, dans l'ordre), autour de vers_s si donné. */
function trouverCitation(mots: MotSousTitre[], citation: string, vers?: number | null): { i: number; j: number; score: number } | null {
  const c = sansAcc(citation).split(" ").filter(Boolean);
  const m = mots.map(x => sansAcc(x.mot));
  let meilleur: { i: number; j: number; score: number } | null = null;
  for (let i = 0; i < m.length; i++) {
    if (m[i] !== c[0] && m[i] !== c[1]) continue;
    let k = 0, j = i;
    for (let p = i; p < Math.min(m.length, i + c.length * 2 + 4) && k < c.length; p++) if (m[p] === c[k] || (k + 1 < c.length && m[p] === c[k + 1] && ++k)) { k++; j = p; }
    const score = k / c.length - (vers != null ? Math.min(0.2, Math.abs(mots[i].debut - vers) / 3000) : 0);
    if (!meilleur || score > meilleur.score) meilleur = { i, j, score };
  }
  return meilleur && meilleur.score >= 0.7 ? meilleur : null;
}
async function extraitsPC() {
  const { data: liste } = await supabase.from("extraits_video").select("*").eq("statut", "a_telecharger").order("cree_le").limit(6);
  if (!liste?.length) { console.log("Aucun extrait à télécharger."); return; }
  const ytdlp = (args: string[]) => execFileSync("python", ["-m", "yt_dlp", "--no-warnings", "-q", ...args], { stdio: "pipe", timeout: 600_000, windowsHide: true });
  const ffmpeg = execFileSync("python", ["-c", "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"], { encoding: "utf8", windowsHide: true }).trim();
  const taches = new Set<string>();
  for (const x of liste as any[]) {
    const dossier = join(RACINE, "public", "rendu", `extrait-${x.id}`);
    rmSync(dossier, { recursive: true, force: true }); mkdirSync(dossier, { recursive: true });
    try {
      let debut = x.debut_s != null ? Number(x.debut_s) : null, fin = x.fin_s != null ? Number(x.fin_s) : null;
      let motsExtrait: MotSousTitre[] | null = null;
      let chaine = x.chaine;
      try {
        ytdlp(["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", "fr.*,fr", "--sub-format", "vtt", "-o", join(dossier, "st.%(ext)s"), x.source]);
        const vtt = readdirSync(dossier).find(f => f.endsWith(".vtt"));
        if (vtt) {
          const mots = lireVtt(readFileSync(join(dossier, vtt), "utf8"));
          const r = x.citation ? trouverCitation(mots, x.citation, x.vers_s) : null;
          if (r) { debut = Math.max(0, mots[r.i].debut - 0.25); fin = Math.min(mots[r.j].fin + 0.35, debut + 12); motsExtrait = mots.slice(r.i, r.j + 1).map(w => ({ mot: w.mot, debut: Number((w.debut - debut!).toFixed(2)), fin: Number((w.fin - debut!).toFixed(2)) })); }
          else if (debut == null) throw new Error(`citation introuvable dans les sous-titres : « ${String(x.citation).slice(0, 80)} »`);
        }
      } catch (e) { if (debut == null) throw e; }
      if (debut == null || fin == null) throw new Error("pas de sous-titres et pas de minutage : impossible de situer l'extrait");
      if (!chaine) { try { chaine = execFileSync("python", ["-m", "yt_dlp", "--no-warnings", "--skip-download", "--print", "%(channel)s", x.source], { encoding: "utf8", windowsHide: true, timeout: 120_000 }).trim().split("\n")[0]; } catch { /* sans nom */ } }
      if (mediaBanni(x.source, chaine)) throw new Error("média banni comme source");
      ytdlp(["--ffmpeg-location", ffmpeg, "-f", "bv*[height<=720]+ba/b[height<=720]/b", "--download-sections", `*${debut.toFixed(2)}-${fin.toFixed(2)}`, "--force-keyframes-at-cuts", "-o", join(dossier, "brut.%(ext)s"), x.source]);
      const brut = readdirSync(dossier).find(f => f.startsWith("brut."));
      if (!brut) throw new Error("téléchargement vide");
      const sortie = join(dossier, "extrait.mp4");
      execFileSync(ffmpeg, ["-v", "error", "-y", "-i", join(dossier, brut), "-vf", "scale=1280:-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", sortie], { windowsHide: true, timeout: 600_000 });
      const chemin = `extraits/${x.id}.mp4`;
      const { error } = await B.upload(chemin, readFileSync(sortie), { contentType: "video/mp4", upsert: true });
      if (error) throw new Error(`stockage : ${error.message}`);
      await supabase.from("extraits_video").update({ statut: "pret", fichier: chemin, debut_s: debut, fin_s: fin, mots: motsExtrait, chaine, erreur: null, maj_le: new Date().toISOString() }).eq("id", x.id);
      console.log(`Extrait prêt : ${x.source} ${debut.toFixed(1)}-${fin.toFixed(1)} s${motsExtrait ? " (citation retrouvée)" : ""}`);
      if (x.tache) taches.add(x.tache);
    } catch (e) {
      const m = String((e as Error).message ?? e).replace(/\s+/g, " ").slice(0, 300);
      await supabase.from("extraits_video").update({ statut: "echec", erreur: m, maj_le: new Date().toISOString() }).eq("id", x.id);
      await informer({ agent: OSCAR, cle: `extrait-echec-${x.id}`, texte: `⚠️ Extrait vidéo impossible à récupérer (${x.source}) : ${m}. Edgar reprend le script.` });
      if (x.tache) await supabase.from("qg_taches").insert({ agent: "claude:redacteur", donnee_par: "oscar", consigne: `Un extrait de ton script n'a pas pu être récupéré : ${x.source} — ${m}. Corrige le plan « extrait » (autre citation mot pour mot, debut_s/fin_s, ou autre vidéo), puis redépose avec --deposer-v4.`, parametres: { origine: "extrait-echec", extrait: x.id, tache_oscar: x.tache } });
    } finally { rmSync(dossier, { recursive: true, force: true }); }
  }
  // Un reel dont tous les extraits sont prêts : rendu sur GitHub.
  for (const t of taches) {
    const { count } = await supabase.from("extraits_video").select("id", { count: "exact", head: true }).eq("tache", t).neq("statut", "pret");
    if (!count) { await supabase.rpc("gh_declencher", { fichier: "instagram-oscar.yml", entrees: { mode: "v4" } }); console.log(`Rendu lancé pour la tâche ${t}.`); }
  }
}

async function telechargerImage(url: string, dossier: string, nom: string, ref: string): Promise<string> {
  const r = await fetch(url, { headers: { "user-agent": "lpcs-oscar/1.0 (outil interne)" }, redirect: "follow" });
  if (!r.ok) throw new Error(`image illisible (${r.status}) : ${url}`);
  const type = r.headers.get("content-type") ?? "";
  const ext = /png/.test(type) ? "png" : /webp/.test(type) ? "webp" : "jpg";
  writeFileSync(join(dossier, `${nom}.${ext}`), Buffer.from(await r.arrayBuffer()));
  return `rendu/${ref}/${nom}.${ext}`;
}

async function fabriquerV4(t: Tache) {
  const p = (t.parametres ?? {}) as Record<string, any>;
  const sp = p.spec;
  const erreurs = verifierSpecV4(sp);
  if (erreurs.length) throw new Error(`script v4 invalide : ${erreurs.join(" ; ")}`);
  const ref = `reel-${t.id.slice(0, 8)}`;
  const dossier = join(RACINE, "public", "rendu", ref);
  rmSync(dossier, { recursive: true, force: true });
  mkdirSync(dossier, { recursive: true });
  // La voix : UNE prise pour tout le reel (intonation continue), coupée ensuite plan par plan au milieu des respirations.
  const textes = (sp.plans as any[]).map((x) => String(x.voix ?? ""));
  const voix = await direPlans(textes, (sp.plans as any[]).map((x) => x.ton ?? TON_V4[x.type] ?? ""));
  const caracteres = voix.caracteres;
  writeFileSync(join(dossier, "voix.mp3"), voix.mp3);
  const dits = voix.plans;
  const plans: any[] = [];
  for (const [i, pl] of (sp.plans as any[]).entries()) {
    const q = { ...pl };
    if (q.photo && /^https?:\/\//.test(q.photo)) q.photo = await telechargerImage(q.photo, dossier, `photo-${i}`, ref);
    if (q.type === "extrait") {
      if (viaPC(String(q.source))) {
        const { data: x } = await supabase.from("extraits_video").select("*").eq("id", idExtrait(q)).maybeSingle();
        if (!x || x.statut === "a_telecharger") throw new ExtraitsEnAttente(`extrait pas encore téléchargé par le PC : ${q.source}`);
        if (x.statut === "echec") throw new Error(`extrait introuvable : ${x.erreur ?? q.source}`);
        const { data: f, error: ef } = await B.download(String(x.fichier));
        if (ef || !f) throw new Error(`extrait ${x.fichier} illisible : ${ef?.message ?? "vide"}`);
        writeFileSync(join(dossier, `extrait-${i}.mp4`), Buffer.from(await f.arrayBuffer()));
        q.video = `rendu/${ref}/extrait-${i}.mp4`;
        q.motsExtrait = x.mots ?? null;
        q.duree = Math.round((Number(x.fin_s) - Number(x.debut_s)) * 30) + 8;
      } else {
        q.video = await couperExtrait(String(q.source), Number(q.debut_s), Number(q.fin_s), dossier, `extrait-${i}`, ref);
        q.duree = Math.round((Number(q.fin_s) - Number(q.debut_s)) * 30) + 8;
      }
      plans.push(q);
      continue;
    }
    if (q.illustration?.type === "photo" && /^https?:\/\//.test(q.illustration.src)) q.illustration = { ...q.illustration, src: await telechargerImage(q.illustration.src, dossier, `illus-${i}`, ref) };
    let dureeVoix = 0;
    const dit = dits[i];
    if (dit) {
      const avant = dits.slice(0, i).reverse().find(Boolean), apres = dits.slice(i + 1).find(Boolean);
      // Coupe serrée autour de la parole (0,08 s de marge) : les longues respirations entre deux plans disparaissent.
      const de = avant ? Math.max((avant.fin + dit.debut) / 2, dit.debut - 0.08) : Math.max(0, dit.debut - 0.08);
      const a = apres ? Math.min((dit.fin + apres.debut) / 2, dit.fin + 0.08) : Math.min(voix.duree, dit.fin + 0.3);
      q.audio = `rendu/${ref}/voix.mp3`;
      q.audioDe = de; q.audioA = a;
      q.mots = dit.mots.map((m) => ({ ...m, debut: m.debut - de, fin: m.fin - de }));
      dureeVoix = a - de;
    }
    q.duree = Math.round(Math.max(MIN_V4[q.type] ?? 3.6, dureeVoix + SILENCE_PLANS) * 30);
    plans.push(q);
  }
  // Musique ralentie à 112 BPM (10/12, plan de rythme d'Iris : 108-116 ; les originaux tournaient à ~124 et ~121).
  const donnees = { plans, musique: Math.random() < 0.5 ? "musique/house_a_112.mp3" : "musique/afro_house_a_112.mp3", volumeMusique: 0.1, bruitages: true };
  writeFileSync(join(dossier, "donnees.json"), JSON.stringify(donnees));
  const props = `public/rendu/${ref}/donnees.json`;
  const videoRel = `public/rendu/${ref}/reel.mp4`, couvRel = `public/rendu/${ref}/couverture.jpg`;
  remotion(["render", "src/index.ts", "ReelV4", videoRel, `--props=${props}`, "--crf=20"]);
  const videoIg = join(dossier, "reel.mp4");
  // WhatsApp : 16 Mo au plus → une version plus compressée si besoin (Instagram garde la meilleure).
  let videoWa = videoIg;
  if (statSync(videoIg).size > 15.5e6) {
    remotion(["render", "src/index.ts", "ReelV4", `public/rendu/${ref}/reel-wa.mp4`, `--props=${props}`, "--crf=30"]);
    videoWa = join(dossier, "reel-wa.mp4");
  }
  // Miniature (09/12) : une vraie couverture au design du reel (composition MiniatureV4) si le script la décrit,
  // sinon l'image 2 s de l'accroche.
  const acc = plans.find((x) => x.type === "accroche");
  if (sp.miniature && acc?.photo) {
    const m = sp.miniature;
    writeFileSync(join(dossier, "miniature.json"), JSON.stringify({ photo: acc.photo, credit: acc.credit ?? "", accent: m.accent ?? "rouge", motFantome: m.motFantome ?? acc.motFantome,
      pastille: m.pastille ?? acc.pastille, choc: m.choc, lignes: m.lignes ?? acc.lignes ?? [sp.titre], chiffres: (m.chiffres ?? []).slice(0, 2) }));
    remotion(["still", "src/index.ts", "MiniatureV4", couvRel, `--props=public/rendu/${ref}/miniature.json`, "--frame=50", "--image-format=jpeg", "--jpeg-quality=92"]);
  } else {
    remotion(["still", "src/index.ts", "ReelV4", couvRel, `--props=${props}`, "--frame=60", "--image-format=jpeg"]);
  }

  const base = `reels/${jourIso()}/${ref}-${Date.now().toString(36)}`;
  for (const [f, nom, type] of [[videoIg, "reel.mp4", "video/mp4"], [videoWa, "reel-whatsapp.mp4", "video/mp4"], [join(dossier, "couverture.jpg"), "couverture.jpg", "image/jpeg"]] as const) {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: type, upsert: true });
    if (error) throw new Error(`Stockage (${nom}) : ${error.message}`);
  }
  const duree = Math.round(plans.reduce((s, x) => s + x.duree, 0) / 30);
  const quand = typeof p.heure === "string" && Date.parse(p.heure) > Date.now() + 10 * 60e3 ? new Date(p.heure) : new Date(Date.now() + 30 * 60e3);
  const hp = quand.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  const quandTexte = quand.toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const essai = !!p.test;
  if (!essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { gabarit: "reel", kit: "v4", format: sp.format, theme: sp.titre, accroche: sp.plans[0]?.lignes?.join(" "), prepare_le: new Date().toISOString(), heure: hp, par: "oscar-v4", choix: p.choix ?? null } });
  const d = await demander({
    agent: NOEMIE, equipe: "marketing", action: "publier_instagram", cle: `ig-reel-${t.id.slice(0, 8)}`,
    titre: `Reel ${hp} : ${essai ? "🧪 TEST — " : ""}${sp.titre}`,
    resume: `${essai ? "TEST : RIEN n'est publié · " : ""}Kit v4 · ${duree} s · ${plans.length} plans · voix ${caracteres} caractères ElevenLabs${p.choix ? " · sujet choisi dans la sélection d'Iris" : ""}`,
    apercu: {
      format: "reel", video: pub(`${base}/reel-whatsapp.mp4`), video_ig: pub(`${base}/reel.mp4`), image: pub(`${base}/couverture.jpg`),
      legende: sp.legende, heure: quand.toISOString(), ref,
      sujet: { type: "reel", nom: sp.titre, theme: sp.format, essai },
      creneau: { heure: hp, format: "reel", contenu: `Reel v4 (${sp.format ?? "sujet"})` }, parametres: { tache: t.id, origine: p.origine ?? null, choix: p.choix ?? null },
      texte: `LÉGENDE\n${sp.legende}\n\nSCRIPT\n${(sp.plans as any[]).filter(x => x.voix).map((x, i) => `${i + 1}. ${x.voix}`).join("\n")}\n\nSOURCES\n${(sp.sources as string[]).join("\n")}`,
      effet: essai
        ? "✅ = Instagram contrôle le reel, RIEN n'est publié (test)\n✏️ puis une consigne = Edgar et Oscar le refont\n❌ = reel abandonné"
        : `✅ = bon pour ${quandTexte} : 15 min avant, je te renvoie ici la vidéo et la légende à poster sur Instagram, et il part en brouillon sur TikTok\n✏️ puis une consigne = Edgar et Oscar le refont\n❌ = reel abandonné, rien n'est publié`,
    },
    risque: "faible", expire_dans_heures: essai ? 48 : Math.max(6, (quand.getTime() - Date.now()) / 3600e3 + 12),
  });
  await noter({ agent: OSCAR, equipe: "marketing", genre: "succes", demande: d?.id, lien: pub(`${base}/reel-whatsapp.mp4`), message: `Reel v4 prêt : ${sp.titre} (${duree} s, ${caracteres} caractères ElevenLabs).` });
  return { demande: d?.id, resultat: `Reel v4 « ${sp.titre} » (${duree} s), prévu ${quandTexte} : il attend ta validation sur WhatsApp.` };
}

/* ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 * DA V5 « Affiche » (13/12/2026, consignes V5 d'Hippolyte — source de vérité, remplace la v4) : le reel a le MÊME
 * gabarit que les carrousels (plugin carrousel-lpcs) : couleur attitrée du candidat ou de la rubrique, Anton + Outfit,
 * images réelles N&B détourées, 5 animations, sous-titres blanc sur encre, zones TikTok libres, fin en boucle.
 *   Edgar : oscar/SPEC-REEL-V5.md → plans.json, puis
 *     npx tsx src/scripts/marketing/oscar.ts --verifier-v5 plans.json
 *     npx tsx src/scripts/marketing/oscar.ts --deposer-v5 plans.json [--tache <id>]
 *   GitHub (instagram-oscar.yml, mode v5) : voix ElevenLabs en une prise avec l'heure de chaque mot (le calage que la
 *   V5 demande à Whisper), images préparées par oscar/outils/image.py (copie de celui du plugin), rendu « ReelV5 ».
 * Pas d'extrait vidéo en V5 (« Extraits TV ou INA : non ») : le gabarit n'existe plus.
 * ════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */
const OSCAR_V5 = `${OSCAR}#v5`;
const GABARITS_V5 = ["hook", "mesure", "rideau", "chiffre", "avant_apres", "comparaison", "vote", "frise", "fin"];
const HOOKS_V5 = ["chiffre_choc", "info_flash", "impact", "comparaison", "question_fermee", "compte_a_rebours", "detail_meconnu", "avant_apres"];
const DUREES_V5: Record<string, [number, number]> = { programme: [45, 60], actu: [15, 25], mesures: [20, 30], loi: [20, 30], vote: [20, 30], budget: [20, 30], comparaison: [20, 30] };
const MIN_V5: Record<string, number> = { hook: 1.8, mesure: 2.0, rideau: 0.7, chiffre: 2.0, avant_apres: 2.6, comparaison: 3.0, vote: 3.0, frise: 3.0, fin: 2.6 };
const TON_V5: Record<string, string> = { hook: "[excited, urgent]", mesure: "[confident]", chiffre: "[confident]", avant_apres: "[confident]", comparaison: "[confident]", vote: "[serious]", frise: "[confident]", fin: "[curious]" };
const JUGEMENT_V5 = ["choc", "choquant", "scandale", "scandaleux", "scandaleuse", "enfin", "osé", "incroyable", "honteux", "honteuse", "explosif",
  "explosive", "délirant", "terrible", "catastrophique", "dingue", "hallucinant", "audacieux", "audacieuse", "inquiétant", "inquiétante", "génial",
  "géniale", "révolutionnaire", "historique", "polémique", "brûlot", "coup de massue", "coup de tonnerre", "bombe", "énorme", "fiasco", "désastre",
  "désastreux", "magnifique", "courageux", "courageuse", "lâche", "absurde"];
const SOURCES_VAGUES_V5 = /^(sources? :? *)?(propositions publiques|sources diverses|internet|réseaux sociaux|presse|médias|divers|web)$/i;
const lireJson = (...p: string[]) => JSON.parse(readFileSync(join(RACINE, ...p), "utf8"));

/** Où trouver une image V5 : URL à préparer (portrait, objet, bâtiment, logo), objet de la banque, logo d'un parti ou d'un groupe. */
function resoudreImageV5(im: any): { url?: string; chemin?: string; erreur?: string } {
  if (!im || typeof im !== "object") return { erreur: "image absente" };
  if (!["portrait", "objet", "logo", "batiment"].includes(im.type)) return { erreur: `type d'image inconnu « ${im.type} » (portrait, objet, logo, batiment)` };
  if (im.type === "logo" && (im.parti || im.sigle)) {
    if (im.parti) {
      const p = (lireJson("public", "illus", "partis", "partis.json") as any[]).find((x) => x.slug === im.parti);
      return p?.fichier ? { chemin: p.fichier } : { erreur: `logo du parti « ${im.parti} » absent de oscar/public/illus/partis/partis.json` };
    }
    const g = lireJson("public", "illus", "partis", "groupes.json")[im.chambre ?? "assemblee"] ?? {};
    const cle = Object.keys(g).find((k) => k.toLowerCase() === String(im.sigle).toLowerCase());
    return cle && g[cle]?.fichier ? { chemin: g[cle].fichier } : { erreur: `logo du groupe « ${im.sigle} » absent de groupes.json` };
  }
  const f = String(im.fichier ?? im.objet ?? "");
  if (/^https:\/\//.test(f)) return im.credit ? { url: f } : { erreur: `crédit manquant pour ${f} (« Auteur · licence », Wikimedia Commons)` };
  if (/^[a-z0-9-]+$/.test(f)) {
    return existsSyncSafe(join(RACINE, "public", "objets-v5", `${f}.png`)) ? { chemin: `objets-v5/${f}.png` } : { erreur: `« ${f} » n'est pas dans la banque d'objets V5 (oscar/public/objets-v5)` };
  }
  if (/^(illus|objets-v5|exemples-v5)\//.test(f) && existsSyncSafe(join(RACINE, "public", f))) return { chemin: f };
  return { erreur: `image introuvable « ${f} » : une URL https (Commons) avec son crédit, un nom de la banque (urne, impots-pieces…) ou { "type": "logo", "parti": "<slug>" }` };
}
function existsSyncSafe(f: string) { try { statSync(f); return true; } catch { return false; } }

const imagesDuPlan = (p: any): any[] => [p.image, p.image_relais, ...((p.lignes ?? []) as any[]).map((l) => l?.image)].filter(Boolean);
const estimeV5 = (p: any) => (p.gabarit === "rideau" ? 0.7 : Math.max(MIN_V5[p.gabarit] ?? 2.5, String(p.voix ?? "").length / SIGNES_PAR_S + SILENCE_PLANS));

/** Les erreurs (bloquantes) et les avis d'un plans.json V5. Règles : consignes V5 § 3-5. */
export function verifierSpecV5(sp: any): { erreurs: string[]; avis: string[] } {
  const e: string[] = [], avis: string[] = [];
  if (!sp || typeof sp !== "object") return { erreurs: ["le fichier n'est pas un objet JSON"], avis };
  if (sp.version !== 5) e.push('"version": 5 manquant (DA V5)');
  if (!sp.sujet && !sp.titre) e.push("sujet manquant (ex. « Programme de Dominique de Villepin »)");
  if (!sp.legende || String(sp.legende).length < 80) e.push("legende manquante ou trop courte (80 signes au moins, avec les sources)");
  if (!Array.isArray(sp.sources) || !sp.sources.length) e.push("sources manquantes (URL officielles ou fiches du site)");
  if (!DUREES_V5[sp.format]) e.push(`format inconnu « ${sp.format} » (${Object.keys(DUREES_V5).join(", ")})`);
  const C = lireJson("public", "couleurs-v5.json");
  const couleur = sp.couleur ?? sp.palette;
  if (!C.sujets[couleur] && !C.rubriques[couleur]) e.push(`couleur inconnue « ${couleur} » : le slug du candidat ou du parti (${Object.keys(C.sujets).join(", ")}) ou une rubrique (${Object.keys(C.rubriques).join(", ")}). Nouveau candidat : python3 render.py --attribuer <slug> "<Nom>" (plugin), puis recopier couleurs.json dans oscar/public/couleurs-v5.json`);
  if (sp.candidat && couleur !== sp.candidat) e.push(`le sujet est ${sp.candidat} : sa couleur attitrée (« couleur »: « ${sp.candidat} »), pas « ${couleur} »`);
  // Les 3 hooks (§ 3.2) : 3 mécaniques différentes, le plus concret gardé.
  const hooks: any[] = Array.isArray(sp.hooks) ? sp.hooks : [];
  if (hooks.length !== 3) e.push("hooks : écris 3 hooks [{ type, texte }] de 3 mécaniques différentes (§ 3.2)");
  else {
    if (hooks.some((h) => !HOOKS_V5.includes(h?.type) || !String(h?.texte ?? "").trim())) e.push(`hooks : chaque hook a un type (${HOOKS_V5.join(", ")}) et un texte`);
    if (new Set(hooks.map((h) => h?.type)).size !== 3) e.push("hooks : 3 mécaniques DIFFÉRENTES");
  }
  if (!HOOKS_V5.includes(sp.hook_type) || (hooks.length && !hooks.some((h) => h?.type === sp.hook_type))) e.push("hook_type : la mécanique du hook gardé (une des 3 écrites)");
  const plans: any[] = Array.isArray(sp.plans) ? sp.plans : [];
  if (plans[0]?.gabarit !== "hook") e.push("le premier plan est le hook");
  if (plans[plans.length - 1]?.gabarit !== "fin") e.push("le dernier plan est la fin (question fermée)");
  // Neutralité : seulement ce qui est dit ou affiché (pas les noms de mécaniques comme « chiffre_choc »).
  const CHAMPS_TEXTE = ["voix", "texte", "bloc", "theme", "titre", "phrase", "legende", "avant", "apres", "nom", "label", "question", "issue"];
  const textes: string[] = [String(sp.legende ?? ""), ...hooks.map((h) => String(h?.texte ?? ""))];
  JSON.stringify(sp.plans ?? [], (k, v) => { if (CHAMPS_TEXTE.includes(k) && typeof v === "string") textes.push(v); return v; });
  const tout = textes.join(" \n ").toLowerCase();
  for (const j of JUGEMENT_V5) if (new RegExp(`(^|[^a-zàâçéèêëîïôûùüÿœ])${j}([^a-zàâçéèêëîïôûùüÿœ]|$)`, "i").test(tout)) e.push(`neutralité : « ${j} » juge (V5 § 2.2 : « il propose », « elle annonce », « le texte prévoit »)`);
  if (/présidentielles/i.test(tout)) e.push("« Présidentielle » s'écrit au singulier");
  const vu = new Set<string>(), images = new Set<string>();
  let urneOk = sp.format === "vote";
  plans.forEach((p, i) => {
    const ou = `plan ${i + 1} (${p?.gabarit ?? "?"})`;
    if (!GABARITS_V5.includes(p?.gabarit)) { e.push(`${ou} : gabarit inconnu (${GABARITS_V5.join(", ")})${p?.type === "extrait" || p?.gabarit === "extrait" ? " — pas d'extrait vidéo en V5 (TV et INA interdits)" : ""}`); return; }
    const voix = String(p.voix ?? "").trim();
    if (p.gabarit === "rideau") { if (voix) e.push(`${ou} : pas de voix sur un rideau (0,7 s)`); if (!p.texte) e.push(`${ou} : texte = le thème suivant`); }
    else if (!voix) e.push(`${ou} : voix manquante (ce qui est dit pendant le plan)`);
    if (p.ton && !/^\[[a-z ,'-]{3,40}\]$/.test(String(p.ton))) e.push(`${ou} : ton = balise eleven_v3 en anglais, ex. « [confident] »`);
    if (p.source !== undefined && SOURCES_VAGUES_V5.test(String(p.source).trim())) e.push(`${ou} : source vague (« ${p.source} ») : chapitre, page, média et date`);
    for (const im of imagesDuPlan(p)) {
      const r = resoudreImageV5(im);
      if (r.erreur) e.push(`${ou} : ${r.erreur}`);
      const cle = r.url ?? r.chemin ?? "";
      if (cle && im.type !== "logo" && images.has(cle)) e.push(`${ou} : image déjà utilisée (${cle}) : un objet différent par plan`);
      if (cle) images.add(cle);
      if (/urne/.test(cle) && !urneOk && !/vot|scrutin|r[ée]f[ée]rendum|[ée]lect/i.test(`${p.theme ?? ""} ${p.titre ?? ""} ${p.phrase ?? ""}`)) e.push(`${ou} : l'urne seulement pour un vote, un scrutin ou un référendum`);
    }
    const dur = estimeV5(p);
    switch (p.gabarit) {
      case "hook": {
        const ecran = `${p.texte ?? ""} ${p.bloc ?? ""}`.trim();
        if (!ecran) e.push(`${ou} : texte (et bloc) du hook`);
        if (ecran.split(/\s+/).filter((w) => w !== "→").length > 8) e.push(`${ou} : 8 mots au plus à l'écran (« ${ecran} »)`);
        if (voix.length > 70 || voix.split(/\s+/).length > 14) e.push(`${ou} : voix du hook trop longue (${voix.length} signes ; 70 au plus : le sujet est clair avant 1,5 s)`);
        if (ACCROCHE_PLATE.test(voix)) e.push(`${ou} : hook plat (« ${voix.slice(0, 30)}… ») : jamais « Dans cette vidéo », « Bonjour », une date ou une présentation`);
        if (!p.image) e.push(`${ou} : image obligatoire (portrait du sujet, son logo ou l'objet du thème) : l'image 1 est déjà pleine à 0,0 s`);
        if (/\d/.test(`${ecran} ${voix}`) && !p.source) e.push(`${ou} : un chiffre dans le hook = sa source à l'écran (« source »)`);
        const trois = voix.split(/\s+/).slice(0, 3);
        if (!trois.some((w, k) => /\d/.test(w) || (k > 0 && /^[A-ZÀ-Ý]/.test(w)) || (k === 0 && /^[A-ZÀ-Ý][a-zà-ÿ]+$/.test(w) && !/^(Le|La|Les|Un|Une|Des|Il|Elle|Ils|Elles|On|Pour|Avec|Dans|Et|Mais|Ce|Cette|Ces|Tu|Vous|Nous|Je|Si|Quand|Pourquoi|Comment|Qui|En|Au|Aux|Du|De|Avec|Sans)$/.test(w))))
          avis.push(`${ou} : pas de chiffre ni de nom dans les 3 premiers mots (« ${trois.join(" ")} ») : garde le hook le plus concret`);
        if (dur > 3.5) e.push(`${ou} : hook trop long (~${dur.toFixed(1)} s) : le premier fait arrive entre 1,5 et 3 s, au plan suivant`);
        break;
      }
      case "mesure": {
        if (!p.theme) e.push(`${ou} : theme (le mot géant)`);
        else if (String(p.theme).split("\n").some((l: string) => l.trim().length > 14) || String(p.theme).split("\n").length > 2) e.push(`${ou} : thème de 14 signes par ligne, 2 lignes au plus`);
        if (!p.titre || String(p.titre).length > 24) e.push(`${ou} : titre de 24 signes au plus (${String(p.titre ?? "").length})`);
        if (!p.phrase || String(p.phrase).length > 90) e.push(`${ou} : phrase de 90 signes au plus (${String(p.phrase ?? "").length})`);
        if (!p.source) e.push(`${ou} : source précise (« Programme · ch. 8 »)`);
        const cle = `${String(p.titre ?? "").toLowerCase()}|${String(p.phrase ?? "").toLowerCase()}`;
        if (vu.has(cle) || vu.has(String(p.titre ?? "").toLowerCase())) e.push(`${ou} : mesure déjà dite (une mesure, un seul plan)`);
        vu.add(cle); vu.add(String(p.titre ?? "").toLowerCase());
        if (dur > (p.image_relais ? 6 : 3.5)) e.push(`${ou} : ~${dur.toFixed(1)} s avec la même image (3 s au plus sans nouvelle image) : voix plus courte (≤ 55 signes), « image_relais », ou coupe en deux plans`);
        break;
      }
      case "chiffre":
        if (!p.chiffre || String(p.chiffre).length > 9) e.push(`${ou} : chiffre court (9 signes au plus, ex. « 500 000 », « +10 % »)`);
        if (!p.legende) e.push(`${ou} : legende (ce que compte le chiffre, qui, quand)`);
        if (!p.source) e.push(`${ou} : source du chiffre à l'écran`);
        if (dur > 3.5) e.push(`${ou} : ~${dur.toFixed(1)} s sur le même écran (3 s au plus) : voix plus courte`);
        break;
      case "avant_apres":
        if (!p.avant || !p.apres) e.push(`${ou} : avant et apres`);
        if (!p.source) e.push(`${ou} : source`);
        if (p.theme && String(p.theme).length > 14) e.push(`${ou} : thème de 14 signes au plus (une ligne)`);
        if (dur > 5) e.push(`${ou} : ~${dur.toFixed(1)} s : 5 s au plus`);
        break;
      case "comparaison": {
        const l: any[] = p.lignes ?? [];
        if (l.length < 2 || l.length > 3) e.push(`${ou} : 2 ou 3 lignes (une par candidat ou parti, même traitement pour chacun)`);
        if (l.some((x) => !x?.nom || !x?.phrase || !x?.image)) e.push(`${ou} : chaque ligne a nom, phrase et image (portrait ou logo)`);
        const max = l.length >= 3 ? 50 : 90;
        if (l.some((x) => String(x?.phrase ?? "").length > max)) e.push(`${ou} : phrases de ${max} signes au plus avec ${l.length} lignes`);
        if (new Set(l.map((x) => String(x?.phrase ?? "").length > 0 ? Math.round(String(x.phrase).length / 15) : 0)).size > 2) avis.push(`${ou} : longueurs de phrases très inégales (égalité de traitement)`);
        if (!p.source) e.push(`${ou} : source`);
        if (dur > 1.6 * l.length + 1.5) e.push(`${ou} : ~${dur.toFixed(1)} s pour ${l.length} lignes : voix plus courte`);
        break;
      }
      case "vote":
        if (typeof p.pour !== "number" || typeof p.contre !== "number" || !p.issue) e.push(`${ou} : pour, contre et issue (scrutin officiel)`);
        if ((p.groupes ?? []).length > 6) e.push(`${ou} : 6 groupes au plus`);
        if (!p.source) e.push(`${ou} : source (n° du scrutin)`);
        urneOk = true;
        break;
      case "frise": {
        const et: any[] = p.etapes ?? [];
        if (et.length < 2 || et.length > 4) e.push(`${ou} : 2 à 4 étapes { date, label }`);
        if (et.some((x) => String(x?.date ?? "").length > 8 || !x?.label || String(x.label).length > 40)) e.push(`${ou} : date de 8 signes au plus (« 12 déc. »), label de 40 au plus`);
        if (!p.source) e.push(`${ou} : source`);
        break;
      }
      case "fin":
        if (!/\?\s*$/.test(String(p.question ?? ""))) e.push(`${ou} : question fermée et neutre, terminée par « ? » (« Bonne idée ? »)`);
        if (p.options && (p.options.length < 2 || p.options.length > 3)) e.push(`${ou} : 2 ou 3 options (défaut : Oui / Non / Je ne sais pas)`);
        break;
    }
  });
  const total = plans.reduce((t, p) => t + (GABARITS_V5.includes(p?.gabarit) ? estimeV5(p) : 0), 0);
  const [mn, mx] = DUREES_V5[sp.format] ?? [15, 60];
  if (total > mx + 5) e.push(`trop long : ~${Math.round(total)} s (${sp.format} : ${mn} à ${mx} s)`);
  else if (total < mn - 3) avis.push(`court : ~${Math.round(total)} s (${sp.format} : ${mn} à ${mx} s)`);
  return { erreurs: e, avis };
}

async function deposerV5(fichier: string, tacheOrigine?: string) {
  const sp = JSON.parse(readFileSync(fichier, "utf8"));
  const { erreurs, avis } = verifierSpecV5(sp);
  if (avis.length) console.log(`À voir :\n- ${avis.join("\n- ")}`);
  if (erreurs.length) { console.log(`Script refusé :\n- ${erreurs.join("\n- ")}`); process.exitCode = 2; return; }
  if (!sp.heure && tacheOrigine) {
    const { data: o } = await supabase.from("qg_taches").select("parametres").eq("id", tacheOrigine).maybeSingle();
    const h = (o?.parametres as any)?.heure;
    if (h && Date.parse(h) > Date.now()) sp.heure = h;
  }
  const { data, error } = await supabase.from("qg_taches").insert({
    agent: OSCAR_V5, consigne: `Reel V5 : ${sp.sujet ?? sp.titre}`, donnee_par: "claude:redacteur",
    parametres: { type: "v5", spec: sp, origine: tacheOrigine ?? null, heure: sp.heure ?? null, test: !!sp.test, choix: sp.choix ?? null },
  }).select("id").single();
  if (error) throw new Error(`qg_taches : ${error.message}`);
  const { error: e2 } = await supabase.rpc("gh_declencher", { fichier: "instagram-oscar.yml", entrees: { mode: "v5" } });
  console.log(`Tâche Oscar V5 ${data.id} : ${e2 ? `lancement raté (${e2.message}), elle partira au prochain passage` : "rendu lancé sur GitHub (5 à 10 min), puis la vidéo arrive sur WhatsApp"}.`);
}

/** Une image V5 prête pour Remotion : la banque telle quelle, une URL téléchargée puis préparée (N&B, détourée, contour). */
async function preparerImageV5(im: any, dossier: string, nom: string, ref: string): Promise<any> {
  const r = resoudreImageV5(im);
  if (r.erreur) throw new Error(r.erreur);
  if (r.chemin) return { ...im, fichier: r.chemin };
  const brut = await telechargerImage(r.url!, dossier, `brut-${nom}`, ref);
  const sortie = join(dossier, `${nom}.png`);
  const py = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  execFileSync(py, [join(RACINE, "outils", "image.py"), "preparer", join(RACINE, "public", brut), sortie, "--type", im.type], { stdio: "inherit" });
  try { execFileSync(py, [join(RACINE, "outils", "image.py"), "verifier", sortie, "--type", im.type], { stdio: "inherit" }); }
  catch { throw new Error(`image refusée par les contrôles V5 (couleur, détourage, taille) : ${r.url}`); }
  return { ...im, fichier: `rendu/${ref}/${nom}.png` };
}

async function fabriquerV5(t: Tache) {
  const p = (t.parametres ?? {}) as Record<string, any>;
  const sp = p.spec;
  const { erreurs } = verifierSpecV5(sp);
  if (erreurs.length) throw new Error(`plans.json V5 invalide : ${erreurs.join(" ; ")}`);
  const ref = `reel-${t.id.slice(0, 8)}`;
  const dossier = join(RACINE, "public", "rendu", ref);
  rmSync(dossier, { recursive: true, force: true });
  mkdirSync(dossier, { recursive: true });
  const brutes = sp.plans as any[];
  // La voix : UNE prise, coupée plan par plan ; l'heure de chaque mot cale les sous-titres et les entrées.
  const voix = await direPlans(brutes.map((x) => String(x.voix ?? "")), brutes.map((x) => x.ton ?? TON_V5[x.gabarit] ?? ""));
  writeFileSync(join(dossier, "voix.mp3"), voix.mp3);
  const dits = voix.plans;
  const plans: any[] = [];
  const credits = new Set<string>();
  for (const [i, pl] of brutes.entries()) {
    const q = { ...pl };
    if (q.image) q.image = await preparerImageV5(q.image, dossier, `img-${i}`, ref);
    if (q.image_relais) q.image_relais = await preparerImageV5(q.image_relais, dossier, `img-${i}-b`, ref);
    if (Array.isArray(q.lignes)) q.lignes = await Promise.all(q.lignes.map(async (l: any, k: number) => (l.image ? { ...l, image: await preparerImageV5(l.image, dossier, `img-${i}-${k}`, ref) } : l)));
    if (Array.isArray(q.groupes)) q.groupes = q.groupes.map((g: any) => ({ ...g, logo: g.logo ?? resoudreImageV5({ type: "logo", sigle: g.sigle, chambre: q.chambre }).chemin ?? null }));
    for (const im of imagesDuPlan(pl)) if (im.credit) credits.add(String(im.credit));
    let dureeVoix = 0;
    const dit = dits[i];
    if (dit) {
      const avant = dits.slice(0, i).reverse().find(Boolean), apres = dits.slice(i + 1).find(Boolean);
      const de = avant ? Math.max((avant.fin + dit.debut) / 2, dit.debut - 0.08) : Math.max(0, dit.debut - 0.08);
      const a = apres ? Math.min((dit.fin + apres.debut) / 2, dit.fin + 0.08) : Math.min(voix.duree, dit.fin + 0.3);
      q.audio = `rendu/${ref}/voix.mp3`;
      q.audioDe = de; q.audioA = a;
      q.mots = dit.mots.map((m) => ({ ...m, debut: m.debut - de, fin: m.fin - de }));
      dureeVoix = a - de;
    }
    q.duree = q.gabarit === "rideau" ? 21 : Math.round(Math.max(MIN_V5[q.gabarit] ?? 2.5, dureeVoix + SILENCE_PLANS) * 30);
    plans.push(q);
  }
  const donnees = {
    couleur: sp.couleur ?? sp.palette, entete: sp.entete ?? "Présidentielle 2027", kicker: sp.kicker ?? sp.sujet, blocFin: sp.bloc_fin,
    plans, musique: Math.random() < 0.5 ? "musique/house_a_112.mp3" : "musique/afro_house_a_112.mp3", volumeMusique: 0.1, bruitages: true,
  };
  writeFileSync(join(dossier, "donnees.json"), JSON.stringify(donnees));
  const props = `public/rendu/${ref}/donnees.json`;
  remotion(["render", "src/index.ts", "ReelV5", `public/rendu/${ref}/reel.mp4`, `--props=${props}`, "--crf=20"]);
  const videoIg = join(dossier, "reel.mp4");
  let videoWa = videoIg;
  if (statSync(videoIg).size > 15.5e6) {
    remotion(["render", "src/index.ts", "ReelV5", `public/rendu/${ref}/reel-wa.mp4`, `--props=${props}`, "--crf=30"]);
    videoWa = join(dossier, "reel-wa.mp4");
  }
  // Couverture : le hook installé (1,3 s), qui est aussi la dernière image (boucle).
  remotion(["still", "src/index.ts", "ReelV5", `public/rendu/${ref}/couverture.jpg`, `--props=${props}`, "--frame=40", "--image-format=jpeg", "--jpeg-quality=92"]);
  // Contrôle (§ 4.1, étape 6) : images à 0,3 s, 1,5 s, 3 s, au milieu, à la fin − 2 s et à la fin, jointes à la demande.
  const total = plans.reduce((s, x) => s + x.duree, 0);
  const controles: string[] = [];
  for (const fr of [9, 45, 90, Math.round(total / 2), Math.max(0, total - 60), total - 1]) {
    remotion(["still", "src/index.ts", "ReelV5", `public/rendu/${ref}/controle-${fr}.jpg`, `--props=${props}`, `--frame=${fr}`, "--image-format=jpeg", "--jpeg-quality=80"]);
    controles.push(join(dossier, `controle-${fr}.jpg`));
  }
  const base = `reels/${jourIso()}/${ref}-${Date.now().toString(36)}`;
  for (const [f, nom, type] of [[videoIg, "reel.mp4", "video/mp4"], [videoWa, "reel-whatsapp.mp4", "video/mp4"], [join(dossier, "couverture.jpg"), "couverture.jpg", "image/jpeg"], ...controles.map((c, k) => [c, `controle-${k + 1}.jpg`, "image/jpeg"] as const)] as const) {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: type, upsert: true });
    if (error) throw new Error(`Stockage (${nom}) : ${error.message}`);
  }
  // Les crédits photo vont dans la légende (jamais de slide ni d'écran « crédits »).
  const legende = credits.size && ![...credits].every((c) => String(sp.legende).includes(c)) ? `${sp.legende}\n\nPhotos : ${[...credits].join(" ; ")}` : sp.legende;
  const duree = Math.round(total / 30);
  const quand = typeof p.heure === "string" && Date.parse(p.heure) > Date.now() + 10 * 60e3 ? new Date(p.heure) : new Date(Date.now() + 30 * 60e3);
  const hp = quand.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  const quandTexte = quand.toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const essai = !!p.test;
  const titre = sp.sujet ?? sp.titre;
  if (!essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { gabarit: "reel", kit: "v5", format: sp.format, theme: titre, couleur: donnees.couleur, hook_type: sp.hook_type, accroche: [brutes[0]?.texte, brutes[0]?.bloc].filter(Boolean).join(" "), prepare_le: new Date().toISOString(), heure: hp, par: "oscar-v5", choix: p.choix ?? null } });
  const d = await demander({
    agent: NOEMIE, equipe: "marketing", action: "publier_instagram", cle: `ig-reel-${t.id.slice(0, 8)}`,
    titre: `Reel ${hp} : ${essai ? "🧪 TEST — " : ""}${titre}`,
    resume: `${essai ? "TEST : RIEN n'est publié · " : ""}DA V5 · ${duree} s · ${plans.length} plans · hook ${sp.hook_type} · voix ${voix.caracteres} caractères ElevenLabs`,
    apercu: {
      format: "reel", video: pub(`${base}/reel-whatsapp.mp4`), video_ig: pub(`${base}/reel.mp4`), image: pub(`${base}/couverture.jpg`),
      images: controles.map((_, k) => pub(`${base}/controle-${k + 1}.jpg`)),
      legende, heure: quand.toISOString(), ref,
      sujet: { type: "reel", nom: titre, theme: sp.format, essai },
      creneau: { heure: hp, format: "reel", contenu: `Reel V5 (${sp.format ?? "sujet"})` }, parametres: { tache: t.id, origine: p.origine ?? null, choix: p.choix ?? null },
      texte: `LÉGENDE\n${legende}\n\nHOOKS ÉCRITS\n${(sp.hooks as any[]).map((h) => `${h.type === sp.hook_type ? "★" : "·"} ${h.type} : ${h.texte}`).join("\n")}\n\nSCRIPT\n${brutes.filter((x) => x.voix).map((x, i) => `${i + 1}. ${x.voix}`).join("\n")}\n\nSOURCES\n${(sp.sources as string[]).join("\n")}`,
      effet: essai
        ? "✅ = Instagram contrôle le reel, RIEN n'est publié (test)\n✏️ puis une consigne = Edgar et Oscar le refont\n❌ = reel abandonné"
        : `✅ = bon pour ${quandTexte} : 15 min avant, je te renvoie ici la vidéo et la légende à poster sur Instagram, et il part en brouillon sur TikTok\n✏️ puis une consigne = Edgar et Oscar le refont\n❌ = reel abandonné, rien n'est publié`,
    },
    risque: "faible", expire_dans_heures: essai ? 48 : Math.max(6, (quand.getTime() - Date.now()) / 3600e3 + 12),
  });
  await noter({ agent: OSCAR, equipe: "marketing", genre: "succes", demande: d?.id, lien: pub(`${base}/reel-whatsapp.mp4`), message: `Reel V5 prêt : ${titre} (${duree} s, ${voix.caracteres} caractères ElevenLabs).` });
  return { demande: d?.id, resultat: `Reel V5 « ${titre} » (${duree} s), prévu ${quandTexte} : il attend ta validation sur WhatsApp.` };
}

/** Les tâches v4 encore en file (13/12 : le mode par défaut du workflow est passé en v5, qui les reprend aussi). */
async function traiterV4() {
  for (const t of await tachesAFaire([OSCAR_V4])) {
    try {
      const r = await fabriquerV4(t);
      await tacheFinie(t, true, r.resultat, "marketing", r.demande);
      const origine = (t.parametres as any)?.origine;
      if (origine) await supabase.from("qg_taches").update({ resultat: `Reel rendu par Oscar v4 : ${r.resultat}` }).eq("id", origine).in("statut", ["en_cours", "a_faire"]);
    } catch (e) {
      // Extraits pas encore téléchargés par le PC : la tâche attend (le PC relance le rendu quand ils sont prêts).
      if (e instanceof ExtraitsEnAttente) { await supabase.from("qg_taches").update({ statut: "a_faire", resultat: (e as Error).message }).eq("id", t.id); continue; }
      await tacheFinie(t, false, (e as Error).message, "marketing");
      await informer({ agent: OSCAR, texte: `⚠️ Le reel « ${(t.parametres as any)?.spec?.titre ?? t.consigne} » n'a pas pu être monté : ${(e as Error).message.slice(0, 300)}` });
    }
  }
}

async function main() {
  const arg = process.argv.slice(2);
  if (arg[0] === "--verifier-v5") {
    const { erreurs, avis } = verifierSpecV5(JSON.parse(readFileSync(arg[1], "utf8")));
    if (avis.length) console.log(`À voir :\n- ${avis.join("\n- ")}`);
    console.log(erreurs.length ? `BLOQUANT :\n- ${erreurs.join("\n- ")}` : "plans.json V5 bon.");
    process.exitCode = erreurs.length ? 2 : 0;
    return;
  }
  if (arg[0] === "--deposer-v5") { const i = arg.indexOf("--tache"); return deposerV5(arg[1], i > 0 ? arg[i + 1] : undefined); }
  if (arg[0] === "--v5") {
    for (const t of await tachesAFaire([OSCAR_V5])) {
      try {
        const r = await fabriquerV5(t);
        await tacheFinie(t, true, r.resultat, "marketing", r.demande);
        const origine = (t.parametres as any)?.origine;
        if (origine) await supabase.from("qg_taches").update({ resultat: `Reel rendu par Oscar V5 : ${r.resultat}` }).eq("id", origine).in("statut", ["en_cours", "a_faire"]);
      } catch (e) {
        await tacheFinie(t, false, (e as Error).message, "marketing");
        await informer({ agent: OSCAR, texte: `⚠️ Le reel V5 « ${(t.parametres as any)?.spec?.sujet ?? t.consigne} » n'a pas pu être monté : ${(e as Error).message.slice(0, 300)}` });
      }
    }
    await traiterV4();
    await passage(OSCAR, "ok");
    return;
  }
  if (arg[0] === "--a-faire") {
    // Un montage interrompu (04/12 : session coupée après le rendu) : « en cours » depuis plus de 3 h → repris.
    await supabase.from("qg_taches").update({ statut: "a_faire", resultat: "montage interrompu, repris au passage suivant" })
      .eq("agent", OSCAR).eq("statut", "en_cours").lt("maj_le", new Date(Date.now() - 3 * 3600e3).toISOString());
    const { count } = await supabase.from("qg_taches").select("id", { count: "exact", head: true }).eq("agent", OSCAR).eq("statut", "a_faire");
    console.log(`${count ?? 0} reel(s) à faire`);
    process.exitCode = count ? 0 : 3;
    return;
  }
  if (arg[0] === "--sujet") return sujetPourClaude(arg[1] ?? "C:/Users/hippo/Desktop/motion-lpcs");
  if (arg[0] === "--deposer") return deposer(arg[1], arg[2], arg[3], arg[4], arg[5]);
  if (arg[0] === "--verifier-v4") { const e = verifierSpecV4(JSON.parse(readFileSync(arg[1], "utf8"))); console.log(e.length ? `- ${e.join("\n- ")}` : "Script v4 bon."); process.exitCode = e.length ? 2 : 0; return; }
  if (arg[0] === "--deposer-v4") {
    // 13/12/2026 : la DA V5 remplace la v4 (consignes d'Hippolyte). Les tâches v4 déjà en file sont encore rendues.
    if (!process.env.OSCAR_V4_FORCE) { console.log("Refusé : depuis le 13/12/2026 les reels suivent la DA V5. Écris un plans.json (oscar/SPEC-REEL-V5.md) et dépose-le avec --deposer-v5."); process.exitCode = 2; return; }
    const i = arg.indexOf("--tache"); return deposerV4(arg[1], i > 0 ? arg[i + 1] : undefined);
  }
  if (arg[0] === "--extraits-pc") return extraitsPC();
  if (arg[0] === "--v4") {
    await traiterV4();
    await passage(OSCAR, "ok");
    return;
  }
  if (arg[0] !== "--gabarit") { console.log("Usage : --v5 | --deposer-v5 <plans.json> [--tache <id>] | --verifier-v5 <plans.json> | --v4 | --deposer-v4 <script.json> [--tache <id>] | --verifier-v4 <script.json> | --a-faire | --sujet <motion-lpcs> | --deposer <tâche> <ig.mp4> <wa.mp4> <couverture.jpg> <meta.json> | --gabarit (ancien rendu automatique, refusé le 04/12)"); return; }
  for (const t of await tachesAFaire([OSCAR])) {
    try {
      const r = await fabriquer(t);
      if ("attendre" in r) {
        // L'IA gratuite était saturée : la tâche repart au prochain passage (6 essais au plus).
        const essais = Number((t.parametres as any)?.essais ?? 0) + 1;
        if (essais >= 6) await tacheFinie(t, false, r.attendre!, "marketing");
        else await supabase.from("qg_taches").update({ statut: "a_faire", parametres: { ...(t.parametres ?? {}), essais }, resultat: r.attendre }).eq("id", t.id);
        continue;
      }
      await tacheFinie(t, true, r.resultat!, "marketing", r.demande);
    } catch (e) {
      await tacheFinie(t, false, (e as Error).message, "marketing");
    }
  }
  await passage(OSCAR, "ok");
}

main().then(() => process.exit(process.exitCode ?? 0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 400);
  console.log(`::error::${m}`);
  await passage(OSCAR, "panne", m).catch(() => null);
  process.exit(1);
});
