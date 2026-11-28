import "dotenv/config";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { supabase } from "../../config/supabase.js";
import { redigerActu, redigerProgramme, type ActuBasile, type Consignes } from "../../lib/basile.js";
import { carrouselActuV4, PALETTES_ACTU, paletteRubrique, patternPour, type Illustration, type NomPaletteActu, type Pattern } from "../../lib/visuels/actu.js";
import { publierCarrousel, publierStory, verifierPublication } from "../../lib/instagram.js";
import { historique, jugerIdees, postsDuCandidat, resumePost, themeCite, type PostPasse } from "../../lib/instagram-historique.js";
import { aExecuter, aRevoir, demander, echec, encoreValidee, executee, noter, passage } from "../../lib/qg.js";
import { affiche, nomObjet, PALETTES, plancheCouleurs, type NomPalette } from "../../lib/visuels/charte.js";
import { couleursPubliees, palettesActuProposees, palettesProposees } from "../../lib/visuels/couleurs.js";
import { capturesSite, DOSSIER_ASSETS, rendrePages, rendreProgramme } from "../../lib/visuels/rendu.js";

/**
 * La chaîne Instagram de bout en bout (26/11/2026) — remplace la validation dans Notion.
 *
 *   --preparer (8 h 10, heure de Paris) : pour chaque carrousel du jour dans la stratégie ACTIVE,
 *     Noémie choisit le sujet (programme d'un candidat pour la série, sinon la meilleure idée de
 *     Lucie : ce qui paraît sur le site + l'actu politique), Basile écrit, Rose met en page (palette
 *     suivante de la rotation), puis Hippolyte reçoit le post sur WhatsApp avec ses sources.
 *     Avant de choisir, Noémie relit tout ce qui est déjà paru sur le compte, posts faits à la main
 *     compris (instagram-historique.ts) : pas deux fois le même candidat en 21 jours, pas un thème déjà
 *     cité, pas une actu déjà expliquée sans fait nouveau ; une « suite » est permise, Basile est prévenu.
 *   --publier (toutes les 15 min) : ✏️ → Basile et Rose refont le post avec la consigne (gardée comme
 *     leçon) et le renvoient ; ✅ → publication à l'heure du créneau (ou tout de suite si l'heure est
 *     passée), avec la story pour les programmes.
 *   COULEURS (27/11, consigne d'Hippolyte) : chaque post est rendu dans 4 couleurs PAS ENCORE
 *     publiées sur le compte (couleurs.ts lit aussi les posts faits à la main) ; WhatsApp montre la
 *     planche numérotée : ✅ = couleur 1, ✏️ « 2 » / « 3 » / « 4 » = cette couleur (vaut validation),
 *     ✏️ + texte = refaire.
 *   ACTU (28/11, demande d'Hippolyte) : Basile écrit, puis Rose lui demande sur WhatsApp l'ILLUSTRATION
 *     dont elle a besoin (« la façade du Sénat »…) ; il l'envoie directement (image seule, fonction qg).
 *     L'image est préparée (fond retiré si besoin, couleurs gardées : scripts/visuels/illustration.py),
 *     posée en bas à droite, mise en page A/B/C selon le type (actu.ts), en 4 couleurs, puis le post
 *     part en validation. ✅ sur la demande d'image = faire avec un objet de la bibliothèque.
 *   --essai [--type=programme|actu] : prépare en local, sans rien envoyer ni publier.
 *   --test : TOUTE l'équipe en conditions réelles, tout de suite : un programme + une actu envoyés sur
 *     WhatsApp (« 🧪 TEST ») ; ✅ → Instagram reçoit et contrôle les images (carrousel + story prêts)
 *     mais RIEN n'est publié ; ✏️ → refait comme un vrai post. N'entre pas dans la rotation.
 *
 * Rien ne part sans ✅ (qg.ts). Coût : Gemini gratuit (DeepSeek en secours, budget « reseaux »).
 */
const NOEMIE = "tache:back:publications-reseaux.yml";
const AGENT = "tache:back:instagram-production.yml";
const ACTION = "publier_instagram";
const ESSAI = process.argv.includes("--essai");
const TEST = process.argv.includes("--test");
const TYPE_FORCE = process.argv.find(a => a.startsWith("--type="))?.split("=")[1];
const EXCLUS = new Set(["controverse", "suivi", "debat"]);
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
// Sur GitHub : le Chromium de Playwright ; sur le PC d'Hippolyte : son Chrome.
const NAV = process.env.CI ? {} : { channel: "chrome" };

const paris = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
const jourIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
/** « 12:30 » aujourd'hui (heure de Paris) en ISO UTC. */
function aujourdhuiA(heure: string) {
  const d = new Date();
  const decalage = Math.round((paris(d).getTime() - new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime()) / 3600e3);
  return new Date(`${jourIso()}T${heure}:00+0${decalage}:00`).toISOString();
}

