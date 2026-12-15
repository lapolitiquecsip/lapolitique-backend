import "dotenv/config";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supabase } from "../../config/supabase.js";
import { igGet } from "../../lib/instagram.js";
import { mediaBanni } from "../../lib/medias-bannis.js";
import { aExecuter, aRevoir, demander, executee, informer, noter, passage } from "../../lib/qg.js";
import { abonnesInstagram, abonnesTikTok, chercherInstagram, chercherTikTok, enFrancais, type Recherche, type VideoTrouvee } from "../../lib/social/chasse.js";
import { lireCompte, urlCompte } from "../../lib/social/lecteurs.js";
import { appelerTreg } from "../../lib/treg.js";
import { attacherTache, consigneReelV4, quandParis, reserverCreneauReel } from "../../lib/agenda.js";

/**
 * Iris 3 — la chasseuse de formats (08/12/2026, demande d'Hippolyte : « il est essentiel que l'agent de veille soit
 * le plus boosté possible : récupérer les TikTok / contenus qui surperforment pour qu'on s'en inspire et qu'on fasse
 * les mêmes à notre sauce … un agent qui analyse en temps réel les comptes Instagram et TikTok et ajuste les stratégies »).
 *
 * Ce script est la partie SANS IA (GitHub Actions, déclenché par pg_cron) ; l'intelligence est Iris, un agent Codex
 * (abonnement ChatGPT d'Hippolyte, `codex:iris` sur le serveur) qui reçoit des tâches QG — PAS de Gemini gratuit pour
 * ça (décision d'Hippolyte du 08/12).
 *
 *   --chasse      (7 h 40 et 16 h 40, heure de Paris) : recherches TikTok et Instagram par mots-clés de la niche
 *                 (fixes en rotation + noms tirés des idées ★★★★★ de Lucie) et posts exceptionnels des comptes suivis
 *                 → on garde ce qui SURPERFORME : vues ÷ abonnés de l'auteur ≥ 3 (le signal « format » : un petit compte
 *                 qui fait de grosses vues), ou S ≥ 2 pour un compte suivi. Les meilleures sont PRÉPARÉES pour être
 *                 regardées : vidéo téléchargée, planche « accroche » (0 à 4 s, image par demi-seconde), planche
 *                 « déroulé » (12 images), nombre de coupes (rythme), sous-titres TikTok → stockage `publications/iris/`.
 *                 Puis UNE tâche pour Iris : les regarder, les décomposer, les ranger dans la bibliothèque de formats,
 *                 proposer un plan de reel « à notre sauce ». Les créateurs qui surperforment 2 fois en 30 jours sont
 *                 proposés à la veille (✅ WhatsApp), une fois par semaine au plus.
 *   --direct      (toutes les heures, 7 h-22 h) : NOS posts Instagram (API officielle, gratuit) et TikTok (Treg, 0,0005 $)
 *                 des 7 derniers jours, courbe de démarrage heure par heure dans iris_nos_posts. Un post qui DÉCOLLE
 *                 (≥ 2 × notre normale au même âge) ou qui CALE (≤ 0,4 × après 3 h) → tâche pour Iris (une fois).
 *   --dossier     : le dossier de travail d'Iris en JSON (pépites prêtes, formats, nos posts, chiffres).
 *   --enregistrer <fichier.json> : Iris range ses analyses, ses formats, ses hypothèses et l'étiquette de nos posts.
 *   --formats     : recalcule les scores « chez nous » des formats et des hypothèses (aussi à chaque --direct).
 *   --croisement  : les chiffres « les autres × nous » du dossier (écart avec la niche, piliers, formats, suivi de la stratégie).
 *   --decisions   : les choix d'Hippolyte sur la sélection (demande « choisir_sujet ») → tâche Edgar (reel kit v4) ; aussi à
 *                   chaque --direct, et lancé par le co-CEO dès qu'il choisit.
 *   --bilan       : le bilan du compte seul (rangé dans iris_bilans ; envoyé sauf --muet).
 *   --muet        : (avec --chasse / --enregistrer) écrit le compte rendu au lieu de l'envoyer sur WhatsApp.
 *
 * 09/12 (Hippolyte) : chaque chasse et chaque analyse d'Iris = un compte rendu WhatsApp (qg_messages, sans bouton) ;
 * le matin, le BILAN DU COMPTE (chaque post des 7 derniers jours : marche / normal / ne marche pas, au même âge que nos
 * posts précédents ; abonnés ; visites du site) rangé dans iris_bilans, puis expliqué par Iris (« bilan » du fichier) ;
 * un post qui décolle ou cale = message immédiat.
 *
 * Iris 3.1 (08/12, cahier « Agent 01 » d'Hippolyte) : score d'anomalie = vues ÷ MÉDIANE des 20 derniers posts de
 * l'auteur (lus d'un seul appel), bonus « débat » (partages + commentaires) ÷ vues ; 4 piliers éditoriaux ;
 * hypothèses mesurées (iris_hypotheses, la mémoire évolutive) ; J+1/J+3/J+7 et tunnel réseaux → site dans le dossier.
 *
 * Budget : poste « veille » (2 $ par mois au plus, accord d'Hippolyte du 08/12). Environ 1,30 $ par mois prévus.
 * Neutralité : la veille sert la FORME (accroches, rythme, formats). Une vidéo d'un autre compte n'est jamais une source
 * factuelle, on ne reprend jamais ses images, sa musique ni son texte.
 */
const AGENT = "tache:back:iris-chasse.yml";
const IRIS = "codex:iris";
const ARG = (n: string) => process.argv.includes(n);
const VAL = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const BUCKET = "publications";
const COMPTE_IG = process.env.INSTAGRAM_USER_ID || "17841472097024685";

const paris = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
const aujourdhui = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const mediane = (v: number[]) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
const jourDeLAnnee = () => Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 1)) / 864e5);

/* ─────────────────────────────── Réglages de la chasse ─────────────────────────────── */

/** Mots-clés de la niche (politique française expliquée aux 18-34 ans), en rotation. */
const MOTS_TIKTOK = [
  "politique france", "assemblée nationale", "présidentielle 2027", "député", "loi expliquée", "actu politique",
  "sénat", "gouvernement", "candidat 2027", "comprendre la politique", "apprendre sur tiktok politique", "budget de l'état",
  "49.3", "premier ministre", "élection présidentielle", "vote assemblée", "réforme", "impôts france",
];
const MOTS_INSTAGRAM = ["politique française", "présidentielle 2027", "assemblée nationale", "actu politique", "loi expliquée", "candidat 2027"];
/** ratio = vues ÷ abonnés (signal de secours) ; outlier = vues ÷ médiane des 20 derniers posts de l'auteur (le vrai
 *  signal d'anomalie, Iris 3.1 : un compte qui fait toujours 400 k n'a rien d'exceptionnel à 400 k). */
const SEUILS = {
  tiktok: { vues: 30_000, ratio: 3, outlier: 3 },
  instagram: { vues: 20_000, ratio: 2, outlier: 2.5 },
  ageJours: 7,   // 09/12 : « moins d'une semaine max »
};
/** Les 4 piliers éditoriaux (cahier « Agent 01 » du 08/12) : chaque pépite, plan et post y est rattaché. */
export const PILIERS = {
  portefeuille: "Portefeuille et vie quotidienne : ce qu'une loi ou un budget change concrètement (montants, droits, dates)",
  preuve_vote: "La preuve par le vote : une déclaration ou une actu confrontée aux votes réels (fiches députés/sénateurs du site)",
  local: "Radar local et pouvoir citoyen : commune, budget local, pétitions qui montent, ce que chacun peut faire",
  route_2027: "Route vers 2027 et coulisses du pouvoir : candidats, programmes, règles méconnues des institutions",
} as const;
const pilierDe = (x: unknown) => { const s = String(x ?? "").toLowerCase().replace(/[^a-z0-9_]/g, ""); return s in PILIERS ? s : null; };
/** Notre propre compte (jamais une pépite) et pseudo TikTok (qg_etat « iris_nos_comptes » ou IRIS_TIKTOK). */
const NOUS = { instagram: "lapolitiquecestsimple.fr", tiktok: process.env.IRIS_TIKTOK || "" };

async function nosComptes() {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", "iris_nos_comptes").maybeSingle();
  const v: any = data?.valeur ?? {};
  return { instagram: v.instagram || NOUS.instagram, tiktok: v.tiktok || NOUS.tiktok || "lapolitiquecestsimple" };
}

