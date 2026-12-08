import "dotenv/config";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supabase } from "../../config/supabase.js";
import { igGet } from "../../lib/instagram.js";
import { mediaBanni } from "../../lib/medias-bannis.js";
import { demander, noter, passage } from "../../lib/qg.js";
import { abonnesInstagram, abonnesTikTok, chercherInstagram, chercherTikTok, enFrancais, type Recherche, type VideoTrouvee } from "../../lib/social/chasse.js";
import { lireCompte, urlCompte } from "../../lib/social/lecteurs.js";
import { appelerTreg } from "../../lib/treg.js";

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
 *   --enregistrer <fichier.json> : Iris range ses analyses, ses formats et le format de nos posts.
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
const SEUILS = {
  tiktok: { vues: 30_000, ratio: 3 },
  instagram: { vues: 20_000, ratio: 2 },
  ageJours: 10,
};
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

type Candidate = VideoTrouvee & { requetes: string[]; origine: "recherche" | "suivi"; s?: number | null; ratio?: number | null; note?: number };

function noteDe(v: Candidate): number {
  const vues = Math.max(1, v.vues ?? 1);
  const ratio = v.ratio ?? (v.s != null ? Math.max(1, v.s * 2) : 1);
  // Les vues comptent (log), le ratio compte davantage (racine, plafonné) : c'est le format qui a porté la vidéo.
  const age = v.publie_le ? (Date.now() - Date.parse(v.publie_le)) / 864e5 : 5;
  const fraicheur = age < 3 ? 1.15 : age < 7 ? 1 : 0.85;
  const engagement = v.vues ? ((v.partages ?? 0) * 3 + (v.enregistrements ?? 0) * 3 + (v.commentaires ?? 0)) / v.vues : 0;
  return Number((Math.log10(vues) * Math.sqrt(Math.min(ratio, 100)) * fraicheur * (1 + Math.min(engagement * 10, 0.5))).toFixed(3));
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

  // Abonnés manquants : lus pour les plus vues seulement (12 au plus par passage).
  let profils = 0, usdProfils = 0;
  const cache = new Map<string, number | null>();
  for (const v of prometteuses) {
    if (v.auteur_abonnes != null || !v.auteur) continue;
    const k = `${v.plateforme}:${v.auteur}`;
    if (!cache.has(k)) {
      if (profils >= 12) continue;
      profils++;
      if (v.plateforme === "tiktok") { const r = await abonnesTikTok(v.auteur); usdProfils += r.usd; cache.set(k, r.abonnes); }
      else cache.set(k, await abonnesInstagram(v.auteur));
    }
    v.auteur_abonnes = cache.get(k) ?? null;
  }
  const retenues: Candidate[] = [];
  for (const v of prometteuses) {
    v.ratio = v.auteur_abonnes ? Number(((v.vues ?? 0) / Math.max(v.auteur_abonnes, 1)).toFixed(2)) : null;
    // Sans abonnés connus : seulement les très grosses vues (5 × le seuil), notées comme un ratio de 3.
    if (v.ratio == null ? (v.vues ?? 0) >= SEUILS[v.plateforme].vues * 5 : v.ratio >= SEUILS[v.plateforme].ratio) {
      v.note = noteDe({ ...v, ratio: v.ratio ?? 3 });
      retenues.push(v);
    }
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
    if (choix.length >= (soir ? 2 : 3)) break;
    if (p.auteur && auteurs.has(p.auteur)) continue;
    if (p.origine === "suivi" && choix.some(c => c.origine === "suivi")) continue;
    choix.push(p); if (p.auteur) auteurs.add(p.auteur);
  }
  let preparees = 0;
  for (const p of choix) {
    await supabase.from("iris_pepites").update({ statut: "a_preparer" }).eq("id", p.id);
    const medias = await preparer(p, videosDirectes.get(`${p.plateforme}:${p.post_id}`) ?? null);
    await supabase.from("iris_pepites").update({ medias, statut: "prete" }).eq("id", p.id);
    preparees++;
  }

  await proposerCreateurs();
  const tache = await confierAnalyse();
  const usd = recherches.reduce((t, r) => t + r.usd, 0) + usdProfils;
  const echecs = recherches.filter(r => r.erreur && !r.n);
  await supabase.from("qg_etat").upsert({
    cle: "iris_chasse",
    valeur: { le: new Date().toISOString(), dynamiques, recherches, trouvees: trouvees.size, prometteuses: prometteuses.length, retenues: retenues.length, preparees, profils, usd: Number(usd.toFixed(5)), tache, exemples_bruts: diag },
    maj_le: new Date().toISOString(),
  });
  console.log(`Chasse : ${recherches.length} recherches (${dynamiques.join(", ") || "aucun nom du jour"}), ${trouvees.size} vidéos vues, ${prometteuses.length} prometteuses, ${retenues.length} pépites, ${preparees} préparées, ${profils} profils lus, coût ${usd.toFixed(4)} $.`);
  for (const r of echecs) console.log(`  ✗ ${r.plateforme} « ${r.motcle} » : ${r.erreur}`);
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

const CONSIGNE_ANALYSE = `Analyse des vidéos qui SURPERFORMENT dans notre niche (partie A de ta consigne ~/lpcs/consignes/iris.md). Dossier : \`npx tsx src/scripts/marketing/iris-chasse.ts --dossier --sortie ~/lpcs/iris/dossier.json\` (dans ~/lpcs/travail/lapolitique-backend). Télécharge chaque planche (accroche, déroulé, couverture) avec curl et REGARDE-les ; lis légende, chiffres, sous-titres, coupes par seconde. Décompose chaque vidéo, range-la dans la bibliothèque de formats, puis \`--enregistrer\` ton fichier JSON. Ensuite mets à jour ~/lpcs/iris/playbook.md et, si un format le justifie, UNE demande \`plan_reel\` à Hippolyte (à notre sauce, neutre, sourcé).`;

async function confierAnalyse(): Promise<string | null> {
  const { count } = await supabase.from("iris_pepites").select("id", { count: "exact", head: true }).eq("statut", "prete");
  if (!count) return null;
  const { data: ouverte } = await supabase.from("qg_taches").select("id").eq("agent", IRIS).in("statut", ["a_faire", "en_cours"]).eq("parametres->>origine", "iris-chasse").limit(1);
  if (ouverte?.length) return ouverte[0].id;
  const { data, error } = await supabase.from("qg_taches").insert({ agent: IRIS, consigne: CONSIGNE_ANALYSE, donnee_par: "iris-chasse", parametres: { origine: "iris-chasse", pretes: count, jour: aujourdhui() } }).select("id").single();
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
  console.log(`Direct : ${ig} posts Instagram, ${tt} vidéos TikTok relevés, ${alertes} alerte(s), coût ${usd.toFixed(4)} $.`);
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
    n++;
  }
  return n;
}