type Creneau = { format: string; heure: string; contenu: string };
/** `deja` : les anciens posts du compte sur le même sujet ; `controle` : le verdict de Noémie, montré à Hippolyte. */
type SujetActu = { type: "actu"; cle: string; texte?: ActuBasile; illustration?: Illustration; pattern?: Pattern };
type Sujet = ({ type: "programme"; slug: string; nom: string; themes: string[] } | SujetActu) & { deja?: string[]; controle?: string; essai?: boolean };
const ATTENTE_CANDIDAT_JOURS = 21;

/** Les carrousels du jour selon la stratégie active (et la montée en charge de décembre). */
async function creneauxDuJour(): Promise<Creneau[]> {
  const { data: s } = await supabase.from("instagram_strategie").select("version, calendrier, regles").eq("statut", "active").maybeSingle();
  if (!s) return [];
  const jour = JOURS[paris().getDay()];
  let liste = ((s.calendrier as any)?.[jour] ?? []) as Creneau[];
  // « Décembre : 3 carrousels (lundi, mercredi, samedi) + 1 reel (vendredi) » : jusqu'au 31/12, seuls ces jours.
  const montee = String((s.regles as any)?.montee_en_charge ?? "");
  const jours = /\(([^)]*)\)/.exec(montee)?.[1]?.toLowerCase();
  if (jours && jourIso() < "2027-01-01" && !jours.includes(jour)) liste = liste.filter(c => c.format !== "carrousel");
  return liste;
}

/** La série « programme » : le candidat le moins récemment traité qui a un portrait validé, ses 4 grands thèmes pas encore faits. */
async function choisirProgramme(passe: PostPasse[]): Promise<Sujet | null> {
  const { data: fichiers } = await B.list("portraits", { limit: 1000 });
  const avecPortrait = new Set((fichiers ?? []).filter(f => f.name.endsWith(".png")).map(f => f.name.replace(/\.png$/, "")));
  const { data: gens } = await supabase.from("presidential_candidates").select("id, slug, full_name").eq("status", "declared");
  const { data: faits } = await supabase.from("instagram_fiches").select("fiche, cree_le").eq("fiche->>gabarit", "programme").order("cree_le", { ascending: false }).limit(60);
  const dernier = new Map<string, string>();
  const themesFaits = new Map<string, Set<string>>();
  for (const f of faits ?? []) {
    const fi = f.fiche as any;
    if (!dernier.has(fi.slug)) dernier.set(fi.slug, f.cree_le);
    for (const t of fi.themes ?? []) (themesFaits.get(fi.slug) ?? themesFaits.set(fi.slug, new Set()).get(fi.slug))!.add(t);
  }
  // Dernier passage = le plus récent entre la chaîne (fiches) et le compte (posts faits à la main compris).
  const candidats = (gens ?? []).filter((g: any) => avecPortrait.has(g.slug)).map((g: any) => {
    const posts = postsDuCandidat(passe, g.slug, g.full_name);
    const quand = Math.max(Date.parse(dernier.get(g.slug) ?? "") || 0, ...posts.map(p => Date.parse(p.date) || 0));
    return { g, posts, quand };
  }).sort((a, b) => a.quand - b.quand);
  for (const { g, posts, quand } of candidats as any[]) {
    if (quand && Date.now() - quand < ATTENTE_CANDIDAT_JOURS * 86400_000) {
      console.log(`${g.full_name} : déjà traité le ${new Date(quand).toISOString().slice(0, 10)}, pas avant ${ATTENTE_CANDIDAT_JOURS} jours.`);
      continue;
    }
    const { data: props } = await supabase.from("candidate_proposals").select("theme").eq("candidate_id", g.id).limit(1000);
    const compte = new Map<string, number>();
    for (const p of props ?? []) compte.set(p.theme, (compte.get(p.theme) ?? 0) + 1);
    const deja = themesFaits.get(g.slug) ?? new Set();
    const themes = [...compte.entries()].filter(([t, n]) => n >= 3 && t.length < 60 && !deja.has(t) && !themeCite(t, posts)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t]) => t);
    if (themes.length >= 2) {
      const controle = posts.length
        ? `Déjà paru sur ${g.full_name} : ${posts.slice(0, 2).map(p => resumePost(p, 0).replace(/ :\s*$/, "")).join(", ")} ; thèmes retenus non encore traités.`
        : `${g.full_name} jamais traité sur le compte (${passe.filter(p => p.publie).length} posts relus).`;
      return { type: "programme", slug: g.slug, nom: g.full_name, themes, deja: posts.slice(0, 3).map(p => resumePost(p)), controle };
    }
  }
  return null;
}

