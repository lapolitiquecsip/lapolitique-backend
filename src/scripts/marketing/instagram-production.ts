import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { supabase } from "../../config/supabase.js";
import { redigerActuAtelier, redigerProgramme, type ActuAtelier, type Consignes } from "../../lib/basile.js";
import { igGet, publierCarrousel, publierReel, publierStory, verifierPublication, verifierReel } from "../../lib/instagram.js";
import { historique, jugerIdees, postsDuCandidat, resumePost, themeCite, type PostPasse } from "../../lib/instagram-historique.js";
import { leconsVeilleValidees } from "../../lib/iris-analyse.js";
import { dernierRapport, inspirationForme, porteur, type RapportIris } from "../../lib/iris-rapport.js";
import { aExecuter, aRevoir, demander, echec, encoreValidee, executee, informer, noter, passage, tacheFinie, tachesAFaire } from "../../lib/qg.js";
import { publierTikTok } from "../../lib/tiktok.js";
import { couleursAtelier, rendreActuAjuste, rendreActuAtelier, rendreProgrammeAjuste, rendreProgrammeAtelier, type CouleurAtelier } from "../../lib/visuels/atelier.js";
import { plancheCouleurs } from "../../lib/visuels/charte.js";
import { couleursPubliees, proposerCouleurs, type Rvb } from "../../lib/visuels/couleurs.js";
import { capturesSite, rendrePages } from "../../lib/visuels/rendu.js";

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
 *   DESSIN (02/12) : Rose dessine TOUT avec l'« Atelier des templates LPCS » d'Hippolyte (atelier.ts) :
 *     programmes = carrousel « Programme » + story ; actus = modèle « Post explicatif » (Basile écrit
 *     directement dans sa structure), images prises UNIQUEMENT dans la bibliothèque de l'atelier (décision
 *     du 30/11 : plus aucune demande d'image sur WhatsApp). Un texte trop long pour l'atelier est
 *     raccourci par Basile (sans toucher aux faits) puis redessiné.
 *   COULEURS (27/11, consigne d'Hippolyte) : chaque post est rendu dans 4 palettes PROFONDES de l'atelier
 *     pas encore publiées sur le compte (couleurs.ts lit aussi les posts faits à la main) ; WhatsApp
 *     montre la planche numérotée : ✅ = couleur 1, ✏️ « 2 » / « 3 » / « 4 » = cette couleur (vaut
 *     validation), ✏️ + texte = refaire.
 *   VEILLE D'IRIS (02/12, étape 2) : Noémie lit le rapport du matin d'Iris (iris-rapport.ts). Une idée de
 *     Lucie qui est aussi un sujet porteur ailleurs (posts au-dessus de leur normale sur 2 comptes au
 *     moins) passe devant les idées de même importance ; Basile reçoit les accroches qui ont le mieux
 *     marché comme inspiration de FORME, jamais comme source. La veille ne propose jamais un sujet seule,
 *     et ne touche pas à la rotation des candidats (égalité de traitement, pas de prime au bruit médiatique).
 *   --essai [--type=programme|actu] : prépare en local, sans rien envoyer ni publier.
 *   --test : TOUTE l'équipe en conditions réelles, tout de suite : un programme + une actu envoyés sur
 *     WhatsApp (« 🧪 TEST ») ; ✅ → Instagram reçoit et contrôle les images (carrousel + story prêts)
 *     mais RIEN n'est publié ; ✏️ → refait comme un vrai post. N'entre pas dans la rotation.
 *
 * Rien ne part sans ✅ (qg.ts). Coût : Gemini gratuit (DeepSeek en secours, budget « reseaux »).
 */
const NOEMIE = "tache:back:publications-reseaux.yml";
const AGENT = "tache:back:instagram-production.yml";
const OSCAR = "tache:back:instagram-oscar.yml";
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
type SujetActu = { type: "actu"; cle: string; texte?: ActuAtelier };
type Sujet = ({ type: "programme"; slug: string; nom: string; themes: string[] } | SujetActu) & { deja?: string[]; controle?: string; essai?: boolean; file?: boolean };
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
    const s = await sujetProgramme(g, posts, themesFaits.get(g.slug) ?? new Set(), passe);
    if (s) return s;
  }
  return null;
}

/** Les 4 grands thèmes d'un candidat pas encore traités (`indice` : ceux qui le contiennent passent devant). */
async function sujetProgramme(g: { id: string; slug: string; full_name: string }, posts: PostPasse[], deja: Set<string>, passe: PostPasse[], indice = ""): Promise<Sujet | null> {
  const { data: props } = await supabase.from("candidate_proposals").select("theme").eq("candidate_id", g.id).limit(1000);
  const compte = new Map<string, number>();
  for (const p of props ?? []) compte.set(p.theme, (compte.get(p.theme) ?? 0) + 1);
  const plat = (x: string) => x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const mots = plat(indice).split(/\W+/).filter(m => m.length > 3);
  const vise = (t: string) => mots.some(m => plat(t).includes(m)) ? 1 : 0;
  const themes = [...compte.entries()].filter(([t, n]) => n >= 3 && t.length < 60 && !deja.has(t) && !themeCite(t, posts))
    .sort((a, b) => vise(b[0]) - vise(a[0]) || b[1] - a[1]).slice(0, 4).map(([t]) => t);
  if (themes.length < 2) return null;
  const controle = posts.length
    ? `Déjà paru sur ${g.full_name} : ${posts.slice(0, 2).map(p => resumePost(p, 0).replace(/ :\s*$/, "")).join(", ")} ; thèmes retenus non encore traités.`
    : `${g.full_name} jamais traité sur le compte (${passe.filter(p => p.publie).length} posts relus).`;
  return { type: "programme", slug: g.slug, nom: g.full_name, themes, deja: posts.slice(0, 3).map(p => resumePost(p)), controle };
}

/** Le programme d'UN candidat demandé par le co-CEO (portrait validé obligatoire ; pas de règle des 21 jours, signalée). */
async function programmeDe(slug: string, passe: PostPasse[], indice = ""): Promise<Sujet> {
  const { data: g } = await supabase.from("presidential_candidates").select("id, slug, full_name").eq("slug", slug).maybeSingle();
  if (!g) throw new Error(`candidat « ${slug} » introuvable`);
  const { data: fichiers } = await B.list("portraits", { limit: 1000, search: `${slug}.png` });
  if (!(fichiers ?? []).some(f => f.name === `${slug}.png`)) throw new Error(`${g.full_name} n'a pas encore de portrait validé (valide d'abord la demande de portrait sur WhatsApp)`);
  const { data: faits } = await supabase.from("instagram_fiches").select("fiche").eq("fiche->>gabarit", "programme").eq("fiche->>slug", slug).limit(20);
  const deja = new Set<string>(((faits ?? []) as any[]).flatMap(f => f.fiche?.themes ?? []));
  const posts = postsDuCandidat(passe, g.slug, g.full_name);
  const s = await sujetProgramme(g, posts, deja, passe, indice);
  if (!s) {
    // Cause précise (le co-CEO la lit et la répète) : programme pas découpé en thèmes, ou thèmes déjà faits.
    const { data: props } = await supabase.from("candidate_proposals").select("theme").eq("candidate_id", g.id).limit(1000);
    const compte = new Map<string, number>();
    for (const p of props ?? []) compte.set(p.theme, (compte.get(p.theme) ?? 0) + 1);
    const gros = [...compte.entries()].filter(([, n]) => n >= 3);
    throw new Error(gros.length < 2
      ? `le programme de ${g.full_name} sur le site n'a que ${gros.length} grand thème (${gros.map(([t, n]) => `« ${t} », ${n} propositions`).join(", ") || "aucun"}) : il en faut 2 pour un carrousel. Cause de données, pas un manque de sujet : réessayer ne servira à rien tant que son programme n'est pas découpé en thèmes sur le site.`
      : `tous les thèmes du programme de ${g.full_name} sont déjà traités sur le compte (${gros.map(([t]) => t).join(", ")}).`);
  }
  const recent = posts.find(p => Date.now() - (Date.parse(p.date) || 0) < ATTENTE_CANDIDAT_JOURS * 86400_000);
  if (recent) s.controle = `⚠️ Déjà un post sur ${g.full_name} il y a moins de ${ATTENTE_CANDIDAT_JOURS} jours (${recent.date.slice(0, 10)}), fait à ta demande. ${s.controle ?? ""}`;
  return s;
}