/** Noms propres tirés des idées ★★★★★ / ★★★★☆ de Lucie (48 h) : ce dont la niche parle aujourd'hui. */
async function motsDuJour(max = 3): Promise<string[]> {
  const depuis = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  const { data } = await supabase.from("veille_posts").select("titre, importance").gte("jour", depuis).gte("importance", 4).order("importance", { ascending: false }).limit(40);
  const compte = new Map<string, number>();
  const VIDES = new Set(["La", "Le", "Les", "Un", "Une", "Des", "Ce", "Cette", "En", "Au", "Aux", "Pour", "Sur", "Après", "Avant", "Avec", "Projet", "Loi"]);
  for (const r of data ?? []) {
    const t = String((r as any).titre ?? "");
    for (const m of t.matchAll(/\b([A-ZÉÈÀÂÎÔÛ][\p{L}'’-]+(?:\s+(?:de\s+|du\s+|la\s+|d['’])?[A-ZÉÈÀÂÎÔÛ][\p{L}'’-]+)+)/gu)) {
      const nom = m[1].trim();
      if (VIDES.has(nom.split(/\s+/)[0])) continue;
      compte.set(nom, (compte.get(nom) ?? 0) + Number((r as any).importance ?? 4));
    }
  }
  return [...compte.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, max);
}

/* ─────────────────────────────── Chasse ─────────────────────────────── */

type Candidate = VideoTrouvee & {
  requetes: string[]; origine: "recherche" | "suivi"; s?: number | null; ratio?: number | null; note?: number;
  outlier?: number | null; mediane_auteur?: number | null; debat?: number | null; velocite?: number | null;
};

const ageHeures = (v: { publie_le: string | null }) => (v.publie_le ? Math.max(0.5, (Date.now() - Date.parse(v.publie_le)) / 3600e3) : 120);

/**
 * Note de classement (Iris 3.1) = log10(vues) × √force × fraîcheur × bonus « débat » × bonus enregistrements.
 *   force   : l'outlier (vues ÷ médiane de l'auteur) quand on l'a ; sinon le ratio vues ÷ abonnés, compté moitié
 *             (moins sûr) ; pour un compte suivi, son écart S à sa normale.
 *   débat   : (partages + commentaires) ÷ vues — en politique, ce qui fait réagir et circuler compte plus que le like.
 *   fraîcheur (vélocité) : un post de moins de 24 h est encore en train de monter, son outlier est sous-estimé.
 */
function noteDe(v: Candidate): number {
  const vues = Math.max(1, v.vues ?? 1);
  const force = v.outlier != null ? v.outlier
    : v.s != null && v.origine === "suivi" ? Math.max(1, v.s * 2)
    : v.ratio != null ? Math.max(1, v.ratio / 2) : 1.5;
  const h = ageHeures(v);
  const fraicheur = h < 24 ? 1.3 : h < 72 ? 1.15 : h < 168 ? 1 : 0.85;
  const debat = v.vues ? ((v.partages ?? 0) + (v.commentaires ?? 0)) / v.vues : 0;
  const garde = v.vues ? (v.enregistrements ?? 0) / v.vues : 0;
  return Number((Math.log10(vues) * Math.sqrt(Math.min(force, 100)) * fraicheur * (1 + Math.min(debat * 20, 1)) * (1 + Math.min(garde * 10, 0.3))).toFixed(3));
}

/** Médiane des vues des 20 derniers posts de l'auteur, sans le post étudié (5 posts chiffrés au moins). */
function medianeAuteur(publications: { post_id: string; vues: number | null; publie_le: string | null }[], sauf: string): number | null {
  const v = publications.filter(p => p.post_id !== sauf && p.vues != null && p.vues > 0)
    .sort((a, b) => String(b.publie_le ?? "").localeCompare(String(a.publie_le ?? ""))).slice(0, 20).map(p => Number(p.vues));
  return v.length >= 5 ? mediane(v) : null;
}

async function chasse() {
  const recherches: { plateforme: string; motcle: string; outil: string | null; n: number; erreur: string | null; usd: number }[] = [];
  const trouvees = new Map<string, Candidate>();
  const soir = paris().getHours() >= 12;
  const dynamiques = await motsDuJour(soir ? 2 : 3);
  const tour = jourDeLAnnee() * 2 + (soir ? 1 : 0);
  const fixesTT = Array.from({ length: soir ? 3 : 6 }, (_, i) => MOTS_TIKTOK[(tour * 6 + i) % MOTS_TIKTOK.length]);
  const fixesIG = Array.from({ length: soir ? 1 : 2 }, (_, i) => MOTS_INSTAGRAM[(tour * 2 + i) % MOTS_INSTAGRAM.length]);
  const diag: Record<string, unknown> = {};
  const nous = await nosComptes();

  const ajouter = (r: Recherche, plateforme: string, motcle: string) => {
    recherches.push({ plateforme, motcle, outil: r.outil, n: r.videos.length, erreur: r.erreur, usd: r.usd });
    if (r.outil && r.brut && !diag[r.outil]) diag[r.outil] = JSON.stringify(r.brut).slice(0, 1500);
    for (const v of r.videos) {
      const k = `${v.plateforme}:${v.post_id}`;
      const c = trouvees.get(k);
      if (c) { if (!c.requetes.includes(motcle)) c.requetes.push(motcle); continue; }
      trouvees.set(k, { ...v, requetes: [motcle], origine: "recherche" });
    }
  };
  for (const m of [...dynamiques, ...fixesTT]) ajouter(await chercherTikTok(m), "tiktok", m);
  for (const m of [...dynamiques.slice(0, 1), ...fixesIG]) ajouter(await chercherInstagram(m), "instagram", m);

  // Tri : récent, en français, pas nous, pas un média banni, assez de vues.
  const limite = Date.now() - SEUILS.ageJours * 864e5;
  const prometteuses = [...trouvees.values()].filter(v => {
    if (!v.vues || v.vues < SEUILS[v.plateforme].vues) return false;
    if (v.publie_le && Date.parse(v.publie_le) < limite) return false;
    if (v.auteur && [nous.instagram, nous.tiktok].includes(v.auteur.toLowerCase())) return false;
    if (mediaBanni(v.url, v.auteur, v.auteur_nom)) return false;
    return enFrancais(v);
  }).sort((a, b) => (b.vues ?? 0) - (a.vues ?? 0));

  // Profil des auteurs des plus vues (14 au plus par passage) : UN appel rend les abonnés ET leurs 30 derniers posts
  // (TikTok 0,0005 $, Instagram gratuit) → outlier = vues ÷ médiane de leurs 20 derniers posts.
  let profils = 0, usdProfils = 0;
  const cache = new Map<string, { abonnes: number | null; publications: { post_id: string; vues: number | null; publie_le: string | null }[] }>();
  for (const v of prometteuses) {
    if (!v.auteur) continue;
    const k = `${v.plateforme}:${v.auteur}`;
    if (!cache.has(k)) {
      if (profils >= 22) continue;   // 09/12 : « ça doit en analyser plus »
      profils++;
      const c = await lireCompte(v.plateforme, v.auteur);
      usdProfils += c.usd;
      if (c.ok) cache.set(k, { abonnes: c.abonnes, publications: c.publications });
      else if (v.plateforme === "tiktok" && v.auteur_abonnes == null) { const r = await abonnesTikTok(v.auteur); usdProfils += r.usd; cache.set(k, { abonnes: r.abonnes, publications: [] }); }
      else cache.set(k, { abonnes: v.plateforme === "instagram" && v.auteur_abonnes == null ? await abonnesInstagram(v.auteur) : null, publications: [] });
    }
    const c = cache.get(k)!;
    if (v.auteur_abonnes == null) v.auteur_abonnes = c.abonnes;
    v.mediane_auteur = medianeAuteur(c.publications, v.post_id);
  }
  const retenues: Candidate[] = [];
  for (const v of prometteuses) {
    const s = SEUILS[v.plateforme];
    v.ratio = v.auteur_abonnes ? Number(((v.vues ?? 0) / Math.max(v.auteur_abonnes, 1)).toFixed(2)) : null;
    v.outlier = v.mediane_auteur ? Number(((v.vues ?? 0) / Math.max(v.mediane_auteur, 1)).toFixed(2)) : null;
    v.debat = v.vues ? Number((((v.partages ?? 0) + (v.commentaires ?? 0)) / v.vues).toFixed(4)) : null;
    v.velocite = v.vues ? Math.round(v.vues / ageHeures(v)) : null;
    // Outlier connu : c'est LUI qui décide. Sinon le ratio vues ÷ abonnés ; sinon seulement les très grosses vues.
    const garde = v.outlier != null ? v.outlier >= s.outlier
      : v.ratio != null ? v.ratio >= s.ratio
      : (v.vues ?? 0) >= s.vues * 5;
    if (garde) { v.note = noteDe(v); retenues.push(v); }
  }

  // Les posts exceptionnels des comptes suivis (déjà relevés et notés par iris-veille, gratuit).
  const { data: scores } = await supabase.from("iris_scores").select("publication, s").gte("s", 2).gte("calcule_le", new Date(Date.now() - 4 * 864e5).toISOString()).order("s", { ascending: false }).limit(15);
  if (scores?.length) {
    const { data: pubs } = await supabase.from("iris_publications").select("id, plateforme, post_id, url, publie_le, format, legende, duree_s, miniature, dernier, compte").in("id", scores.map((s: any) => s.publication));
    const { data: comptes } = await supabase.from("iris_comptes").select("id, pseudo, nom, abonnes").in("id", [...new Set((pubs ?? []).map((p: any) => p.compte))]);
    const parId = new Map((comptes ?? []).map((c: any) => [c.id, c]));
    for (const p of (pubs ?? []) as any[]) {
      if (p.plateforme === "linkedin") continue;
      const c: any = parId.get(p.compte) ?? {};
      const s = Number(scores.find((x: any) => x.publication === p.id)?.s ?? 0);
      const d = p.dernier ?? {};
      const v: Candidate = {
        plateforme: p.plateforme, post_id: p.post_id, url: p.url, auteur: c.pseudo ?? null, auteur_nom: c.nom ?? null, auteur_abonnes: c.abonnes ?? null,
        publie_le: p.publie_le, duree_s: p.duree_s, legende: p.legende ?? "", miniature: p.miniature, video: null, langue: "fr", region: null,
        vues: d.vues ?? null, likes: d.likes ?? null, commentaires: d.commentaires ?? null, partages: d.partages ?? null, enregistrements: d.enregistrements ?? null,
        requetes: ["comptes suivis"], origine: "suivi", s, ratio: c.abonnes && d.vues ? Number((d.vues / c.abonnes).toFixed(3)) : null,
      };
      (v as any).format = p.format;
      v.note = noteDe(v);
      retenues.push(v);
    }
  }

  // Enregistrement : nouvelles pépites, chiffres rafraîchis pour celles déjà connues (statut et analyse intacts).
  const cles = retenues.map(v => v.post_id);
  const { data: connues } = cles.length ? await supabase.from("iris_pepites").select("plateforme, post_id, statut").in("post_id", cles) : { data: [] as any[] };
  const deja = new Map((connues ?? []).map((c: any) => [`${c.plateforme}:${c.post_id}`, c.statut]));
  const videosDirectes = new Map<string, string>();
  for (const v of retenues) {
    if (v.video) videosDirectes.set(`${v.plateforme}:${v.post_id}`, v.video);
    const ligne: Record<string, unknown> = {
      plateforme: v.plateforme, post_id: v.post_id, url: v.url, auteur: v.auteur, auteur_nom: v.auteur_nom, auteur_abonnes: v.auteur_abonnes,
      publie_le: v.publie_le, format: (v as any).format ?? (v.plateforme === "tiktok" ? "video" : "reel"), duree_s: v.duree_s, legende: v.legende.slice(0, 2200),
      miniature: v.miniature, vues: v.vues, likes: v.likes, commentaires: v.commentaires, partages: v.partages, enregistrements: v.enregistrements,
      ratio: v.ratio ?? null, s: v.s ?? null, note: v.note ?? null, origine: v.origine, requetes: v.requetes, vu_le: new Date().toISOString(),
      outlier: v.outlier ?? null, mediane_auteur: v.mediane_auteur ?? null,
      debat: v.debat ?? (v.vues ? Number((((v.partages ?? 0) + (v.commentaires ?? 0)) / v.vues).toFixed(4)) : null),
      velocite: v.velocite ?? (v.vues ? Math.round(v.vues / ageHeures(v)) : null),
    };
    if (!deja.has(`${v.plateforme}:${v.post_id}`)) ligne.statut = "nouvelle";
    const { error } = await supabase.from("iris_pepites").upsert(ligne, { onConflict: "plateforme,post_id" });
    if (error) throw new Error(`iris_pepites : ${error.message}`);
  }

  // Les meilleures nouvelles sont préparées (3 le matin, 2 l'après-midi ; un auteur à la fois ; 1 compte suivi au plus).
  const { data: nouvelles } = await supabase.from("iris_pepites").select("*").eq("statut", "nouvelle").gte("vu_le", new Date(Date.now() - 2 * 864e5).toISOString()).order("note", { ascending: false }).limit(40);
  const choix: any[] = [];
  const auteurs = new Set<string>();
  const { data: dejaVus } = await supabase.from("iris_pepites").select("auteur").in("statut", ["prete", "analysee"]).gte("cree_le", new Date(Date.now() - 7 * 864e5).toISOString());
  for (const a of dejaVus ?? []) if ((a as any).auteur) auteurs.add((a as any).auteur);
  for (const p of (nouvelles ?? []) as any[]) {
    if (choix.length >= (soir ? 4 : 5)) break;   // 09/12 : plus de vidéos préparées pour Iris
    if (p.auteur && auteurs.has(p.auteur)) continue;
    if (p.origine === "suivi" && choix.some(c => c.origine === "suivi")) continue;
    choix.push(p); if (p.auteur) auteurs.add(p.auteur);
  }
  let preparees = 0;
  for (const p of choix) {
    await supabase.from("iris_pepites").update({ statut: "a_preparer" }).eq("id", p.id);
    const medias = await preparer(p, videosDirectes.get(`${p.plateforme}:${p.post_id}`) ?? null);
    p.medias = medias;
    await supabase.from("iris_pepites").update({ medias, statut: "prete" }).eq("id", p.id);
    preparees++;
  }

  await proposerCreateurs();
  // Le matin : le bilan du compte (chaque post qui marche / ne marche pas), expliqué ensuite par Iris.
  const bilan = soir ? null : await bilanCompte().catch(e => { console.log(`Bilan du compte : ${(e as Error).message}`); return null; });
  const tache = await confierAnalyse(!!bilan);
  const usd = recherches.reduce((t, r) => t + r.usd, 0) + usdProfils;
  const echecs = recherches.filter(r => r.erreur && !r.n);
  await supabase.from("qg_etat").upsert({
    cle: "iris_chasse",
    valeur: { le: new Date().toISOString(), dynamiques, recherches, trouvees: trouvees.size, prometteuses: prometteuses.length, retenues: retenues.length, avec_outlier: retenues.filter(v => v.outlier != null).length, preparees, profils, usd: Number(usd.toFixed(5)), tache, exemples_bruts: diag },
    maj_le: new Date().toISOString(),
  });
  console.log(`Chasse : ${recherches.length} recherches (${dynamiques.join(", ") || "aucun nom du jour"}), ${trouvees.size} vidéos vues, ${prometteuses.length} prometteuses, ${retenues.length} pépites, ${preparees} préparées, ${profils} profils lus, coût ${usd.toFixed(4)} $.`);
  for (const r of echecs) console.log(`  ✗ ${r.plateforme} « ${r.motcle} » : ${r.erreur}`);
  await rapporterChasse({ soir, vues: trouvees.size, retenues, preparees: choix, usd, echecs: echecs.length, recherches: recherches.length, bilan, tache })
    .catch(e => console.log(`Compte rendu WhatsApp : ${(e as Error).message}`));
  if (recherches.length && echecs.length / recherches.length > 0.6) await passage(AGENT, "panne", `Chasse d'Iris : ${echecs.length}/${recherches.length} recherches sans résultat (${echecs[0].erreur})`);
  else await passage(AGENT, "ok", `Chasse : ${retenues.length} pépites, ${preparees} préparées pour Iris.`);
}

/* ─────────────────────────────── Préparation des vidéos ─────────────────────────────── */

const outil = (cmd: string) => { try { execFileSync(cmd, ["-version"], { stdio: "ignore" }); return true; } catch { try { execFileSync(cmd, ["--version"], { stdio: "ignore" }); return true; } catch { return false; } } };
const FONTE = ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"].find(f => existsSync(f));

async function telecharger(url: string, fichier: string): Promise<boolean> {
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", referer: "https://www.tiktok.com/" }, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) return false;
    const b = Buffer.from(await r.arrayBuffer());
    if (b.length < 50_000 || b.length > 150_000_000) return false;
    writeFileSync(fichier, b);
    return true;
  } catch { return false; }
}

async function envoyer(chemin: string, fichier: string, type = "image/jpeg"): Promise<string | null> {
  const { error } = await supabase.storage.from(BUCKET).upload(chemin, readFileSync(fichier), { contentType: type, upsert: true });
  if (error) { console.log(`  stockage ${chemin} : ${error.message}`); return null; }
  return supabase.storage.from(BUCKET).getPublicUrl(chemin).data.publicUrl;
}

/** Planche d'images horodatées (tile), à partir de la vidéo. */
function planche(video: string, instants: number[], colonnes: number, lignes: number, sortie: string, dossier: string): boolean {
  const cadre = "scale=270:480:force_original_aspect_ratio=decrease,pad=270:480:(ow-iw)/2:(oh-ih)/2:color=black";
  const images: string[] = [];
  instants.forEach((t, i) => {
    const f = join(dossier, `${sortie.replace(/\W/g, "")}-${String(i).padStart(2, "0")}.jpg`);
    const etiquette = FONTE ? `,drawtext=fontfile=${FONTE}:text='${t.toFixed(1).replace(".", ",")} s':x=10:y=10:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=6` : "";
    for (const filtre of [cadre + etiquette, cadre]) {
      try { execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(t), "-i", video, "-frames:v", "1", "-vf", filtre, "-q:v", "4", f], { stdio: "ignore", timeout: 60_000 }); break; } catch { /* sans texte au second essai */ }
    }
    if (existsSync(f)) images.push(f);
  });
  if (!images.length) return false;
  const liste = join(dossier, `${sortie}.txt`);
  writeFileSync(liste, images.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"));
  try {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", liste, "-vf", `tile=${colonnes}x${lignes}:padding=6:color=white`, "-frames:v", "1", "-q:v", "3", join(dossier, `${sortie}.jpg`)], { stdio: "ignore", timeout: 120_000 });
    return existsSync(join(dossier, `${sortie}.jpg`));
  } catch { return false; }
}

/** Nombre de changements de plan (détection de scène ffmpeg) : le rythme du montage, mesuré. */
function coupes(video: string): number | null {
  // showinfo écrit sur la sortie d'erreur : une ligne « pts_time: » par changement de plan détecté.
  const r = spawnSync("ffmpeg", ["-hide_banner", "-i", video, "-vf", "select='gt(scene,0.3)',showinfo", "-an", "-f", "null", "-"], { encoding: "utf8", timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || typeof r.stderr !== "string") return null;
  return (r.stderr.match(/pts_time:/g) ?? []).length;
}

/**
 * Le RYTHME d'une vidéo, mesuré (10/12/2026, étude des comptes TikTok faits à l'IA demandée par Hippolyte) :
 *  - coupes_t : chaque vrai changement de plan (scène > 0,3) ;
 *  - changements_t : chaque changement visible à l'écran (scène > 0,12 : texte qui apparaît, animation, zoom) —
 *    c'est le rythme d'un motion design, où il y a peu de vraies coupes mais beaucoup de changements ;
 *  - plan_moyen_s / plan_median_s, intervalle médian entre deux changements, nombre de changements dans les 3 premières
 *    secondes (l'accroche), et le rythme par tranche de 5 s (pour voir s'il accélère ou ralentit).
 */
function rythmeVideo(video: string, d: number) {
  const temps = (seuil: number) => {
    const r = spawnSync("ffmpeg", ["-hide_banner", "-i", video, "-vf", `select='gt(scene,${seuil})',showinfo`, "-an", "-f", "null", "-"], { encoding: "utf8", timeout: 240_000, maxBuffer: 64 * 1024 * 1024 });
    if (r.error || typeof r.stderr !== "string") return null;
    return [...r.stderr.matchAll(/pts_time:([0-9.]+)/g)].map(m => Number(Number(m[1]).toFixed(2)));
  };
  // micro_t (seuil 0,04) : les changements progressifs d'un motion design (fondus, textes qui glissent, zooms) que le
  // seuil 0,12 ne voit pas — sans lui, une vidéo très animée semblait « immobile » (relevé du 10/12).
  const coupes_t = temps(0.3), changements_t = temps(0.12), micro_t = temps(0.04);
  if (!coupes_t || !changements_t) return null;
  const ecarts = (t: number[]) => [0, ...t, d].slice(1).map((x, i) => Number((x - [0, ...t][i]).toFixed(2))).filter(x => x > 0.05);
  const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const plans = ecarts(coupes_t), pas = ecarts(changements_t);
  const tranches = Array.from({ length: Math.ceil(d / 5) }, (_, i) => changements_t.filter(t => t >= i * 5 && t < (i + 1) * 5).length);
  return {
    duree_s: Number(d.toFixed(1)), coupes: coupes_t.length, changements: changements_t.length,
    plan_moyen_s: plans.length ? Number((d / plans.length).toFixed(2)) : null, plan_median_s: med(plans),
    changement_median_s: med(pas), changements_par_s: Number((changements_t.length / Math.max(d, 1)).toFixed(2)),
    changements_0_3s: changements_t.filter(t => t < 3).length, premier_changement_s: changements_t[0] ?? null,
    par_tranche_5s: tranches, coupes_t: coupes_t.slice(0, 120), changements_t: changements_t.slice(0, 200),
    micro_par_s: micro_t ? Number((micro_t.length / Math.max(d, 1)).toFixed(2)) : null,
    micro_median_s: micro_t ? med(ecarts(micro_t)) : null,
    micro_par_tranche_5s: micro_t ? Array.from({ length: Math.ceil(d / 5) }, (_, i) => micro_t.filter(t => t >= i * 5 && t < (i + 1) * 5).length) : null,
  };
}

function duree(video: string): number | null {
  try { return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { encoding: "utf8", timeout: 30_000 }).trim()) || null; } catch { return null; }
}