/** La meilleure idée récente de Lucie (site + actu), pas encore utilisée ; « chiffre » privilégie les chiffres officiels. */
async function choisirActu(indice: string, passe: PostPasse[]): Promise<Sujet | null> {
  const depuis = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  const { data } = await supabase.from("veille_posts").select("cle, importance, titre, faits").eq("statut", "pret").gte("jour", depuis)
    .not("faits", "is", null).order("importance", { ascending: false }).order("detecte_le", { ascending: false }).limit(80);
  const { data: utilisees } = await supabase.from("instagram_fiches").select("fiche").gte("cree_le", new Date(Date.now() - 14 * 86400_000).toISOString());
  const deja = new Set((utilisees ?? []).map((f: any) => f.fiche?.idee).filter(Boolean));
  const ok = (data ?? []).filter((i: any) => !EXCLUS.has(i.cle.split(":")[0]) && !deja.has(i.cle) && i.importance >= 4);
  // « chiffre » : les chiffres officiels d'abord. Puis Noémie écarte ce qui est déjà paru sur le compte.
  const ordre = /chiffre/i.test(indice) ? [...ok.filter((i: any) => i.cle.startsWith("indicateur:")), ...ok.filter((i: any) => !i.cle.startsWith("indicateur:"))] : ok;
  const tete = ordre.slice(0, 8);
  const verdicts = await jugerIdees(tete, passe);
  for (const v of verdicts) {
    if (v.verdict === "doublon") { console.log(`Écartée (doublon${v.proche ? ` du ${v.proche.date.slice(0, 10)}` : ""}) : ${tete.find((i: any) => i.cle === v.cle)?.titre} — ${v.raison}`); continue; }
    const controle = v.verdict === "suite" && v.proche
      ? `Suite du post du ${resumePost(v.proche, 0).replace(/ :\s*$/, "")} : ${v.raison}`
      : `Sujet pas encore traité (vérifié contre ${passe.filter(p => p.publie).length} posts du compte).`;
    return { type: "actu", cle: v.cle, deja: v.proche && v.verdict === "suite" ? [resumePost(v.proche)] : undefined, controle };
  }
  return null;
}

/** Les posts préparés mais pas encore publiés : le 2e créneau du jour ne reprend pas le sujet du 1er. */
async function enAttente(): Promise<PostPasse[]> {
  const { data } = await supabase.from("qg_demandes").select("id, apercu, cree_le").eq("action", ACTION)
    .in("statut", ["a_valider", "validee", "a_modifier"]).gte("cree_le", new Date(Date.now() - 3 * 86400_000).toISOString());
  return (data ?? []).filter((d: any) => !d.apercu?.sujet?.essai).map((d: any) => ({ id: `qg:${d.id}`, date: d.apercu?.heure ?? d.cree_le, format: "carrousel", texte: d.apercu?.legende ?? "", lien: null, slug: d.apercu?.sujet?.slug ?? null, publie: false }));
}

async function lecons(): Promise<string[]> {
  const { data } = await supabase.from("instagram_lecons").select("lecon").eq("source", "consigne").eq("active", true).order("cree_le", { ascending: false }).limit(15);
  return (data ?? []).map((l: any) => l.lecon);
}

/** Bibliothèque d'objets : les images envoyées sur WhatsApp (storage objets/) remplacent celles du dépôt. */
async function synchroniserObjets() {
  const { data } = await B.list("objets", { limit: 1000 });
  const dossier = join(fileURLToPath(DOSSIER_ASSETS), "objets");
  mkdirSync(dossier, { recursive: true });
  for (const f of data ?? []) {
    if (!f.name.endsWith(".png")) continue;
    const r = await fetch(pub(`objets/${f.name}`));
    if (r.ok) writeFileSync(join(dossier, f.name), Buffer.from(await r.arrayBuffer()));
  }
}

type Variante = { couleur: string; libelle: string; slides: string[]; story: string | null };
type Rendu = { variantes: Variante[]; planche: string | null; legende: string; aVerifier: string[]; sources: string[]; fiche: Record<string, unknown> };

/**
 * Basile écrit UNE fois, Rose met en page dans chaque couleur proposée ; une planche numérotée des
 * couvertures sert au choix. Les JPEG sont rangés dans le stockage (URL publiques pour Instagram).
 */