/* ─────────────────────────────── Dossier et enregistrement (pour Iris) ─────────────────────────────── */

async function dossier() {
  const { data: pretes } = await supabase.from("iris_pepites").select("id, plateforme, url, auteur, auteur_nom, auteur_abonnes, publie_le, format, duree_s, legende, vues, likes, commentaires, partages, enregistrements, ratio, s, note, origine, requetes, medias").eq("statut", "prete").order("note", { ascending: false }).limit(8);
  const { data: analysees } = await supabase.from("iris_pepites").select("plateforme, url, auteur, ratio, format_iris, analyse_le, decomposition").eq("statut", "analysee").gte("analyse_le", new Date(Date.now() - 14 * 864e5).toISOString()).order("analyse_le", { ascending: false }).limit(20);
  const { data: formats } = await supabase.from("iris_formats").select("slug, nom, description, recette, exemples, ratio_median, essais, score_chez_nous, statut, notes").order("exemples", { ascending: false });
  const { data: nos } = await supabase.from("iris_nos_posts").select("plateforme, url, publie_le, format, format_iris, legende, dernier, alertes").gte("publie_le", new Date(Date.now() - 21 * 864e5).toISOString()).order("publie_le", { ascending: false });
  const { data: ig } = await supabase.from("instagram_posts").select("media_id, permalink, format, publie_le, portee, vues, partages, enregistrements, abonnements, commentaires, score, legende").order("publie_le", { ascending: false }).limit(25);
  const { data: rap } = await supabase.from("iris_rapports").select("jour, texte").order("jour", { ascending: false }).limit(1).maybeSingle();
  const { data: chasse } = await supabase.from("qg_etat").select("valeur").eq("cle", "iris_chasse").maybeSingle();
  const c: any = chasse?.valeur ?? {};
  const json = JSON.stringify({
    jour: aujourdhui(),
    a_analyser: (pretes ?? []).map((p: any) => ({ ...p, legende: String(p.legende ?? "").slice(0, 800) })),
    deja_analysees_14j: (analysees ?? []).map((a: any) => ({ plateforme: a.plateforme, url: a.url, auteur: a.auteur, ratio: a.ratio, format: a.format_iris, le: a.analyse_le, accroche: a.decomposition?.accroche ?? null })),
    formats: formats ?? [],
    nos_posts_21j: (nos ?? []).map((p: any) => ({ ...p, legende: String(p.legende ?? "").split("\n")[0].slice(0, 120) })),
    instagram_25_derniers: (ig ?? []).map((p: any) => ({ ...p, legende: String(p.legende ?? "").split("\n")[0].slice(0, 120) })),
    rapport_veille_du_jour: rap ? { jour: rap.jour, texte: String(rap.texte ?? "").slice(0, 3000) } : null,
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
 *   "nos_posts": [{ "plateforme": "instagram|tiktok", "post_id" | "url": "…", "format": "<slug>" }] }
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
    const { error } = await supabase.from("iris_pepites").update({ statut: "analysee", decomposition, format_iris: slug, analyse_par: IRIS, analyse_le: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(`iris_pepites ${id} : ${error.message}`);
    a++;
  }
  for (const x of (j.nos_posts ?? []) as any[]) {
    const slug = x.format ? slugDe(x.format) : null;
    if (!slug) continue;
    let q = supabase.from("iris_nos_posts").update({ format_iris: slug });
    q = x.post_id ? q.eq("post_id", String(x.post_id)) : q.eq("url", String(x.url ?? ""));
    const { data } = await q.select("id");
    n += data?.length ?? 0;
  }
  await recalculerFormats();
  console.log(`Enregistré : ${a} analyse(s), ${e} écartée(s), ${f} format(s), ${n} de nos posts rattachés.`);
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
  if (ARG("--formats")) return recalculerFormats();
  if (ARG("--direct")) return direct();
  if (ARG("--chasse")) return chasse();
  console.log("Usage : iris-chasse.ts --chasse | --direct | --dossier | --enregistrer <fichier.json> | --formats");
}

main().then(() => process.exit(0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 300);
  console.log(`::error::Iris : ${m}`);
  if (!ARG("--dossier") && !ARG("--enregistrer")) await noter({ agent: AGENT, equipe: "marketing", genre: "panne", message: `Iris (chasse/direct) en panne : ${m}` }).catch(() => null);
  process.exit(1);
});
