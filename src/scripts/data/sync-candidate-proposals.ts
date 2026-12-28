import "dotenv/config";
import crypto from "crypto";
import * as cheerio from "cheerio";
import pdf from "pdf-parse/lib/pdf-parse.js";
import { supabase } from "../../config/supabase.js";
import { resilientDeepSeek } from "../../lib/deepseek-client.js";
import { lirePageOfficielle } from "../../lib/lecture-officielle.js";
import { chiffresAbsents } from "../../lib/verification-source.js";

/**
 * Programmes ÉCRITS des candidats (pages, sous-pages ou PDF de leur site officiel), relus CHAQUE JOUR.
 *
 * Refonte du 13/12/2026 (Hippolyte : « les programmes ne sont pas à jour sur chaque candidat ») :
 *  - avant, 3 candidats seulement (Lisnard, Retailleau, Batho) ; 15 programmes officiels publiés
 *    n'étaient pas sur le site (Glucksmann, Roussel, Cazeneuve, Branco, Polony…) ;
 *  - avant, chaque semaine, TOUTES les lignes du candidat étaient effacées puis réécrites SANS leurs
 *    « ? » (Lisnard : 127 propositions sur 138 sans explication) et l'IA était rappelée même si la
 *    page n'avait pas bougé.
 * Désormais, par document :
 *  1. lecture (page directe, sinon Treg ; PDF lu par pdf-parse) → texte structuré ;
 *  2. EMPREINTE du texte comparée à la précédente (programmes_sources.methode = « texte:<md5> ») :
 *     inchangé → rien n'est réécrit, aucun appel IA ; seule la date de vérification avance ;
 *  3. changé ou nouveau → restructuration FIDÈLE par l'IA (thèmes, constat, propositions),
 *     toute proposition portant un chiffre absent du texte officiel est REJETÉE ;
 *  4. seules les lignes de CE document sont remplacées ; une proposition inchangée garde son « ? ».
 *     17/12/2026 : programme en plusieurs pages → seules les pages modifiées repassent par l'IA
 *     (Debout la France retouche son site chaque jour : 32 pages refaites et des centaines de « ? » perdus).
 * Les programmes tenus par d'autres scripts (Mélenchon, Philippe, Villepin, vidéos) ne sont pas
 * touchés : ils ne figurent pas ici. Contrôle hebdomadaire : controle-programmes.ts.
 *
 *   npx tsx src/scripts/data/sync-candidate-proposals.ts [--candidat=<slug>] [--force] [--sec]
 *   (--force : réécrit même un texte inchangé ; --sec : lit et compte sans rien écrire ni appeler l'IA)
 */

export type DocProgramme = {
  url: string;
  /** Intitulé affiché sous le programme (« Livret Révolution écologique, 9 novembre 2026 »). */
  titre: string;
  /** page : la page entière ; sous-pages : une page par thème, liées depuis `url` ; pdf : le document. */
  type: "page" | "sous-pages" | "pdf";
  /** sous-pages : préfixe d'adresse des pages thème, s'il diffère de `url`. */
  prefixe?: string;
  /** sous-pages : adresses à ignorer. */
  exclure?: RegExp;
};
export type Programme = { nom: string; docs: DocProgramme[]; /** page où surveiller une parution (veilleur) */ veille?: string[] };