async function fabriquer(sujet: Sujet, couleurs: string[], ref: string, k: Consignes): Promise<Rendu> {
  const sortie = join(tmpdir(), `ig-${ref.slice(4)}-${Date.now()}`);
  const locales: Variante[] = [];
  let legende = "", aVerifier: string[] = [], sources: string[] = [], fiche: Record<string, unknown>;
  if (sujet.type === "programme") {
    const p = await redigerProgramme(sujet.slug, sujet.themes, 8, k);
    if (p.themes.length < 2) throw new Error(`Basile n'a pas assez de matière pour ${sujet.nom}`);
    const credit = await fetch(pub(`portraits/${sujet.slug}.json`)).then(r => (r.ok ? r.json() : {})).then((j: any) => j.texte ?? undefined).catch(() => undefined);
    const captures = await capturesSite(`https://lapolitiquecestsimple.fr/presidentielles-2027/?candidat=${sujet.slug}`, join(sortie, "captures"), ["Programme", "Parcours"], NAV).catch(() => []);
    for (const couleur of couleurs as NomPalette[]) {
      const slides = await rendreProgramme({
        candidat: sujet.nom, slug: sujet.slug, palette: couleur, portrait: pub(`portraits/${sujet.slug}.png`), creditPhoto: credit,
        themes: p.themes, captures: captures.map(f => pathToFileURL(f).href), dossier: DOSSIER_ASSETS,
      }, join(sortie, couleur, "slides"), NAV);
      const [story] = await rendrePages([affiche({ nom: sujet.nom, liaison: "pour", theme: "2027 ?", contexte: "Son programme en " + p.themes.length + " thèmes · nouveau post",
        portrait: pub(`portraits/${sujet.slug}.png`), objet: `${DOSSIER_ASSETS}/objets/democratie.png`, creditPhoto: credit, palette: couleur, format: "story" })], join(sortie, couleur, "story"), { ...NAV, tolerer: true });
      locales.push({ couleur, libelle: PALETTES[couleur].libelle, slides, story });
    }
    legende = [p.legende, p.hashtags.join(" ")].filter(Boolean).join("\n\n");
    aVerifier = p.a_verifier;
    sources = p.themes.map((t, i) => `slide ${i + 2} (${t.titre}) : ${t.source}`);
    fiche = { gabarit: "programme", type: "programme", slug: sujet.slug, themes: sujet.themes, palette: couleurs[0], couleurs, slides: locales[0]?.slides.length, accroche: `Programme ${sujet.nom}` };
  } else {
    const { data: idee } = await supabase.from("veille_posts").select("cle, titre, faits, source, url, lien_site, jour, importance").eq("cle", sujet.cle).single();
    // Le texte déjà écrit (avant la demande d'image) est repris, sauf consigne d'Hippolyte à appliquer.
    const a = sujet.texte && !k.maintenant ? sujet.texte : await redigerActu({ titre: idee.titre, faits: idee.faits, source: idee.source, url: idee.url, date: idee.jour }, k);
    if (!a.slides.length) throw new Error(`Basile n'a rien pu écrire sur « ${idee.titre} »`);
    const pattern = sujet.pattern ?? patternPour(idee.cle, idee.titre, a.slides as any);
    const rubrique = String((a.slides[0]?.blocs.find((b: any) => b.genre === "etiquette") as any)?.texte ?? "Actualité");
    const captures = idee.lien_site ? await capturesSite(idee.lien_site, join(sortie, "captures"), [], NAV).catch(() => []) : [];
    for (const couleur of couleurs as NomPaletteActu[]) {
      const slides = await rendrePages(carrouselActuV4({ slides: a.slides as any, pattern, palette: couleur, rubrique, illustration: sujet.illustration ?? null, captures: captures.map(f => pathToFileURL(f).href) }), join(sortie, couleur, "slides"), { ...NAV, tolerer: true });
      locales.push({ couleur, libelle: PALETTES_ACTU[couleur].libelle, slides, story: null });
    }
    legende = [a.legende, a.hashtags.join(" ")].filter(Boolean).join("\n\n");
    aVerifier = a.a_verifier;
    sources = [`toutes les slides : ${a.slides[0]?.source}${idee.url ? ` (${idee.url})` : ""}`];
    fiche = { gabarit: "actu", type: idee.cle.split(":")[0], idee: idee.cle, importance: idee.importance, pattern, palette_actu: couleurs[0], couleurs, slides: locales[0]?.slides.length, accroche: idee.titre, source: idee.source };
  }
  const plancheLocale = locales.length > 1
    ? (await rendrePages([plancheCouleurs(locales.map(v => ({ image: pathToFileURL(v.slides[0]).href, libelle: v.libelle })))], join(sortie, "planche"), { ...NAV, tolerer: true }))[0]
    : null;
  if (ESSAI) {
    console.log(`[essai] ${locales.length} couleurs (${couleurs.join(", ")}), ${locales[0]?.slides.length} slides, dans ${sortie}`);
    return { variantes: locales, planche: plancheLocale, legende, aVerifier, sources, fiche };
  }
  const dossier = `ig/${jourIso()}/${ref.slice(4)}-${Date.now().toString(36)}`;
  const envoyer = async (f: string, nom: string) => {
    const { error } = await B.upload(`${dossier}/${nom}`, readFileSync(f), { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`Stockage : ${error.message}`);
    return pub(`${dossier}/${nom}`);
  };
  const variantes: Variante[] = [];
  for (const [n, v] of locales.entries()) {
    const slides: string[] = [];
    for (const [i, f] of v.slides.entries()) slides.push(await envoyer(f, `${n + 1}-${v.couleur}/${String(i + 1).padStart(2, "0")}.jpg`));
    variantes.push({ couleur: v.couleur, libelle: v.libelle, slides, story: v.story ? await envoyer(v.story, `${n + 1}-${v.couleur}/story.jpg`) : null });
  }
  return { variantes, planche: plancheLocale ? await envoyer(plancheLocale, "couleurs.jpg") : null, legende, aVerifier, sources, fiche };
}

async function deposer(sujet: Sujet, c: Creneau, heureIso: string, version = 1, k: Consignes = {}) {
  // 4 couleurs pas encore publiées sur le compte (posts faits à la main compris).
  const usages = await couleursPubliees(NAV).catch(e => { console.log(`::notice::couleurs publiées illisibles : ${(e as Error).message}`); return []; });
  let couleurs: string[];
  if (sujet.type === "programme") couleurs = palettesProposees(usages);
  else {
    const { data: i } = await supabase.from("veille_posts").select("titre, faits").eq("cle", sujet.cle).single();
    couleurs = palettesActuProposees(usages, paletteRubrique(sujet.cle, i?.titre ?? "", i?.faits ?? ""));
  }
  const ref = `ref:${createHash("md5").update(`${jourIso()}|${c.heure}|${JSON.stringify(sujet)}`).digest("hex").slice(0, 16)}`;
  const r = await fabriquer(sujet, couleurs, ref, { lecons: await lecons(), dejaPublie: sujet.deja, ...k });
  if (ESSAI) return;
  if (!sujet.essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { ...r.fiche, prepare_le: new Date().toISOString(), heure: c.heure, version } });
  const titre = `${sujet.essai ? "🧪 TEST — " : ""}${sujet.type === "programme" ? `Programme de ${sujet.nom}` : String(r.fiche.accroche ?? "Actu")}`;
  const v1 = r.variantes[0];
  const choix = r.variantes.map((v, i) => `${i + 1}. ${v.libelle}`).join(" · ");
  await demander({
    agent: NOEMIE, equipe: "marketing", action: ACTION, cle: `${sujet.essai ? "ig-test-" : "ig-"}${jourIso()}-${c.heure}${sujet.essai ? `-${sujet.type}` : ""}${version > 1 ? `-v${version}` : ""}`,
    titre: `Post Instagram ${c.heure} : ${titre}${version > 1 ? ` (v${version})` : ""}`,
    resume: `${sujet.essai ? "TEST : RIEN n'est publié · " : ""}Couleurs : ${choix} — ✅ = 1, ✏️ « 2 », « 3 » ou « 4 » = cette couleur · ${v1.slides.length} slides${v1.story ? " + story" : ""} · ${sujet.essai ? "test" : `publication à ${c.heure}`}${r.aVerifier.length ? ` · ⚠️ À vérifier : ${r.aVerifier.slice(0, 3).join(" ; ")}` : " · rien à vérifier"}${sujet.controle ? ` · 🔁 ${sujet.controle}` : ""}`,
    apercu: {
      image: r.planche ?? v1.slides[0], images: [...(r.planche ? [r.planche] : []), ...v1.slides], story: v1.story,
      planche: r.planche, variantes: r.variantes, couleur: 1,
      texte: `COULEURS : ${choix}\n✅ = couleur 1 · ✏️ « 2 », « 3 » ou « 4 » = cette couleur · ✏️ + texte = refaire\n\n${r.legende}\n\nSOURCES\n${r.sources.join("\n")}${r.aVerifier.length ? `\n\nÀ VÉRIFIER\n${r.aVerifier.join("\n")}` : ""}${sujet.controle ? `\n\nDÉJÀ PUBLIÉ ?\n${sujet.controle}` : ""}`,
      legende: r.legende, heure: heureIso, ref, sujet, creneau: c, version, etape: "post",
    },
    risque: r.aVerifier.length ? "normal" : "faible",
    expire_dans_heures: Math.max(6, (Date.parse(heureIso) - Date.now()) / 3600e3 + 12),
  });
  console.log(`Déposé : ${titre} (${c.heure}, couleurs ${couleurs.join(", ")}, ${v1.slides.length} slides).`);
}