async function preparer(p: any, videoDirecte: string | null): Promise<Record<string, unknown>> {
  const medias: Record<string, unknown> = { couverture: p.miniature ?? null };
  const dossier = mkdtempSync(join(tmpdir(), "iris-"));
  const base = `iris/${p.plateforme}-${p.post_id}`;
  try {
    // Couverture recopiée chez nous (les liens des CDN expirent en quelques heures).
    if (p.miniature && await telecharger(p.miniature, join(dossier, "couverture.jpg")).catch(() => false)) medias.couverture = await envoyer(`${base}/couverture.jpg`, join(dossier, "couverture.jpg")) ?? p.miniature;
    const estVideo = ["video", "reel"].includes(p.format) || p.plateforme === "tiktok";
    if (estVideo && outil("ffmpeg")) {
      const video = join(dossier, "video.mp4");
      let ok = !!videoDirecte && await telecharger(videoDirecte, video);
      if (!ok && p.url && outil("yt-dlp")) {
        try { execFileSync("yt-dlp", ["-q", "--no-warnings", "-f", "mp4/best[height<=1080]/best", "-o", video, p.url], { stdio: "ignore", timeout: 180_000 }); ok = existsSync(video); } catch { ok = false; }
      }
      if (ok) {
        const d = duree(video) ?? Number(p.duree_s) ?? 30;
        medias.duree = Math.round(d);
        const accroche = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4].filter(t => t < d - 0.1);
        const deroule = Array.from({ length: 12 }, (_, i) => Number((Math.min(4, d * 0.1) + (d - Math.min(4, d * 0.1)) * (i + 0.5) / 12).toFixed(1)));
        if (planche(video, accroche, 4, 2, "accroche", dossier)) medias.accroche = await envoyer(`${base}/accroche.jpg`, join(dossier, "accroche.jpg"));
        if (planche(video, deroule, 4, 3, "deroule", dossier)) medias.deroule = await envoyer(`${base}/deroule.jpg`, join(dossier, "deroule.jpg"));
        // La miniature des CDN TikTok répond souvent 403 : la couverture est alors tirée de la vidéo (image à 1 s).
        if (!String(medias.couverture ?? "").includes("/storage/v1/")) {
          try {
            execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(Math.min(1, d / 2)), "-i", video, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "3", join(dossier, "couverture.jpg")], { stdio: "ignore", timeout: 60_000 });
            medias.couverture = await envoyer(`${base}/couverture.jpg`, join(dossier, "couverture.jpg")) ?? medias.couverture;
          } catch { /* on garde le lien d'origine */ }
        }
        const c = coupes(video);
        if (c != null) { medias.coupes = c; medias.coupes_par_s = Number((c / Math.max(d, 1)).toFixed(2)); }
        const ry = rythmeVideo(video, d);
        if (ry) medias.rythme = ry;
      } else medias.erreur = "vidéo non téléchargée (planches impossibles) : couverture et légende seulement";
    }
    // Sous-titres TikTok (ce qui est DIT : l'accroche orale, la structure) — 0,0019 $.
    if (p.plateforme === "tiktok" && p.url && (Number(p.duree_s) || 60) <= 300) {
      const r = await appelerTreg("scrapecreators.x.v1-tiktok-video-transcript", { url: p.url, language: "fr" }, { maxUsd: 0.004, poste: "veille" });
      if (r.ok === true) {
        const brut = r.sortie?.transcript_only_text ?? r.sortie?.transcript ?? "";
        const t = typeof brut === "string" ? brut : Array.isArray(brut) ? brut.map((x: any) => x?.text ?? "").join(" ") : "";
        const propre = t.split("\n").filter(l => !/-->|^WEBVTT|^\d+$/.test(l.trim())).join(" ").replace(/\s+/g, " ").trim().slice(0, 5000);
        if (propre) medias.transcription = propre;
      }
    }
  } catch (e) {
    medias.erreur = String((e as Error).message).slice(0, 200);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
  return medias;
}

/* ─────────────────────────────── Étude de comptes de référence (rythme) ─────────────────────────────── */

/**
 * `--etudier pseudo1,pseudo2 [--par 4] [--nous 3]` (10/12/2026) : pour chaque compte TikTok, ses vidéos les plus vues des
 * 60 derniers jours sont téléchargées et mesurées (planches accroche / déroulé, transcription, RYTHME seconde par seconde),
 * rangées comme pépites (origine « reference_rythme ») ; `--nous N` mesure aussi nos N derniers TikTok pour comparer.
 * Le tout est résumé dans qg_etat « iris_etude_rythme » (dossier de l'étude) pour Iris (Codex) sur le serveur.
 * Tourne sur GitHub (ffmpeg, yt-dlp) : iris-chasse.yml, mode « etudier ».
 */
async function etudier(pseudos: string[], par: number, nous: number) {
  const etude: any = { le: new Date().toISOString(), comptes: [], nous: [] };
  for (const pseudo of pseudos) {
    const c = await lireCompte("tiktok", pseudo);
    if (!c.ok) { etude.comptes.push({ pseudo, erreur: "raison" in c ? c.raison : "compte illisible" }); continue; }
    const recents = c.publications.filter(x => !x.publie_le || Date.now() - Date.parse(x.publie_le) < 60 * 864e5);
    const mediane = medianeAuteur(recents, "");
    const top = [...recents].sort((a, b) => (b.vues ?? 0) - (a.vues ?? 0)).slice(0, par);
    const videos: any[] = [];
    for (const v of top) {
      const ligne: Record<string, unknown> = {
        plateforme: "tiktok", post_id: v.post_id, url: v.url, auteur: pseudo, auteur_nom: c.nom, auteur_abonnes: c.abonnes, publie_le: v.publie_le,
        format: "video", duree_s: v.duree_s, legende: (v.legende ?? "").slice(0, 2200), miniature: v.miniature, vues: v.vues, likes: v.likes,
        commentaires: v.commentaires, partages: v.partages, enregistrements: v.enregistrements, origine: "reference_rythme", requetes: ["étude rythme"],
        vu_le: new Date().toISOString(), mediane_auteur: mediane, outlier: mediane && v.vues ? Number((v.vues / mediane).toFixed(2)) : null,
        ratio: c.abonnes && v.vues ? Number((v.vues / c.abonnes).toFixed(2)) : null,
      };
      const medias = await preparer({ ...ligne }, null);
      await supabase.from("iris_pepites").upsert({ ...ligne, medias, statut: "prete" }, { onConflict: "plateforme,post_id" });
      videos.push({ url: v.url, vues: v.vues, partages: v.partages, enregistrements: v.enregistrements, publie_le: v.publie_le, legende: (v.legende ?? "").split("\n")[0].slice(0, 120),
        rythme: medias.rythme ?? null, transcription: medias.transcription ?? null, accroche: medias.accroche ?? null, deroule: medias.deroule ?? null, erreur: medias.erreur ?? null });
      console.log(`  ${pseudo} ${v.url} : ${(medias.rythme as any)?.changements_par_s ?? "?"} changements/s`);
    }
    etude.comptes.push({ pseudo, nom: c.nom, abonnes: c.abonnes, mediane_vues: mediane, videos });
  }
  if (nous > 0) {
    const { data } = await supabase.from("iris_nos_posts").select("post_id, url, publie_le, legende, duree_s, miniature, dernier").eq("plateforme", "tiktok").order("publie_le", { ascending: false }).limit(nous);
    for (const p of data ?? []) {
      const medias = await preparer({ plateforme: "tiktok", post_id: `nous-${p.post_id}`, url: p.url, format: "video", miniature: p.miniature, duree_s: p.duree_s }, null);
      etude.nous.push({ url: p.url, publie_le: p.publie_le, legende: String(p.legende ?? "").split("\n")[0].slice(0, 120), vues: (p.dernier as any)?.vues ?? null, rythme: medias.rythme ?? null, accroche: medias.accroche ?? null, deroule: medias.deroule ?? null });
    }
  }
  await supabase.from("qg_etat").upsert({ cle: "iris_etude_rythme", valeur: etude, maj_le: new Date().toISOString() });
  console.log(`Étude : ${etude.comptes.reduce((n: number, c: any) => n + (c.videos?.length ?? 0), 0)} vidéos de référence, ${etude.nous.length} des nôtres.`);
}

/* ─────────────────────────────── Créateurs à suivre ─────────────────────────────── */

const semaine = () => { const d = paris(); const j = (d.getDay() + 6) % 7; d.setDate(d.getDate() - j); return d.toISOString().slice(0, 10); };

/** Un créateur qui surperforme 2 fois en 30 jours (2 vidéos différentes) est proposé à la veille (une fois par semaine). */
async function proposerCreateurs() {
  const cle = `iris-createurs-${semaine()}`;
  const { data: deja } = await supabase.from("qg_demandes").select("id").eq("cle", cle).maybeSingle();
  if (deja) return;
  const { data } = await supabase.from("iris_pepites").select("plateforme, auteur, auteur_nom, auteur_abonnes, ratio").eq("origine", "recherche").gte("cree_le", new Date(Date.now() - 30 * 864e5).toISOString()).not("auteur", "is", null);
  const par = new Map<string, { plateforme: string; auteur: string; nom: string | null; abonnes: number | null; n: number; ratios: number[] }>();
  for (const p of (data ?? []) as any[]) {
    const k = `${p.plateforme}:${String(p.auteur).toLowerCase()}`;
    const x = par.get(k) ?? { plateforme: p.plateforme, auteur: p.auteur, nom: p.auteur_nom, abonnes: p.auteur_abonnes, n: 0, ratios: [] };
    x.n++; if (p.ratio) x.ratios.push(Number(p.ratio));
    par.set(k, x);
  }
  const { data: connus } = await supabase.from("iris_comptes").select("plateforme, pseudo");
  const suivis = new Set((connus ?? []).map((c: any) => `${c.plateforme}:${String(c.pseudo).toLowerCase()}`));
  const candidats = [...par.entries()].filter(([k, x]) => x.n >= 2 && !suivis.has(k)).map(([, x]) => x).sort((a, b) => b.n - a.n).slice(0, 8);
  if (!candidats.length) return;
  const { data: ins } = await supabase.from("iris_comptes").insert(candidats.map(c => ({
    plateforme: c.plateforme, pseudo: c.auteur, nom: c.nom, url: urlCompte(c.plateforme as any, c.auteur), categorie: "decouverte", statut: "propose", ajoute_par: "iris", abonnes: c.abonnes,
    notes: `${c.n} vidéos qui surperforment en 30 jours (ratio vues ÷ abonnés médian ${mediane(c.ratios).toFixed(1)})`,
  }))).select("id");
  // Même action que la liste d'origine : iris-veille.ts applique le ✅ (comptes « suivis ») et les ✏️.
  await demander({
    agent: "tache:back:instagram-apprentissage.yml", equipe: "marketing", action: "valider_veille_comptes", cle,
    titre: `Iris : ${candidats.length} créateur${candidats.length > 1 ? "s" : ""} de notre niche qui surperforment, à ajouter à la veille ?`,
    resume: "Trouvés par la recherche du matin : au moins 2 vidéos chacun bien au-delà de leur nombre d'abonnés ce mois-ci. ✅ = les suivre chaque jour · ✏️ « retire tiktok x » · ❌ = non.",
    apercu: {
      texte: candidats.map(c => `• ${c.plateforme} @${c.auteur}${c.nom ? ` (${c.nom})` : ""}${c.abonnes ? `, ${c.abonnes.toLocaleString("fr-FR")} abonnés` : ""} — ${c.n} vidéos qui surperforment, ×${mediane(c.ratios).toFixed(1)} leurs abonnés`).join("\n"),
      ids: (ins ?? []).map((x: any) => x.id),
    },
    risque: "faible", expire_dans_heures: 6 * 24,
  });
}

/* ─────────────────────────────── Tâche pour Iris ─────────────────────────────── */

const CONSIGNE_ANALYSE = `Analyse des vidéos qui SURPERFORMENT dans notre niche (partie A de ta consigne ~/lpcs/consignes/iris.md). Dossier : \`npx tsx src/scripts/marketing/iris-chasse.ts --dossier --sortie ~/lpcs/iris/dossier.json\` (dans ~/lpcs/travail/lapolitique-backend). Télécharge chaque planche (accroche, déroulé, couverture) avec curl et REGARDE-les ; lis légende, chiffres, sous-titres, coupes par seconde. Décompose chaque vidéo, range-la dans la bibliothèque de formats, puis \`--enregistrer\` ton fichier JSON. Ensuite mets à jour ~/lpcs/iris/playbook.md et, si un format le justifie, UNE demande \`plan_reel\` à Hippolyte (à notre sauce, neutre, sourcé). OBLIGATOIRE pour finir (partie G) : croise ce que tu as appris avec NOS chiffres (\`croisement\` du dossier) et écris la stratégie pour notre compte (\`strategie\` : à faire, à continuer, à arrêter, chacun justifié par un chiffre de notre compte), en tête du playbook ; garde au moins 2 hypothèses en test ; étiquette nos posts publiés. ENFIN, OBLIGATOIRE (partie H) : la SÉLECTION, 3 à 5 sujets repris des vidéos qui ont surperformé il y a moins de 7 jours, refaisables à notre sauce avec nos sources officielles (champ \`selection\` du fichier) : Hippolyte en choisit un sur WhatsApp et le reel se fait.`;

const CONSIGNE_BILAN = `BILAN DU COMPTE (partie F de ta consigne) : le bilan chiffré du jour est dans le dossier (\`bilan_du_jour\`, les jours d'avant et TES explications d'avant dans \`bilans_14j\`). Pour CHAQUE post des 7 derniers jours, dis en une phrase pourquoi il marche ou ne marche pas (sujet, accroche, couverture, format, heure, pilier), en t'appuyant sur les chiffres ; compare avec tes bilans précédents (ce qui se confirme, ce qui change) et tire UNE leçon au plus. Écris-le dans "bilan" de ton fichier \`--enregistrer\` : il part tel quel sur WhatsApp à Hippolyte, en français clair, sans jargon.`;

async function confierAnalyse(bilan = false): Promise<string | null> {
  const { count } = await supabase.from("iris_pepites").select("id", { count: "exact", head: true }).eq("statut", "prete");
  if (!count && !bilan) return null;
  const consigne = [count ? CONSIGNE_ANALYSE : null, bilan ? CONSIGNE_BILAN : null].filter(Boolean).join("\n\n");
  const { data: ouverte } = await supabase.from("qg_taches").select("id, consigne").eq("agent", IRIS).in("statut", ["a_faire", "en_cours"]).eq("parametres->>origine", "iris-chasse").limit(1);
  if (ouverte?.length) {
    if (bilan && !String(ouverte[0].consigne).includes("BILAN DU COMPTE")) await supabase.from("qg_taches").update({ consigne: `${ouverte[0].consigne}\n\n${CONSIGNE_BILAN}` }).eq("id", ouverte[0].id);
    return ouverte[0].id;
  }
  const { data, error } = await supabase.from("qg_taches").insert({ agent: IRIS, consigne, donnee_par: "iris-chasse", parametres: { origine: "iris-chasse", pretes: count ?? 0, bilan, jour: aujourdhui() } }).select("id").single();
  if (error) throw new Error(`qg_taches : ${error.message}`);
  return data.id;
}

/* ─────────────────────────────── Direct : nos posts ─────────────────────────────── */

async function mesuresIG(id: string, format: string): Promise<Record<string, number>> {
  let reste = format === "reel"
    ? ["reach", "views", "likes", "comments", "saved", "shares", "ig_reels_avg_watch_time"]
    : ["reach", "views", "likes", "comments", "saved", "shares", "follows", "profile_visits"];
  for (let i = 0; i < 4 && reste.length; i++) {
    try {
      const r = await igGet(`${id}/insights`, { metric: reste.join(",") });
      return Object.fromEntries((r.data ?? []).map((x: any) => [x.name, Number(x.values?.[0]?.value ?? x.total_value?.value ?? 0)]));
    } catch (e) {
      const m = /support the (\w+) metric/.exec((e as Error).message);
      if (!m) return {};
      reste = reste.filter(x => x !== m[1]);
    }
  }
  return {};
}