/** La meilleure idée récente de Lucie (site + actu), pas encore utilisée ; « chiffre » privilégie les chiffres officiels. */
async function choisirActu(indice: string, passe: PostPasse[], iris: RapportIris | null = null): Promise<Sujet | null> {
  const depuis = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  const { data } = await supabase.from("veille_posts").select("cle, importance, titre, faits").eq("statut", "pret").gte("jour", depuis)
    .not("faits", "is", null).order("importance", { ascending: false }).order("detecte_le", { ascending: false }).limit(80);
  const { data: utilisees } = await supabase.from("instagram_fiches").select("fiche").gte("cree_le", new Date(Date.now() - 14 * 86400_000).toISOString());
  const deja = new Set((utilisees ?? []).map((f: any) => f.fiche?.idee).filter(Boolean));
  // Sujet porteur ailleurs (rapport d'Iris) : une demi-marche d'importance, rien de plus — une idée
  // d'importance 5 reste devant une idée d'importance 4 porteuse ; l'ordre par date tient à importance égale.
  const brut = (data ?? []).filter((i: any) => !EXCLUS.has(i.cle.split(":")[0]) && !deja.has(i.cle) && i.importance >= 4);
  const porte = new Map(brut.map((i: any) => [i.cle, porteur({ titre: i.titre, faits: i.faits, cle: i.cle }, iris)]));
  const ok = brut.map((i: any, n: number) => ({ i, n, rang: i.importance + (porte.get(i.cle) ? 0.5 : 0) })).sort((a, b) => b.rang - a.rang || a.n - b.n).map(x => x.i);
  // « chiffre » : les chiffres officiels d'abord. Puis Noémie écarte ce qui est déjà paru sur le compte.
  const ordre = /chiffre/i.test(indice) ? [...ok.filter((i: any) => i.cle.startsWith("indicateur:")), ...ok.filter((i: any) => !i.cle.startsWith("indicateur:"))] : ok;
  const tete = ordre.slice(0, 8);
  const verdicts = await jugerIdees(tete, passe);
  for (const v of verdicts) {
    if (v.verdict === "doublon") { console.log(`Écartée (doublon${v.proche ? ` du ${v.proche.date.slice(0, 10)}` : ""}) : ${tete.find((i: any) => i.cle === v.cle)?.titre} — ${v.raison}`); continue; }
    const p = porte.get(v.cle);
    const controle = (v.verdict === "suite" && v.proche
      ? `Suite du post du ${resumePost(v.proche, 0).replace(/ :\s*$/, "")} : ${v.raison}`
      : `Sujet pas encore traité (vérifié contre ${passe.filter(p => p.publie).length} posts du compte).`)
      + (p ? ` 🔥 Porteur ailleurs : ${p.comptes.slice(0, 4).join(", ")} (${p.termes.slice(0, 2).join(", ")} ; S max ${String(p.s_max).replace(".", ",")}).` : "");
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

/** `couleur` : identifiant de la palette de l'atelier ; `rvb` : couleur de son fond (gardée à la publication). */
type Variante = { couleur: string; libelle: string; rvb?: Rvb; slides: string[]; story: string | null };
type Rendu = { variantes: Variante[]; planche: string | null; legende: string; aVerifier: string[]; sources: string[]; fiche: Record<string, unknown> };

/**
 * Basile écrit UNE fois, Rose dessine dans l'atelier dans chaque couleur proposée (textes ajustés sur la
 * première, puis redessinés tels quels) ; une planche numérotée des couvertures sert au choix. Les JPEG
 * sont rangés dans le stockage (URL publiques pour Instagram).
 */
async function fabriquer(sujet: Sujet, couleurs: CouleurAtelier[], ref: string, k: Consignes): Promise<Rendu> {
  const sortie = join(tmpdir(), `ig-${ref.slice(4)}-${Date.now()}`);
  const locales: Variante[] = [];
  const variante = (c: CouleurAtelier, slides: string[], story: string | null): Variante => ({ couleur: c.id, libelle: c.nom, rvb: c.rvb, slides, story });
  let legende = "", aVerifier: string[] = [], sources: string[] = [], fiche: Record<string, unknown>;
  if (sujet.type === "programme") {
    const p = await redigerProgramme(sujet.slug, sujet.themes, 8, k);
    if (p.themes.length < 2) throw new Error(`Basile n'a pas assez de matière pour ${sujet.nom}`);
    const captures = await capturesSite(`https://lapolitiquecestsimple.fr/presidentielles-2027/?candidat=${sujet.slug}`, join(sortie, "captures"), ["Programme", "Parcours"], NAV).catch(() => [] as string[]);
    const capture = (n: number) => captures.find(f => f.endsWith(`capture-${n}.jpg`)) ?? null;
    const [prenom, ...reste] = sujet.nom.split(" ");
    const donnees = { prenom, nom: reste.join(" ") || prenom, portrait: pub(`portraits/${sujet.slug}.png`), captures: { fiche: capture(1), programme: capture(2), parcours: capture(3) } };
    const premier = await rendreProgrammeAjuste({ ...donnees, themes: p.themes, palette: Number(couleurs[0].id) }, join(sortie, couleurs[0].id), NAV);
    locales.push(variante(couleurs[0], premier.slides, premier.story));
    for (const c of couleurs.slice(1)) {
      const r = await rendreProgrammeAtelier({ ...donnees, themes: premier.themes, palette: Number(c.id) }, join(sortie, c.id), NAV);
      locales.push(variante(c, r.slides, r.story));
    }
    legende = [p.legende, p.hashtags.join(" ")].filter(Boolean).join("\n\n");
    aVerifier = [...p.a_verifier, ...premier.aVerifier];
    sources = premier.themes.map(t => `${t.titre} : ${t.source}`);
    fiche = { gabarit: "programme", atelier: true, type: "programme", slug: sujet.slug, themes: sujet.themes, palette_atelier: couleurs[0].id, couleur: couleurs[0].rvb, couleurs: couleurs.map(c => c.id), objets: premier.objets, slides: premier.slides.length, accroche: `Programme ${sujet.nom}` };
  } else {
    const { data: idee } = await supabase.from("veille_posts").select("cle, titre, faits, source, url, jour, importance").eq("cle", sujet.cle).single();
    const a = sujet.texte && !k.maintenant ? sujet.texte : await redigerActuAtelier({ titre: idee.titre, faits: idee.faits, source: idee.source, url: idee.url, date: idee.jour }, k);
    const premier = await rendreActuAjuste(a, couleurs[0].id, join(sortie, couleurs[0].id), { ...NAV, sourceUrl: idee.url });
    if (premier.erreur || !premier.slides.length) throw new Error(`Rose n'a pas pu dessiner « ${idee.titre} » dans l'atelier : ${premier.erreur ?? "aucune slide"}`);
    locales.push(variante(couleurs[0], premier.slides, null));
    for (const c of couleurs.slice(1)) {
      const r = await rendreActuAtelier(premier.texte, c.id, join(sortie, c.id), { ...NAV, sourceUrl: idee.url });
      if (!r.erreur && r.slides.length) locales.push(variante(c, r.slides, null));
    }
    legende = [premier.texte.legende, premier.texte.hashtags.join(" ")].filter(Boolean).join("\n\n");
    aVerifier = premier.texte.a_verifier;
    sources = [`toutes les slides : ${premier.texte.slides[0]?.source}${idee.url ? ` (${idee.url})` : ""}`];
    fiche = { gabarit: "actu", atelier: true, type: idee.cle.split(":")[0], idee: idee.cle, importance: idee.importance, palette_atelier: couleurs[0].id, couleur: couleurs[0].rvb, couleurs: locales.map(v => v.couleur), objets: premier.objets, slides: premier.slides.length, accroche: idee.titre, source: idee.source };
  }
  const plancheLocale = locales.length > 1
    ? (await rendrePages([plancheCouleurs(locales.map(v => ({ image: pathToFileURL(v.slides[0]).href, libelle: v.libelle })))], join(sortie, "planche"), { ...NAV, tolerer: true }))[0]
    : null;
  if (ESSAI) {
    console.log(`[essai] ${locales.length} couleurs (${locales.map(v => v.libelle).join(", ")}), ${locales[0]?.slides.length} slides, dans ${sortie}`);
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
    variantes.push({ ...v, slides, story: v.story ? await envoyer(v.story, `${n + 1}-${v.couleur}/story.jpg`) : null });
  }
  return { variantes, planche: plancheLocale ? await envoyer(plancheLocale, "couleurs.jpg") : null, legende, aVerifier, sources, fiche };
}

async function deposer(sujet: Sujet, c: Creneau, heureIso: string, version = 1, k: Consignes = {}, cleForcee?: string) {
  if (!ESSAI && !(await ancienAtelierActif())) throw new Error("Carrousels sur WhatsApp arrêtés (Hippolyte, 27/12/2026) : il les fait avec ChatGPT, à partir du mail d'idées de 21 h.");
  // 4 palettes profondes de l'atelier pas encore publiées sur le compte (posts faits à la main compris).
  const usages = await couleursPubliees(NAV).catch(e => { console.log(`::notice::couleurs publiées illisibles : ${(e as Error).message}`); return []; });
  const palettes = await couleursAtelier(NAV);
  const gamme = sujet.type === "programme" ? palettes.programme : palettes.post;
  const couleurs = proposerCouleurs(gamme.map(x => ({ nom: x.id, couleur: x.rvb })), usages, 4).map(id => gamme.find(x => x.id === id)!);
  const ref = `ref:${createHash("md5").update(`${jourIso()}|${c.heure}|${JSON.stringify(sujet)}`).digest("hex").slice(0, 16)}`;
  const inspiration = [
    ...inspirationForme(await dernierRapport({ maxHeures: 7 * 24 }).catch(() => null)),
    ...(await leconsVeilleValidees().catch(() => [] as string[])).map(l => `Leçon de veille validée par Hippolyte (à tester) : ${l.replace(/^Veille : /, "")}`),
  ];
  const r = await fabriquer(sujet, couleurs, ref, { lecons: await lecons(), dejaPublie: sujet.deja, inspiration, ...k });
  if (ESSAI) return;
  if (!sujet.essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { ...r.fiche, prepare_le: new Date().toISOString(), heure: c.heure, version } });
  const titre = `${sujet.essai ? "🧪 TEST — " : ""}${sujet.type === "programme" ? `Programme de ${sujet.nom}` : String(r.fiche.accroche ?? "Actu")}`;
  const v1 = r.variantes[0];
  const choix = r.variantes.map((v, i) => `${i + 1}. ${v.libelle}`).join(" · ");
  const dem = await demander({
    agent: NOEMIE, equipe: "marketing", action: ACTION, cle: cleForcee ?? `${sujet.essai ? "ig-test-" : "ig-"}${jourIso()}-${c.heure}${sujet.essai ? `-${sujet.type}` : ""}${version > 1 ? `-v${version}` : ""}`,
    titre: `${sujet.file ? "Idée ★★★★★" : `Post Instagram ${c.heure}`} : ${titre}${version > 1 ? ` (v${version})` : ""}`,
    resume: `${sujet.essai ? "TEST : RIEN n'est publié · " : ""}Couleurs : ${choix} · ${v1.slides.length} slides${v1.story ? " + story" : ""} · ${sujet.essai ? "test" : sujet.file ? "publication au prochain créneau libre (13 h ou 18 h)" : `publication à ${c.heure}`}${r.aVerifier.length ? ` · ⚠️ À vérifier : ${r.aVerifier.slice(0, 3).join(" ; ")}` : " · rien à vérifier"}${sujet.controle ? ` · 🔁 ${sujet.controle}` : ""}`,
    apercu: {
      image: r.planche ?? v1.slides[0], images: [...(r.planche ? [r.planche] : []), ...v1.slides], story: v1.story,
      planche: r.planche, variantes: r.variantes, couleur: 1,
      // Les boutons sont expliqués par le QG (fonction qg, effets()) : pas ici, sinon en double.
      texte: `COULEURS : ${choix}\n\nLÉGENDE\n${r.legende}\n\nSOURCES\n${r.sources.join("\n")}${r.aVerifier.length ? `\n\nÀ VÉRIFIER\n${r.aVerifier.join("\n")}` : ""}${sujet.controle ? `\n\nDÉJÀ PUBLIÉ ?\n${sujet.controle}` : ""}`,
      legende: r.legende, heure: heureIso, ref, sujet, creneau: c, version, etape: "post",
      ...(sujet.file ? { effet: `✅ = publié au prochain créneau libre (13 h ou 18 h, ${MAX_PAR_JOUR} posts par jour au plus), en couleur 1\n✏️ puis « 2 », « 3 » ou « 4 » = cette couleur ; ✏️ puis un texte = post refait\n❌ = idée abandonnée` } : {}),
    },
    risque: r.aVerifier.length ? "normal" : "faible",
    // Un test reste valable 48 h (03/12 : expiré au bout de 12 h, avant même d'avoir été vu).
    expire_dans_heures: sujet.file ? 72 : Math.max(sujet.essai ? 48 : 6, (Date.parse(heureIso) - Date.now()) / 3600e3 + 12),
  });
  console.log(`Déposé : ${titre} (${c.heure}, couleurs ${couleurs.map(x => x.nom).join(", ")}, ${v1.slides.length} slides).`);
  return dem;
}

/**
 * --taches (03/12/2026) : les posts que le co-CEO a confiés à Noémie (table qg_taches, voir lib/qg.ts).
 * parametres : { type: "programme" | "actu", slug?, cle? (idée de Lucie), indice? (thème ou sujet en clair),
 * heure? (ISO), consigne? (pour Basile), test? }. Sans slug ni clé, Noémie choisit comme d'habitude.
 * Le post part ensuite en validation sur WhatsApp, comme tous les autres : la tâche s'arrête là.
 */
async function faireTaches() {
  const ancien = await ancienAtelierActif();
  for (const t of await tachesAFaire([NOEMIE, AGENT, `${AGENT}#basile`])) {
    const p = (t.parametres ?? {}) as Record<string, any>;
    // Ancien atelier coupé (09/12) : le post est confié à Rose, qui le fait au plugin carrousel v2.
    if (!ancien) {
      await supabase.from("qg_taches").insert({ agent: "claude:rose", consigne: `Carrousel (plugin carrousel-lpcs v2, jamais l'ancien atelier) : ${t.consigne}`, parametres: { ...p, transmis_par: t.id }, donnee_par: t.donnee_par ?? "co-ceo" });
      await tacheFinie(t, true, "Transmis à Rose : l'ancien atelier est coupé depuis le 09/12 (plugin carrousel v2).", "marketing");
      continue;
    }
    try {
      const passe = [...(await historique()), ...(await enAttente())];
      const type = p.type === "programme" || p.slug ? "programme" : "actu";
      let sujet: Sujet | null;
      if (type === "programme") sujet = p.slug ? await programmeDe(String(p.slug), passe, String(p.indice ?? "")) : await choisirProgramme(passe);
      else if (p.cle) {
        const { data: idee } = await supabase.from("veille_posts").select("cle, titre").eq("cle", String(p.cle)).maybeSingle();
        if (!idee) throw new Error(`idée « ${p.cle} » introuvable dans la veille de Lucie`);
        sujet = { type: "actu", cle: idee.cle, controle: `Sujet demandé par le co-CEO : ${idee.titre}` };
      } else sujet = await choisirActu(String(p.indice ?? "Actu décryptée"), passe, await dernierRapport().catch(() => null));
      if (!sujet) throw new Error("aucun sujet disponible pour cette demande");
      if (p.test) sujet.essai = true;
      const quand = typeof p.heure === "string" && Date.parse(p.heure) > Date.now() + 10 * 60e3 ? new Date(p.heure) : new Date(Date.now() + 30 * 60e3);
      const hp = paris(quand);
      const heure = `${String(hp.getHours()).padStart(2, "0")}:${String(hp.getMinutes()).padStart(2, "0")}`;
      const c = { format: "carrousel", heure, contenu: type === "programme" ? "Programme d'un candidat (tâche)" : "Actu décryptée (tâche)" };
      const d = await deposer(sujet, c, quand.toISOString(), 1, p.consigne ? { maintenant: String(p.consigne) } : {}, `ig-tache-${t.id.slice(0, 8)}`);
      const nom = sujet.type === "programme" ? `programme de ${sujet.nom}` : sujet.cle;
      await tacheFinie(t, true, `Post préparé (${nom}), prévu le ${quand.toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} : il attend ta validation sur WhatsApp.`, "marketing", d?.id);
    } catch (e) {
      await tacheFinie(t, false, (e as Error).message, "marketing");
    }
  }
}

/** L'heure de publication d'un post issu d'une demande (créneau, ou dans 15 min s'il est passé). */
const heureDuPost = (a: any) => { const h = a.heure_post ?? a.heure; return Date.parse(h) > Date.now() ? h : new Date(Date.now() + 15 * 60e3).toISOString(); };

/** La couleur retenue (1 par défaut) : ses slides et sa story. */
const retenue = (a: any) => {
  const v = a?.variantes?.[(Number(a.couleur) || 1) - 1];
  return v ? { images: v.slides as string[], story: (v.story ?? null) as string | null, couleur: v.couleur as string, rvb: (v.rvb ?? null) as Rvb | null } : { images: a.images as string[], story: (a.story ?? null) as string | null, couleur: null, rvb: null };
};
/** Ce que la fiche garde de la couleur retenue : palette de l'atelier + couleur du fond (anciens posts : nom de palette). */
const ficheCouleur = (type: string | undefined, couleur: string | null, rvb: Rvb | null) =>
  rvb ? { palette_atelier: couleur, couleur: rvb } : couleur ? { [type === "programme" ? "palette" : "palette_actu"]: couleur } : {};
const CHOIX_COULEUR = /^\s*(?:couleur\s*|n°\s*)?([1-4])\s*\.?\s*$/i;

/* ─────────── Les idées ★★★★★ de Lucie (04/12/2026, décision d'Hippolyte) ───────────
 * Le récap du soir de Lucie (ses idées notées 1 à 5) devient la base : CHAQUE idée ★★★★★ devient un post (atelier),
 * envoyé en validation. Les posts validés sortent aux créneaux de 13 h et 18 h (meilleures heures d'Iris),
 * 2 publications par jour au plus, programmes et reels compris ; le surplus attend le créneau libre suivant.
 * Les ★★★★☆ restent le vivier du calendrier (jours sans ★★★★★). Préparation : 21 h (après le récap, lancée par
 * le co-CEO) et 8 h 10 (rattrapage de la nuit). */
const CRENEAUX = ["13:00", "18:00"];
const MAX_PAR_JOUR = 2;
const MAX_IDEES = 5;

/** « 13:00 » le jour J (heure de Paris) → ISO UTC (heure d'été comprise). */
function parisVersIso(jour: string, heure: string) {
  const brut = Date.parse(`${jour}T${heure}:00Z`);
  const decalage = paris(new Date(brut)).getTime() - new Date(new Date(brut).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return new Date(brut - decalage).toISOString();
}
const jourDe = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** Heures (ms) des publications du compte déjà faites ou prévues ferme (hors file d'attente) autour d'une date. */
async function occupations(depuis: number, jusqua: number) {
  const { data: posts } = await supabase.from("instagram_posts").select("publie_le, format").gte("publie_le", new Date(depuis).toISOString()).lte("publie_le", new Date(jusqua).toISOString());
  const { data: dem } = await supabase.from("qg_demandes").select("id, statut, apercu").eq("action", ACTION).in("statut", ["a_valider", "validee", "a_modifier"]).gte("cree_le", new Date(Date.now() - 5 * 86400e3).toISOString());
  const fermes = (dem ?? []).filter((d: any) => !d.apercu?.sujet?.essai && !d.apercu?.sujet?.file && d.apercu?.heure).map((d: any) => Date.parse(d.apercu.heure));
  return [...(posts ?? []).filter((p: any) => p.format !== "story").map((p: any) => Date.parse(p.publie_le)), ...fermes].filter(t => t >= depuis && t <= jusqua);
}

/** Le créneau est-il pris (une publication entre 1 h avant et 2 h après) ou le jour plein ? */
function creneauPris(t: number, occ: number[]) {
  const jour = jourDe(new Date(t));
  return occ.some(o => o >= t - 3600e3 && o <= t + 7200e3) || occ.filter(o => jourDe(new Date(o)) === jour).length >= MAX_PAR_JOUR;
}

/** Le prochain créneau libre (aujourd'hui ou les 4 jours suivants), au moins 20 min dans le futur. */
async function prochainCreneau(): Promise<string> {
  const occ = await occupations(Date.now() - 86400e3, Date.now() + 6 * 86400e3);
  for (let j = 0; j < 5; j++) {
    const jour = jourDe(new Date(Date.now() + j * 86400e3));
    for (const h of CRENEAUX) {
      const iso = parisVersIso(jour, h);
      if (Date.parse(iso) > Date.now() + 20 * 60e3 && !creneauPris(Date.parse(iso), occ)) return iso;
    }
  }
  return parisVersIso(jourDe(new Date(Date.now() + 5 * 86400e3)), CRENEAUX[0]);
}

/** Maintenant, dans la fenêtre d'un créneau (de l'heure à +1 h 30) encore libre ? */
async function creneauOuvert(): Promise<boolean> {
  const occ = await occupations(Date.now() - 86400e3, Date.now() + 86400e3);
  const jour = jourDe(new Date());
  return CRENEAUX.some(h => {
    const t = Date.parse(parisVersIso(jour, h));
    return Date.now() >= t && Date.now() <= t + 90 * 60e3 && !creneauPris(t, occ);
  });
}

/** Chaque idée ★★★★★ récente pas encore traitée : un post de l'atelier, dans la file des créneaux. */
async function preparerIdees(): Promise<number> {
  if (!(await ancienAtelierActif())) { console.log("Carrousels sur WhatsApp arrêtés (Hippolyte, 27/12/2026) : il les fait avec ChatGPT, à partir du mail d'idées de 21 h."); return 0; }
  const depuis = jourDe(new Date(Date.now() - 86400e3));
  const { data } = await supabase.from("veille_posts").select("cle, importance, titre, faits, jour").eq("statut", "pret").eq("importance", 5).gte("jour", depuis)
    .not("faits", "is", null).order("detecte_le", { ascending: false }).limit(30);
  const { data: fiches } = await supabase.from("instagram_fiches").select("fiche").gte("cree_le", new Date(Date.now() - 14 * 86400e3).toISOString());
  const { data: demandes } = await supabase.from("qg_demandes").select("apercu").eq("action", ACTION).gte("cree_le", new Date(Date.now() - 4 * 86400e3).toISOString());
  const deja = new Set<string>([...(fiches ?? []).map((f: any) => f.fiche?.idee), ...(demandes ?? []).map((d: any) => d.apercu?.sujet?.cle)].filter(Boolean));
  const nouvelles = (data ?? []).filter((i: any) => !EXCLUS.has(i.cle.split(":")[0]) && !deja.has(i.cle));
  if (!nouvelles.length) { console.log("Idées ★★★★★ : rien de nouveau."); return 0; }
  const passe = [...(await historique()), ...(await enAttente())];
  let n = 0;
  // Une idée à la fois, jugée contre le compte ET les posts déjà faits dans ce lot : deux idées sur le même
  // sujet (le 04/12 : quatre posts sur le budget 2027 d'un coup) ne donnent qu'un post.
  for (const idee0 of nouvelles.slice(0, 8)) {
    if (n >= MAX_IDEES) break;
    const [v] = await jugerIdees([idee0], passe);
    if (!v) continue;
    const idee = idee0;
    if (v.verdict === "doublon") { console.log(`Écartée (doublon) : ${idee?.titre} — ${v.raison}`); continue; }
    const controle = v.verdict === "suite" && v.proche
      ? `Suite du post du ${resumePost(v.proche, 0).replace(/ :\s*$/, "")} : ${v.raison}`
      : `Idée ★★★★★ du récap de Lucie, pas encore traitée (vérifié contre ${passe.filter(p => p.publie).length} posts du compte).`;
    const sujet: Sujet = { type: "actu", cle: v.cle, controle, file: true, deja: v.proche && v.verdict === "suite" ? [resumePost(v.proche)] : undefined };
    const heure = await prochainCreneau();
    const hp = paris(new Date(heure));
    const c = { format: "carrousel", heure: `${String(hp.getHours()).padStart(2, "0")}:${String(hp.getMinutes()).padStart(2, "0")}`, contenu: "Idée ★★★★★ de Lucie" };
    try {
      await deposer(sujet, c, heure, 1, {}, `ig-idee-${createHash("md5").update(v.cle).digest("hex").slice(0, 12)}`);
      passe.push({ id: `lot:${v.cle}`, date: new Date().toISOString(), format: "carrousel", texte: `${idee.titre}
${idee.faits ?? ""}`.slice(0, 1500), lien: null, slug: null, publie: false } as PostPasse);
      n++;
    } catch (e) {
      console.log(`::warning::idée ${v.cle} : ${(e as Error).message}`);
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", message: `Idée ★★★★★ non préparée (${idee?.titre ?? v.cle}) : ${(e as Error).message}` });
    }
  }
  console.log(`Idées ★★★★★ : ${n} post(s) préparé(s).`);
  return n;
}

/** Y a-t-il des posts d'idées ★★★★★ en attente (validés ou à valider) ? Alors le calendrier ne fait pas d'actu en plus. */
async function fileActive() {
  const { data } = await supabase.from("qg_demandes").select("apercu").eq("action", ACTION).in("statut", ["a_valider", "validee", "a_modifier"]).gte("cree_le", new Date(Date.now() - 3 * 86400e3).toISOString());
  return (data ?? []).some((d: any) => d.apercu?.sujet?.file);
}

/**
 * 09/12/2026, Hippolyte : « le nouveau post proposé ressemble à ceux d'avant que je n'aimais pas ». L'ancien atelier
 * (idées ★★★★★ mises en carrousel, actu du calendrier, reel « atelier » d'Oscar) est COUPÉ : les sujets viennent de la
 * sélection d'Iris (ce qui a surperformé dans la niche, moins de 7 jours), choisis par Hippolyte sur WhatsApp ; les
 * carrousels sont faits par Rose (plugin carrousel-lpcs v2), les reels par le kit v4 (oscar --v4). Rallumer seulement
 * sur sa demande : qg_etat « ancien_atelier » { "actif": true }.
 */
async function ancienAtelierActif(): Promise<boolean> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", "ancien_atelier").maybeSingle();
  return (data?.valeur as any)?.actif === true;
}

async function preparer() {
  if (!ESSAI && !(await ancienAtelierActif())) { console.log("Ancien atelier coupé (09/12) : les sujets viennent de la sélection d'Iris."); return; }
  if (!ESSAI) await preparerIdees();
  const creneaux = await creneauxDuJour();
  if (!creneaux.length && !TYPE_FORCE) { console.log("Aucun créneau aujourd'hui (repos ou montée en charge)."); return; }
  const liste = TYPE_FORCE ? [{ format: "carrousel", heure: "12:30", contenu: TYPE_FORCE === "programme" ? "Programme d'un candidat" : "Actu décryptée" }] : creneaux;
  for (const c of liste) {
    if (c.format === "reel") {
      // Oscar (04/12) monte le reel : une tâche, lancée par le co-CEO à son tour suivant (une par créneau et par jour).
      if (ESSAI) continue;
      const cle = `${jourIso()} ${c.heure}`;
      const { data: deja } = await supabase.from("qg_taches").select("id").eq("agent", OSCAR).eq("parametres->>creneau", cle).limit(1).maybeSingle();
      if (deja) { console.log(`Reel déjà confié à Oscar : ${c.heure}.`); continue; }
      await supabase.from("qg_taches").insert({ agent: OSCAR, consigne: `Reel « ${c.contenu} » à ${c.heure}`, parametres: { type: "programme", heure: aujourdhuiA(c.heure), creneau: cle }, donnee_par: "co-ceo" });
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "info", message: `Reel de ${c.heure} confié à Oscar (« ${c.contenu} »).` });
      continue;
    }
    if (c.format !== "carrousel") continue;
    if (!ESSAI && !/programme|candidat/i.test(c.contenu) && (await fileActive())) { console.log(`${c.heure} : la file des idées ★★★★★ remplace l'actu du calendrier.`); continue; }
    const deja = !ESSAI && (await supabase.from("qg_demandes").select("id").in("cle", [`ig-${jourIso()}-${c.heure}`, `ig-${jourIso()}-${c.heure}-image`]).neq("statut", "annulee").limit(1).maybeSingle()).data;
    if (deja) { console.log(`Déjà préparé : ${c.heure}.`); continue; }
    // Tout ce qui est paru (ou prévu) sur le compte, relu à chaque créneau ; le rapport du matin d'Iris.
    const passe = [...(await historique()), ...(ESSAI ? [] : await enAttente())];
    const iris = await dernierRapport({ lu: !ESSAI }).catch(() => null);
    if (!iris) console.log("::notice::Pas de rapport d'Iris de moins de 36 h : choix sans la veille.");
    const sujet = /programme|candidat/i.test(c.contenu) ? (await choisirProgramme(passe)) ?? (await choisirActu(c.contenu, passe, iris)) : (await choisirActu(c.contenu, passe, iris)) ?? (await choisirProgramme(passe));
    if (!sujet) { console.log(`::warning::Aucun sujet pour ${c.heure}.`); continue; }
    console.log(`Sujet ${c.heure} : ${sujet.type === "programme" ? sujet.nom : sujet.cle} — ${sujet.controle ?? ""}`);
    try {
      await deposer(sujet, c, aujourdhuiA(c.heure));
    } catch (e) {
      console.log(`::warning::${c.heure} : ${(e as Error).message}`);
      if (!ESSAI) await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", message: `Post de ${c.heure} non préparé : ${(e as Error).message}` });
    }
  }
}