/**
 * Actu : Basile écrit, puis Rose demande à Hippolyte l'illustration dont elle a besoin. Il l'envoie
 * directement sur WhatsApp (la fonction qg la rattache à cette demande) ; ✅ = objet de la bibliothèque.
 */
async function demanderImage(sujet: SujetActu & Sujet, c: Creneau, heurePost: string, version = 1, k: Consignes = {}) {
  const { data: idee } = await supabase.from("veille_posts").select("cle, titre, faits, source, url, jour").eq("cle", sujet.cle).single();
  const a = sujet.texte && !k.maintenant ? sujet.texte : await redigerActu({ titre: idee.titre, faits: idee.faits, source: idee.source, url: idee.url, date: idee.jour }, { lecons: await lecons(), dejaPublie: sujet.deja, ...k });
  if (!a.slides.length) throw new Error(`Basile n'a rien pu écrire sur « ${idee.titre} »`);
  const s2: SujetActu & Sujet = { ...sujet, texte: a, pattern: patternPour(idee.cle, idee.titre, a.slides as any), illustration: undefined };
  const quoi = a.illustration || `un bâtiment, un lieu ou un objet en lien avec « ${idee.titre.slice(0, 80)} »`;
  const couv = (a.slides[0]?.blocs ?? []).map((b: any) => [b.texte, ...(b.lignes ?? []), b.valeur].filter(Boolean).join(" ")).join(" · ");
  if (ESSAI) { console.log(`[essai] Rose demanderait : ${quoi} (mise en page ${s2.pattern})\nCouverture : ${couv}`); return; }
  await demander({
    agent: NOEMIE, equipe: "marketing", action: ACTION,
    cle: `${sujet.essai ? "ig-test-" : "ig-"}${jourIso()}-${c.heure}${sujet.essai ? "-actu" : ""}-image${version > 1 ? `-v${version}` : ""}`,
    titre: `🖼️ Rose a besoin d'une image : ${quoi}`.slice(0, 180),
    resume: `${sujet.essai ? "TEST · " : ""}Post de ${c.heure} « ${idee.titre.slice(0, 110)} ». Envoie-moi l'image ici, directement (en bas à droite du post). ✅ = je prends un objet de ma bibliothèque · ❌ = pas de post.`,
    apercu: {
      etape: "image", illustration: quoi, sujet: s2, creneau: c, version, heure: new Date().toISOString(), heure_post: heurePost,
      texte: `IMAGE DEMANDÉE : ${quoi}\n\nEnvoie-la directement ici (une image suffit, je retire le fond si besoin ; tes couleurs sont gardées).\n\nCOUVERTURE DU POST : ${couv}\n\nMise en page : ${({ A: "rubrique", B: "chiffre", C: "papier déchiré" } as Record<string, string>)[s2.pattern!]}`,
    },
    risque: "faible",
    expire_dans_heures: Math.max(12, (Date.parse(heurePost) - Date.now()) / 3600e3 + 12),
  });
  console.log(`Image demandée à Hippolyte pour ${c.heure} : ${quoi}`);
}