type Point = { le: string; age_h: number; vues: number | null; portee?: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null; abonnements?: number | null; visionnage_ms?: number | null };

async function ranger(plateforme: "instagram" | "tiktok", post: { post_id: string; url: string | null; publie_le: string; format: string; legende: string; duree_s: number | null; miniature: string | null }, point: Point) {
  const { data: avant } = await supabase.from("iris_nos_posts").select("serie").eq("plateforme", plateforme).eq("post_id", post.post_id).maybeSingle();
  const serie: Point[] = (avant?.serie as Point[] | undefined) ?? [];
  const dernier = serie[serie.length - 1];
  // Un point par passage les 72 premières heures, puis un par jour.
  const ajouter = !dernier || point.age_h < 72 || point.age_h - dernier.age_h >= 20;
  const nouvelle = ajouter ? [...serie, point].slice(-150) : serie;
  await supabase.from("iris_nos_posts").upsert({ plateforme, ...post, legende: post.legende.slice(0, 2200), dernier: point, serie: nouvelle, maj_le: new Date().toISOString() }, { onConflict: "plateforme,post_id" });
}

/** Valeur d'un post à un âge donné, lue sur sa courbe (point le plus proche, à ± 35 %). */
function aLAge(serie: Point[], age: number, cle: "vues" | "portee"): number | null {
  let meilleur: Point | null = null;
  for (const p of serie) if (p[cle] != null && Math.abs(p.age_h - age) <= Math.max(0.6, age * 0.35) && (!meilleur || Math.abs(p.age_h - age) < Math.abs(meilleur.age_h - age))) meilleur = p;
  return meilleur ? Number(meilleur[cle]) : null;
}

/** Le point de la courbe le plus proche d'un âge (± 35 %), toutes mesures : J+1, J+3, J+7 et les hypothèses. */
function pointA(serie: Point[], age: number): Point | null {
  let meilleur: Point | null = null;
  for (const p of serie) if (Math.abs(p.age_h - age) <= Math.max(0.6, age * 0.35) && (!meilleur || Math.abs(p.age_h - age) < Math.abs(meilleur.age_h - age))) meilleur = p;
  return meilleur;
}
const resume = (p: Point | null) => p ? { age_h: Math.round(p.age_h), vues: p.vues, portee: p.portee ?? null, partages: p.partages, commentaires: p.commentaires, enregistrements: p.enregistrements, abonnements: p.abonnements ?? null } : null;

/**
 * Le tunnel réseaux → site → essai (liens de suivi ?via= du 02/12 et provenance Instagram/TikTok) : par réseau et
 * par jour, visites, inscriptions, clics vers les offres, paiements. Sert à mesurer quel post AMÈNE du monde.
 */
async function tunnel(jours: number) {
  const depuis = new Date(Date.now() - jours * 864e5).toISOString();
  const lignes: any[] = [];
  for (let page = 0; page < 20; page++) {
    const { data, error } = await supabase.from("site_events").select("at, kind, name, via, referrer, session")
      .gte("at", depuis).or("via.like.ig-%,via.like.tt-%,referrer.ilike.%instagram%,referrer.ilike.%tiktok%")
      .order("at").range(page * 1000, page * 1000 + 999);
    if (error) return { erreur: error.message.slice(0, 160) };
    lignes.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const reseau = (e: any) => (/^ig-/.test(e.via ?? "") || /instagram/i.test(e.referrer ?? "") ? "instagram" : "tiktok");
  const parJour = new Map<string, any>();
  for (const e of lignes) {
    const k = `${String(e.at).slice(0, 10)}|${reseau(e)}`;
    const j = parJour.get(k) ?? { jour: String(e.at).slice(0, 10), reseau: reseau(e), sessions: new Set<string>(), inscriptions: 0, clics_offres: 0, clics_paiement: 0, paiements: 0 };
    if (e.kind === "vue" && e.session) j.sessions.add(e.session);
    if (e.kind === "action" && e.name === "inscription") j.inscriptions++;
    if (e.kind === "action" && e.name === "clic_offres") j.clics_offres++;
    if (e.kind === "action" && e.name === "clic_paiement") j.clics_paiement++;
    if (e.kind === "action" && e.name === "paiement_reussi") j.paiements++;
    parJour.set(k, j);
  }
  const jours_ = [...parJour.values()].map(j => ({ ...j, sessions: j.sessions.size })).sort((a, b) => a.jour.localeCompare(b.jour));
  // Visites venues du réseau dans les 48 h suivant une date (attribution approchée à un post).
  const visites48 = (plateforme: string, debut: string) => {
    const t0 = Date.parse(debut), t1 = t0 + 48 * 3600e3;
    return new Set(lignes.filter(e => e.kind === "vue" && reseau(e) === plateforme && Date.parse(e.at) >= t0 && Date.parse(e.at) < t1).map(e => e.session)).size;
  };
  return { jours: jours_, visites48 };
}

async function direct() {
  const nous = await nosComptes();
  const depuis = Date.now() - 7 * 864e5;
  let ig = 0, tt = 0, usd = 0;
  // Instagram (officiel, gratuit).
  try {
    const r: any = await igGet(`${COMPTE_IG}/media`, { fields: "id,media_type,media_product_type,timestamp,permalink,caption,thumbnail_url,media_url", limit: 15 });
    for (const m of (r.data ?? []) as any[]) {
      const t = Date.parse(m.timestamp);
      if (t < depuis) continue;
      const format = m.media_product_type === "REELS" ? "reel" : m.media_type === "CAROUSEL_ALBUM" ? "carrousel" : "image";
      const s = await mesuresIG(m.id, format);
      await ranger("instagram", { post_id: m.id, url: m.permalink, publie_le: m.timestamp, format, legende: m.caption ?? "", duree_s: null, miniature: m.thumbnail_url ?? m.media_url ?? null }, {
        le: new Date().toISOString(), age_h: Number(((Date.now() - t) / 3600e3).toFixed(2)), vues: s.views ?? null, portee: s.reach ?? null, likes: s.likes ?? null,
        commentaires: s.comments ?? null, partages: s.shares ?? null, enregistrements: s.saved ?? null, abonnements: s.follows ?? null, visionnage_ms: s.ig_reels_avg_watch_time ?? null,
      });
      ig++;
    }
  } catch (e) { console.log(`Direct Instagram : ${(e as Error).message.slice(0, 160)}`); }
  // TikTok (Treg, 0,0005 $ par passage) : seulement si un post de moins de 7 jours existe, ou une fois toutes les 6 h.
  if (nous.tiktok) {
    const { data: etat } = await supabase.from("qg_etat").select("valeur").eq("cle", "iris_direct_tiktok").maybeSingle();
    const v: any = etat?.valeur ?? {};
    const recent = v.dernier_post && Date.now() - Date.parse(v.dernier_post) < 3 * 864e5;
    const lu = v.le ? Date.now() - Date.parse(v.le) : Infinity;
    if (recent || lu > 6 * 3600e3) {
      const c = await lireCompte("tiktok", nous.tiktok);
      usd += c.usd;
      if (c.ok) {
        let dernierPost: string | null = null;
        for (const p of c.publications) {
          if (!p.publie_le || Date.parse(p.publie_le) < depuis) continue;
          if (!dernierPost || p.publie_le > dernierPost) dernierPost = p.publie_le;
          await ranger("tiktok", { post_id: p.post_id, url: p.url, publie_le: p.publie_le, format: "video", legende: p.legende, duree_s: p.duree_s, miniature: p.miniature }, {
            le: new Date().toISOString(), age_h: Number(((Date.now() - Date.parse(p.publie_le)) / 3600e3).toFixed(2)), vues: p.vues, likes: p.likes,
            commentaires: p.commentaires, partages: p.partages, enregistrements: p.enregistrements,
          });
          tt++;
        }
        await supabase.from("qg_etat").upsert({ cle: "iris_direct_tiktok", valeur: { le: new Date().toISOString(), dernier_post: dernierPost, abonnes: c.abonnes, pseudo: nous.tiktok }, maj_le: new Date().toISOString() });
      } else if (/402|insufficient|budget|réseau|pas de jeton/i.test("raison" in c ? c.raison : "")) {
        console.log(`Direct TikTok : ${"raison" in c ? c.raison : "?"} (solde Treg ou budget : on réessaiera).`);
      } else if (!v.introuvable_signale) {
        await noter({ agent: AGENT, equipe: "marketing", genre: "attention", message: `Iris ne trouve pas notre compte TikTok « @${nous.tiktok} » (${"raison" in c ? c.raison : "?"}). Donne-moi le bon pseudo (le suivi en direct de TikTok attend).` });
        await supabase.from("qg_etat").upsert({ cle: "iris_direct_tiktok", valeur: { ...v, le: new Date().toISOString(), introuvable_signale: true, erreur: "raison" in c ? c.raison : null }, maj_le: new Date().toISOString() });
      }
    }
  }
  const alertes = await alertesDirect();
  const retours = await retoursPosts().catch(e => { console.log(`Retours : ${(e as Error).message}`); return 0; });
  // Les mesures « chez nous » (formats, hypothèses) suivent les courbes : recalculées à chaque passage, sans IA.
  await recalculerFormats().catch(e => console.log(`Formats : ${(e as Error).message}`));
  await recalculerHypotheses().catch(e => console.log(`Hypothèses : ${(e as Error).message}`));
  console.log(`Direct : ${ig} posts Instagram, ${tt} vidéos TikTok relevés, ${alertes} alerte(s), ${retours} retour(s), coût ${usd.toFixed(4)} $.`);
  await passage(AGENT, "ok", `Direct : ${ig + tt} posts suivis, ${alertes} alerte(s).`);
}

/** Décolle / cale : chaque post récent comparé à nos posts précédents AU MÊME ÂGE (même plateforme, même famille). */
async function alertesDirect(): Promise<number> {
  const { data } = await supabase.from("iris_nos_posts").select("*").gte("publie_le", new Date(Date.now() - 60 * 864e5).toISOString()).order("publie_le", { ascending: false });
  const posts = (data ?? []) as any[];
  let n = 0;
  for (const p of posts) {
    const d: Point | null = p.dernier;
    if (!d || d.age_h < 1 || d.age_h > 48) continue;
    const cle: "vues" | "portee" = p.plateforme === "instagram" && p.format !== "reel" ? "portee" : "vues";
    const valeur = d[cle];
    if (valeur == null) continue;
    const famille = (x: any) => (x.format === "reel" || x.format === "video" ? "video" : "image");
    const refs = posts.filter(x => x.id !== p.id && x.plateforme === p.plateforme && famille(x) === famille(p) && Date.parse(x.publie_le) < Date.parse(p.publie_le))
      .map(x => aLAge(x.serie ?? [], d.age_h, cle)).filter((v): v is number => v != null && v > 0);
    if (refs.length < 3) continue;
    const ref = mediane(refs);
    const ratio = valeur / Math.max(ref, 1);
    const etat = ratio >= 2 ? "decolle" : d.age_h >= 3 && ratio <= 0.4 ? "cale" : null;
    if (!etat || (p.alertes ?? []).includes(etat)) continue;
    const consigne = etat === "decolle"
      ? `EN DIRECT (partie C de ta consigne) : notre ${p.plateforme} ${p.format} « ${(p.legende ?? "").split("\n")[0].slice(0, 90)} » DÉCOLLE : ${Math.round(valeur)} ${cle} à ${d.age_h.toFixed(1)} h, soit ×${ratio.toFixed(1)} notre normale au même âge (${Math.round(ref)}, ${refs.length} posts). Comprends pourquoi (sujet, accroche, format, heure) et propose à Hippolyte UNE action qui en profite tant que c'est chaud (suite/partie 2 dans les 48 h, version TikTok/Instagram, story de relance, réponse aux commentaires) ; note la leçon.`
      : `EN DIRECT (partie C de ta consigne) : notre ${p.plateforme} ${p.format} « ${(p.legende ?? "").split("\n")[0].slice(0, 90)} » CALE : ${Math.round(valeur)} ${cle} à ${d.age_h.toFixed(1)} h, soit ×${ratio.toFixed(2)} notre normale au même âge (${Math.round(ref)}). Cherche la cause probable (couverture, accroche, heure, sujet) et note-la ; ne propose une action à Hippolyte que si elle est vraiment utile (pas de message sinon).`;
    await supabase.from("qg_taches").insert({ agent: IRIS, consigne, donnee_par: "iris-direct", parametres: { origine: "iris-direct", etat, plateforme: p.plateforme, post_id: p.post_id, url: p.url, age_h: d.age_h, valeur, reference: ref, ratio: Number(ratio.toFixed(2)), mesure: cle, dernier: d } });
    await supabase.from("iris_nos_posts").update({ alertes: [...(p.alertes ?? []), etat] }).eq("id", p.id);
    // Hippolyte le sait tout de suite (09/12) ; l'explication d'Iris suit.
    const quoi = cle === "portee" ? "comptes touchés" : "vues";
    await informer({ agent: AGENT, equipe: "marketing", cle: `iris-alerte-${p.plateforme}-${p.post_id}-${etat}`,
      texte: etat === "decolle"
        ? `🚀 Ton post ${RESEAU[p.plateforme]} « ${titrePost(p.legende)} » DÉCOLLE : ${nombre(valeur)} ${quoi} à ${d.age_h.toFixed(0)} h, ${fois(ratio)} notre normale au même âge.${p.url ? `\n${p.url}` : ""}\nIris regarde pourquoi et te propose comment en profiter tant que c'est chaud.`
        : `🐢 Ton post ${RESEAU[p.plateforme]} « ${titrePost(p.legende)} » CALE : ${nombre(valeur)} ${quoi} à ${d.age_h.toFixed(0)} h, ${fois(ratio)} notre normale au même âge.${p.url ? `\n${p.url}` : ""}\nIris cherche la cause (couverture, accroche, heure, sujet).` });
    n++;
  }
  return n;
}

/* ─────────────────────────────── Retour sur CHAQUE post (09/12) ─────────────────────────────── */
// Hippolyte, 09/12 : « des retours en temps réel sur la stratégie : ce post n'a pas marché, quoi améliorer pour la
// prochaine fois, et que ça auto-apprenne au fur et à mesure des posts ». À 24 h puis 48 h, chaque post est mesuré face
// à NOS posts au même âge (même plateforme, même famille) — sans IA ; à 48 h, Iris écrit le retour (pourquoi, à
// améliorer, à garder, leçon) avec `--retour` : WhatsApp, DAEDALUS, carnet contenu.md, playbook, leçons d'Edgar et Rose.
const VERDICT_RETOUR = (r: number | null) => r == null ? "sans_repere" : r >= 1.3 ? "marche" : r <= 0.7 ? "ne_marche_pas" : "normal";

async function retoursPosts(): Promise<number> {
  const { data } = await supabase.from("iris_nos_posts").select("*").gte("publie_le", new Date(Date.now() - 60 * 864e5).toISOString()).order("publie_le", { ascending: false });
  const posts = (data ?? []) as any[];
  const famille = (x: any) => (x.format === "reel" || x.format === "video" ? "video" : "image");
  let n = 0;
  for (const p of posts) {
    const d: Point | null = p.dernier;
    if (!d) continue;
    const retour = { ...(p.retour ?? {}) };
    let change = false;
    for (const age of [24, 48]) {
      const k = `h${age}`;
      if (retour[k] || d.age_h < age || d.age_h > age + 30) continue;
      const cle: "vues" | "portee" = p.plateforme === "instagram" && p.format !== "reel" ? "portee" : "vues";
      const pt = pointA(p.serie ?? [], age) ?? d;
      const valeur = pt[cle] ?? null;
      const refs = posts.filter(x => x.id !== p.id && x.plateforme === p.plateforme && famille(x) === famille(p) && Date.parse(x.publie_le) < Date.parse(p.publie_le))
        .map(x => aLAge(x.serie ?? [], age, cle)).filter((v): v is number => v != null && v > 0);
      // Courbes trop récentes (suivi depuis le 08/12) : repli sur la valeur la plus récente de nos posts plus vieux que cet
      // âge (repère « final », un peu exigeant : un post continue de monter après 48 h).
      const finals = refs.length >= 3 ? [] : posts.filter(x => x.id !== p.id && x.plateforme === p.plateforme && famille(x) === famille(p) && Date.parse(x.publie_le) < Date.parse(p.publie_le) && (x.dernier?.age_h ?? 0) >= age)
        .map(x => Number(x.dernier?.[cle])).filter(v => Number.isFinite(v) && v > 0);
      const ref = refs.length >= 3 ? mediane(refs) : finals.length >= 3 ? mediane(finals) : null;
      const repere = refs.length >= 3 ? "meme_age" : finals.length >= 3 ? "final" : null;
      const ratio = valeur != null && ref ? Number((valeur / ref).toFixed(2)) : null;
      retour[k] = { le: new Date().toISOString(), age_h: Math.round(pt.age_h), mesure: cle, valeur, normale: ref, ratio, verdict: VERDICT_RETOUR(ratio), repere, comparaisons: refs.length >= 3 ? refs.length : finals.length,
        partages: pt.partages ?? null, enregistrements: pt.enregistrements ?? null, commentaires: pt.commentaires ?? null, abonnements: pt.abonnements ?? null };
      change = true;
      if (age === 48) {
        const quoi = cle === "portee" ? "comptes touchés" : "vues";
        const v = retour[k];
        await supabase.from("qg_taches").insert({
          agent: IRIS, donnee_par: "iris-retours",
          consigne: `RETOUR 48 H (partie I de ta consigne) sur notre ${p.plateforme} ${p.format} « ${(p.legende ?? "").split("\n")[0].slice(0, 100)} » (${p.url ?? p.post_id}) : ${valeur ?? "?"} ${quoi} à 48 h, ${ratio != null ? `×${ratio} notre normale (${repere === "final" ? "valeur finale de nos posts précédents" : "au même âge"} : ${Math.round(ref!)})` : "pas encore assez de posts comparables"} ; ${v.partages ?? "?"} partages, ${v.enregistrements ?? "?"} enregistrements, ${v.commentaires ?? "?"} commentaires. Regarde le post (accroche, couverture, sujet, format, heure, légende), compare-le à nos meilleurs et à la niche, puis \`npx tsx src/scripts/marketing/iris-chasse.ts --retour <fichier.json>\` avec { "plateforme", "post_id", "verdict", "pourquoi", "a_ameliorer": ["…la prochaine fois…"], "garder": ["…"], "lecon": "une règle ou null" }. La leçon va aussi dans ~/lpcs/lecons/contenu.md (hypothèse si un seul post) et, si elle change la stratégie, dans le playbook.`,
          parametres: { origine: "retour-48h", plateforme: p.plateforme, post_id: p.post_id, url: p.url, retour: v },
        });
      }
    }
    if (change) { await supabase.from("iris_nos_posts").update({ retour }).eq("id", p.id); n++; }
  }
  return n;
}

/** Iris rend son retour sur un post : rangé, envoyé sur WhatsApp, leçon dans la mémoire partagée. */
async function enregistrerRetour(fichier: string) {
  const j = JSON.parse(readFileSync(fichier, "utf8"));
  const liste = Array.isArray(j) ? j : [j];
  for (const r of liste) {
    if (!r.post_id || !r.plateforme) throw new Error("retour : plateforme et post_id obligatoires");
    const { data: p } = await supabase.from("iris_nos_posts").select("id, url, legende, retour").eq("plateforme", r.plateforme).eq("post_id", String(r.post_id)).maybeSingle();
    if (!p) throw new Error(`retour : post inconnu ${r.plateforme} ${r.post_id}`);
    const analyse = { le: new Date().toISOString(), verdict: r.verdict ?? (p.retour as any)?.h48?.verdict ?? null, pourquoi: String(r.pourquoi ?? "").slice(0, 600),
      a_ameliorer: (r.a_ameliorer ?? []).map((x: any) => String(x).slice(0, 300)).slice(0, 4), garder: (r.garder ?? []).map((x: any) => String(x).slice(0, 300)).slice(0, 3), lecon: r.lecon ? String(r.lecon).slice(0, 400) : null };
    await supabase.from("iris_nos_posts").update({ retour: { ...((p.retour as any) ?? {}), analyse } }).eq("id", p.id);
    if (analyse.lecon) await supabase.from("instagram_lecons").insert({ source: "iris", lecon: analyse.lecon, preuve: { post: p.url, plateforme: r.plateforme, verdict: analyse.verdict, le: analyse.le } });
    const h48 = (p.retour as any)?.h48;
    const icone = analyse.verdict === "marche" ? "✅" : analyse.verdict === "ne_marche_pas" ? "❌" : "➖";
    await informer({ agent: AGENT, equipe: "marketing", cle: `iris-retour-${r.plateforme}-${r.post_id}`, texte: [
      `${icone} Retour 48 h — ${RESEAU[r.plateforme] ?? r.plateforme} « ${titrePost(p.legende)} »`,
      h48 ? `${nombre(h48.valeur)} ${h48.mesure === "portee" ? "comptes touchés" : "vues"}${h48.ratio != null ? `, ${fois(h48.ratio)} notre normale au même âge` : ""} · ${h48.partages ?? "?"} partages · ${h48.enregistrements ?? "?"} enregistrements` : "",
      analyse.pourquoi ? `Pourquoi : ${analyse.pourquoi}` : "",
      analyse.a_ameliorer.length ? `La prochaine fois :\n${analyse.a_ameliorer.map((x: string) => `• ${x}`).join("\n")}` : "",
      analyse.garder.length ? `À garder : ${analyse.garder.join(" ; ")}` : "",
      analyse.lecon ? `🧠 Leçon retenue (Edgar et Rose la liront) : ${analyse.lecon}` : "",
      p.url ?? "",
    ].filter(Boolean).join("\n") });
  }
  console.log(`${liste.length} retour(s) enregistré(s).`);
}

/* ─────────────────────────────── Comptes rendus WhatsApp et bilan du compte (09/12) ─────────────────────────────── */
// Demande d'Hippolyte du 09/12 : « je veux recevoir sur WhatsApp, chaque fois qu'Iris le fait, les résultats de sa chasse
// … son analyse doit analyser mon compte jour après jour, vérifier tel post qui marche, tel post qui marche pas ».
// Les messages passent par qg_messages (lib/qg.ts informer) : le co-CEO les envoie à la minute, sans bouton.

const RESEAU: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok" };
const nombre = (n: number | null | undefined) => n == null ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} M`
  : n >= 1e4 ? `${Math.round(n / 1e3)} k` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(".", ",")} k` : String(Math.round(n));