/** Candidats dont le programme ÉCRIT est relu ici. Clé = slug de presidential_candidates. Sources vérifiées le 13/12/2026. */
export const PROGRAMS: Record<string, Programme> = {
  "david-lisnard": { nom: "David Lisnard", docs: [
    { url: "https://www.unenouvelleenergie.fr/notre-programme/", titre: "Programme officiel (unenouvelleenergie.fr)", type: "sous-pages" }] },
  "bruno-retailleau": { nom: "Bruno Retailleau", docs: [
    { url: "https://www.republicains.fr/nos-propositions/", titre: "Propositions des Républicains (republicains.fr)", type: "page" }] },
  "delphine-batho": { nom: "Delphine Batho", docs: [
    { url: "https://generationecologie.fr/notre-projet/", titre: "Projet de Génération écologie", type: "page" }] },
  "nicolas-dupont-aignan": { nom: "Nicolas Dupont-Aignan", docs: [
    { url: "https://www.debout-la-france.fr/notre-projet/", titre: "Le projet de Debout la France, thème par thème", type: "sous-pages",
      prefixe: "https://www.debout-la-france.fr/projet/" }] },
  "raphael-glucksmann": { nom: "Raphaël Glucksmann", veille: ["https://glucks2027.fr/", "https://www.place-publique.eu/"], docs: [
    { url: "https://glucks2027.fr/revolution-ecologique/", titre: "Livret « Révolution écologique, les premiers 100 jours » (9 novembre 2026)", type: "sous-pages",
      exclure: /\/portraits\/?$/ }] },
  "fabien-roussel": { nom: "Fabien Roussel", veille: ["https://www.fabienroussel2027.fr/"], docs: [
    { url: "https://www.fabienroussel2027.fr/pages/1rwsiNi7SAI0XvTGq0MO4N/nos-propositions", titre: "Nos propositions (fabienroussel2027.fr)", type: "page" }] },
  "bernard-cazeneuve": { nom: "Bernard Cazeneuve", veille: ["https://www.la-convention.fr/"], docs: [
    { url: "https://assets.nationbuilder.com/laconvention/pages/2513/attachments/original/1784135398/Synthese_mesuresVfinale.pdf",
      titre: "« Lettre aux Français » (15 juillet 2026) : synthèse des mesures, publiée par La Convention", type: "pdf" }] },
  "florian-philippot": { nom: "Florian Philippot", veille: ["https://les-patriotes.fr/projetpourlafrance/"], docs: [
    { url: "https://les-patriotes.fr/wp-content/uploads/2026/09/Projet-pour-la-France-2026-v2.pdf", titre: "« Projet pour la France » des Patriotes (2026)", type: "pdf" }] },
  "natacha-polony": { nom: "Natacha Polony", veille: ["https://www.npolony.fr/projet"], docs: [
    { url: "https://www.npolony.fr/projet/mesures", titre: "« 15 mesures pour changer la France » (npolony.fr)", type: "page" },
    { url: "https://www.npolony.fr/projet", titre: "Les autres propositions et les livres du projet (npolony.fr)", type: "sous-pages",
      exclure: /\/liseuse\/?$|\/projet\/mesures\/?$/ }] },
  "juan-branco": { nom: "Juan Branco", veille: ["https://ruches.org/"], docs: [
    { url: "https://ruches.org/le-projet", titre: "« Le projet, mesure par mesure » (ruches.org)", type: "page" }] },
  "olivier-becht": { nom: "Olivier Becht", veille: ["https://becht2027.fr/projet-france/"], docs: [
    { url: "https://becht2027.fr/projet-france/les-5-refondations/", titre: "« Le Projet France » : les 5 refondations (becht2027.fr)", type: "sous-pages" }] },
  "nathalie-arthaud": { nom: "Nathalie Arthaud", veille: ["https://www.nathalie-arthaud.info/rubrique/presidentielle-materiel-de-campagne.html"], docs: [
    { url: "https://www.nathalie-arthaud.info/medias/document/fichiers/2026/11/Depliant-NA-3nov.pdf", titre: "Dépliant de campagne (4 novembre 2026)", type: "pdf" }] },
  "anasse-kazib": { nom: "Anasse Kazib", veille: ["https://anasse2027.fr/programme"], docs: [
    // Le programme 2027 est « en cours d'élaboration » : seul le dépliant 2027 est repris (pas le programme 2022).
    { url: "https://anasse2027.fr/programme/depliant-anasse-2027.pdf", titre: "Premier dépliant de campagne 2027 (le programme complet est en cours d'élaboration)", type: "pdf" }] },
  "clara-egger": { nom: "Clara Egger", veille: ["https://solutiondemocratique.fr/programme-presidentielle/"], docs: [
    { url: "https://solutiondemocratique.fr/wp-content/uploads/2026/11/Programme-de-Solution-Democratique-a-lelection-presidentielle-2027.pdf",
      titre: "Programme de Solution démocratique pour 2027", type: "pdf" }] },
  "antoine-mikolajczak": { nom: "Antoine Mikolajczak", docs: [
    { url: "https://parti-equinoxe.fr/programme-2027/", titre: "Programme 2027 du parti Équinoxe", type: "page" }] },
  "benoit-mathieu": { nom: "Benoît Mathieu", docs: [
    { url: "https://benoitmathieu2027.fr/programme", titre: "Programme (benoitmathieu2027.fr)", type: "page" }] },
  "joel-cheve": { nom: "Joël Chevé", docs: [
    { url: "https://joelcheve.fr/programme/", titre: "Programme 2027-2032 (joelcheve.fr)", type: "page" }] },
  "jean-francois-legendre": { nom: "Jean-François Legendre", docs: [
    { url: "https://www.anousmaintenant.fr/", titre: "Projet du mouvement « À nous maintenant » (4 piliers)", type: "page" }] },
  // 14/12/2026, accord d'Hippolyte : budget2027.fr (site de Reconquête, « le plan de Sarah Knafo ») compte comme programme de Zemmour.
  "eric-zemmour": { nom: "Éric Zemmour", docs: [
    { url: "https://www.budget2027.fr/", titre: "Plan budgétaire de Reconquête présenté par Sarah Knafo (budget2027.fr)", type: "page" }] },
};

/**
 * Candidats déclarés SANS programme 2027 publié (vérifié le 13/12/2026) : leur site est relu par le
 * contrôle hebdomadaire, qui signale toute nouvelle page « programme / projet / propositions ».
 */