const SCRIPT_ILLUSTRATION = fileURLToPath(new URL("../../../scripts/visuels/illustration.py", import.meta.url));

/** L'image d'Hippolyte : fond retiré si besoin (Python + IS-Net), rangée dans le stockage. */
async function preparerIllustration(url: string): Promise<Illustration> {
  const dossier = join(tmpdir(), `illu-${Date.now()}`);
  mkdirSync(dossier, { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`image illisible (${r.status})`);
  const type = (r.headers.get("content-type") || "image/jpeg").split(";")[0];
  const entree = join(dossier, `entree.${type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg"}`);
  writeFileSync(entree, Buffer.from(await r.arrayBuffer()));
  let fichier = entree, contentType = type, ratio = 1.3;
  try {
    const py = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
    const modele = process.env.ISNET_MODELE || join(homedir(), "modeles", "isnet-general-use.onnx");
    const sortie = join(dossier, "illustration.png");
    const out = execFileSync(py, [SCRIPT_ILLUSTRATION, "--modele", modele, entree, sortie], { encoding: "utf8", timeout: 300_000 });
    ratio = JSON.parse(out.trim().split("\n").pop()!).ratio;
    fichier = sortie; contentType = "image/png";
  } catch (e) {
    console.log(`::warning::Image gardée telle quelle (fond non retiré) : ${String((e as Error).message).slice(0, 200)}`);
  }
  const chemin = `illustrations/${jourIso()}/${randomUUID()}.${contentType === "image/png" ? "png" : "jpg"}`;
  const { error } = await B.upload(chemin, readFileSync(fichier), { contentType, upsert: true });
  if (error) throw new Error(`Stockage : ${error.message}`);
  return { src: pub(chemin), ratio };
}

/** L'heure de publication d'un post issu d'une demande (créneau, ou dans 15 min s'il est passé). */
const heureDuPost = (a: any) => { const h = a.heure_post ?? a.heure; return Date.parse(h) > Date.now() ? h : new Date(Date.now() + 15 * 60e3).toISOString(); };

/** La couleur retenue (1 par défaut) : ses slides et sa story. */
const retenue = (a: any) => {
  const v = a?.variantes?.[(Number(a.couleur) || 1) - 1];
  return v ? { images: v.slides as string[], story: (v.story ?? null) as string | null, couleur: v.couleur as string } : { images: a.images as string[], story: (a.story ?? null) as string | null, couleur: null };
};
const CHOIX_COULEUR = /^\s*(?:couleur\s*|n°\s*)?([1-4])\s*\.?\s*$/i;

async function preparer() {
  if (!ESSAI) await synchroniserObjets().catch(e => console.log(`::notice::objets : ${(e as Error).message}`));
  const creneaux = await creneauxDuJour();
  if (!creneaux.length && !TYPE_FORCE) { console.log("Aucun créneau aujourd'hui (repos ou montée en charge)."); return; }
  const liste = TYPE_FORCE ? [{ format: "carrousel", heure: "12:30", contenu: TYPE_FORCE === "programme" ? "Programme d'un candidat" : "Actu décryptée" }] : creneaux;
  for (const c of liste) {
    if (c.format === "reel") {
      if (!ESSAI) await noter({ agent: NOEMIE, equipe: "marketing", genre: "attention", message: `Reel prévu à ${c.heure} (« ${c.contenu} ») : à faire à la main, Oscar n'est pas encore là.` });
      continue;
    }
    if (c.format !== "carrousel") continue;
    const deja = !ESSAI && (await supabase.from("qg_demandes").select("id").in("cle", [`ig-${jourIso()}-${c.heure}`, `ig-${jourIso()}-${c.heure}-image`]).limit(1).maybeSingle()).data;
    if (deja) { console.log(`Déjà préparé : ${c.heure}.`); continue; }
    // Tout ce qui est paru (ou prévu) sur le compte, relu à chaque créneau.
    const passe = [...(await historique()), ...(ESSAI ? [] : await enAttente())];
    const sujet = /programme|candidat/i.test(c.contenu) ? (await choisirProgramme(passe)) ?? (await choisirActu(c.contenu, passe)) : (await choisirActu(c.contenu, passe)) ?? (await choisirProgramme(passe));
    if (!sujet) { console.log(`::warning::Aucun sujet pour ${c.heure}.`); continue; }
    console.log(`Sujet ${c.heure} : ${sujet.type === "programme" ? sujet.nom : sujet.cle} — ${sujet.controle ?? ""}`);
    try {
      if (sujet.type === "actu") await demanderImage(sujet as SujetActu & Sujet, c, aujourdhuiA(c.heure));
      else await deposer(sujet, c, aujourdhuiA(c.heure));
    } catch (e) {
      console.log(`::warning::${c.heure} : ${(e as Error).message}`);
      if (!ESSAI) await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", message: `Post de ${c.heure} non préparé : ${(e as Error).message}` });
    }
  }
}

/** --test : un programme et une actu, tout de suite, avec le vrai choix de Noémie (anti-doublon compris). */
async function preparerTest() {
  await synchroniserObjets().catch(e => console.log(`::notice::objets : ${(e as Error).message}`));
  const p = paris();
  const heure = `${String(p.getHours()).padStart(2, "0")}:${String(p.getMinutes()).padStart(2, "0")}`;
  for (const type of ["programme", "actu"] as const) {
    const passe = [...(await historique()), ...(await enAttente())];
    const sujet = type === "programme" ? await choisirProgramme(passe) : await choisirActu("Actu décryptée", passe);
    if (!sujet) {
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "attention", message: `Test : aucun sujet « ${type} » disponible.` });
      continue;
    }
    sujet.essai = true;
    console.log(`Test ${type} : ${sujet.type === "programme" ? sujet.nom : sujet.cle} — ${sujet.controle ?? ""}`);
    try {
      const c = { format: "carrousel", heure, contenu: type === "programme" ? "Programme d'un candidat (test)" : "Actu décryptée (test)" };
      if (sujet.type === "actu") await demanderImage(sujet as SujetActu & Sujet, c, new Date().toISOString());
      else await deposer(sujet, c, new Date().toISOString());
    } catch (e) {
      console.log(`::warning::test ${type} : ${(e as Error).message}`);
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", message: `Test ${type} non préparé : ${(e as Error).message}` });
    }
  }
}