const fois = (x: number) => `×${x >= 10 ? Math.round(x) : x.toFixed(1).replace(".", ",")}`;
const titrePost = (l: string | null | undefined) => (l ?? "").split("\n")[0].replace(/\s+/g, " ").trim().slice(0, 70) || "(sans légende)";
const signe = (n: number) => (n > 0 ? `+${n}` : String(n));

/** Le compte rendu de chaque chasse : ce qui a été vu, les meilleures trouvailles (lien), les couvertures préparées. */
async function rapporterChasse(r: { soir: boolean; vues: number; retenues: Candidate[]; preparees: any[]; usd: number; echecs: number; recherches: number; bilan: string | null; tache: string | null }) {
  const top = [...r.retenues].sort((a, b) => (b.note ?? 0) - (a.note ?? 0)).slice(0, 6);
  const ligne = (v: any) => {
    const force = v.outlier != null ? `${fois(Number(v.outlier))} sa normale` : v.ratio != null ? `${fois(Number(v.ratio))} ses abonnés` : v.s != null ? `S ${Number(v.s).toFixed(1)}` : "";
    const debat = v.debat != null && v.debat >= 0.01 ? ` · débat ${(v.debat * 100).toFixed(1).replace(".", ",")} %` : "";
    return `• ${RESEAU[v.plateforme] ?? v.plateforme} @${v.auteur ?? "?"} — ${nombre(v.vues)} vues, ${force}${debat}\n   « ${titrePost(v.legende)} »\n   ${v.url ?? ""}`;
  };
  const texte = [
    `🔎 *Chasse ${r.soir ? "de l'après-midi" : "du matin"} d'Iris* — ${r.vues} vidéos regardées, *${r.retenues.length} qui surperforment*${r.preparees.length ? `, ${r.preparees.length} préparée${r.preparees.length > 1 ? "s" : ""} pour son analyse` : ""}.`,
    top.length ? `\n*Les meilleures :*\n${top.map(ligne).join("\n")}` : "\nRien d'assez fort cette fois (TikTok : 3 fois la normale de l'auteur au moins, Instagram : 2,5 fois).",
    r.echecs ? `\n⚠️ ${r.echecs}/${r.recherches} recherches sans réponse (Treg).` : "",
    r.bilan ? `\n${r.bilan}` : "",
    r.tache ? `\n🧠 Iris les analyse maintenant${r.bilan ? " et explique ton bilan post par post" : ""} : son compte rendu suit.` : "",
    `\nCoût de la chasse : ${r.usd.toFixed(3).replace(".", ",")} $.`,
  ].filter(Boolean).join("\n");
  const images = r.preparees.filter(p => p.medias?.couverture).slice(0, 3).map(p => ({
    url: p.medias.couverture as string,
    legende: `${RESEAU[p.plateforme] ?? p.plateforme} @${p.auteur ?? "?"} — ${nombre(p.vues)} vues${p.outlier ? `, ${fois(Number(p.outlier))} sa normale` : ""}`,
  }));
  if (ARG("--muet")) { console.log(texte); return; }
  await informer({ agent: AGENT, equipe: "marketing", texte, images, cle: `iris-chasse-${aujourdhui()}-${r.soir ? "soir" : "matin"}` });
}

type LigneBilan = {
  plateforme: string; post_id: string; url: string | null; titre: string; format: string; publie_le: string; age_h: number; mesure: string;
  valeur: number | null; normale: number | null; rapport: number | null; verdict: "marche" | "normal" | "ne_marche_pas" | "sans_repere"; repere: "meme_age" | "finale" | null;
  partages: number | null; commentaires: number | null; enregistrements: number | null; abonnements: number | null;
};

/**
 * Le bilan du compte, chaque matin, SANS IA : chaque post des 7 derniers jours comparé à nos posts précédents AU MÊME
 * ÂGE (même réseau, même famille vidéo / image) → ✅ marche (≥ 1,3 fois la normale), ➖ normal, ❌ ne marche pas (≤ 0,7) ;
 * abonnés (écart avec la veille) et visites du site venues des réseaux hier. Rangé dans iris_bilans ; Iris l'explique.
 */