/** --test : un programme et une actu, tout de suite, avec le vrai choix de Noémie (anti-doublon compris). */
async function preparerTest() {
  const p = paris();
  const heure = `${String(p.getHours()).padStart(2, "0")}:${String(p.getMinutes()).padStart(2, "0")}`;
  for (const type of ["programme", "actu"] as const) {
    const passe = [...(await historique()), ...(await enAttente())];
    const sujet = type === "programme" ? await choisirProgramme(passe) : await choisirActu("Actu décryptée", passe, await dernierRapport().catch(() => null));
    if (!sujet) {
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "attention", message: `Test : aucun sujet « ${type} » disponible.` });
      continue;
    }
    sujet.essai = true;
    console.log(`Test ${type} : ${sujet.type === "programme" ? sujet.nom : sujet.cle} — ${sujet.controle ?? ""}`);
    try {
      const c = { format: "carrousel", heure, contenu: type === "programme" ? "Programme d'un candidat (test)" : "Actu décryptée (test)" };
      await deposer(sujet, c, new Date().toISOString());
    } catch (e) {
      console.log(`::warning::test ${type} : ${(e as Error).message}`);
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", message: `Test ${type} non préparé : ${(e as Error).message}` });
    }
  }
}

/* ─────────────────────────────── Jamais deux fois le même post (09/12) ─────────────────────────────── */
// Incident du 09/12 : deux versions du même carrousel (« Privatiser l'audiovisuel public ? », v4 publiée le 08/12 à 18 h 27,
// v3 validée ensuite) → la v3 est partie le lendemain à 13 h. Avant CHAQUE publication, on regarde ce qui est déjà en
// ligne sur le compte (API Instagram : posts faits à la main compris) et ce que le QG a déjà publié ; un post publié
// annule ses autres versions encore en attente.