async function publier() {
  // ✏️ : Basile et Rose refont le post avec la consigne, qui devient une leçon durable.
  for (const d of (await aRevoir(NOEMIE)).filter(x => x.action === ACTION)) {
    const a = d.apercu as any;
    const consigne = (d.commentaire ?? "").trim();
    if (!consigne || !a?.sujet) continue;
    const image = /📎\s*(\S+)/.exec(consigne)?.[1];
    const texteSeul = consigne.replace(/📎\s*\S+/g, "").trim();
    // L'illustration demandée par Rose est arrivée : elle prépare l'image et fait le post.
    if (a.etape === "image") {
      if (!image) continue;
      await supabase.from("qg_demandes").update({ statut: "executee", execute_le: new Date().toISOString(), resultat: { image } }).eq("id", d.id);
      try {
        const illustration = await preparerIllustration(image);
        await deposer({ ...a.sujet, illustration }, a.creneau, heureDuPost(a), a.version ?? 1, texteSeul ? { maintenant: texteSeul } : {});
      } catch (e) {
        await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", demande: d.id, message: `Le post avec ton image n'a pas pu être fait : ${(e as Error).message}` });
      }
      continue;
    }
    // « 2 », « 3 », « 4 » : le choix d'une couleur, qui vaut validation (pas une consigne à refaire).
    const n = Number(CHOIX_COULEUR.exec(consigne)?.[1]);
    if (n && a.variantes?.[n - 1]) {
      const v = a.variantes[n - 1];
      await supabase.from("qg_demandes").update({ statut: "validee", apercu: { ...a, couleur: n, images: v.slides, story: v.story ?? null } }).eq("id", d.id);
      const { data: f } = await supabase.from("instagram_fiches").select("fiche").eq("ref", a.ref).maybeSingle();
      if (f) await supabase.from("instagram_fiches").update({ fiche: { ...(f.fiche as any), [a.sujet.type === "programme" ? "palette" : "palette_actu"]: v.couleur } }).eq("ref", a.ref);
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "succes", demande: d.id, message: `Couleur ${n} (${v.libelle}) retenue${a.sujet.essai ? " (test)" : ` : publication à ${new Date(a.heure).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}`}.` });
      continue;
    }
    if (texteSeul) await supabase.from("instagram_lecons").insert({ source: "consigne", lecon: texteSeul, preuve: { demande: d.id } });
    await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true } }).eq("id", d.id);
    try {
      if (a.sujet.type === "actu" && image) {
        // Une nouvelle image jointe à ✏️ : même texte (sauf consigne), nouvelle illustration.
        await deposer({ ...a.sujet, illustration: await preparerIllustration(image) }, a.creneau, heureDuPost(a), (a.version ?? 1) + 1, texteSeul ? { maintenant: texteSeul } : {});
      } else if (a.sujet.type === "actu" && /\b(image|photo|illustration|visuel|dessin|b[aâ]timent)\b/i.test(texteSeul)) {
        // « Change l'image » sans image jointe : Rose redemande une illustration, avec la consigne.
        await demanderImage({ ...a.sujet, illustration: undefined }, a.creneau, heureDuPost(a), (a.version ?? 1) + 1);
      } else await deposer(a.sujet, a.creneau, heureDuPost(a), (a.version ?? 1) + 1, { maintenant: consigne });
    } catch (e) {
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", demande: d.id, message: `Le post n'a pas pu être refait : ${(e as Error).message}` });
    }
  }
  // ✅ : publication à l'heure prévue.
  for (const d of await aExecuter(NOEMIE, ACTION)) {
    const a = d.apercu as any;
    // ✅ sur une demande d'image : Rose fait avec un objet de sa bibliothèque.
    if (a.etape === "image") {
      await executee(d, { bibliotheque: true });
      try {
        const nom = nomObjet(`${a.illustration ?? ""} ${a.sujet?.texte?.slides?.[0]?.blocs?.map((b: any) => b.texte ?? (b.lignes ?? []).join(" ")).join(" ") ?? ""}`);
        await deposer({ ...a.sujet, illustration: { src: `${DOSSIER_ASSETS}/objets/${nom}.png`, ratio: 1.15 } }, a.creneau, heureDuPost(a), a.version ?? 1);
      } catch (e) {
        await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", demande: d.id, message: `Le post n'a pas pu être fait : ${(e as Error).message}` });
      }
      continue;
    }
    if (Date.parse(a.heure) > Date.now()) continue;
    if (!(await encoreValidee(d.id))) continue;
    const choisie = retenue(a);
    if (a.sujet?.essai) {
      // Test : Instagram fait tout le travail (téléchargement, contrôle des images) sauf la publication.
      try {
        const v = await verifierPublication(choisie.images, a.legende ?? "", choisie.story);
        await executee(d, { test: true, ...v });
        await noter({ agent: NOEMIE, equipe: "marketing", genre: "succes", demande: d.id, message: `Test réussi : Instagram a accepté les ${v.images} images${v.story ? " et la story" : ""}, prêtes à partir. Rien n'a été publié.` });
        console.log(`Test validé par Instagram : ${d.titre} (rien publié).`);
      } catch (e) {
        await echec(d, `Test : ${(e as Error).message}`);
      }
      continue;
    }
    try {
      const { id, permalink } = await publierCarrousel(choisie.images, a.legende ?? "");
      let story: string | null = null;
      if (choisie.story) story = await publierStory(choisie.story).then(s => s.permalink).catch(e => { console.log(`::notice::story : ${(e as Error).message}`); return null; });
      const { data: f } = await supabase.from("instagram_fiches").select("fiche").eq("ref", a.ref).maybeSingle();
      // La couleur publiée est notée : Rose ne la reproposera qu'après toutes les autres.
      const couleur = choisie.couleur ? { [a.sujet?.type === "programme" ? "palette" : "palette_actu"]: choisie.couleur } : {};
      await supabase.from("instagram_posts").upsert({ media_id: id, format: "carrousel", publie_le: new Date().toISOString(), permalink, ref: a.ref, fiche: { ...(f?.fiche ?? {}), ...couleur, via: "qg" } });
      await executee(d, { lien: permalink, story });
      console.log(`Publié : ${d.titre} → ${permalink}`);
    } catch (e) {
      await echec(d, (e as Error).message);
    }
  }
}