export const SANS_PROGRAMME: Record<string, { site: string[]; note: string }> = {
  "francois-asselineau": { site: ["https://upr.fr/notre-programme"], note: "« Notre programme présidentiel 2027 sera publié prochainement » (upr.fr)" },
  "xavier-bertrand": { site: ["https://www.nousfrance.fr/"], note: "pages « programme » de Nous France vides" },
  "teddy-riner": { site: ["https://www.riner2027.fr/"], note: "site de campagne sans programme" },
  "mira-markovic": { site: ["https://parti-animaliste.fr/programme"], note: "seuls les programmes 2022 et européen 2024 sont en ligne" },
  "augustin-billetdoux": { site: ["https://billetdoux2027.fr/"], note: "site sans programme" },
  "selma-labib": { site: ["https://npa-revolutionnaires.org/"], note: "pas de programme publié" },
  "gilles-platret": { site: [], note: "pas de site de campagne trouvé" },
  "francis-lalanne": { site: [], note: "pas de site de campagne trouvé" },
  "sylvain-durif": { site: [], note: "pas de site de campagne trouvé" },
  "erwan-rohou": { site: [], note: "pas de site de campagne trouvé" },
  "christian-collovati": { site: [], note: "pas de site de campagne trouvé" },
  "manolo-mlekuz": { site: [], note: "pas de site de campagne trouvé" },
};

const FORCE = process.argv.includes("--force") || process.env.FORCE_PROPOSALS === "1";
const SEC = process.argv.includes("--sec");
const SEUL = process.argv.find(x => x.startsWith("--candidat="))?.split("=")[1];
const MAX_SOUS_PAGES = Number(process.env.PROPOSALS_MAX_PAGES || 40);
const MORCEAU = 7000;           // signes de texte officiel par appel IA
const MAX_MORCEAUX = 40;        // par document (le projet de J. Branco : ~20)
const CONTEXT_MARK = "__contexte__";