const motsDe = (t: string) => new Set(t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/#[\w-]+/g, " ").split(/[^a-z0-9]+/).filter(m => m.length > 3));
const debutDe = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 110);
const sujetDe = (n: unknown) => String(n ?? "").replace(/\((v\d+|refait[^)]*|[^)]*plugin[^)]*|[^)]*sans logo[^)]*)\)/gi, "").replace(/\s+/g, " ").trim().toLowerCase();
function proches(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (debutDe(a) && debutDe(a) === debutDe(b)) return true;
  const x = motsDe(a.slice(0, 600)), y = motsDe(b.slice(0, 600));
  if (x.size < 8 || y.size < 8) return false;
  let commun = 0;
  for (const m of x) if (y.has(m)) commun++;
  return commun / Math.min(x.size, y.size) >= 0.6;
}

/** Le lien du post déjà en ligne qui fait doublon avec cette demande (21 derniers jours), sinon null. */
async function dejaEnLigne(d: { id: string }, a: any): Promise<string | null> {
  const legende = String(a.legende ?? "");
  const sujet = sujetDe(a.sujet?.nom);
  // 1. Le compte lui-même (les posts faits à la main y sont aussi).
  try {
    const r: any = await igGet(`${process.env.INSTAGRAM_USER_ID || "17841472097024685"}/media`, { fields: "caption,permalink,timestamp", limit: 30 });
    for (const m of (r.data ?? []) as any[]) {
      if (Date.now() - Date.parse(m.timestamp) > 21 * 864e5) continue;
      if (proches(legende, String(m.caption ?? ""))) return m.permalink;
    }
  } catch (e) { console.log(`Doublons (Instagram) : ${(e as Error).message.slice(0, 120)}`); }
  // 2. Ce que le QG a déjà publié : même sujet (versions v2, v3…) ou même légende.
  const { data } = await supabase.from("qg_demandes").select("id, apercu, resultat").eq("action", ACTION).eq("statut", "executee")
    .gte("execute_le", new Date(Date.now() - 21 * 864e5).toISOString()).neq("id", d.id);
  for (const x of (data ?? []) as any[]) {
    if ((x.resultat as any)?.test) continue;
    const ax = x.apercu ?? {};
    if ((sujet && sujet === sujetDe(ax.sujet?.nom)) || proches(legende, String(ax.legende ?? ""))) return (x.resultat as any)?.lien ?? "(déjà publié)";
  }
  return null;
}

