import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { supabase } from "../../config/supabase.js";
import { ecrire } from "../../lib/basile.js";
import { dire } from "../../lib/elevenlabs.js";
import { demander, noter, passage, tacheFinie, tachesAFaire, type Tache } from "../../lib/qg.js";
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

async function main() {
  const arg = process.argv.slice(2);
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
  if (arg[0] !== "--gabarit") { console.log("Usage : --a-faire | --sujet <motion-lpcs> | --deposer <tâche> <ig.mp4> <wa.mp4> <couverture.jpg> <meta.json> | --gabarit (ancien rendu automatique, refusé le 04/12)"); return; }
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