export const norm = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const NOISE = /(recevez|newsletter|s'engager|s’engager|participer|proposer vos idées|faire un don|adhérer|adherer|rejoignez|mentions légales|abonnez|suivez-nous|cookies)/i;
const md5 = (s: string) => crypto.createHash("md5").update(s).digest("hex");
const UA = { "User-Agent": "Mozilla/5.0 (compatible; LaPolitiqueBot/1.0)" };

/* ─────────────────────────── Lecture ─────────────────────────── */

/** HTML → lignes de texte, intertitres marqués « ## » (menus, pieds de page et formulaires ôtés). */
export function texteStructure(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, nav, header, footer, form, iframe, button, [role=navigation], .menu, .cookie, #cookie").remove();
  $("h1, h2, h3, h4, summary").each((_, el) => { $(el).replaceWith(`\n## ${$(el).text().replace(/\s+/g, " ").trim()}\n`); });
  $("p, div, li, section, article, tr, dd, dt, blockquote, br").each((_, el) => { $(el).append("\n"); });
  const lignes = $("body").text().split("\n").map(l => l.replace(/\s+/g, " ").trim())
    .filter(l => l.length >= 3 && !(l.length < 140 && NOISE.test(l)));
  return lignes.filter((l, i) => l !== lignes[i - 1]).join("\n");
}

const deMarkdown = (md: string) => md.split("\n")
  .map(l => l.replace(/^#{1,4}\s+/, "## ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`>]/g, "").trim())
  .filter(l => l.length >= 3 && !(l.length < 140 && NOISE.test(l))).join("\n");

async function lirePdf(url: string): Promise<string> {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const { text } = await pdf(Buffer.from(await r.arrayBuffer()));
  return text.split("\n").map((l: string) => l.replace(/\s+/g, " ").trim()).filter((l: string) => l.length >= 2).join("\n");
}

async function lirePage(url: string): Promise<{ texte: string; html: string | null; titre: string | null }> {
  const lue = await lirePageOfficielle(url);
  if (lue.html === undefined) {
    const texte = deMarkdown(lue.texte);
    return { texte, html: null, titre: texte.split("\n").find(l => l.startsWith("## "))?.slice(3).trim() || null };
  }
  // Titre de la page thème : son h1, sinon le <title> sans le nom du site.
  const $ = cheerio.load(lue.html);
  const titre = $("h1").first().text().replace(/\s+/g, " ").trim()
    || $("title").text().split(/\s[|–—-]\s/)[0].replace(/\s+/g, " ").trim() || null;
  return { texte: texteStructure(lue.html), html: lue.html, titre };
}

/** Lignes répétées sur la plupart des pages d'un même site (menus, encadrés) : ôtées. */
function sansHabillage(parties: { texte: string }[]): void {
  if (parties.length < 4) return;
  const freq = new Map<string, number>();
  for (const p of parties) for (const l of new Set(p.texte.split("\n"))) freq.set(l, (freq.get(l) ?? 0) + 1);
  const seuil = Math.max(3, parties.length / 2);
  for (const p of parties) p.texte = p.texte.split("\n").filter(l => (freq.get(l) ?? 0) < seuil).join("\n");
}

/** Pages thème liées depuis l'index (même préfixe d'adresse), dans l'ordre de la page. */
function sousPages(html: string, doc: DocProgramme): string[] {
  const $ = cheerio.load(html);
  const prefixe = (doc.prefixe || doc.url).replace(/\/+$/, "") + "/";
  const vus: string[] = [];
  $("a[href]").each((_, a) => {
    let h: string;
    try { const u = new URL($(a).attr("href") || "", doc.url); u.hash = ""; u.search = ""; h = u.toString(); } catch { return; }
    if (!(h.replace(/\/+$/, "") + "/").startsWith(prefixe) || h.replace(/\/+$/, "") === prefixe.replace(/\/+$/, "")) return;
    if (/\.(pdf|jpe?g|png)$/i.test(h) || /\/(page|feed|tag|category)\//.test(h) || doc.exclure?.test(h)) return;
    if (!vus.includes(h)) vus.push(h);
  });
  return vus.slice(0, MAX_SOUS_PAGES);
}

/** Texte découpé en morceaux d'au plus MORCEAU signes, coupés de préférence avant un intertitre. */
export function morceaux(texte: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const l of texte.split("\n")) {
    const coupe = cur.length > MORCEAU || (l.startsWith("## ") && cur.length > MORCEAU * 0.6);
    if (coupe && cur.trim()) { out.push(cur.trim()); cur = ""; }
    cur += l + "\n";
  }
  if (cur.trim()) out.push(cur.trim());
  return out.flatMap(m => m.length <= MORCEAU * 1.5 ? [m] : m.match(new RegExp(`[\\s\\S]{1,${MORCEAU}}(?=\\s|$)`, "g")) ?? [m]);
}

/* ─────────────────────────── Restructuration (IA) ─────────────────────────── */

const SYS = `On te donne le TEXTE d'une page du PROGRAMME OFFICIEL d'un·e candidat·e à la présidentielle (thème indiqué). Tu le RESTRUCTURES en idées claires, SANS RIEN INVENTER ni ajouter le moindre fait absent du texte.

Réponds en JSON STRICT :
{
  "context": "1 à 2 phrases : le constat/l'objectif du candidat sur ce thème (POURQUOI il propose ça), repris fidèlement du texte. Neutre.",
  "proposals": ["chaque PROPOSITION/idée concrète du texte, une par entrée, formulée clairement (verbatim ou légèrement condensé), factuelle"]
}

RÈGLES : reste FIDÈLE au texte (aucune invention, aucun ajout, aucune opinion). Capture TOUTES les propositions concrètes présentes (vise l'exhaustivité). Chaque proposition = 1 phrase claire. Si le texte est purement introductif, "proposals" peut être court.`;

/** Utilisé aussi par l'agent programmes-redacteur (même grain, même ton). */
export async function extractIdeas(theme: string, text: string): Promise<{ context: string | null; proposals: string[] }> {
  const requete = {
    model: "deepseek-chat", max_tokens: 3000, responseFormat: "json_object" as const,
    system: SYS, messages: [{ role: "user" as const, content: `THÈME : ${theme}\n\nTEXTE :\n${text}` }],
  };
  const resp = await resilientDeepSeek.createMessage(requete, { timeoutMs: 90000 })
    .catch(() => resilientDeepSeek.createMessage(requete, { timeoutMs: 90000, payant: true }));
  const t = resp.content[0]?.text ?? "";
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return { context: null, proposals: [] };
  try {
    const j = JSON.parse(m[0]);
    return {
      context: typeof j.context === "string" ? j.context.slice(0, 400) : null,
      proposals: Array.isArray(j.proposals) ? j.proposals.filter((p: any) => typeof p === "string" && p.trim().length > 8).map((p: string) => p.trim().slice(0, 320)) : [],
    };
  } catch { return { context: null, proposals: [] }; }
}

const SYS_THEMES = `On te donne un EXTRAIT du PROGRAMME OFFICIEL d'un candidat ou d'une candidate à l'élection présidentielle française (les intertitres du document sont marqués « ## »). Tu le RESTRUCTURES en idées claires, rangées par thème, SANS RIEN INVENTER.

Réponds en JSON STRICT :
{ "themes": [ { "theme": "intitulé court du thème", "context": "1 à 2 phrases : le constat ou l'objectif du candidat sur ce thème, repris fidèlement du texte (ou chaîne vide)", "proposals": ["une proposition concrète par entrée"] } ] }

RÈGLES ABSOLUES :
- FIDÉLITÉ : chaque proposition reprend le texte (mot pour mot ou légèrement condensé), sans aucun fait, chiffre, montant ou date absent de l'extrait. Aucune opinion.
- EXHAUSTIVITÉ : relève TOUTES les mesures concrètes de l'extrait (ce que le candidat s'engage à faire), y compris celles en liste. Ignore les appels aux dons, l'actualité, les attaques contre les adversaires et les phrases sans engagement.
- THÈMES : reprends les grands intitulés du document lui-même (« ## »), raccourcis s'ils sont longs (60 signes au plus). Si un THÈME IMPOSÉ est indiqué, mets tout sous ce seul thème. Si des THÈMES DÉJÀ UTILISÉS sont listés, réutilise exactement le même intitulé quand le sujet est le même. 12 thèmes au plus par extrait ; jamais un thème par proposition.
- Chaque proposition = une phrase claire, compréhensible seule (300 signes au plus).
- Extrait sans aucune mesure (sommaire, introduction, mentions) : { "themes": [] }.`;

/**
 * Appel IA PATIENT (13/12/2026) : quand toutes les lignées gratuites saturent, elles sont écartées
 * 5 min ; le relais payant (DeepSeek) peut être à sec. Avant, le passage abandonnait alors en
 * quelques secondes tous les documents restants (15 sur 19 le 13/12). On attend la fin de la
 * pause et on réessaie (4 fois au plus), le payant en dernier recours.
 */
async function appelPatient(requete: any, timeoutMs: number): Promise<string> {
  let derniere: any;
  for (let essai = 0; essai < 5; essai++) {
    try {
      const t = (await resilientDeepSeek.createMessage(requete, { timeoutMs })).content[0]?.text ?? "";
      if (t) return t;
    } catch (e: any) { derniere = e; }
    if (essai < 4) {
      console.warn(`    … IA gratuite saturée (${(derniere?.message || "réponse vide").slice(0, 80)}), nouvel essai dans 5 min 30`);
      await new Promise(r => setTimeout(r, 330000));
    }
  }
  const t = (await resilientDeepSeek.createMessage(requete, { timeoutMs, payant: true })).content[0]?.text ?? "";
  if (!t) throw derniere ?? new Error("réponse vide");
  return t;
}

type Theme = { theme: string; context: string; proposals: string[] };

/** Intitulé en capitales (titres de PDF : « VIVRE, ET PLUS SURVIVRE ») → casse de phrase. */
// Bornes Unicode : \b ignore les lettres accentuées (« d'état » ne serait jamais trouvé).
const NOMS_PROPRES: [RegExp, string][] = (["État", "France", "Europe", "République", "Union européenne", "OTAN", "UE", "SMIC"] as const)
  .map(m => [new RegExp(`(?<!\\p{L})${m.toLowerCase()}(?!\\p{L})`, "gu"), m]);
export const casseTitre = (t: string) => {
  if (/[a-zà-ÿ]/.test(t) || !/[A-ZÀ-Ý]{3}/.test(t)) return t;
  let s = t.charAt(0) + t.slice(1).toLowerCase();
  for (const [re, par] of NOMS_PROPRES) s = s.replace(re, par);
  return s;
};

async function restructurer(nom: string, extrait: string, imposes: { theme?: string; dejaVus: string[] }): Promise<Theme[]> {
  const entete = `CANDIDAT(E) : ${nom}\n${imposes.theme ? `THÈME IMPOSÉ : ${imposes.theme}\n` : ""}${imposes.dejaVus.length ? `THÈMES DÉJÀ UTILISÉS : ${imposes.dejaVus.join(" | ")}\n` : ""}`;
  const requete = {
    model: "deepseek-chat", max_tokens: 6000, responseFormat: "json_object" as const, sansReflexion: true,
    system: SYS_THEMES, messages: [{ role: "user" as const, content: `${entete}\nEXTRAIT :\n${extrait}` }],
  };
  const t = await appelPatient(requete, 150000);
  try {
    const j = JSON.parse(t.match(/\{[\s\S]*\}/)?.[0] || "{}");
    return (Array.isArray(j.themes) ? j.themes : []).map((x: any) => ({
      theme: casseTitre(String(imposes.theme || x.theme || "Propositions").replace(/\s+/g, " ").trim().slice(0, 120)),
      context: typeof x.context === "string" ? x.context.trim().slice(0, 500) : "",
      proposals: (Array.isArray(x.proposals) ? x.proposals : []).filter((p: any) => typeof p === "string" && p.trim().length > 12).map((p: string) => p.trim().slice(0, 400)),
    })).filter((x: Theme) => x.proposals.length);
  } catch { return []; }
}

const GRANDS_THEMES = ["Économie et budget", "Fiscalité", "Pouvoir d'achat et salaires", "Travail et emploi", "Retraites et protection sociale",
  "Santé", "Éducation", "Enseignement supérieur et recherche", "Logement", "Énergie", "Écologie et environnement", "Agriculture et alimentation",
  "Industrie et entreprises", "Transports", "Numérique", "Sécurité", "Justice", "Immigration", "Défense", "Europe", "Politique étrangère",
  "Institutions et démocratie", "Collectivités et territoires", "Outre-mer", "Culture et médias", "Égalité et droits", "Famille et solidarités", "Services publics"];

const SYS_REGROUPE = `On te donne la liste des thèmes tirés du programme d'un candidat à la présidentielle, avec le nombre de propositions de chacun. Beaucoup sont trop étroits (un thème par mesure). Regroupe-les en GRANDS THÈMES lisibles, comme un sommaire de programme.

Réponds en JSON STRICT : { "regroupement": { "<thème d'origine, recopié exactement>": "<grand thème>" } }
RÈGLES : chaque thème d'origine reçoit un grand thème ; 6 à 14 grands thèmes au total ; garde l'intitulé d'origine s'il est déjà large et parlant ; sinon prends de préférence dans cette liste : ${GRANDS_THEMES.join(", ")}. N'invente aucun sujet absent des thèmes donnés.`;

/** Thèmes trop émiettés (un par mesure) → grands thèmes. Rien n'est réécrit dans les propositions. */
async function regrouper<T extends { theme: string; ctx: string[]; props: string[]; url: string }>(themes: Map<string, T>): Promise<Map<string, T>> {
  const liste = [...themes.values()].filter(t => t.props.length);
  const nProps = liste.reduce((n, t) => n + t.props.length, 0);
  if (liste.length <= 14 && (liste.length <= 6 || nProps / liste.length >= 3)) return themes;
  try {
    const r = await appelPatient({
      model: "deepseek-chat", max_tokens: 3000, responseFormat: "json_object", sansReflexion: true, system: SYS_REGROUPE,
      messages: [{ role: "user", content: liste.map(t => `- ${t.theme} (${t.props.length})`).join("\n") }],
    }, 90000);
    const carte = JSON.parse(r.match(/\{[\s\S]*\}/)?.[0] || "{}").regroupement || {};
    const out = new Map<string, T>();
    for (const t of liste) {
      const grand = casseTitre(String(carte[t.theme] || t.theme).replace(/\s+/g, " ").trim().slice(0, 120));
      const k = norm(grand);
      const g = out.get(k);
      if (!g) out.set(k, { ...t, theme: grand, ctx: [...t.ctx], props: [...t.props] });
      else { g.props.push(...t.props); if (!g.ctx.length) g.ctx.push(...t.ctx); }
    }
    // Un constat écrit pour une seule mesure ne présente pas un grand thème qui en regroupe plusieurs.
    for (const g of out.values()) if (g.props.length > 1 && liste.filter(t => norm(String(carte[t.theme] || t.theme)) === norm(g.theme)).length > 2) g.ctx = [];
    console.log(`    regroupement : ${liste.length} thèmes → ${out.size}`);
    return out;
  } catch (e: any) { console.warn(`    ! regroupement impossible (${e.message}) : thèmes d'origine gardés`); return themes; }
}

/* ─────────────────────────── Un document ─────────────────────────── */

type Ligne = { id: string; candidate_id: string; theme: string; subsection: string | null; text: string; source_url: string; sort_order: number; updated_at: string; explanation?: string | null };
type Partie = { url: string; texte: string; themeImpose?: string };

/** Le texte officiel d'un document, en parties (une par page thème, ou le document entier). */
async function lireDocument(doc: DocProgramme): Promise<Partie[]> {
  if (doc.type === "pdf") return [{ url: doc.url, texte: await lirePdf(doc.url) }];
  const index = await lirePage(doc.url);
  if (doc.type === "page") return [{ url: doc.url, texte: index.texte }];
  const urls = index.html ? sousPages(index.html, doc) : [];
  if (!urls.length) throw new Error("aucune page thème trouvée sous l'index");
  const parties: Partie[] = [];
  for (const u of urls) {
    try {
      const p = await lirePage(u);
      if (p.texte.length >= 200) parties.push({ url: u, texte: p.texte, themeImpose: p.titre?.slice(0, 120) || undefined });
    } catch (e: any) { console.warn(`    ! ${u} : ${e.message}`); }
    await new Promise(r => setTimeout(r, 300));
  }
  sansHabillage(parties);
  return parties.filter(p => p.texte.length >= 200);
}

async function traiterDocument(c: { id: string; slug: string }, prog: Programme, doc: DocProgramme, rang: number): Promise<{ statut: "inchange" | "maj" | "echec"; n: number }> {
  let parties: Partie[];
  try { parties = await lireDocument(doc); }
  catch (e: any) { console.warn(`  ! ${doc.url} illisible : ${e.message}`); return { statut: "echec", n: 0 }; }
  const texteTotal = parties.map(p => p.texte).join("\n");
  if (texteTotal.length < 300) { console.warn(`  ! ${doc.url} : texte trop court (${texteTotal.length} signes) — page vide ou rendue en JavaScript`); return { statut: "echec", n: 0 }; }
  // Empreinte du document, suivie de celle de chaque page quand il en a plusieurs.
  const marque = (p: Partie) => md5(`${p.url}\n${p.texte}`).slice(0, 12);
  const parPage = parties.length > 1 && parties.every(p => p.themeImpose);
  const empreinte = `texte:${md5(texteTotal)}`;
  const empreinteComplete = parPage ? `${empreinte} pages:${parties.map(marque).join(",")}` : empreinte;
  const urls = [...new Set(parties.map(p => p.url))];

  const { data: avant } = await supabase.from("programmes_sources").select("methode").eq("source_url", doc.url).maybeSingle();
  const { count: enBase } = await supabase.from("candidate_proposals").select("id", { count: "exact", head: true })
    .eq("candidate_id", c.id).in("source_url", urls);
  const avantTexte = avant?.methode?.split(" pages:")[0];
  const pagesConnues = new Set((avant?.methode?.split(" pages:")[1] ?? "").split(",").filter(Boolean));
  if (!FORCE && avantTexte === empreinte && (enBase ?? 0) > 0) {
    console.log(`  = ${doc.titre} : inchangé (${enBase} lignes)`);
    if (!SEC) await supabase.from("programmes_sources").update({ traite_le: new Date().toISOString(), methode: empreinteComplete }).eq("source_url", doc.url);
    return { statut: "inchange", n: enBase ?? 0 };
  }
  console.log(`  ★ ${doc.titre} : ${!avant ? "nouveau" : avantTexte === empreinte ? "réécriture forcée" : "texte modifié"} — ${parties.length} partie(s), ${texteTotal.length} signes`);
  if (SEC) return { statut: "maj", n: 0 };

  // Restructuration, partie par partie, morceau par morceau.
  const themes = new Map<string, { theme: string; ctx: string[]; props: string[]; url: string }>();
  let rejetees = 0, pagesGardees = 0;
  for (const partie of parties) {
    // Page inchangée : ses lignes en base sont reprises telles quelles (même texte = même « ? »).
    if (parPage && !FORCE && pagesConnues.has(marque(partie))) {
      const { data: l } = await supabase.from("candidate_proposals").select("theme, subsection, text")
        .eq("candidate_id", c.id).eq("source_url", partie.url).order("sort_order").limit(1000);
      const theme = l?.[0]?.theme;
      if (theme && l!.length < 1000 && l!.every(x => x.theme === theme) && !themes.has(norm(theme))) {
        themes.set(norm(theme), { theme, url: partie.url,
          ctx: l!.filter(x => x.subsection === CONTEXT_MARK).map(x => x.text),
          props: l!.filter(x => x.subsection !== CONTEXT_MARK).map(x => x.text) });
        pagesGardees++;
        continue;
      }
    }
    for (const extrait of morceaux(partie.texte).slice(0, MAX_MORCEAUX)) {
      if (extrait.length < 150) continue;
      const dejaVus = [...themes.values()].map(t => t.theme).slice(-30);
      let res: Theme[] = [];
      try { res = await restructurer(prog.nom, extrait, { theme: partie.themeImpose, dejaVus }); }
      catch (e: any) { console.warn(`    ! IA indisponible : ${e.message} — document laissé tel quel`); return { statut: "echec", n: 0 }; }
      for (const t of res) {
        const k = norm(t.theme);
        const g = themes.get(k) ?? { theme: t.theme, ctx: [], props: [], url: partie.url };
        // Garde-fou : un chiffre absent du texte officiel = proposition rejetée (jamais publiée).
        for (const p of t.proposals) {
          if (chiffresAbsents(p, partie.texte).length) { rejetees++; continue; }
          g.props.push(p);
        }
        if (t.context && !chiffresAbsents(t.context, partie.texte).length && g.ctx.length < 1) g.ctx.push(t.context);
        themes.set(k, g);
      }
      await new Promise(r => setTimeout(r, 300));
    }
  }

  const groupes = parPage ? themes : await regrouper(themes);
  const maintenant = new Date().toISOString();
  const lignes: Ligne[] = [];
  let ordre = rang * 10000;
  for (const g of groupes.values()) {
    if (!g.props.length) continue;
    if (g.ctx[0]) lignes.push({ id: md5(`${c.id}|ctx|${norm(g.theme)}`), candidate_id: c.id, theme: g.theme, subsection: CONTEXT_MARK, text: g.ctx[0], source_url: g.url, sort_order: ordre++, updated_at: maintenant });
    for (const p of g.props) lignes.push({ id: md5(`${c.id}|${norm(p)}`), candidate_id: c.id, theme: g.theme, subsection: null, text: p, source_url: g.url, sort_order: ordre++, updated_at: maintenant });
  }
  const uniques = [...new Map(lignes.map(l => [l.id, l])).values()];
  if (uniques.filter(l => l.subsection !== CONTEXT_MARK).length < 3) {
    console.warn(`  ! ${doc.titre} : ${uniques.length} ligne(s) seulement après restructuration — l'ancien contenu est gardé`);
    return { statut: "echec", n: 0 };
  }

  // Les « ? » des propositions inchangées sont gardés (même texte = même identifiant).
  const expl = new Map<string, string>();
  for (let de = 0; ; de += 1000) {   // le serveur renvoie 1 000 lignes au plus par appel
    const { data: anciennes, error: eExpl } = await supabase.from("candidate_proposals").select("id, explanation")
      .eq("candidate_id", c.id).in("source_url", urls).not("explanation", "is", null).order("id").range(de, de + 999);
    if (eExpl) { console.error(`  ! lecture des « ? » : ${eExpl.message} — document laissé tel quel`); return { statut: "echec", n: 0 }; }
    for (const a of anciennes ?? []) expl.set(a.id, a.explanation);
    if ((anciennes ?? []).length < 1000) break;
  }
  for (const l of uniques) l.explanation = expl.get(l.id) ?? null;

  const { error: eDel } = await supabase.from("candidate_proposals").delete().eq("candidate_id", c.id).in("source_url", urls);
  if (eDel) { console.error(`  ! suppression : ${eDel.message}`); return { statut: "echec", n: 0 }; }
  for (let i = 0; i < uniques.length; i += 500) {
    const { error } = await supabase.from("candidate_proposals").upsert(uniques.slice(i, i + 500), { onConflict: "id" });
    if (error) { console.error(`  ! écriture : ${error.message}`); return { statut: "echec", n: 0 }; }
  }
  const nProps = uniques.filter(l => l.subsection !== CONTEXT_MARK).length;
  await supabase.from("programmes_sources").upsert({
    source_url: doc.url, candidate_id: c.id, titre: doc.titre, statut: "programme", nb_propositions: nProps, methode: empreinteComplete, traite_le: maintenant,
  }, { onConflict: "source_url" });
  console.log(`    → ${nProps} propositions, ${groupes.size} thèmes, ${pagesGardees} page(s) inchangée(s) gardée(s), ${expl.size} « ? » repris, ${rejetees} rejetée(s) (chiffre absent du texte)`);
  return { statut: "maj", n: nProps };
}

/* ─────────────────────────── Passage ─────────────────────────── */

export async function syncCandidateProposals() {
  console.log(`--- PROGRAMMES ÉCRITS DES CANDIDATS${FORCE ? " [FORCE]" : ""}${SEC ? " [SEC]" : ""} ---`);
  const { data: candidats, error } = await supabase.from("presidential_candidates").select("id, slug, full_name").eq("status", "declared");
  if (error) throw error;
  const bilan = { inchange: 0, maj: 0, echec: 0 };
  const echecs: string[] = [];
  // Ordre : documents jamais repris d'abord, puis les moins récemment relus. L'étape du cron est
  // bornée (30 min) : un gros document toujours en tête ferait sinon attendre les autres indéfiniment.
  const travaux = (candidats ?? []).flatMap(c => PROGRAMS[c.slug] && (!SEUL || c.slug === SEUL)
    ? PROGRAMS[c.slug].docs.map((doc, i) => ({ c, prog: PROGRAMS[c.slug], doc, i })) : []);
  const { data: lus } = await supabase.from("programmes_sources").select("source_url, traite_le").in("source_url", travaux.map(t => t.doc.url));
  const lu = new Map((lus ?? []).map((x: any) => [x.source_url, x.traite_le as string]));
  travaux.sort((a, b) => (lu.get(a.doc.url) ?? "").localeCompare(lu.get(b.doc.url) ?? ""));
  for (const { c, prog, doc, i } of travaux) {
    console.log(`> ${c.full_name}`);
    const r = await traiterDocument(c, prog, doc, i);
    bilan[r.statut]++;
    if (r.statut === "echec") echecs.push(`${c.full_name} — ${doc.url}`);
  }
  for (const slug of Object.keys(PROGRAMS)) if (!(candidats ?? []).some(c => c.slug === slug)) console.log(`(i) ${slug} n'est plus « declared » : programme non relu.`);
  console.log(`--- TERMINÉ : ${bilan.maj} document(s) mis à jour, ${bilan.inchange} inchangé(s), ${bilan.echec} en échec. ---`);
  // Un document illisible ne bloque pas les autres, mais le passage le signale (annotation GitHub).
  for (const e of echecs) console.log(`::warning title=Programme illisible::${e}`);
  return bilan;
}

if (process.argv[1] && process.argv[1].endsWith("sync-candidate-proposals.ts")) {
  syncCandidateProposals().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
}