async function bilanCompte(): Promise<string | null> {
  const { data } = await supabase.from("iris_nos_posts").select("plateforme, post_id, url, publie_le, format, legende, serie, dernier")
    .gte("publie_le", new Date(Date.now() - 90 * 864e5).toISOString()).order("publie_le", { ascending: false });
  const posts = (data ?? []) as any[];
  const famille = (x: any) => (x.format === "reel" || x.format === "video" ? "video" : "image");
  // Repère de secours (courbes suivies seulement depuis le 08/12) : pour un post de 48 h et plus, la valeur FINALE de nos
  // posts précédents (Instagram : historique instagram_posts ; TikTok : nos vidéos déjà suivies au-delà de 48 h).
  const { data: igHist } = await supabase.from("instagram_posts").select("media_id, format, portee, vues, publie_le").order("publie_le", { ascending: false }).limit(40);
  const finales = (p: any, cle: "vues" | "portee"): number[] => {
    const avant = (x: any) => Date.parse(x.publie_le) < Date.parse(p.publie_le);
    const suivis = posts.filter(x => x.post_id !== p.post_id && x.plateforme === p.plateforme && famille(x) === famille(p) && avant(x) && (x.dernier?.age_h ?? 0) >= 48)
      .map(x => Number(x.dernier?.[cle])).filter(v => v > 0);
    if (p.plateforme !== "instagram") return suivis;
    const hist = ((igHist ?? []) as any[]).filter(x => x.media_id !== p.post_id && avant(x) && famille({ format: x.format === "reel" ? "reel" : "image" }) === famille(p) && Date.now() - Date.parse(x.publie_le) > 48 * 3600e3)
      .map(x => Number(cle === "portee" ? x.portee : x.vues)).filter(v => v > 0);
    return [...suivis, ...hist];
  };
  const lignes: LigneBilan[] = [];
  for (const p of posts.filter(x => x.dernier && Date.parse(x.publie_le) > Date.now() - 7 * 864e5)) {
    const d: Point = p.dernier;
    const cle: "vues" | "portee" = p.plateforme === "instagram" && p.format !== "reel" ? "portee" : "vues";
    const valeur = d[cle] ?? null;
    const refs = posts.filter(x => x.post_id !== p.post_id && x.plateforme === p.plateforme && famille(x) === famille(p) && Date.parse(x.publie_le) < Date.parse(p.publie_le))
      .map(x => aLAge(x.serie ?? [], d.age_h, cle)).filter((v): v is number => v != null && v > 0);
    const secours = refs.length < 3 && d.age_h >= 48 ? finales(p, cle) : [];
    const normale = refs.length >= 3 ? Math.round(mediane(refs)) : secours.length >= 3 ? Math.round(mediane(secours)) : null;
    const rapport = valeur != null && normale ? Number((valeur / normale).toFixed(2)) : null;
    const verdict = rapport == null || d.age_h < 3 ? "sans_repere" : rapport >= 1.3 ? "marche" : rapport <= 0.7 ? "ne_marche_pas" : "normal";
    lignes.push({
      plateforme: p.plateforme, post_id: p.post_id, url: p.url, titre: titrePost(p.legende), format: p.format, publie_le: p.publie_le, age_h: Math.round(d.age_h),
      mesure: cle, valeur, normale, rapport, verdict, repere: refs.length >= 3 ? "meme_age" : normale != null ? "finale" : null, partages: d.partages ?? null, commentaires: d.commentaires ?? null,
      enregistrements: d.enregistrements ?? null, abonnements: d.abonnements ?? null,
    });
  }
  // Abonnés : Instagram (API officielle, gratuit) et TikTok (dernier relevé du direct) ; écart avec le bilan de la veille.
  const abonnes: Record<string, number | null> = { instagram: null, tiktok: null };
  try { abonnes.instagram = Number((await igGet(COMPTE_IG, { fields: "followers_count" }) as any).followers_count) || null; } catch { /* sans */ }
  const { data: tt } = await supabase.from("qg_etat").select("valeur").eq("cle", "iris_direct_tiktok").maybeSingle();
  abonnes.tiktok = Number((tt?.valeur as any)?.abonnes) || null;
  // 15/12 : le direct est en pause avec Treg ; l'Analyste relève nos abonnés toutes les 20 min (analyste_compte).
  const { data: rel } = await supabase.from("analyste_compte").select("plateforme, abonnes, releve_le").eq("projet", "lpcs")
    .in("plateforme", ["tiktok", "instagram"]).order("releve_le", { ascending: false }).limit(20);
  for (const k of ["tiktok", "instagram"] as const) {
    const r = ((rel ?? []) as any[]).find(x => x.plateforme === k && Number(x.abonnes) > 0);
    if (r && (k === "tiktok" || abonnes[k] == null)) abonnes[k] = Number(r.abonnes);
  }
  const { data: veille } = await supabase.from("iris_bilans").select("chiffres").lt("jour", aujourdhui()).order("jour", { ascending: false }).limit(1).maybeSingle();
  const avant: any = (veille?.chiffres as any)?.abonnes ?? {};
  // Le site : visites, inscriptions, paiements venus de chaque réseau HIER (jour UTC).
  const hier = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const t = await tunnel(2);
  const site = "jours" in t ? t.jours.filter((j: any) => j.jour === hier) : [];

  const icone = { marche: "✅", normal: "➖", ne_marche_pas: "❌", sans_repere: "⏳" } as const;
  const detail = (l: LigneBilan) => {
    const quoi = l.mesure === "portee" ? "comptes touchés" : "vues";
    const base = `${icone[l.verdict]} ${RESEAU[l.plateforme]} ${l.format} « ${l.titre} » — ${nombre(l.valeur)} ${quoi} à ${l.age_h} h`;
    const comp = l.rapport != null ? `, ${fois(l.rapport)} la normale (${nombre(l.normale)}${l.repere === "finale" ? ", résultat final de nos posts" : ""})`
      : l.age_h < 3 ? " (trop tôt)" : l.age_h < 48 ? " (repère au même âge pas encore prêt : verdict à 48 h)" : " (pas encore 3 posts pour comparer)";
    const pl = (n: number | null, mot: string) => (n ? `${n} ${mot}${n > 1 ? "s" : ""}` : "");
    const plus = [pl(l.partages, "partage"), pl(l.enregistrements, "enregistrement"), l.abonnements ? `${l.abonnements} abonné${l.abonnements > 1 ? "s" : ""} gagné${l.abonnements > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ");
    return `${base}${comp}${plus ? ` · ${plus}` : ""}`;
  };
  const ordre = { marche: 0, ne_marche_pas: 1, normal: 2, sans_repere: 3 } as const;
  const ab = (["instagram", "tiktok"] as const).filter(k => abonnes[k] != null)
    .map(k => `${RESEAU[k]} ${abonnes[k]!.toLocaleString("fr-FR")}${avant[k] != null ? ` (${signe(abonnes[k]! - Number(avant[k]))})` : ""}`);
  const vs = site.map((j: any) => `${RESEAU[j.reseau]} ${j.sessions} visite${j.sessions > 1 ? "s" : ""}${j.inscriptions ? `, ${j.inscriptions} inscription${j.inscriptions > 1 ? "s" : ""}` : ""}${j.paiements ? `, ${j.paiements} paiement${j.paiements > 1 ? "s" : ""}` : ""}`);
  const texte = [
    `📊 *Ton compte, bilan du ${new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" })}* (chaque post comparé à nos posts précédents au même âge)`,
    lignes.length ? [...lignes].sort((a, b) => ordre[a.verdict] - ordre[b.verdict]).map(detail).join("\n") : "Aucun post ces 7 derniers jours.",
    ab.length ? `Abonnés : ${ab.join(" · ")}` : "",
    `Venus sur le site hier : ${vs.length ? vs.join(" · ") : "personne depuis Instagram ni TikTok"}.`,
  ].filter(Boolean).join("\n");
  const chiffres = { posts: lignes, abonnes, site, hier };
  const { error } = await supabase.from("iris_bilans").upsert({ jour: aujourdhui(), chiffres, texte, maj_le: new Date().toISOString() }, { onConflict: "jour" });
  if (error) console.log(`iris_bilans : ${error.message}`);
  return texte;
}

/** Après l'analyse d'Iris (--enregistrer) : son compte rendu sur WhatsApp, en clair. */
async function rapporterAnalyse(j: any, n: { a: number; e: number; f: number; h: number }, bilan: string | null, strategie: any = null) {
  const analyses = ((j.analyses ?? []) as any[]).filter(x => x.id && !x.ecarter);
  const ecartees = ((j.analyses ?? []) as any[]).filter(x => x.id && x.ecarter);
  const ids = [...analyses, ...ecartees].map(x => x.id);
  const { data } = ids.length ? await supabase.from("iris_pepites").select("id, plateforme, auteur, url, vues, outlier, ratio").in("id", ids) : { data: [] as any[] };
  const par = new Map((data ?? []).map((p: any) => [p.id, p]));
  const coupe = (s: unknown, k: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > k ? `${t.slice(0, k - 1)}…` : t; };
  const blocs = analyses.map(x => {
    const p: any = par.get(x.id) ?? {};
    const force = p.outlier != null ? `, ${fois(Number(p.outlier))} sa normale` : p.ratio != null ? `, ${fois(Number(p.ratio))} ses abonnés` : "";
    return [
      `• ${RESEAU[p.plateforme] ?? ""} @${p.auteur ?? "?"} (${nombre(p.vues)} vues${force})${x.format ? ` — format « ${x.format} »` : ""}${x.pilier ? ` — pilier ${x.pilier}` : ""}`,
      x.accroche ? `   Accroche : ${coupe(x.accroche, 160)}` : "",
      x.declencheur || x.raison_partage ? `   Pourquoi ça marche : ${coupe([x.declencheur, x.raison_partage].filter(Boolean).join(" ; "), 220)}` : "",
      x.a_notre_sauce ? `   À notre sauce : ${coupe(x.a_notre_sauce, 260)}` : "",
      p.url ? `   ${p.url}` : "",
    ].filter(Boolean).join("\n");
  });
  const nouvellesHyp = ((j.hypotheses ?? []) as any[]).filter(x => x.enonce).slice(0, 4).map(x => `• ${coupe(x.enonce, 160)}${x.statut ? ` (${x.statut.replace("_", " ")})` : ""}`);
  if (!blocs.length && !ecartees.length && !bilan && !nouvellesHyp.length && !strategie) return;
  const strat = strategie ? [
    "\n🎯 *Ce que ça change pour NOTRE compte* :",
    strategie.texte ? coupe(strategie.texte, 600) : "",
    ...strategie.a_faire.map((x: any) => `▶️ ${coupe(x.action, 220)}${x.pour ? ` (${x.pour})` : ""}${x.preuve_chez_nous ? `\n   Nos chiffres : ${coupe(x.preuve_chez_nous, 200)}` : ""}`),
    ...strategie.a_continuer.map((x: string) => `✔️ On continue : ${coupe(x, 180)}`),
    ...strategie.a_arreter.map((x: string) => `⛔ On arrête : ${coupe(x, 180)}`),
  ].filter(Boolean).join("\n") : "";
  const texte = [
    `🧠 *Analyse d'Iris*${n.a || n.e ? ` — ${n.a} vidéo${n.a > 1 ? "s" : ""} décortiquée${n.a > 1 ? "s" : ""}${n.e ? `, ${n.e} écartée${n.e > 1 ? "s" : ""}` : ""}` : ""}`,
    blocs.length ? blocs.join("\n") : "",
    ecartees.length ? `✗ Écartées : ${ecartees.map(x => coupe(x.raison_ecart ?? "hors sujet", 80)).join(" · ")}` : "",
    nouvellesHyp.length ? `\n🧪 *Hypothèses à tester chez nous* (mesurées sur nos posts, pas sur son avis) :\n${nouvellesHyp.join("\n")}` : "",
    bilan ? `\n📊 *Ton compte, son explication :*\n${bilan}` : "",
    strat,
  ].filter(Boolean).join("\n");
  if (ARG("--muet")) { console.log(texte); return; }
  await informer({ agent: IRIS, equipe: "marketing", texte });
}

/* ─────────────────────────────── Croisement : les autres × notre compte (09/12) ─────────────────────────────── */
// Hippolyte, 09/12 : « il faut qu'Iris applique ce qu'elle analyse sur les publications des autres comptes de notre niche
// qui surperforment, avec notre compte et nos stats analysées, pour bien appliquer ça à la stratégie de notre compte ».
// Ici, SANS IA, les chiffres qui relient les deux : où nous sommes loin de la niche, ce qui a été essayé chez nous et
// avec quel résultat, et si la stratégie précédente a vraiment été appliquée.

const tauxDe = (x: number | null | undefined, base: number | null | undefined) => (x != null && base ? x / base : null);
const med = (v: (number | null)[]) => { const m = mediane(v.filter((x): x is number => x != null && Number.isFinite(x))); return Number.isFinite(m) ? Number(m.toFixed(4)) : null; };

async function croisement() {
  const depuis = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: peps } = await supabase.from("iris_pepites").select("plateforme, vues, partages, commentaires, enregistrements, outlier, ratio, pilier, format_iris, statut, duree_s")
    .in("statut", ["prete", "analysee"]).gte("cree_le", depuis);
  const { data: nos } = await supabase.from("iris_nos_posts").select("plateforme, post_id, url, publie_le, format, format_iris, pilier, hypotheses, legende, serie, dernier");
  const { data: formats } = await supabase.from("iris_formats").select("slug, nom, exemples, ratio_median, essais, score_chez_nous, statut");
  const { data: hyps } = await supabase.from("iris_hypotheses").select("slug, enonce, pilier, mesure, statut, essais, effet");
  const { data: strat } = await supabase.from("qg_etat").select("valeur").eq("cle", "iris_strategie").maybeSingle();

  // 1. L'écart avec la niche : nos taux (à 48 h, ou au dernier relevé) face à ceux des vidéos qui surperforment.
  const point = (p: any) => pointA(p.serie ?? [], 48) ?? p.dernier ?? null;
  const ecart: any[] = [];
  for (const pl of ["instagram", "tiktok"]) {
    const autres = (peps ?? []).filter((p: any) => p.plateforme === pl);
    const chezNous = (nos ?? []).filter((p: any) => p.plateforme === pl && (p.format === "reel" || p.format === "video")).map(point).filter(Boolean) as Point[];
    if (!autres.length && !chezNous.length) continue;
    for (const [mesure, f] of [
      ["partages / vue", (x: any) => tauxDe(x.partages, x.vues)],
      ["commentaires / vue", (x: any) => tauxDe(x.commentaires, x.vues)],
      ["enregistrements / vue", (x: any) => tauxDe(x.enregistrements, x.vues)],
    ] as [string, (x: any) => number | null][]) {
      const niche = med(autres.map(f)), nous = med(chezNous.map(f));
      ecart.push({ plateforme: pl, mesure, niche, nous, nous_sur_niche: niche && nous != null ? Number((nous / niche).toFixed(2)) : null, n_niche: autres.length, n_nous: chezNous.length });
    }
    ecart.push({ plateforme: pl, mesure: "vues (vidéos)", niche: med(autres.map((x: any) => x.vues)), nous: med(chezNous.map(x => x.vues)), n_niche: autres.length, n_nous: chezNous.length });
  }

  // 2. Chaque post à nous, rapporté à notre normale (même réseau, même famille) : par pilier et par format.
  const fam = (p: any) => (p.format === "reel" || p.format === "video" ? "video" : "image");
  const val = (p: any) => { const pt = point(p); return pt ? (p.plateforme === "instagram" && p.format !== "reel" ? pt.portee : pt.vues) ?? null : null; };
  const normales = new Map<string, number>();
  for (const pl of ["instagram", "tiktok"]) for (const fa of ["video", "image"]) {
    const v = (nos ?? []).filter((p: any) => p.plateforme === pl && fam(p) === fa).map(val).filter((x): x is number => x != null && x > 0);
    if (v.length >= 3) normales.set(`${pl}:${fa}`, mediane(v));
  }
  const rapports = (nos ?? []).map((p: any) => { const v = val(p), m = normales.get(`${p.plateforme}:${fam(p)}`); return { ...p, rapport: v != null && m ? v / m : null }; });
  const parCle = (cle: "pilier" | "format_iris") => {
    const g = new Map<string, number[]>();
    for (const p of rapports) if (p[cle] && p.rapport != null) g.set(p[cle], [...(g.get(p[cle]) ?? []), p.rapport]);
    return [...g.entries()].map(([k, r]) => ({ [cle === "pilier" ? "pilier" : "format"]: k, posts: r.length, chez_nous: Number(mediane(r).toFixed(2)) }));
  };
  const piliers = Object.keys(PILIERS).map(k => {
    const autres = (peps ?? []).filter((p: any) => p.pilier === k);
    const nous: any = parCle("pilier").find((x: any) => x.pilier === k);
    return { pilier: k, pepites_30j: autres.length, outlier_median_niche: med(autres.map((p: any) => p.outlier ?? p.ratio)), nos_posts: nous?.posts ?? 0, chez_nous_vs_normale: nous?.chez_nous ?? null };
  });

  // 3. Formats et hypothèses : ce qui marche chez les autres → essayé chez nous ? avec quel résultat ?
  const verdict = (essais: number, score: number | null) => !essais ? "jamais_essaye_chez_nous" : score == null ? "essai_en_cours" : score >= 1.25 ? "marche_chez_nous" : score <= 0.8 ? "ne_marche_pas_chez_nous" : "neutre_chez_nous";
  const formatsX = (formats ?? []).map((f: any) => {
    const essais = Array.isArray(f.essais) ? f.essais.length : 0;
    return { slug: f.slug, nom: f.nom, statut: f.statut, exemples_niche: f.exemples, ratio_niche: f.ratio_median, essais_chez_nous: essais, score_chez_nous: f.score_chez_nous, verdict: verdict(essais, f.score_chez_nous) };
  });
  const hypsX = (hyps ?? []).map((h: any) => ({ slug: h.slug, enonce: h.enonce, pilier: h.pilier, statut: h.statut, essais: Array.isArray(h.essais) ? h.essais.length : 0, effet: h.effet }));

  // 4. La stratégie précédente a-t-elle été APPLIQUÉE ? (un post publié depuis, étiqueté avec l'hypothèse de l'action)
  const s: any = strat?.valeur ?? null;
  const suivi = s ? ((s.a_faire ?? []) as any[]).map(a => {
    const posts = rapports.filter((p: any) => Date.parse(p.publie_le) > Date.parse(s.le) && a.hypothese && (p.hypotheses ?? []).includes(a.hypothese));
    return { action: a.action, hypothese: a.hypothese ?? null, appliquee: posts.length > 0, posts: posts.map((p: any) => ({ url: p.url, rapport: p.rapport != null ? Number(p.rapport.toFixed(2)) : null })) };
  }) : [];

  return {
    ecart_avec_la_niche: ecart,
    piliers,
    formats_par_pilier_chez_nous: parCle("format_iris"),
    formats: formatsX,
    hypotheses: hypsX,
    tests_en_cours: hypsX.filter(h => h.statut === "en_test").length,
    strategie_precedente: s ? { le: s.le, texte: s.texte, suivi } : null,
  };
}

/* ─────────────────────────────── La sélection : reprendre ce qui a surperformé (09/12) ─────────────────────────────── */
// Hippolyte, 09/12 : « on doit reprendre les idées de post qui ont surperformé ! Je dois choisir parmi une sélection de
// posts qui ont surperformé (moins d'une semaine max) le sujet qu'on peut reprendre. Je donne mon accord, et go, le
// reel se fait. » Iris propose 3 à 5 sujets (champ « selection » de --enregistrer) → UNE demande WhatsApp ; son choix
// → tâche pour Edgar (script JSON du kit v4) → Oscar v4 rend le reel sur GitHub → la vidéo revient en validation.

const ACTION_CHOIX = "choisir_sujet";
const EDGAR = "claude:redacteur";
const CHOIX_NUMERO = /^\s*(?:sujet\s*|n°\s*|le\s*)?([1-5])\s*\.?\s*$/i;

async function proposerSelection(sel: any[]): Promise<string | null> {
  const items = (Array.isArray(sel) ? sel : []).filter(x => x?.titre && x?.angle).slice(0, 5);
  if (!items.length) return null;
  const refs = [...new Set(items.flatMap(x => (Array.isArray(x.pepites) ? x.pepites : []).map(String)))];
  const uuids = refs.filter(r => /^[0-9a-f-]{36}$/i.test(r)), urls = refs.filter(r => /^https?:/.test(r));
  const lus: any[] = [];
  if (uuids.length) lus.push(...((await supabase.from("iris_pepites").select("id, url, plateforme, auteur, vues, outlier, ratio, publie_le, medias").in("id", uuids)).data ?? []));
  if (urls.length) lus.push(...((await supabase.from("iris_pepites").select("id, url, plateforme, auteur, vues, outlier, ratio, publie_le, medias").in("url", urls)).data ?? []));
  const pepite = (r: string) => lus.find(p => p.id === r || p.url === r);
  const ilYa = (iso: string | null) => (iso ? `il y a ${Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 864e5))} j` : "");
  const sujets = items.map((x, i) => {
    const ps = (x.pepites ?? []).map((r: unknown) => pepite(String(r))).filter(Boolean);
    return {
      n: i + 1, titre: String(x.titre).slice(0, 140), angle: String(x.angle).slice(0, 400), format: String(x.format ?? "theme"), pilier: pilierDe(x.pilier),
      pourquoi: String(x.pourquoi ?? "").slice(0, 300), accroche: x.accroche ? String(x.accroche).slice(0, 160) : null,
      sources_site: (Array.isArray(x.sources_site) ? x.sources_site : []).map(String).slice(0, 4), pepites: ps.map((p: any) => p.id),
      vu_chez: ps.map((p: any) => `${RESEAU[p.plateforme] ?? p.plateforme} @${p.auteur ?? "?"} (${nombre(p.vues)} vues${p.outlier ? `, ${fois(Number(p.outlier))} sa normale` : p.ratio ? `, ${fois(Number(p.ratio))} ses abonnés` : ""}, ${ilYa(p.publie_le)}) ${p.url ?? ""}`),
      couverture: ps.find((p: any) => p.medias?.couverture)?.medias?.couverture ?? null,
    };
  });
  const texte = sujets.map(x => [
    `*${x.n}. ${x.titre}*`,
    `À notre sauce : ${x.angle}`,
    `Reel ${x.format}${x.pilier ? ` · pilier ${x.pilier}` : ""}${x.accroche ? ` · accroche : « ${x.accroche} »` : ""}`,
    x.pourquoi ? `Pourquoi : ${x.pourquoi}` : "",
    ...x.vu_chez.map((v: string) => `Vu chez ${v}`),
    x.sources_site.length ? `Nos sources : ${x.sources_site.join(" · ")}` : "",
  ].filter(Boolean).join("\n")).join("\n\n");
  const moment = paris().getHours() < 12 ? "matin" : "soir";
  const d = await demander({
    agent: AGENT, equipe: "marketing", action: ACTION_CHOIX, cle: `iris-selection-${aujourdhui()}-${moment}`,
    titre: `Iris : ${sujets.length} sujets qui ont surperformé cette semaine, lequel en reel ?`,
    resume: "Repris de vidéos de la niche qui ont fait bien plus que d'habitude (moins de 7 jours), refaits à notre sauce avec nos sources officielles. Ton choix part à Edgar (script) puis Oscar (kit v4) ; le reel revient ici pour ✅.",
    apercu: {
      texte, sujets,
      galerie: sujets.filter(x => x.couverture).map(x => ({ url: x.couverture, legende: `${x.n} : ${x.titre}` })),
      effet: `✅ = le sujet 1 en reel\n✏️ puis « 2 »${sujets.length > 2 ? ` (jusqu'à ${sujets.length})` : ""} = ce sujet ; ✏️ puis un texte = ta consigne\n❌ = aucun cette fois`,
    },
    risque: "faible", expire_dans_heures: 30,
  });
  return d?.id ?? null;
}

/** Les choix d'Hippolyte sur la sélection : le sujet part à Edgar (script v4), qui dépose ensuite à Oscar v4. */
async function decisionsSelection(): Promise<number> {
  let n = 0;
  const confier = async (d: any, sujet: any | null, consigneLibre: string | null) => {
    const a = d.apercu ?? {};
    const titre = sujet?.titre ?? consigneLibre ?? "sujet libre";
    // 09/12 : le sujet choisi prend le prochain créneau REEL libre de l'agenda (prêt sur WhatsApp à l'heure).
    const heure = await reserverCreneauReel(titre) ?? new Date(Date.now() + 2 * 3600e3).toISOString();
    const consigne = consigneReelV4(titre, `choisi par Hippolyte dans la sélection d'Iris, demande ${d.id}`, heure,
      `${sujet ? `Angle : ${sujet.angle ?? ""} Vu chez : ${(sujet.vu_chez ?? []).join(" ; ")} Sources : ${(sujet.sources_site ?? []).join(" ")}. ` : ""}${consigneLibre ? `Sa consigne : ${consigneLibre}. ` : ""}`);
    const { data, error } = await supabase.from("qg_taches").insert({
      agent: EDGAR, consigne: consigne.slice(0, 1800), donnee_par: "hippolyte",
      parametres: { origine: "selection-iris", demande: d.id, sujet: sujet ?? null, consigne_hippolyte: consigneLibre, choix: sujet?.n ?? null, tous: a.sujets ?? [], heure, creneau: heure },
    }).select("id").single();
    if (error) throw new Error(`qg_taches : ${error.message}`);
    await attacherTache(heure, data.id);
    await executee(d, { tache_edgar: data.id, choix: sujet?.n ?? null });
    await informer({ agent: AGENT, cle: `choix-${d.id}`, texte: `🎬 C'est parti : « ${titre} », pour le reel de ${quandParis(heure)}. Edgar écrit le script (faits vérifiés), Oscar monte le reel au kit v4, et la vidéo t'arrive ici pour ✅ (compte 30 à 60 min).` });
    n++;
  };
  for (const d of await aExecuter(AGENT, ACTION_CHOIX)) {
    const sujets: any[] = (d.apercu as any)?.sujets ?? [];
    const choix = Number((d.apercu as any)?.choix) || 1;
    await confier(d, sujets.find(x => x.n === choix) ?? sujets[0] ?? null, null);
  }
  for (const d of (await aRevoir(AGENT)).filter(x => x.action === ACTION_CHOIX)) {
    const com = String(d.commentaire ?? "").replace(/📎\s*\S+/g, "").trim();
    if (!com) continue;
    const sujets: any[] = (d.apercu as any)?.sujets ?? [];
    const m = CHOIX_NUMERO.exec(com);
    if (m) {
      const s = sujets.find(x => x.n === Number(m[1]));
      if (!s) { await informer({ agent: AGENT, cle: `choix-inconnu-${d.id}-${m[1]}`, texte: `Il n'y a pas de sujet ${m[1]} dans la sélection (1 à ${sujets.length}).` }); continue; }
      await supabase.from("qg_demandes").update({ statut: "validee", apercu: { ...(d.apercu as any), choix: s.n } }).eq("id", d.id);
      await confier({ ...d, statut: "validee" }, s, null);
    } else await confier(d, null, com);
  }
  return n;
}

/* ─────────────────────────────── Dossier et enregistrement (pour Iris) ─────────────────────────────── */

async function dossier() {
  const { data: pretes } = await supabase.from("iris_pepites").select("id, plateforme, url, auteur, auteur_nom, auteur_abonnes, publie_le, format, duree_s, legende, vues, likes, commentaires, partages, enregistrements, ratio, outlier, mediane_auteur, debat, velocite, s, note, origine, requetes, medias").eq("statut", "prete").order("note", { ascending: false }).limit(8);
  const { data: analysees } = await supabase.from("iris_pepites").select("plateforme, url, auteur, ratio, outlier, pilier, format_iris, analyse_le, decomposition").eq("statut", "analysee").gte("analyse_le", new Date(Date.now() - 14 * 864e5).toISOString()).order("analyse_le", { ascending: false }).limit(20);
  const { data: formats } = await supabase.from("iris_formats").select("slug, nom, description, recette, exemples, ratio_median, essais, score_chez_nous, statut, notes").order("exemples", { ascending: false });
  const { data: hypotheses } = await supabase.from("iris_hypotheses").select("slug, enonce, pilier, variable, mesure, origine, statut, essais, effet, notes").order("maj_le", { ascending: false });
  const { data: nos } = await supabase.from("iris_nos_posts").select("plateforme, post_id, url, publie_le, format, format_iris, pilier, cta, hypotheses, legende, dernier, serie, alertes").gte("publie_le", new Date(Date.now() - 21 * 864e5).toISOString()).order("publie_le", { ascending: false });
  const t = await tunnel(21);
  const { data: ig } = await supabase.from("instagram_posts").select("media_id, permalink, format, publie_le, portee, vues, partages, enregistrements, abonnements, commentaires, score, legende").order("publie_le", { ascending: false }).limit(25);
  const { data: rap } = await supabase.from("iris_rapports").select("jour, texte").order("jour", { ascending: false }).limit(1).maybeSingle();
  const { data: chasse } = await supabase.from("qg_etat").select("valeur").eq("cle", "iris_chasse").maybeSingle();
  const c: any = chasse?.valeur ?? {};
  const { data: bilans } = await supabase.from("iris_bilans").select("jour, chiffres, texte, lecture").order("jour", { ascending: false }).limit(14);
  // Ce qu'Hippolyte a choisi, refusé ou fait corriger (09/12) : Iris apprend SES préférences, pas seulement les chiffres.
  const { data: choix } = await supabase.from("qg_demandes").select("cree_le, statut, apercu, commentaire").eq("action", ACTION_CHOIX).gte("cree_le", new Date(Date.now() - 21 * 864e5).toISOString()).order("cree_le", { ascending: false }).limit(20);
  const { data: posts } = await supabase.from("qg_demandes").select("cree_le, titre, statut, commentaire").eq("action", "publier_instagram").in("statut", ["refusee", "annulee", "a_modifier", "executee"]).gte("cree_le", new Date(Date.now() - 14 * 864e5).toISOString()).order("cree_le", { ascending: false }).limit(40);
  const { data: leconsH } = await supabase.from("instagram_lecons").select("lecon, cree_le").eq("source", "consigne").order("cree_le", { ascending: false }).limit(25);
  const json = JSON.stringify({
    jour: aujourdhui(),
    a_analyser: (pretes ?? []).map((p: any) => ({ ...p, legende: String(p.legende ?? "").slice(0, 800) })),
    deja_analysees_14j: (analysees ?? []).map((a: any) => ({ plateforme: a.plateforme, url: a.url, auteur: a.auteur, ratio: a.ratio, outlier: a.outlier, pilier: a.pilier, format: a.format_iris, le: a.analyse_le, accroche: a.decomposition?.accroche ?? null, declencheur: a.decomposition?.declencheur ?? null })),
    piliers: PILIERS,
    formats: formats ?? [],
    hypotheses: hypotheses ?? [],
    // Nos posts : J+1, J+3, J+7 lus sur la courbe ; visites du site venues du même réseau dans les 48 h (approché).
    nos_posts_21j: (nos ?? []).map((p: any) => {
      const { serie, ...reste } = p;
      return {
        ...reste, legende: String(p.legende ?? "").split("\n")[0].slice(0, 120),
        j1: resume(pointA(serie ?? [], 24)), j3: resume(pointA(serie ?? [], 72)), j7: resume(pointA(serie ?? [], 168)),
        visites_site_48h: "visites48" in t && p.publie_le ? t.visites48(p.plateforme, p.publie_le) : null,
      };
    }),
    tunnel_21j: "jours" in t ? t.jours : t,
    instagram_25_derniers: (ig ?? []).map((p: any) => ({ ...p, legende: String(p.legende ?? "").split("\n")[0].slice(0, 120) })),
    rapport_veille_du_jour: rap ? { jour: rap.jour, texte: String(rap.texte ?? "").slice(0, 3000) } : null,
    // Le bilan du compte jour après jour (09/12) : chiffres du jour + tes explications des jours d'avant.
    // Les autres × nous (09/12) : écart avec la niche, piliers et formats chez nous, tests, suivi de ta stratégie.
    croisement: await croisement(),
    preferences_hippolyte: {
      selections_21j: (choix ?? []).map((d: any) => ({ le: d.cree_le, statut: d.statut, choisi: d.apercu?.choix ?? (d.statut === "executee" ? 1 : null), consigne: d.commentaire ?? null, sujets: (d.apercu?.sujets ?? []).map((x: any) => `${x.n}. ${x.titre} (${x.format}, ${x.pilier ?? "?"})`) })),
      posts_14j: (posts ?? []).map((d: any) => ({ le: d.cree_le, titre: d.titre, statut: d.statut, consigne: d.commentaire ?? null })),
      consignes_permanentes: (leconsH ?? []).map((l: any) => l.lecon),
    },
    bilan_du_jour: (bilans ?? []).find((b: any) => b.jour === aujourdhui()) ?? null,
    // 09/12 : les retours 48 h de NOS posts (chiffres + ton analyse) : la stratégie (partie G) DOIT les suivre.
    retours_21j: ((await supabase.from("iris_nos_posts").select("plateforme, url, publie_le, format, legende, retour").not("retour", "is", null).gte("publie_le", new Date(Date.now() - 21 * 864e5).toISOString()).order("publie_le", { ascending: false })).data ?? [])
      .map((x: any) => ({ plateforme: x.plateforme, url: x.url, publie_le: x.publie_le, format: x.format, titre: String(x.legende ?? "").split("\n")[0].slice(0, 90), h24: x.retour?.h24 ?? null, h48: x.retour?.h48 ?? null, ton_retour: x.retour?.analyse ?? null })),
    bilans_14j: (bilans ?? []).filter((b: any) => b.jour !== aujourdhui()).map((b: any) => ({ jour: b.jour, texte: b.texte, ton_explication: b.lecture ?? null })),
    derniere_chasse: { le: c.le, mots: (c.recherches ?? []).map((r: any) => `${r.plateforme}:${r.motcle}=${r.n}`), retenues: c.retenues, usd: c.usd },
  }, null, 1);
  const sortie = VAL("--sortie");
  if (sortie) { writeFileSync(sortie, json); console.log(`Dossier écrit : ${sortie}`); } else console.log(json);
}

const slugDe = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/**
 * Iris range son travail. Fichier JSON :
 * { "analyses": [{ "id": "<pépite>", "format": "<slug>", "ecarter": false, "raison_ecart": "…",
 *                  "accroche": "…", "deroule": ["0-3 s : …"], "rythme": "…", "texte_ecran": "…", "voix_visage": "…", "duree_s": 45,
 *                  "cta": "…", "pourquoi": [{ "hypothese": "…", "confiance": "faible|moyenne|forte" }], "a_notre_sauce": "…" }],
 *   "formats": [{ "slug": "…", "nom": "…", "description": "…", "recette": {…}, "statut": "observe|a_tester|en_test|gagnant|abandonne", "notes": "…" }],
 *   "hypotheses": [{ "slug", "enonce", "pilier", "variable", "mesure": "vues_48h|partages|commentaires|enregistrements|debat|visites",
 *                    "origine", "statut": "a_tester|en_test|abandonnee", "notes" }],
 *   "nos_posts": [{ "plateforme": "instagram|tiktok", "post_id" | "url": "…", "format": "<slug>", "pilier", "cta", "hypotheses": ["<slug>"] }] }
 * Analyses (Iris 3.1) : en plus, "pilier", "declencheur" (portefeuille, indignation, surprise institutionnelle, curiosité
 * locale, opposition, identification…), "raison_partage" (pourquoi on l'envoie / on commente), "hypotheses_test".
 */
async function enregistrer(fichier: string) {
  const j = JSON.parse(readFileSync(fichier, "utf8"));
  let f = 0, a = 0, e = 0, n = 0;
  for (const x of (j.formats ?? []) as any[]) {
    const slug = slugDe(x.slug || x.nom || "");
    if (!slug || !x.nom) continue;
    const ligne: Record<string, unknown> = { slug, nom: String(x.nom).slice(0, 120), maj_le: new Date().toISOString() };
    if (x.description) ligne.description = String(x.description).slice(0, 1200);
    if (x.recette) ligne.recette = x.recette;
    if (x.statut && ["observe", "a_tester", "en_test", "gagnant", "abandonne"].includes(x.statut)) ligne.statut = x.statut;
    if (x.notes) ligne.notes = String(x.notes).slice(0, 2000);
    const { error } = await supabase.from("iris_formats").upsert(ligne, { onConflict: "slug" });
    if (error) throw new Error(`iris_formats ${slug} : ${error.message}`);
    f++;
  }
  for (const x of (j.analyses ?? []) as any[]) {
    if (!x.id) continue;
    if (x.ecarter) { await supabase.from("iris_pepites").update({ statut: "ecartee", decomposition: { raison_ecart: x.raison_ecart ?? null }, analyse_par: IRIS, analyse_le: new Date().toISOString() }).eq("id", x.id); e++; continue; }
    const slug = x.format ? slugDe(x.format) : null;
    const { id, format, ...decomposition } = x;
    const { error } = await supabase.from("iris_pepites").update({ statut: "analysee", decomposition, format_iris: slug, pilier: pilierDe(x.pilier), analyse_par: IRIS, analyse_le: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(`iris_pepites ${id} : ${error.message}`);
    a++;
  }
  // Hypothèses : Iris les crée et peut les passer en test ou les abandonner ; « validee » / « invalidee » viennent
  // UNIQUEMENT de la mesure (recalculerHypotheses).
  let h = 0;
  for (const x of (j.hypotheses ?? []) as any[]) {
    const slug = slugDe(x.slug || x.enonce || "");
    if (!slug || !x.enonce) continue;
    const ligne: Record<string, unknown> = { slug, enonce: String(x.enonce).slice(0, 400), maj_le: new Date().toISOString() };
    if (x.pilier) ligne.pilier = pilierDe(x.pilier);
    if (x.variable) ligne.variable = String(x.variable).slice(0, 300);
    if (["vues_48h", "partages", "commentaires", "enregistrements", "debat", "visites"].includes(x.mesure)) ligne.mesure = x.mesure;
    if (x.origine) ligne.origine = String(x.origine).slice(0, 200);
    if (["a_tester", "en_test", "abandonnee"].includes(x.statut)) ligne.statut = x.statut;
    if (x.notes) ligne.notes = String(x.notes).slice(0, 2000);
    const { error } = await supabase.from("iris_hypotheses").upsert(ligne, { onConflict: "slug" });
    if (error) throw new Error(`iris_hypotheses ${slug} : ${error.message}`);
    h++;
  }
  for (const x of (j.nos_posts ?? []) as any[]) {
    const maj: Record<string, unknown> = {};
    if (x.format) maj.format_iris = slugDe(x.format);
    if (x.pilier && pilierDe(x.pilier)) maj.pilier = pilierDe(x.pilier);
    if (x.cta) maj.cta = String(x.cta).slice(0, 200);
    if (Array.isArray(x.hypotheses)) maj.hypotheses = x.hypotheses.map((s: unknown) => slugDe(String(s))).filter(Boolean);
    if (!Object.keys(maj).length) continue;
    let q = supabase.from("iris_nos_posts").update(maj);
    q = x.post_id ? q.eq("post_id", String(x.post_id)) : q.eq("url", String(x.url ?? ""));
    const { data } = await q.select("id");
    n += data?.length ?? 0;
  }
  // Le bilan du compte expliqué par Iris (09/12) : rangé pour les jours suivants, envoyé à Hippolyte.
  let bilan: string | null = null;
  if (j.bilan && (j.bilan.texte || j.bilan.posts?.length)) {
    const jour = /^\d{4}-\d{2}-\d{2}$/.test(String(j.bilan.jour ?? "")) ? j.bilan.jour : aujourdhui();
    const lecture = {
      texte: String(j.bilan.texte ?? "").slice(0, 3500),
      posts: ((j.bilan.posts ?? []) as any[]).slice(0, 30).map(x => ({ post_id: String(x.post_id ?? x.url ?? ""), verdict: x.verdict ?? null, pourquoi: String(x.pourquoi ?? "").slice(0, 400), lecon: x.lecon ? String(x.lecon).slice(0, 300) : null })),
      lecon: j.bilan.lecon ? String(j.bilan.lecon).slice(0, 400) : null,
    };
    const { error } = await supabase.from("iris_bilans").upsert({ jour, lecture, lecture_le: new Date().toISOString(), maj_le: new Date().toISOString() }, { onConflict: "jour" });
    if (error) throw new Error(`iris_bilans : ${error.message}`);
    bilan = [lecture.texte, lecture.lecon ? `👉 Leçon : ${lecture.lecon}` : ""].filter(Boolean).join("\n");
  }
  // La stratégie pour NOTRE compte, tirée des autres × nos chiffres (09/12) : gardée, lue par Edgar et Rose (playbook),
  // et contrôlée au passage suivant (croisement().strategie_precedente.suivi).
  let strategie: any = null;
  if (j.strategie && (j.strategie.texte || j.strategie.a_faire?.length)) {
    const liste = (x: unknown) => (Array.isArray(x) ? x : []).slice(0, 8);
    strategie = {
      le: new Date().toISOString(), texte: String(j.strategie.texte ?? "").slice(0, 2500),
      a_faire: liste(j.strategie.a_faire).map((x: any) => ({
        action: String(x.action ?? "").slice(0, 400), inspire_de: liste(x.inspire_de).map(String).slice(0, 4), preuve_chez_nous: String(x.preuve_chez_nous ?? "").slice(0, 300),
        hypothese: x.hypothese ? slugDe(String(x.hypothese)) : null, pilier: pilierDe(x.pilier), format: x.format ? slugDe(String(x.format)) : null, pour: String(x.pour ?? "").slice(0, 120),
      })).filter((x: any) => x.action),
      a_continuer: liste(j.strategie.a_continuer).map((x: any) => String(x).slice(0, 300)),
      a_arreter: liste(j.strategie.a_arreter).map((x: any) => String(x).slice(0, 300)),
    };
    await supabase.from("qg_etat").upsert({ cle: "iris_strategie", valeur: strategie, maj_le: new Date().toISOString() });
    await supabase.from("iris_bilans").upsert({ jour: aujourdhui(), strategie, maj_le: new Date().toISOString() }, { onConflict: "jour" });
  }
  // La sélection de sujets à reprendre (09/12) : une demande WhatsApp, Hippolyte choisit, le reel se fait.
  const selection = Array.isArray(j.selection) && j.selection.length ? await proposerSelection(j.selection) : null;
  if (selection) console.log(`Sélection proposée à Hippolyte : demande ${selection}.`);
  await recalculerFormats();
  await recalculerHypotheses();
  await rapporterAnalyse(j, { a, e, f, h }, bilan, strategie).catch(err => console.log(`Compte rendu WhatsApp : ${(err as Error).message}`));
  console.log(`Enregistré : ${a} analyse(s), ${e} écartée(s), ${f} format(s), ${h} hypothèse(s), ${n} de nos posts rattachés${bilan ? ", bilan du compte" : ""}.`);
}

/**
 * La boucle d'apprentissage MESURÉE : pour chaque hypothèse, nos posts qui la testent sont comparés à notre médiane
 * (même plateforme, même famille vidéo/image) sur la mesure choisie, à 48 h. Effet = médiane des rapports.
 *   validée   : 2 essais au moins et effet ≥ 1,25      invalidée : 2 essais et effet ≤ 0,75, ou 3 essais et ≤ 0,9
 * Iris n'écrit jamais ces deux statuts : elle lit le résultat et l'applique (playbook, contenu.md).
 */
async function recalculerHypotheses() {
  const { data: hyps } = await supabase.from("iris_hypotheses").select("slug, mesure, statut");
  if (!hyps?.length) return;
  const { data: nos } = await supabase.from("iris_nos_posts").select("plateforme, post_id, url, format, publie_le, hypotheses, serie, dernier");
  const t = (hyps as any[]).some(x => x.mesure === "visites") ? await tunnel(60) : null;
  const fam = (p: any) => (p.format === "reel" || p.format === "video" ? "video" : "image");
  const valeur = (p: any, mesure: string): number | null => {
    const pt = pointA(p.serie ?? [], 48) ?? (p.dernier?.age_h >= 48 ? p.dernier : null);
    if (mesure === "visites") return t && "visites48" in t && p.publie_le ? t.visites48(p.plateforme, p.publie_le) : null;
    if (!pt) return null;
    const base = p.plateforme === "instagram" && p.format !== "reel" ? pt.portee : pt.vues;
    if (mesure === "vues_48h") return base ?? null;
    if (!base) return null;
    const x = mesure === "partages" ? pt.partages : mesure === "commentaires" ? pt.commentaires : mesure === "enregistrements" ? pt.enregistrements
      : (pt.partages ?? 0) + (pt.commentaires ?? 0);
    return x == null ? null : x / base;   // un TAUX : on compare des posts de tailles différentes
  };
  for (const hy of hyps as any[]) {
    if (hy.statut === "abandonnee") continue;
    const medianes = new Map<string, number>();
    for (const pl of ["instagram", "tiktok"]) for (const fa of ["video", "image"]) {
      const v = (nos ?? []).filter((p: any) => p.plateforme === pl && fam(p) === fa).map((p: any) => valeur(p, hy.mesure)).filter((x): x is number => x != null && x > 0);
      if (v.length >= 3) medianes.set(`${pl}:${fa}`, mediane(v));
    }
    const essais = (nos ?? []).filter((p: any) => (p.hypotheses ?? []).includes(hy.slug)).map((p: any) => {
      const v = valeur(p, hy.mesure), m = medianes.get(`${p.plateforme}:${fam(p)}`);
      return { plateforme: p.plateforme, url: p.url, publie_le: p.publie_le, valeur: v, rapport: v != null && m ? Number((v / m).toFixed(2)) : null };
    });
    const r = essais.map(x => x.rapport).filter((x): x is number => x != null);
    const effet = r.length ? Number(mediane(r).toFixed(2)) : null;
    let statut = hy.statut;
    if (effet != null && r.length >= 2 && effet >= 1.25) statut = "validee";
    else if (effet != null && ((r.length >= 2 && effet <= 0.75) || (r.length >= 3 && effet <= 0.9))) statut = "invalidee";
    else if (essais.length && ["a_tester", "validee", "invalidee"].includes(statut)) statut = "en_test";
    await supabase.from("iris_hypotheses").update({ essais, effet, statut, maj_le: new Date().toISOString() }).eq("slug", hy.slug);
  }
}

/** Exemples et ratio médian (chez les autres) ; essais et score chez nous (vues à 48 h rapportées à notre médiane). */
async function recalculerFormats() {
  const { data: formats } = await supabase.from("iris_formats").select("slug");
  const { data: peps } = await supabase.from("iris_pepites").select("format_iris, ratio").eq("statut", "analysee").not("format_iris", "is", null);
  const { data: nos } = await supabase.from("iris_nos_posts").select("plateforme, post_id, url, format, format_iris, serie, dernier, publie_le");
  const valeur48 = (p: any) => {
    const cle = p.plateforme === "instagram" && p.format !== "reel" ? "portee" : "vues";
    return aLAge(p.serie ?? [], 48, cle) ?? (p.dernier?.age_h >= 48 ? p.dernier?.[cle] : null);
  };
  const medianeNous = new Map<string, number>();
  for (const pl of ["instagram", "tiktok"]) for (const fam of ["video", "image"]) {
    const v = (nos ?? []).filter((p: any) => p.plateforme === pl && ((p.format === "reel" || p.format === "video") ? "video" : "image") === fam).map(valeur48).filter((x: any) => x != null).map(Number);
    if (v.length >= 3) medianeNous.set(`${pl}:${fam}`, mediane(v));
  }
  for (const { slug } of (formats ?? []) as any[]) {
    const r = (peps ?? []).filter((p: any) => p.format_iris === slug);
    const essais = (nos ?? []).filter((p: any) => p.format_iris === slug).map((p: any) => {
      const fam = (p.format === "reel" || p.format === "video") ? "video" : "image";
      const v = valeur48(p), m = medianeNous.get(`${p.plateforme}:${fam}`);
      return { plateforme: p.plateforme, url: p.url, publie_le: p.publie_le, a_48h: v, rapport: v != null && m ? Number((v / m).toFixed(2)) : null };
    });
    const rapports = essais.map(x => x.rapport).filter((x): x is number => x != null);
    await supabase.from("iris_formats").update({
      exemples: r.length, ratio_median: r.length ? Number(mediane(r.map((x: any) => Number(x.ratio)).filter(Number.isFinite)).toFixed(2)) || null : null,
      essais, score_chez_nous: rapports.length ? Number(mediane(rapports).toFixed(2)) : null,
    }).eq("slug", slug);
  }
}

/* ─────────────────────────────── Passage ─────────────────────────────── */

async function main() {
  if (ARG("--dossier")) return dossier();
  if (ARG("--enregistrer")) { const f = VAL("--enregistrer"); if (!f) throw new Error("--enregistrer <fichier.json>"); return enregistrer(f); }
  if (ARG("--formats")) { await recalculerFormats(); return recalculerHypotheses(); }
  if (ARG("--etudier")) {
    const liste = (VAL("--etudier") || process.env.IRIS_ETUDIER || "").split(/[,\s]+/).map(x => x.replace(/^@/, "").trim()).filter(Boolean);
    return etudier(liste, Number(VAL("--par") || 4), Number(VAL("--nous") || 3));
  }
  if (ARG("--retour")) { const f = VAL("--retour"); if (!f) throw new Error("--retour <fichier.json>"); return enregistrerRetour(f); }
  if (ARG("--retours")) { console.log(`${await retoursPosts()} post(s) mesurés.`); return; }
  if (ARG("--decisions")) { const n = await decisionsSelection(); console.log(`Choix d'Hippolyte traités : ${n}.`); return; }
  if (ARG("--direct")) { await decisionsSelection().catch(e => console.log(`Sélection : ${(e as Error).message}`)); return direct(); }
  if (ARG("--croisement")) { console.log(JSON.stringify(await croisement(), null, 1)); return; }
  if (ARG("--bilan")) {
    // Bilan du matin SANS la chasse (15/12 : chasse en pause avec Treg) : chiffres sans IA, puis Iris l'explique.
    const t = await bilanCompte(); console.log(t);
    if (t && !ARG("--muet")) {
      await informer({ agent: AGENT, texte: t, cle: `iris-bilan-${aujourdhui()}` });
      const tache = await confierAnalyse(true);
      console.log(tache ? `Explication confiée à Iris (tâche ${tache}).` : "Pas de tâche pour Iris.");
    }
    return;
  }
  if (ARG("--chasse")) return chasse();
  console.log("Usage : iris-chasse.ts --chasse | --direct | --dossier | --enregistrer <fichier.json> | --formats");
}

main().then(() => process.exit(0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 300);
  console.log(`::error::Iris : ${m}`);
  if (!ARG("--dossier") && !ARG("--enregistrer") && !ARG("--retour")) await noter({ agent: AGENT, equipe: "marketing", genre: "panne", message: `Iris (chasse/direct) en panne : ${m}` }).catch(() => null);
  process.exit(1);
});