/** Un post est parti : ses autres versions (même sujet) en attente ou validées sont annulées. */
async function annulerAutresVersions(d: { id: string }, a: any, lien: string | null) {
  const sujet = sujetDe(a.sujet?.nom);
  if (!sujet) return;
  const { data } = await supabase.from("qg_demandes").select("id, apercu").eq("action", ACTION).in("statut", ["a_valider", "validee", "a_modifier"]).neq("id", d.id);
  for (const x of (data ?? []) as any[]) {
    if (sujetDe(x.apercu?.sujet?.nom) !== sujet || x.apercu?.sujet?.essai) continue;
    await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { autre_version_publiee: lien, par: d.id } }).eq("id", x.id);
  }
}

/** Une consigne d'Hippolyte sur un post devient une leçon durable (lue par Edgar, Rose et Iris). */
async function instagramLecon(consigne: string, demande: string) {
  const texte = consigne.replace(/📎\s*\S+/g, "").trim();
  if (texte) await supabase.from("instagram_lecons").insert({ source: "consigne", lecon: texte, preuve: { demande } });
}

/**
 * Mode de publication (09/12/2026, décision d'Hippolyte : « mets-les en brouillon, je gère après pour les poster ») :
 * qg_etat « publication_mode » { instagram: "manuel" | "auto" } — défaut MANUEL. En manuel, rien n'est publié sur
 * Instagram : à l'heure du créneau (15 min avant), la vidéo ou les images et la légende repartent sur WhatsApp, prêtes à
 * poster, et le reel part en BROUILLON sur TikTok (boîte de réception de l'appli).
 */