async function main() {
  // Pour GitHub : faut-il installer le navigateur (refaire un post après ✏️) ?
  if (process.argv.includes("--besoin")) {
    const revoir = (await aRevoir(NOEMIE)).filter(x => x.action === ACTION && (x.commentaire ?? "").trim() && !CHOIX_COULEUR.test(x.commentaire ?? ""));
    const images = revoir.filter(x => /📎/.test(x.commentaire ?? "") && (x.apercu as any)?.sujet?.type === "actu").length;
    const biblio = (await aExecuter(NOEMIE, ACTION)).filter(x => (x.apercu as any)?.etape === "image").length;
    const n = revoir.length + biblio;
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `refaire=${n}\nimages=${images}\n`, { flag: "a" });
    console.log(`${n} post(s) à faire ou refaire, dont ${images} avec une image à préparer.`);
    return;
  }
  if (TEST) await preparerTest();
  if (process.argv.includes("--preparer") || ESSAI) await preparer();
  if (process.argv.includes("--publier")) await publier();
  if (!ESSAI) await passage(AGENT, "ok").catch(() => null);
}

main().then(() => process.exit(0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 400);
  console.log(`::error::${m}`);
  if (!ESSAI) await passage(AGENT, "panne", m).catch(() => null);
  process.exit(1);
});