async function modeInstagram(): Promise<"manuel" | "auto"> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", "publication_mode").maybeSingle();
  return (data?.valeur as any)?.instagram === "auto" ? "auto" : "manuel";
}

async function remettrePret(d: { id: string; titre: string }, a: any) {
  const hp = new Date(a.heure).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  // Le créneau de l'agenda dit où poster (10/12 : 2 posts par jour sur TikTok, certains créneaux TikTok seulement).
  const { data: cr } = await supabase.from("agenda_posts").select("plateformes").eq("creneau", new Date(a.heure).toISOString()).maybeSingle();
  const plateformes: string[] = (cr?.plateformes as string[] | undefined) ?? ["instagram", "tiktok"];
  const ou = plateformes.includes("instagram") && plateformes.includes("tiktok") ? "sur Instagram et TikTok" : plateformes.includes("tiktok") ? "sur TikTok SEULEMENT" : "sur Instagram SEULEMENT";
  let tiktok = "";
  if (a.format === "reel") {
    const tt: any = plateformes.includes("tiktok") ? await publierTikTok(a.video_ig ?? a.video, a.legende ?? "", { brouillon: true }).catch(e => ({ erreur: (e as Error).message })) : null;
    tiktok = !plateformes.includes("tiktok") ? "" : !tt ? "\nTikTok pas encore branché : poste-le à la main sur TikTok."
      : tt.erreur ? `\nTikTok : ${tt.erreur} → poste-le à la main.`
      : "\n🎵 TikTok : il t'attend en BROUILLON (notification « vidéo prête » dans l'appli) ; colle la même légende.";
    await informer({ agent: NOEMIE, texte: `⏰ ${hp} : à poster maintenant ${ou} (reel) — « ${d.titre.replace(/^Reel [0-9:]+ : /, "")} »\nVidéo (qualité Instagram) : ${a.video_ig ?? a.video}${a.image ? `\nCouverture : ${a.image}` : ""}${tiktok}\nLa légende est dans le message suivant.`, cle: `pret-${d.id}` });
  } else {
    const choisie = retenue(a);
    await informer({ agent: NOEMIE, texte: `⏰ ${hp} : à poster maintenant ${ou} (carrousel${plateformes.includes("tiktok") ? ", en mode photo sur TikTok" : ""}, ${choisie.images.length} images dans l'ordre ci-dessus) — « ${d.titre} »${choisie.story ? `\nStory : ${choisie.story}` : ""}\nLa légende est dans le message suivant.`, images: choisie.images.slice(0, 6).map((url: string, i: number) => ({ url, legende: `${i + 1}/${choisie.images.length}` })), cle: `pret-${d.id}` });
    if (choisie.images.length > 6) await informer({ agent: NOEMIE, texte: `Images suivantes du carrousel :\n${choisie.images.slice(6).map((u: string, i: number) => `${i + 7}. ${u}`).join("\n")}`, cle: `pret-suite-${d.id}` });
  }
  await informer({ agent: NOEMIE, texte: a.legende ?? "", cle: `pret-legende-${d.id}` });
  await executee(d as any, { manuel: true, remis_le: new Date().toISOString() });
  console.log(`Prêt à poster (manuel) : ${d.titre}`);
}

async function publier(agendaSeul = false) {
  const mode = await modeInstagram();
  // --remettre-agenda (23/12) : les carrousels de l'agenda seulement, toutes les 10 min depuis le serveur (remise à l'heure).
  const garde = (x: any) => !agendaSeul || !!x.apercu?.sujet?.agenda;
  // ✏️ : Basile et Rose refont le post avec la consigne, qui devient une leçon durable.
  for (const d of (await aRevoir(NOEMIE)).filter(x => x.action === ACTION && garde(x))) {
    const a = d.apercu as any;
    const consigne = (d.commentaire ?? "").trim();
    if (!consigne || !a?.sujet) continue;
    if (a.format === "reel") {
      await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true } }).eq("id", d.id);
      const pr = a.parametres ?? {};
      // Reel du kit v4 (09/12) : Edgar reprend SON script JSON avec la consigne, puis le redépose à Oscar v4.
      if (pr.tache) {
        const { data: tv4 } = await supabase.from("qg_taches").select("parametres").eq("id", pr.tache).maybeSingle();
        await supabase.from("qg_taches").insert({
          agent: "claude:redacteur", donnee_par: "hippolyte",
          consigne: `Refaire le reel v4 « ${a.sujet?.nom ?? d.titre} » avec la consigne d'Hippolyte : ${consigne.replace(/📎\s*\S+/g, "").trim().slice(0, 500)}. Le script précédent est dans parametres.spec_precedent : corrige-le (dans ~/lpcs/travail/reels mis sur origin/main, oscar/SPEC-REEL-V4.md), vérifie les faits, puis \`npx tsx src/scripts/marketing/oscar.ts --deposer-v4 <fichier> --tache <id de cette tâche>\`.`,
          parametres: { origine: "refaire-reel-v4", demande: d.id, spec_precedent: (tv4?.parametres as any)?.spec ?? null, consigne_hippolyte: consigne, choix: pr.choix ?? null },
        });
        await instagramLecon(consigne, d.id);
        await noter({ agent: NOEMIE, equipe: "marketing", genre: "info", demande: d.id, message: "Edgar reprend le script du reel avec ta consigne, puis Oscar le remonte (kit v4) : il revient ici pour ✅." });
        continue;
      }
      await supabase.from("qg_taches").insert({ agent: OSCAR, consigne: `Refaire le reel ${a.sujet.nom}, ${a.sujet.theme} : ${consigne.slice(0, 300)}`,
        parametres: { ...pr, slug: a.sujet.slug, theme: a.sujet.theme, heure: a.heure, consigne: consigne.replace(/📎\s*\S+/g, "").trim(), test: !!a.sujet.essai, version: (a.version ?? 1) + 1 }, donnee_par: "hippolyte" });
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "info", demande: d.id, message: "Oscar refait le reel avec ta consigne (au prochain tour du co-CEO, dans l'heure)." });
      continue;
    }
    // Les images viennent de la bibliothèque de l'atelier : une image jointe n'est plus utilisée.
    const texteSeul = consigne.replace(/📎\s*\S+/g, "").trim();
    if (!texteSeul) {
      await supabase.from("qg_demandes").update({ statut: "a_valider", commentaire: null }).eq("id", d.id);
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "attention", demande: d.id, message: "Rose prend ses images dans la bibliothèque de ton atelier : dis-moi plutôt avec ✏️ ce qu'il faut changer dans le texte (l'objet suit le sujet du texte)." });
      continue;
    }
    // « 2 », « 3 », « 4 » : le choix d'une couleur, qui vaut validation (pas une consigne à refaire).
    const n = Number(CHOIX_COULEUR.exec(consigne)?.[1]);
    if (n && a.variantes?.[n - 1]) {
      const v = a.variantes[n - 1];
      await supabase.from("qg_demandes").update({ statut: "validee", apercu: { ...a, couleur: n, images: v.slides, story: v.story ?? null } }).eq("id", d.id);
      const { data: f } = await supabase.from("instagram_fiches").select("fiche").eq("ref", a.ref).maybeSingle();
      if (f) await supabase.from("instagram_fiches").update({ fiche: { ...(f.fiche as any), ...ficheCouleur(a.sujet.type, v.couleur, v.rvb ?? null) } }).eq("ref", a.ref);
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "succes", demande: d.id, message: `Couleur ${n} (${v.libelle}) retenue${a.sujet.essai ? " (test)" : ` : publication à ${new Date(a.heure).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}`}.` });
      continue;
    }
    // Post de Rose (Claude, orchestrateur du VPS, 06/12) : c'est elle qui le refait, avec la consigne (la couleur, elle, est traitée juste au-dessus).
    if (a.format === "rose") {
      await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true } }).eq("id", d.id);
      await supabase.from("instagram_lecons").insert({ source: "consigne", lecon: texteSeul, preuve: { demande: d.id, par: "rose" } });
      await supabase.from("qg_taches").insert({ agent: "claude:rose", consigne: `Refaire le post « ${a.sujet?.nom ?? d.titre} » : ${texteSeul.slice(0, 500)}`,
        parametres: { dossier: a.dossier ?? null, ref: a.ref, version: (a.version ?? 1) + 1, test: !!a.sujet?.essai, consigne: texteSeul }, donnee_par: "hippolyte" });
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "info", demande: d.id, message: a.sujet?.agenda ? "ChatGPT corrige le carrousel avec ta consigne : nouvelle version dans une demi-heure environ." : "Rose refait le post avec ta consigne (le serveur la lance dans les 2 minutes)." });
      continue;
    }
    await supabase.from("instagram_lecons").insert({ source: "consigne", lecon: texteSeul, preuve: { demande: d.id } });
    await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true } }).eq("id", d.id);
    try {
      await deposer(a.sujet, a.creneau, heureDuPost(a), (a.version ?? 1) + 1, { maintenant: texteSeul });
    } catch (e) {
      await noter({ agent: NOEMIE, equipe: "marketing", genre: "panne", demande: d.id, message: `Le post n'a pas pu être refait : ${(e as Error).message}` });
    }
  }
  // ✅ : publication à l'heure prévue.
  for (const d of (await aExecuter(NOEMIE, ACTION)).filter(garde)) {
    const a = d.apercu as any;
    // Anciennes demandes d'image (avant le 02/12) : plus de suite, l'atelier fournit les images.
    if (a.etape === "image") { await executee(d, { abandonnee: "images de l'atelier depuis le 02/12" }); continue; }
    if (Date.parse(a.heure) > Date.now() + (mode === "manuel" ? 15 * 60e3 : 0)) continue;
    if (a.sujet?.file && !a.sujet?.essai && a.format !== "reel" && !(await creneauOuvert())) {
      const h = await prochainCreneau();
      await supabase.from("qg_demandes").update({ apercu: { ...a, heure: h } }).eq("id", d.id);
      console.log(`File : « ${d.titre} » attend le créneau du ${new Date(h).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}.`);
      continue;
    }
    if (!(await encoreValidee(d.id))) continue;
    // Déjà en ligne (autre version validée, ou post fait à la main) : on ne publie pas, Hippolyte est prévenu.
    if (!a.sujet?.essai) {
      const doublon = await dejaEnLigne(d, a);
      if (doublon) {
        await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { doublon } }).eq("id", d.id);
        await noter({ agent: NOEMIE, equipe: "marketing", genre: "attention", demande: d.id, message: `Pas publié : « ${d.titre} » est déjà en ligne (${doublon}).` });
        await informer({ agent: NOEMIE, texte: `🛑 Je n'ai PAS publié « ${d.titre} » : le même post est déjà en ligne (${doublon}). Rien à faire.`, cle: `doublon-${d.id}` });
        console.log(`Doublon évité : ${d.titre} → ${doublon}`);
        continue;
      }
    }
    if (mode === "manuel" && !a.sujet?.essai) {
      try { await remettrePret(d, a); } catch (e) { await echec(d, (e as Error).message); }
      continue;
    }
    if (a.format === "reel") {
      try {
        if (a.sujet?.essai) {
          const v = await verifierReel(a.video_ig ?? a.video, a.legende ?? "", a.image);
          const tt: any = await publierTikTok(a.video_ig ?? a.video, a.legende ?? "", { essai: true }).catch(e => ({ erreur: (e as Error).message }));
          await executee(d, { test: true, ...v, tiktok: tt });
          await noter({ agent: NOEMIE, equipe: "marketing", genre: "succes", demande: d.id, message: `Test réussi : Instagram a reçu et traité le reel (vidéo, couverture, légende), prêt à partir. ${tt?.essai ? `TikTok connecté (${tt.compte ?? "?"}, droits ${tt.scopes}).` : tt?.erreur ? `TikTok : ${tt.erreur}` : "TikTok pas encore connecté."} Rien n'a été publié.` });
        } else {
          const { id, permalink } = await publierReel(a.video_ig ?? a.video, a.legende ?? "", a.image);
          const { data: f } = await supabase.from("instagram_fiches").select("fiche").eq("ref", a.ref).maybeSingle();
          await supabase.from("instagram_posts").upsert({ media_id: id, format: "reel", publie_le: new Date().toISOString(), permalink, ref: a.ref, fiche: { ...(f?.fiche ?? {}), via: "qg" } });
          // TikTok (09/12) : le même reel, avec la même légende, si le compte est connecté (lib/tiktok.ts).
          const tt: any = await publierTikTok(a.video_ig ?? a.video, a.legende ?? "").catch(e => ({ erreur: (e as Error).message }));
          await executee(d, { lien: permalink, ...(tt ? { tiktok: tt } : {}) });
          await annulerAutresVersions(d, a, permalink);
          if (tt?.erreur) {
            await noter({ agent: NOEMIE, equipe: "marketing", genre: "attention", demande: d.id, message: `Reel publié sur Instagram, mais pas sur TikTok : ${tt.erreur}` });
            await informer({ agent: NOEMIE, texte: `⚠️ Le reel « ${d.titre} » est sur Instagram (${permalink}) mais TikTok l'a refusé : ${tt.erreur}` });
          } else if (tt?.mode === "direct") {
            await informer({ agent: NOEMIE, texte: `🎵 Reel publié sur Instagram ET TikTok${tt.prive ? ` (TikTok : ${tt.note})` : ""}.\nInstagram : ${permalink}${tt.lien ? `\nTikTok : ${tt.lien}` : ""}` });
          } else if (tt?.mode === "brouillon") {
            await informer({ agent: NOEMIE, texte: `🎵 Reel publié sur Instagram (${permalink}). Sur TikTok, il t'attend en brouillon : ouvre TikTok → notification « vidéo prête » (ou Boîte de réception), colle la légende du message suivant et appuie sur Publier.` });
            await informer({ agent: NOEMIE, texte: a.legende ?? "" });
          }
        }
      } catch (e) {
        await echec(d, (e as Error).message);
      }
      continue;
    }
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
      const couleur = ficheCouleur(a.sujet?.type, choisie.couleur, choisie.rvb);
      await supabase.from("instagram_posts").upsert({ media_id: id, format: "carrousel", publie_le: new Date().toISOString(), permalink, ref: a.ref, fiche: { ...(f?.fiche ?? {}), ...couleur, via: "qg" } });
      await executee(d, { lien: permalink, story });
      await annulerAutresVersions(d, a, permalink);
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
    const n = revoir.length;
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `refaire=${n}\n`, { flag: "a" });
    console.log(`${n} post(s) à refaire.`);
    return;
  }
  if (TEST) await preparerTest();
  if (process.argv.includes("--idees")) await preparerIdees();
  if (process.argv.includes("--preparer") || ESSAI) await preparer();
  // Les tâches du co-CEO : lancées exprès (--taches), et rattrapées à la préparation du matin.
  if (!ESSAI && (process.argv.includes("--taches") || process.argv.includes("--preparer"))) await faireTaches();
  if (process.argv.includes("--remettre-agenda")) return publier(true);
  if (process.argv.includes("--publier")) await publier();
  if (!ESSAI) await passage(AGENT, "ok").catch(() => null);
}

main().then(() => process.exit(0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 400);
  console.log(`::error::${m}`);
  if (!ESSAI) await passage(AGENT, "panne", m).catch(() => null);
  process.exit(1);
});
