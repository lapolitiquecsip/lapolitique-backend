import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { supabase } from "../../config/supabase.js";
import { igGet } from "../../lib/instagram.js";
import { informer, passage } from "../../lib/qg.js";
import { lireCompte, urlCompte, type CompteLu, type Plateforme } from "../../lib/social/lecteurs.js";
import { chercherTikTok } from "../../lib/social/chasse.js";
import { ouvrirCreneaux, parisVersIso } from "../../lib/agenda.js";
import { construireVivier, familleDe, lireVivier, noterHistorique, noterSujet, personnesDans, pronostics, releverInstagram, releverTikTok, visuels } from "../../lib/iris-sujets.js";
import { RECETTES } from "../../lib/iris-recettes.js";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

/** Coupe un texte sans casser un emoji (une moitié d'emoji = JSON refusé par Supabase, « Empty or invalid json », 14/12/2026). */
const couper = (t: unknown, n: number) => Array.from(String(t ?? "")).slice(0, n).join("");

/**
 * L'ANALYSTE (14/12/2026, demande d'Hippolyte) — « je ne dois pas voir plein de données : seulement le résultat de
 * l'analyse, avec des recommandations sur notre stratégie de croissance ». Remplace, pour la lecture d'Hippolyte,
 * les listes de vidéos brutes de la chasse d'Iris.
 *
 * Projets : « lpcs » (Instagram + TikTok de La Politique c'est Simple) et tout compte actif créé dans DAEDALUS.
 *
 *   --releve      (toutes les 20 min, pg_cron → analyste.yml) : nos comptes (posts + abonnés) ; les concurrents
 *                 une fois par jour (crawl4ai gratuit, Treg poste « analyste » en secours) ; note « démarrage » chiffrée
 *                 sans IA vers 2 h ; TOUS LES 3 JOURS à 14 h (26/12/2026, avant : le dimanche), confie à Iris l'analyse de chaque
 *                 projet (nos posts, design compris, sujets éprouvés par la concurrence) ET les 6 prochains posts (3 fermes + 3 en réserve).
 *   --faits <candidat|n° de scrutin> [mot]   les faits sourcés du site (mesures, parcours, votes) pour écrire un brief de carrousel.
 *   --plan-du-jour <projet> [--json]   l'entrée du jour de l'agenda d'Iris (pour LPCS,
 *                 l'entrée « video », lue par ~/lpcs/lpcs-studio/scripts/lpcs/sujet.py).
 *   --concurrent-modele <projet> <plateforme> <pseudo> [texte]   marque le compte à reproduire.
 *   --consignes-agents <agent> [--projet X]   les règles de la semaine du bilan d'Iris pour cet agent (chaine_video_lpcs,
 *                 edgar, hippolyte…), prêtes à coller dans un prompt.
 *   --dossier --projet X --sorte post|concurrents|semaine [--cible ID] --sortie f.json
 *                 le dossier PRÉ-CALCULÉ qu'Iris lit (normales, taux, écarts : pas de données brutes à trier).
 *   --enregistrer f.json   l'analyse écrite par Iris (partie L de sa consigne) → analyste_notes + WhatsApp court.
 *   --concurrents <projet> <plateforme> <pseudo1,pseudo2…>   inscrit la liste donnée par Hippolyte.
 *   --retirer <projet> <plateforme> <pseudo>   retire un concurrent.
 *   --etat        ce qui est connecté, suivi, analysé.
 */

// 17/12/2026 : les projets ne sont plus écrits en dur — ce sont les comptes de DAEDALUS (table comptes, statut ≠ arrêté).
// Créer un compte dans DAEDALUS (réseaux + concurrents) suffit : relevés, départs, bilan du dimanche et agenda le prennent seuls.
type Projet = string;
type Point = { le: string; age_h: number; vues: number | null; portee?: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null; abonnements?: number | null; visionnage_ms?: number | null };
type NotreCompte = { plateforme: "instagram" | "tiktok"; pseudo: string; lecture: "instagram_officiel" | "instagram_public" | "tiktok_officiel" | "tiktok_treg" };

const ARG = (n: string) => process.argv.includes(n);
const VAL = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const IRIS = "codex:iris";
/** 17/12 : secours du bilan du dimanche — la même consigne (partie L d'Iris) exécutée par Claude (relais des comptes c2 → c3 → c1)
 *  si Iris (Codex) n'a pas rendu le bilan d'un compte à 22 h. Le pont du serveur lance « claude:iris » avec la consigne iris. */
const IRIS_SECOURS = "claude:iris";
const AGENT = "tache:back:analyste.yml";
const COMPTE_IG = process.env.INSTAGRAM_USER_ID || "17841472097024685";
const FONCTIONS = `${process.env.SUPABASE_URL}/functions/v1`;

/** Ce que l'analyste doit savoir de chaque projet pour juger (cible, objectif, ton). Texte d'origine de LPCS ;
 *  pour un nouveau compte, le contexte vient de sa fiche DAEDALUS (ligne éditoriale, niche, public). */
type FicheProjet = { nom: string; contexte: string; reseaux: { plateforme: string; pseudo: string }[]; formats: string[]; concurrents: { plateforme: string; pseudo: string }[]; statut: string; ligne_agenda: string | null };
const PROJETS: Record<Projet, FicheProjet> = {};
const CONTEXTES: Record<string, { nom: string; contexte: string }> = {
  lpcs: {
    nom: "La Politique c'est Simple",
    contexte: "Média citoyen neutre : la politique française expliquée simplement à partir des sources officielles (lois, votes des élus, programmes des candidats à la présidentielle 2027). Public : 18-35 ans sur TikTok et Instagram. Objectif : abonnés ET visites du site (lien en bio → page Présidentielle 2027 → essai Premium 7 jours). Jamais militant, jamais de fausse information.",
  },
};

const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const pseudoPropre = (x: unknown) => String(x ?? "").trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?(tiktok|instagram)\.com\/@?/, "").replace(/[/?].*$/, "");
/** Charge les projets depuis la table comptes (DAEDALUS). Sans réseau renseigné, un compte n'est pas suivi. */
async function chargerProjets() {
  const { data, error } = await supabase.from("comptes").select("slug, nom, statut, niche, public_cible, ligne_editoriale, reseaux, formats, fabrication, concurrents").neq("statut", "arrete");
  if (error) throw new Error(`comptes : ${error.message}`);
  for (const f of (data ?? []) as any[]) {
    const reseaux = (Array.isArray(f.reseaux) ? f.reseaux : []).map((r: any) => ({ plateforme: String(r.plateforme ?? "").toLowerCase(), pseudo: pseudoPropre(r.pseudo ?? r.url) }))
      .filter((r: any) => (r.plateforme === "instagram" || r.plateforme === "tiktok") && r.pseudo);
    if (!reseaux.length) continue;
    const base = CONTEXTES[f.slug];
    const contexte = base?.contexte ?? [f.ligne_editoriale, f.niche && `Niche : ${f.niche}.`, f.public_cible && `Public : ${f.public_cible}.`].filter(Boolean).join(" ");
    const fab = f.fabrication ?? {};
    PROJETS[f.slug] = {
      nom: base?.nom ?? f.nom ?? f.slug, contexte: contexte || f.nom, reseaux, statut: f.statut,
      formats: Array.isArray(fab.formats_agenda) && fab.formats_agenda.length ? fab.formats_agenda.map((x: any) => String(x).toLowerCase()) : (f.slug === "lpcs" ? ["video", "reel", "carrousel"] : ["video"]),
      concurrents: (Array.isArray(f.concurrents) ? f.concurrents : []).map((c: any) => ({ plateforme: String(c.plateforme ?? "tiktok").toLowerCase(), pseudo: pseudoPropre(c.pseudo ?? c.url) })).filter((c: any) => c.pseudo),
      ligne_agenda: typeof fab.consigne_agenda === "string" ? fab.consigne_agenda : null,
    };
  }
}

const paris = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
const aujourdhui = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const mediane = (v: (number | null | undefined)[]) => { const s = v.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const arrondi = (x: number | null | undefined, d = 1) => x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;
const pourMille = (a: number | null | undefined, vues: number | null | undefined) => a == null || !vues ? null : arrondi((a / vues) * 1000, 1);
const nombre = (n: number | null | undefined) => n == null ? "?" : n.toLocaleString("fr-FR");

async function etat<T = any>(cle: string): Promise<T> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", cle).maybeSingle();
  return (data?.valeur ?? {}) as T;
}
const poserEtat = (cle: string, valeur: unknown) => supabase.from("qg_etat").upsert({ cle, valeur, maj_le: new Date().toISOString() });

/** Nos comptes par projet. LPCS : pseudo TikTok réglable (qg_etat iris_nos_comptes).
 *  15/12, Hippolyte renonce à l'appli développeur TikTok (« trop dur ») → lu comme LPCS, page publique
 *  (crawl4ai gratuit d'abord, Treg poste « analyste » en secours). L'API officielle reste prise si un jeton existe un jour. */
async function nosComptes(projet: Projet): Promise<NotreCompte[]> {
  if (projet !== "lpcs") {
    // Tout autre compte : ses réseaux de la fiche DAEDALUS. TikTok officiel si un jeton « tiktok_<slug> » existe, sinon page
    // publique (crawl4ai gratuit, Treg en secours) ; Instagram : lecture publique gratuite (business_discovery, compte pro).
    const { data: jeton } = await supabase.from("jetons_reseaux").select("compte").eq("plateforme", `tiktok_${projet}`).maybeSingle();
    return (PROJETS[projet]?.reseaux ?? []).map(r => r.plateforme === "tiktok"
      ? { plateforme: "tiktok" as const, pseudo: r.pseudo, lecture: jeton ? "tiktok_officiel" as const : "tiktok_treg" as const }
      : { plateforme: "instagram" as const, pseudo: r.pseudo, lecture: "instagram_public" as const });
  }
  const v = await etat<any>("iris_nos_comptes");
  return [
    { plateforme: "instagram", pseudo: v.instagram || "lapolitiquecestsimple", lecture: "instagram_officiel" },
    { plateforme: "tiktok", pseudo: v.tiktok || "lapolitiquecestsimple", lecture: "tiktok_treg" },
  ];
}

/* ─────────────────────────────── Lecture de nos comptes ─────────────────────────────── */

type PostLu = { post_id: string; url: string | null; publie_le: string; format: string; legende: string; duree_s: number | null; miniature: string | null; point: Point };
type Lecture = { ok: true; abonnes: number | null; likes: number | null; videos: number | null; posts: PostLu[]; usd: number } | { ok: false; raison: string; usd: number };

const point = (publie_le: string, m: Partial<Point>): Point => ({
  le: new Date().toISOString(), age_h: Number(((Date.now() - Date.parse(publie_le)) / 3600e3).toFixed(2)),
  vues: m.vues ?? null, portee: m.portee ?? null, likes: m.likes ?? null, commentaires: m.commentaires ?? null,
  partages: m.partages ?? null, enregistrements: m.enregistrements ?? null, abonnements: m.abonnements ?? null, visionnage_ms: m.visionnage_ms ?? null,
});

/** TikTok officiel (Display API) : jeton tenu par la fonction « tiktok » (compte du projet), jamais copié ici. */
async function lireTikTokOfficiel(projet: Projet): Promise<Lecture> {
  const cle = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`${FONCTIONS}/tiktok?action=jeton&compte=${projet}`, { method: "POST", headers: { Authorization: `Bearer ${cle}` } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.jeton) return { ok: false, raison: j.erreur || `TikTok pas connecté (${r.status})`, usd: 0 };
  const h = { Authorization: `Bearer ${j.jeton}`, "Content-Type": "application/json" };
  const u: any = await (await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username,follower_count,likes_count,video_count", { headers: h })).json().catch(() => ({}));
  const champs = "id,create_time,title,video_description,duration,cover_image_url,share_url,view_count,like_count,comment_count,share_count";
  const v: any = await (await fetch(`https://open.tiktokapis.com/v2/video/list/?fields=${champs}`, { method: "POST", headers: h, body: JSON.stringify({ max_count: 20 }) })).json().catch(() => ({}));
  if (v?.error?.code && v.error.code !== "ok") return { ok: false, raison: `TikTok : ${v.error.code} ${v.error.message ?? ""}`.trim(), usd: 0 };
  const user = u?.data?.user ?? {};
  const posts: PostLu[] = (v?.data?.videos ?? []).map((x: any) => {
    const publie_le = new Date(Number(x.create_time) * 1000).toISOString();
    return {
      post_id: String(x.id), url: x.share_url ?? null, publie_le, format: "video", legende: String(x.video_description || x.title || ""),
      duree_s: x.duration ?? null, miniature: x.cover_image_url ?? null,
      point: point(publie_le, { vues: x.view_count ?? null, likes: x.like_count ?? null, commentaires: x.comment_count ?? null, partages: x.share_count ?? null }),
    };
  });
  return { ok: true, abonnes: user.follower_count ?? null, likes: user.likes_count ?? null, videos: user.video_count ?? null, posts, usd: 0 };
}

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

/** Instagram officiel (gratuit) : nos 15 derniers posts, avec portée, vues, enregistrements, partages, temps de visionnage. */
async function lireInstagramOfficiel(): Promise<Lecture> {
  try {
    const compte: any = await igGet(COMPTE_IG, { fields: "followers_count,media_count" });
    const r: any = await igGet(`${COMPTE_IG}/media`, { fields: "id,media_type,media_product_type,timestamp,permalink,caption,thumbnail_url,media_url", limit: 15 });
    const posts: PostLu[] = [];
    for (const m of (r.data ?? []) as any[]) {
      if (Date.now() - Date.parse(m.timestamp) > 21 * 864e5) continue;
      const format = m.media_product_type === "REELS" ? "reel" : m.media_type === "CAROUSEL_ALBUM" ? "carrousel" : "image";
      const s = await mesuresIG(m.id, format);
      posts.push({
        post_id: m.id, url: m.permalink, publie_le: new Date(m.timestamp).toISOString(), format, legende: m.caption ?? "", duree_s: null, miniature: m.thumbnail_url ?? m.media_url ?? null,
        point: point(m.timestamp, { vues: s.views ?? null, portee: s.reach ?? null, likes: s.likes ?? null, commentaires: s.comments ?? null, partages: s.shares ?? null, enregistrements: s.saved ?? null, abonnements: s.follows ?? null, visionnage_ms: s.ig_reels_avg_watch_time ?? null }),
      });
    }
    return { ok: true, abonnes: compte.followers_count ?? null, likes: null, videos: compte.media_count ?? null, posts, usd: 0 };
  } catch (e) { return { ok: false, raison: (e as Error).message.slice(0, 160), usd: 0 }; }
}

async function lireTikTokTreg(pseudo: string, plateforme: "tiktok" | "instagram" = "tiktok"): Promise<Lecture> {
  const c = await lireCompte(plateforme, pseudo, "analyste");
  if (c.ok === false) return { ok: false, raison: c.raison, usd: c.usd };
  return {
    ok: true, abonnes: c.abonnes, likes: null, videos: c.nb_posts, usd: c.usd,
    posts: c.publications.filter(p => p.publie_le).map(p => ({
      post_id: p.post_id, url: p.url, publie_le: p.publie_le!, format: plateforme === "tiktok" ? "video" : (p.format || "image"), legende: p.legende, duree_s: p.duree_s, miniature: p.miniature,
      point: point(p.publie_le!, { vues: p.vues, likes: p.likes, commentaires: p.commentaires, partages: p.partages, enregistrements: p.enregistrements }),
    })),
  };
}

async function rangerPost(projet: Projet, plateforme: "instagram" | "tiktok", p: PostLu): Promise<boolean> {
  const { data: avant } = await supabase.from("iris_nos_posts").select("serie").eq("plateforme", plateforme).eq("post_id", p.post_id).maybeSingle();
  const serie: Point[] = (avant?.serie as Point[] | undefined) ?? [];
  const der = serie[serie.length - 1];
  // Un point par passage les 72 premières heures (courbe de démarrage), puis un par jour.
  const ajouter = !der || p.point.age_h < 72 || p.point.age_h - der.age_h >= 20;
  const { error } = await supabase.from("iris_nos_posts").upsert({
    projet, plateforme, post_id: p.post_id, url: p.url, publie_le: p.publie_le, format: p.format, legende: couper(p.legende, 2200),
    duree_s: p.duree_s, miniature: p.miniature, dernier: p.point, serie: ajouter ? [...serie, p.point].slice(-150) : serie, maj_le: new Date().toISOString(),
  }, { onConflict: "plateforme,post_id" });
  if (error) throw new Error(`iris_nos_posts : ${error.message}`);
  return !avant;
}

/** Faut-il relire ce compte maintenant ? (officiel et Instagram : à chaque passage ; TikTok par Treg : 3 h si un post a moins de 72 h, sinon 8 h). */
async function aRelire(projet: Projet, c: NotreCompte): Promise<boolean> {
  if (c.lecture === "tiktok_officiel" || c.lecture === "instagram_officiel") return true;
  const e = await etat<any>(`analyste_lu_${projet}_${c.plateforme}`);
  // 17/12 : une lecture ratée se retente 40 min plus tard (avant : 3 à 8 h d'aveuglement pour une seule panne).
  if (e.le && e.ok === false) return Date.now() - Date.parse(e.le) > 40 * 60e3;
  const { data } = await supabase.from("iris_nos_posts").select("publie_le").eq("projet", projet).eq("plateforme", c.plateforme).order("publie_le", { ascending: false }).limit(1);
  const recent = data?.[0] && Date.now() - Date.parse(data[0].publie_le) < 72 * 3600e3;
  return !e.le || Date.now() - Date.parse(e.le) > (recent ? 3 : 8) * 3600e3;
}

async function releverNous(projet: Projet): Promise<{ nouveaux: number; lus: number; usd: number; erreurs: string[] }> {
  let nouveaux = 0, lus = 0, usd = 0; const erreurs: string[] = [];
  for (const c of await nosComptes(projet)) {
    if (!(await aRelire(projet, c))) continue;
    const l = c.lecture === "tiktok_officiel" ? await lireTikTokOfficiel(projet) : c.lecture === "instagram_officiel" ? await lireInstagramOfficiel()
      : c.lecture === "instagram_public" ? await lireTikTokTreg(c.pseudo, "instagram") : await lireTikTokTreg(c.pseudo);
    usd += l.usd;
    await poserEtat(`analyste_lu_${projet}_${c.plateforme}`, { le: new Date().toISOString(), ok: l.ok, raison: l.ok === false ? l.raison : null });
    if (l.ok === false) { erreurs.push(`${c.plateforme} : ${l.raison}`); continue; }
    // Un point « compte » par heure au plus (abonnés dans le temps).
    const { data: dernier } = await supabase.from("analyste_compte").select("releve_le, abonnes").eq("projet", projet).eq("plateforme", c.plateforme).order("releve_le", { ascending: false }).limit(1);
    if (!dernier?.[0] || Date.now() - Date.parse(dernier[0].releve_le) > 55 * 60e3 || dernier[0].abonnes !== l.abonnes)
      await supabase.from("analyste_compte").insert({ projet, plateforme: c.plateforme, pseudo: c.pseudo, abonnes: l.abonnes, likes: l.likes, videos: l.videos, source: c.lecture });
    for (const p of [...l.posts].sort((x, y) => String(x.publie_le).localeCompare(String(y.publie_le)))) {
      if (await rangerPost(projet, c.plateforme, p)) nouveaux++;
      lus++;
      if (p.publie_le && Date.parse(p.publie_le) > Date.now() - 8 * 864e5) await marquerPublie(projet, c.plateforme, p).catch(e => console.error(`marquerPublie : ${(e as Error).message}`));
    }
  }
  return { nouveaux, lus, usd, erreurs };
}

/** 17/12 : un post repéré sur notre compte = la vidéo envoyée sur WhatsApp a été postée → le contenu passe « publié » tout seul
 *  (plus d'alerte « envoyé mais pas marqué publié » quand Hippolyte a posté sans cliquer). Le plus ancien « envoyé » des 4 jours
 *  précédant le post, sur une plateforme prévue et pas encore remplie. */
async function marquerPublie(projet: Projet, plateforme: "instagram" | "tiktok", p: PostLu) {
  if (!p.publie_le || !p.post_id) return;
  // Déjà rattaché à un contenu ? (on repasse sur les posts récents à chaque relevé, sans jamais compter deux fois)
  // (la ligne « iris:… » créée par le déclencheur contenus_depuis_iris pour chaque post ne compte pas : c'est la mesure du post)
  const { data: deja } = await supabase.from("contenus").select("id").eq("compte", projet).not("source", "like", "iris:%").eq(`publications->${plateforme}->>post_id`, p.post_id).limit(1);
  if (deja?.length) return;
  const jour = new Date(p.publie_le).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const depuis = new Date(Date.parse(p.publie_le) - 4 * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const { data } = await supabase.from("contenus").select("id, jour, etape, plateformes, publications, legende, publie_le").eq("compte", projet)
    .in("etape", ["envoye", "pret", "publie"]).gte("jour", depuis).lte("jour", jour).order("jour").limit(10);
  // Garde-fou : si les deux légendes existent, elles doivent se ressembler (Hippolyte colle la légende fournie) ;
  // un post fait à la main sur un autre sujet ne coche donc jamais une vidéo du jour.
  const mots = (t: string) => new Set(sansAccents(t.slice(0, 220).toLowerCase()).match(/[a-z0-9]{4,}/g) ?? []);
  const proche = (a?: string | null, b?: string | null) => {
    if (!a || !b) return true;
    const A = mots(a), B = mots(b); if (A.size < 3 || B.size < 3) return true;
    return [...A].filter(m => B.has(m)).length / Math.min(A.size, B.size) >= 0.35;
  };
  const c = (data ?? []).find((x: any) => (!x.plateformes?.length || x.plateformes.includes(plateforme)) && !x.publications?.[plateforme] && proche(x.legende, p.legende));
  if (!c) return;
  const publications = { ...(c.publications ?? {}), [plateforme]: { url: p.url, post_id: p.post_id, le: p.publie_le, par: "relevé automatique" } };
  const maj: Record<string, unknown> = { etape: "publie", publications };
  if (!c.publie_le) maj.publie_le = p.publie_le;
  await supabase.from("contenus").update(maj).eq("id", c.id);
  console.log(`  ✓ ${projet} : contenu du ${c.jour} marqué publié (${plateforme}, ${p.url})`);
}

/** Les concurrents écrits dans la fiche DAEDALUS (champ « concurrents ») sont inscrits tout seuls pour l'analyste. */
async function synchroniserConcurrents(projet: Projet) {
  for (const f of PROJETS[projet]?.concurrents ?? []) {
    const { data: lignes } = await supabase.from("iris_comptes").select("id, projet, categorie, statut").eq("plateforme", f.plateforme).ilike("pseudo", f.pseudo).limit(1);
    const l: any = lignes?.[0];
    if (!l) { await inscrireConcurrents(projet, f.plateforme as Plateforme, [f.pseudo]); continue; }
    // Déjà connu (veille d'Iris, ou concurrent d'un autre compte) : on le met en suivi ; il reste partagé (voir concurrents()).
    const maj: Record<string, unknown> = {};
    if (!l.projet) maj.projet = projet;
    if (l.projet === projet || !l.projet) { if (l.categorie !== "concurrent") maj.categorie = "concurrent"; if (l.statut !== "analyste") maj.statut = "analyste"; }
    else if (l.statut !== "analyste" || l.categorie !== "concurrent") { maj.categorie = "concurrent"; maj.statut = "analyste"; }
    if (Object.keys(maj).length) await supabase.from("iris_comptes").update({ ...maj, maj_le: new Date().toISOString() }).eq("id", l.id);
  }
}

/* ─────────────────────────────── Concurrents ─────────────────────────────── */

type Concurrent = { id: string; plateforme: Plateforme; pseudo: string; nom: string | null; abonnes: number | null; notes?: string | null };

async function concurrents(projet: Projet): Promise<Concurrent[]> {
  const { data } = await supabase.from("iris_comptes").select("id, plateforme, pseudo, nom, abonnes, notes").eq("projet", projet).eq("categorie", "concurrent").eq("statut", "analyste");
  const liste = (data ?? []) as Concurrent[];
  // 17/12 : un concurrent peut servir à plusieurs comptes (une ligne par pseudo dans iris_comptes) : ceux de la fiche
  // DAEDALUS déjà suivis pour un autre compte sont ajoutés ici, lus une seule fois par jour pour tout le monde.
  const vus = new Set(liste.map(c => `${c.plateforme}:${c.pseudo.toLowerCase()}`));
  for (const f of PROJETS[projet]?.concurrents ?? []) {
    if (vus.has(`${f.plateforme}:${f.pseudo.toLowerCase()}`)) continue;
    const { data: autre } = await supabase.from("iris_comptes").select("id, plateforme, pseudo, nom, abonnes, notes").eq("plateforme", f.plateforme).ilike("pseudo", f.pseudo).limit(1);
    if (autre?.[0]) { liste.push(autre[0] as Concurrent); vus.add(`${f.plateforme}:${f.pseudo.toLowerCase()}`); }
  }
  return liste;
}

/** Même rangement que la veille d'Iris (iris_publications, iris_releves) : un instantané par relevé. */
async function enregistrerConcurrent(c: Concurrent, lu: CompteLu, jour: string): Promise<number> {
  await supabase.from("iris_releves_comptes").upsert({
    compte: c.id, jour, abonnes: lu.ok ? lu.abonnes : null, nb_posts: lu.ok ? lu.nb_posts : null,
    lus: lu.ok ? lu.publications.length : 0, source: lu.source, usd: lu.usd, erreur: lu.ok === false ? lu.raison : null,
  }, { onConflict: "compte,jour" });
  if (lu.ok === false) return 0;
  await supabase.from("iris_comptes").update({ nom: c.nom ?? lu.nom, abonnes: lu.abonnes ?? c.abonnes, maj_le: new Date().toISOString() }).eq("id", c.id);
  const pubs = lu.publications.filter(p => p.post_id);
  if (!pubs.length) return 0;
  const { data: avant } = await supabase.from("iris_publications").select("post_id, dernier, par_tranche").eq("plateforme", c.plateforme).in("post_id", pubs.map(p => p.post_id));
  const connus = new Map((avant ?? []).map((a: any) => [a.post_id, a]));
  const tranche = (h: number) => (h < 24 ? "<24h" : h < 72 ? "24-72h" : h < 168 ? "3-7j" : ">7j");
  const lignes = pubs.map(p => {
    const age_h = p.publie_le ? Math.max(0, (Date.now() - Date.parse(p.publie_le)) / 3600e3) : 9999;
    const ancien: any = connus.get(p.post_id);
    const inst = { vues: p.vues, likes: p.likes, commentaires: p.commentaires, partages: p.partages, enregistrements: p.enregistrements, age_h: Math.round(age_h * 10) / 10, le: new Date().toISOString(), vitesse: null };
    return {
      plateforme: c.plateforme, post_id: p.post_id, compte: c.id, url: p.url, publie_le: p.publie_le, format: p.format,
      legende: couper(p.legende, 4000), hashtags: p.hashtags.slice(0, 40), duree_s: p.duree_s, miniature: p.miniature,
      dernier: inst, precedent: ancien?.dernier ?? null, par_tranche: { ...(ancien?.par_tranche ?? {}), [tranche(age_h)]: inst },
    };
  });
  const { error } = await supabase.from("iris_publications").upsert(lignes, { onConflict: "plateforme,post_id" });
  if (error) throw new Error(`iris_publications : ${error.message}`);
  return lignes.filter(l => !connus.has(l.post_id)).length;
}

async function releverConcurrents(projet: Projet): Promise<{ lus: number; nouvelles: number; usd: number; erreurs: string[] }> {
  const jour = aujourdhui();
  const { data: faits } = await supabase.from("iris_releves_comptes").select("compte, erreur").eq("jour", jour);
  const ok = new Set((faits ?? []).filter((f: any) => !f.erreur).map((f: any) => f.compte));
  let lus = 0, nouvelles = 0, usd = 0; const erreurs: string[] = [];
  for (const c of await concurrents(projet)) {
    if (ok.has(c.id)) continue;
    const lu = await lireCompte(c.plateforme, c.pseudo, "analyste");
    usd += lu.usd;
    nouvelles += await enregistrerConcurrent(c, lu, jour);
    if (lu.ok === false) erreurs.push(`@${c.pseudo} : ${lu.raison}`); else lus++;
    if (lu.ok === false && /budget|pause|pas de jeton/.test(lu.raison)) break;   // inutile d'insister
  }
  return { lus, nouvelles, usd, erreurs };
}

/* ─────────────────────────────── Notes et tâches ─────────────────────────────── */

/** Valeur d'un post à un âge donné, lue sur sa courbe (point le plus proche, à ± 35 %). */
function aLAge(serie: Point[], age: number, cle: "vues" | "portee" = "vues"): number | null {
  let m: Point | null = null;
  for (const p of serie) if (p[cle] != null && Math.abs(p.age_h - age) <= Math.max(0.6, age * 0.35) && (!m || Math.abs(p.age_h - age) < Math.abs(m.age_h - age))) m = p;
  return m ? Number(m[cle]) : null;
}

type PointCompte = { plateforme: string; releve_le: string; abonnes: number | null };
/** Abonnés gagnés entre deux instants, lus sur les relevés du compte (null si les relevés sont trop espacés pour conclure). */
function abonnesEntre(points: PointCompte[], debut: number, fin: number, marge = 12 * 3600e3): number | null {
  const ok = points.filter(p => p.abonnes != null);
  // Pas de relevé juste avant le début : le premier relevé qui suit (dans la marge) en tient lieu.
  const a = [...ok].reverse().find(p => Date.parse(p.releve_le) <= debut && debut - Date.parse(p.releve_le) <= marge)
    ?? ok.find(p => Date.parse(p.releve_le) > debut && Date.parse(p.releve_le) - debut <= Math.min(marge / 2, 3 * 3600e3) && Date.parse(p.releve_le) < fin);
  if (a && Date.parse(a.releve_le) > debut) debut = Date.parse(a.releve_le);
  const b = [...ok].reverse().find(p => Date.parse(p.releve_le) <= fin);
  if (!a || !b || debut - Date.parse(a.releve_le) > marge || fin - Date.parse(b.releve_le) > marge || Date.parse(b.releve_le) <= Date.parse(a.releve_le)) return null;
  return Number(b.abonnes) - Number(a.abonnes);
}

/** Abonnés gagnés sur exactement N jours : le relevé de départ doit dater de N jours (marge : 1/7 de la durée, 6 h à 48 h).
 *  Pas de relevé assez ancien = null (jamais un écart sur une durée plus courte présenté comme « 7 j »). Règle du 16/12/2026. */
const gainSur = (pts: any[], jours: number): number | null => {
  const ok = pts.filter((p: any) => p.abonnes != null);
  const der = ok[ok.length - 1];
  if (!der) return null;
  const t = Date.now() - jours * 864e5, marge = Math.min(48, Math.max(6, jours * 24 / 7)) * 3600e3;
  const p = [...ok].reverse().find((x: any) => Date.parse(x.releve_le) <= t);
  return p && t - Date.parse(p.releve_le) <= marge ? Number(der.abonnes) - Number(p.abonnes) : null;
};
/** Écart depuis le tout premier relevé, avec sa date : ce qu'on affiche honnêtement tant qu'il n'y a pas N jours d'historique. */
const gainDepuisDebut = (pts: any[]) => {
  const ok = pts.filter((p: any) => p.abonnes != null);
  return ok.length >= 2 ? { gain: Number(ok[ok.length - 1].abonnes) - Number(ok[0].abonnes), depuis: ok[0].releve_le } : null;
};
/** Concurrents (un relevé par jour) : gain sur 7 jours seulement si un relevé date de J-7 ou J-8. */
const gain7jJours = (r: any[]): number | null => {
  if (r.length < 2) return null;
  const j7 = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), j8 = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
  const p = [...r].reverse().find((x: any) => String(x.jour) <= j7);
  return p && String(p.jour) >= j8 ? Number(r[r.length - 1].abonnes) - Number(p.abonnes) : null;
};

/** Pour chaque post : abonnés gagnés de sa publication au post suivant du même réseau (24 h au plus). Clé « réseau:post_id ». */
function abonnesApresPosts(posts: any[], points: PointCompte[]): Map<string, number | null> {
  const m = new Map<string, number | null>();
  for (const plat of ["tiktok", "instagram"]) {
    const ps = posts.filter(p => p.plateforme === plat).sort((a, b) => String(a.publie_le).localeCompare(String(b.publie_le)));
    const pts = points.filter(p => p.plateforme === plat);
    ps.forEach((p, i) => {
      const t = Date.parse(p.publie_le), suivant = ps[i + 1] ? Date.parse(ps[i + 1].publie_le) : Infinity;
      m.set(`${plat}:${p.post_id}`, abonnesEntre(pts, t, Math.min(suivant, t + 24 * 3600e3, Date.now())));
    });
  }
  return m;
}

async function noteExiste(projet: Projet, sorte: string, cible: string) {
  const { data } = await supabase.from("analyste_notes").select("id").eq("projet", projet).eq("sorte", sorte).eq("cible", cible).maybeSingle();
  return !!data;
}

async function tacheOuverte(projet: Projet, sorte: string, cible: string) {
  const { data } = await supabase.from("qg_taches").select("id").in("agent", [IRIS, IRIS_SECOURS]).in("statut", ["a_faire", "en_cours"])
    .eq("parametres->>origine", "analyste").eq("parametres->>projet", projet).eq("parametres->>sorte", sorte).eq("parametres->>cible", cible).limit(1);
  return !!data?.length;
}

const CONSIGNE: Record<string, string> = {
  post: "analyse COMPLÈTE d'un de nos posts (24 h après sa publication)",
  concurrents: "analyse des CONCURRENTS du jour (ce qu'ils font, est-ce bien, devons-nous le faire)",
  semaine: "ANALYSE DES 3 JOURS (partie L de ta consigne, règles du 26/12) : 1) nos posts, chiffres ET design (regarde les planches d'images du dossier) ; 2) les sujets ÉPROUVÉS chez les concurrents (sujets_eprouves : chaque preuve a une « ref ») ; 3) les 6 prochains posts : 3 fermes + 3 en réserve, carrousel ou vidéo selon ce que le sujet demande, chacun avec ses preuves ; 4) le brief slide par slide de chaque carrousel ferme",
};

async function confier(projet: Projet, sorte: "post" | "concurrents" | "semaine", cible: string, quoi: string, agent = IRIS, refaire = false) {
  if ((!refaire && await noteExiste(projet, sorte, cible)) || await tacheOuverte(projet, sorte, cible)) return false;
  const fichier = `~/lpcs/iris/analyste-${projet}-${sorte}.json`;
  const consigne = `ANALYSTE (partie L de ta consigne : « consigne iris tache L ») — projet « ${PROJETS[projet].nom} », ${CONSIGNE[sorte]}${quoi ? ` : ${quoi}` : ""}. Dossier pré-calculé : \`npx tsx src/scripts/marketing/analyste.ts --dossier --projet ${projet} --sorte ${sorte} --cible ${cible} --sortie ${fichier}\`. Écris ton analyse au format de la partie L dans ~/lpcs/iris/analyse-${projet}-${sorte}.json puis \`npx tsx src/scripts/marketing/analyste.ts --enregistrer ~/lpcs/iris/analyse-${projet}-${sorte}.json\`. Hippolyte ne veut PAS de données brutes : des verdicts et des recommandations, chacune prouvée par un chiffre du dossier.`;
  const { error } = await supabase.from("qg_taches").insert({ agent, societe: "lpcs", consigne, donnee_par: "analyste", parametres: { origine: "analyste", projet, sorte, cible, ...(agent !== IRIS ? { secours: true } : {}) } });
  if (error) throw new Error(`qg_taches : ${error.message}`);
  return true;
}

/** Nos posts d'un projet (60 jours), avec leur courbe. */
async function nosPosts(projet: Projet, jours = 60) {
  const { data } = await supabase.from("iris_nos_posts").select("plateforme, post_id, url, publie_le, format, legende, duree_s, miniature, dernier, serie")
    .eq("projet", projet).gte("publie_le", new Date(Date.now() - jours * 864e5).toISOString()).order("publie_le", { ascending: false });
  return (data ?? []) as any[];
}

/** Vers 2 h après la publication : un premier chiffre, sans IA (« il a remarqué tout seul que tu as posté »). */
async function demarrages(projet: Projet): Promise<number> {
  const posts = await nosPosts(projet);
  let n = 0;
  for (const p of posts) {
    const age = Number(p.dernier?.age_h ?? 0);
    if (age < 1.5 || age > 8 || await noteExiste(projet, "demarrage", p.post_id)) continue;
    const autres = posts.filter(x => x.plateforme === p.plateforme && x.post_id !== p.post_id && Date.parse(x.publie_le) < Date.parse(p.publie_le));
    const reference = mediane(autres.map(x => aLAge(x.serie ?? [], age)));
    const vues = p.dernier?.vues ?? null;
    const x = reference && vues != null ? vues / reference : null;
    const verdict = x == null ? null : x >= 1.3 ? "au-dessus" : x <= 0.75 ? "en dessous" : "dans la norme";
    const reseau = p.plateforme === "tiktok" ? "TikTok" : "Instagram";
    const titre = couper((p.legende || "").split("\n")[0], 90) || `Post ${reseau}`;
    const ligneChiffres = x == null
      ? `${nombre(vues)} vues en ${Math.round(age)} h (pas encore assez de posts pour comparer)`
      : `${nombre(vues)} vues en ${Math.round(age)} h, soit ×${x.toFixed(1).replace(".", ",")} notre normale au même âge (${nombre(Math.round(reference!))})`;
    const whatsapp = `👀 ${PROJETS[projet].nom} · nouveau post ${reseau} repéré\n« ${titre} »\n${ligneChiffres}.\n${verdict === "au-dessus" ? "Bon départ." : verdict === "en dessous" ? "Départ lent : à confirmer demain." : verdict ? "Départ normal." : ""} Analyse complète au prochain passage d'Iris (tous les 3 jours).`;
    await supabase.from("analyste_notes").insert({
      projet, sorte: "demarrage", cible: p.post_id, titre: `Départ : « ${titre} »`, resume: ligneChiffres, verdict,
      details: { url: p.url, plateforme: p.plateforme, age_h: Math.round(age * 10) / 10, vues, reference, x: arrondi(x, 2) }, whatsapp,
    });
    // 15/12/2026, Hippolyte : « je ne veux pas recevoir ça tous les jours sur WhatsApp » → la note reste dans DAEDALUS seulement.
    n++;
  }
  return n;
}

/** 26/12/2026 (Hippolyte) : une analyse tous les 3 jours, plus tous les 7. À 14 h, pour que le plan soit prêt avant 18 h 45
 *  (heure où le serveur écrit le texte de la vidéo du lendemain). */
const CYCLE_JOURS = 3, HEURE_ANALYSE = 14;
const plusJours = (jour: string, n: number) => new Date(Date.parse(`${jour}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const jourDe = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
/** Les jours couverts par le plan : 3 fermes, puis 3 en réserve (remplacés par l'analyse suivante, ou utilisés si elle manque). */
const fenetrePlan = () => ({ du: plusJours(aujourdhui(), 1), ferme_au: plusJours(aujourdhui(), CYCLE_JOURS), au: plusJours(aujourdhui(), 2 * CYCLE_JOURS) });
async function derniereAnalyse(projet: Projet, sauf?: string): Promise<{ cible: string; cree_le: string } | null> {
  let q = supabase.from("analyste_notes").select("cible, cree_le").eq("projet", projet).eq("sorte", "semaine").order("cree_le", { ascending: false }).limit(1);
  if (sauf) q = q.neq("cible", sauf);
  const { data, error } = await q;
  if (error) throw new Error(`analyste_notes : ${error.message}`);
  return (data?.[0] as any) ?? null;
}
async function jourAnalyse(projet: Projet): Promise<boolean> {
  const d = await derniereAnalyse(projet);
  return !d || plusJours(jourDe(d.cree_le), CYCLE_JOURS) <= aujourdhui();
}

async function planifier(projet: Projet): Promise<string[]> {
  const faits: string[] = [];
  const h = paris(), minutes = h.getHours() * 60 + h.getMinutes();
  if (minutes < HEURE_ANALYSE * 60 || minutes >= 22 * 60 || !(await jourAnalyse(projet))) return faits;
  const cible = aujourdhui();
  // Une tâche d'un jour précédent restée ouverte est close : une seule analyse à la fois.
  await supabase.from("qg_taches").update({ statut: "echec", resultat: "Remplacée par l'analyse du jour." }).in("agent", [IRIS, IRIS_SECOURS]).in("statut", ["a_faire", "en_cours"])
    .eq("parametres->>origine", "analyste").eq("parametres->>projet", projet).eq("parametres->>sorte", "semaine").neq("parametres->>cible", cible);
  const { data: t } = await supabase.from("qg_taches").select("id, agent, statut, cree_le").in("agent", [IRIS, IRIS_SECOURS])
    .eq("parametres->>origine", "analyste").eq("parametres->>projet", projet).eq("parametres->>sorte", "semaine").eq("parametres->>cible", cible);
  if (!t?.length) { if (await confier(projet, "semaine", cible, "")) faits.push("analyse"); return faits; }
  // Secours : Iris (ChatGPT) en échec, ou rien rendu après 2 h → Claude, même consigne.
  const secoursDeja = t.some((x: any) => x.agent === IRIS_SECOURS);
  const irisBloquee = t.filter((x: any) => x.agent === IRIS).every((x: any) => x.statut === "echec" || (["a_faire", "en_cours"].includes(x.statut) && Date.now() - Date.parse(x.cree_le) > 2 * 3600e3));
  if (!secoursDeja && irisBloquee) {
    await supabase.from("qg_taches").update({ statut: "echec", resultat: "Pas d'analyse après 2 h : confiée au secours (Claude, même consigne)." })
      .eq("agent", IRIS).in("statut", ["a_faire", "en_cours"]).eq("parametres->>origine", "analyste").eq("parametres->>projet", projet).eq("parametres->>sorte", "semaine").eq("parametres->>cible", cible);
    if (await confier(projet, "semaine", cible, "SECOURS : Iris n'a pas rendu cette analyse, fais-la à sa place avec sa consigne", IRIS_SECOURS)) faits.push("analyse (secours Claude)");
  }
  return faits;
}

/** Les politiques dont on reconnaît le nom dans une légende (candidats déclarés d'abord). */
let gensCache: { nom: string; slug: string; declare: boolean }[] | null = null;
async function gensLpcs() {
  if (gensCache) return gensCache;
  const { data } = await supabase.from("presidential_candidates").select("full_name, slug, status").order("full_name");
  return (gensCache = (data ?? []).map((c: any) => ({ nom: c.full_name, slug: c.slug, declare: c.status === "declared" })));
}

/** 26/12 : les sources des sujets éprouvés. Instagram chaque jour (gratuit) ; TikTok (Treg) le matin de l'analyse seulement. */
async function releverSources(): Promise<string> {
  const h = paris(), jour = aujourdhui(), e = await etat<any>("iris_sources_lpcs"), dit: string[] = [];
  if (h.getHours() < 6) return "";
  const maj = { ...e };
  if (e.instagram !== jour) { dit.push(await releverInstagram(jour, enregistrerConcurrent)); maj.instagram = jour; }
  if (e.tiktok !== jour && h.getHours() >= 9 && await jourAnalyse("lpcs")) {
    const r = await releverTikTok(jour, (await gensLpcs()).filter(g => g.declare), enregistrerConcurrent);
    dit.push(`${r.texte} (${r.usd.toFixed(4)} $)`); maj.tiktok = jour;
  }
  // Le matin de l'analyse, dès 10 h : une demande des courbes de rétention (facultative).
  if (e.retention !== jour && h.getHours() >= 10 && h.getHours() < HEURE_ANALYSE && await jourAnalyse("lpcs")) { await rappelRetention(); maj.retention = jour; dit.push("rappel rétention"); }
  if (dit.length) await poserEtat("iris_sources_lpcs", { ...maj, dit, le: new Date().toISOString() });
  return dit.join(" ; ");
}

async function releve() {
  const h = paris();
  const resume: string[] = [];
  const seul = VAL("--projet");   // --releve --projet <slug> : un seul compte (à la création d'un compte, sans attendre le passage suivant)
  for (const projet of (seul ? [seul].filter(p => PROJETS[p]) : Object.keys(PROJETS)) as Projet[]) {
    await synchroniserConcurrents(projet).catch(e => console.error(`concurrents ${projet} : ${(e as Error).message}`));
    const nous = await releverNous(projet).catch(e => ({ nouveaux: 0, lus: 0, usd: 0, erreurs: [(e as Error).message] }));
    // Concurrents : une fois par jour, dès 6 h.
    let conc = { lus: 0, nouvelles: 0, usd: 0, erreurs: [] as string[] };
    const e = await etat<any>(`analyste_concurrents_${projet}`);
    if (h.getHours() >= 6 && e.jour !== aujourdhui()) {
      conc = await releverConcurrents(projet);
      if (!conc.erreurs.some(x => /budget|pause|pas de jeton/.test(x))) await poserEtat(`analyste_concurrents_${projet}`, { jour: aujourdhui(), lus: conc.lus, erreurs: conc.erreurs });
    }
    const sources = projet === "lpcs" ? await releverSources().catch(x => `sources : ${(x as Error).message}`) : "";
    const dem = await demarrages(projet);
    const conf = await planifier(projet);
    resume.push(`${projet} : ${nous.lus} posts relus (${nous.nouveaux} nouveaux), ${conc.lus} concurrents,${sources ? ` ${sources},` : ""} ${dem} départ(s), confié : ${conf.join(", ") || "rien"}${nous.erreurs.length ? ` — ${nous.erreurs.join(" ; ")}` : ""} (${(nous.usd + conc.usd).toFixed(4)} $)`);
  }
  console.log(resume.join("\n"));
  await passage(AGENT, "ok", couper(resume.join(" | "), 500));
}

/* ─────────────────────────────── Le dossier pré-calculé ─────────────────────────────── */

/** 23/12 (bilan critiqué) : un taux calculé sur 2 partages ne prouve rien. Sous 500 vues, ou sous 5 actions d'un type,
 *  le chiffre est marqué « trop peu pour conclure » ; Iris ne peut alors en tirer qu'un « indice » ou un « à tester ». */
const SEUIL_VUES = 500, SEUIL_ACTIONS = 5;
function fragilite(vues: number | null | undefined, brut: Record<string, number | null | undefined>) {
  const f: string[] = [];
  if (vues == null || vues < SEUIL_VUES) f.push(`vues (${vues ?? "?"} < ${SEUIL_VUES})`);
  for (const [k, n] of Object.entries(brut)) if (n != null && n < SEUIL_ACTIONS) f.push(`${k} (${n} < ${SEUIL_ACTIONS})`);
  return f.length ? `trop peu pour conclure : ${f.join(", ")}` : null;
}

function chiffresPost(p: any, normales: { v24: number | null; v72: number | null }, abonnesApres: number | null = null) {
  const d: Point = p.dernier ?? {};
  const v24 = aLAge(p.serie ?? [], 24), v72 = aLAge(p.serie ?? [], 72);
  const t = paris(new Date(p.publie_le));
  const brut = { likes: d.likes ?? null, partages: d.partages ?? null, commentaires: d.commentaires ?? null, enregistrements: d.enregistrements ?? null };
  return {
    brut, fiabilite: fragilite(d.vues, { partages: brut.partages, commentaires: brut.commentaires, enregistrements: brut.enregistrements }),
    post_id: p.post_id, plateforme: p.plateforme, url: p.url, format: p.format,
    publie: `${t.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" })} à ${t.getHours()} h ${String(t.getMinutes()).padStart(2, "0")}`,
    age_h: Math.round(Number(d.age_h ?? 0)), duree_s: p.duree_s, legende: couper(p.legende, 400),
    vues: d.vues, vues_24h: v24, vues_72h: v72,
    x_normale_24h: v24 && normales.v24 ? arrondi(v24 / normales.v24, 2) : null,
    x_normale_72h: v72 && normales.v72 ? arrondi(v72 / normales.v72, 2) : null,
    likes_pour_cent: d.vues ? arrondi(((d.likes ?? 0) / d.vues) * 100, 1) : null,
    partages_pour_mille: pourMille(d.partages, d.vues), commentaires_pour_mille: pourMille(d.commentaires, d.vues),
    enregistrements_pour_mille: pourMille(d.enregistrements, d.vues), abonnements: d.abonnements ?? null,
    visionnage_moyen_s: d.visionnage_ms ? arrondi(d.visionnage_ms / 1000, 1) : null, portee: d.portee ?? null,
    abonnes_gagnes_apres: abonnesApres,
  };
}

/** Toutes les lignes d'une requête (PostgREST en rend 1 000 au plus). */
async function toutes(f: (de: number, a: number) => PromiseLike<{ data: any[] | null; error: any }>): Promise<any[]> {
  const out: any[] = [];
  for (let de = 0; de < 60000; de += 1000) {
    const { data, error } = await f(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

/** LPCS (23/12) : visites du site, inscriptions et essais arrivés par chaque réseau dans les 48 h qui suivent un post
 *  (et avant le post suivant du même réseau). APPROXIMATION : le lien en bio ne dit pas quel post a amené la visite. */
async function visitesParPost(posts: any[]) {
  const depuis = new Date(Date.now() - 46 * 864e5).toISOString();
  const arrivees = await toutes((de, a) => supabase.from("site_events").select("at, session, via, referrer").gte("at", depuis)
    .or("via.like.ig-%,via.like.tt-%,referrer.ilike.%instagram%,referrer.ilike.%tiktok%").order("at").range(de, a));
  const actions = await toutes((de, a) => supabase.from("site_events").select("session, name").gte("at", depuis).eq("kind", "action")
    .or("name.like.inscription%,name.like.essai_%").order("at").range(de, a));
  const parSession = new Map<string, string[]>();
  for (const x of actions) if (x.session) parSession.set(x.session, [...(parSession.get(x.session) ?? []), String(x.name)]);
  const reseau = (e: any) => { const s = `${e.via ?? ""} ${e.referrer ?? ""}`; return /tt-|tiktok/i.test(s) ? "tiktok" : /ig-|instagram/i.test(s) ? "instagram" : null; };
  const res = new Map<string, { visites_site: number; inscriptions: number; essais: number; fenetre_h: number }>();
  for (const plat of ["tiktok", "instagram"]) {
    const ps = posts.filter(p => p.plateforme === plat).sort((a, b) => Date.parse(a.publie_le) - Date.parse(b.publie_le));
    const ev = arrivees.filter(e => reseau(e) === plat);
    ps.forEach((p, i) => {
      const t0 = Date.parse(p.publie_le);
      const t1 = Math.min(t0 + 48 * 3600e3, i + 1 < ps.length ? Date.parse(ps[i + 1].publie_le) : Infinity, Date.now());
      const sessions = [...new Set(ev.filter(e => { const t = Date.parse(e.at); return t >= t0 && t < t1; }).map(e => e.session).filter(Boolean))];
      const a = (re: RegExp) => sessions.filter(s => (parSession.get(s) ?? []).some(n => re.test(n))).length;
      res.set(`${plat}:${p.post_id}`, { visites_site: sessions.length, inscriptions: a(/^inscription/), essais: a(/^essai_/), fenetre_h: Math.max(0, Math.round((t1 - t0) / 3600e3)) });
    });
  }
  return res;
}

/* ── Ce que la chaîne LPCS peut VRAIMENT fabriquer la semaine suivante (23/12 : agenda faisable et neutre) ── */
const STUDIO = process.env.LPCS_STUDIO || `${process.env.HOME}/lpcs/lpcs-studio`;
const BLOC: Record<string, string> = { "extreme-gauche": "gauche", gauche: "gauche", centre: "centre", droite: "droite", "extreme-droite": "droite" };
const norme = (t: unknown) => ` ${sansAccents(String(t ?? "")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
type Faisable = { candidats: any[]; non_declares: { nom: string; slug: string }[]; scrutins: any[] };
let faisableCache: Faisable | null = null;
async function faisabiliteLpcs(): Promise<Faisable> {
  if (faisableCache) return faisableCache;
  const studio = existsSync(`${STUDIO}/public/tetes`);
  let hist: any[] = [];
  try { hist = JSON.parse(readFileSync(`${STUDIO}/lpcs/historique.json`, "utf8")); } catch { /* pas de studio ici */ }
  const { data: cs } = await supabase.from("presidential_candidates").select("id, slug, full_name, party, political_side, status").order("full_name");
  const candidats: any[] = [];
  for (const c of (cs ?? []).filter((x: any) => x.status === "declared")) {
    const { count } = await supabase.from("candidate_proposals").select("id", { count: "exact", head: true }).eq("candidate_id", c.id).not("source_url", "is", null);
    const tete = studio ? existsSync(`${STUDIO}/public/tetes/${c.slug}.json`) : null;
    const videos = hist.filter(h => (h.slugs ?? [h.slug]).includes(c.slug));
    candidats.push({
      slug: c.slug, nom: c.full_name, parti: c.party, bord: c.political_side, bloc: BLOC[c.political_side] ?? "autre",
      mesures_sourcees: count ?? 0, tete_disponible: tete, videos_deja_faites: videos.length,
      derniere_video: videos.map(h => String(h.date).slice(0, 10)).sort().pop() ?? null,
      faisable_en_video: (count ?? 0) >= 15 && tete !== false,
    });
  }
  const depuis = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const { data: sc } = await supabase.from("scrutins").select("numero, date_scrutin, title, objet, resultat").eq("institution", "AN").eq("type", "LOI")
    .gte("date_scrutin", depuis).order("date_scrutin", { ascending: false }).limit(40);
  const faits = new Set(hist.map(h => String(h.scrutin ?? "")).filter(x => x && x !== "null"));
  const scrutins = (sc ?? []).map((x: any) => ({ numero: x.numero, date: String(x.date_scrutin).slice(0, 10), titre: couper(x.title || x.objet, 160), resultat: x.resultat, deja_fait: faits.has(String(x.numero)) }));
  const non_declares = (cs ?? []).filter((x: any) => x.status !== "declared").map((x: any) => ({ nom: x.full_name, slug: x.slug }));
  return (faisableCache = { candidats, non_declares, scrutins });
}

/** Les personnalités nommées dans un texte (nom complet, nom de famille, ou dernier mot du nom s'il est assez long). */
function nommesDans<T extends { nom: string }>(texte: string, gens: T[]): T[] {
  const t = norme(texte);
  return gens.filter(c => {
    const mots = String(c.nom).split(/\s+/);
    const famille = norme(mots.slice(1).join(" ")), dernier = norme(mots[mots.length - 1]);
    return t.includes(norme(c.nom)) || (famille.trim().length > 3 && t.includes(famille)) || (dernier.trim().length > 4 && t.includes(dernier));
  });
}

/** Les agents qui reçoivent les « consignes aux agents » du bilan, par projet. */
function agentsDe(projet: Projet): Record<string, string> {
  const hippolyte = "Hippolyte : ce qu'il fait à la main (validation, publication, réponses)";
  if (projet === "lpcs") return { chaine_video_lpcs: "la chaîne automatique des vidéos LPCS (texte et réalisation par Claude Sonnet 5.6, les nuits où tu prévois une vidéo)", edgar: "Edgar : le texte des carrousels LPCS (accroche, titres, points, légende)", hippolyte };
  return { [`redacteur_${projet}`]: `le rédacteur des contenus de ${PROJETS[projet]?.nom ?? projet}`, hippolyte };
}

/** Les recommandations des bilans précédents pas encore jugées (23/12 : chaque recommandation a un numéro, une mesure,
 *  un seuil et une date ; le dimanche venu, Iris dit si elle est confirmée). */
async function aJuger(projet: Projet, cible: string) {
  const { data } = await supabase.from("analyste_notes").select("cible, recommandations, details, cree_le").eq("projet", projet).eq("sorte", "semaine").neq("cible", cible).order("cree_le", { ascending: false }).limit(12);
  const juges = new Set<string>();
  for (const n of (data ?? []) as any[]) for (const s of n.details?.suivi_recommandations ?? []) if (s?.id && s.statut !== "trop_tot") juges.add(String(s.id));
  return ((data ?? []) as any[]).flatMap(n => (n.recommandations ?? []).filter((r: any) => r?.id && !juges.has(String(r.id)))
    .map((r: any) => ({ id: r.id, semaine: n.cible, action: r.action, quoi: r.quoi, reseau: r.reseau ?? null, mesure: r.mesure ?? null, seuil: r.seuil ?? null, juger_le: r.juger_le ?? null })));
}

async function dossier(projet: Projet, sorte: string, cible: string) {
  const posts = await nosPosts(projet, 45);
  const { data: points } = await supabase.from("analyste_compte").select("plateforme, releve_le, abonnes, likes, videos").eq("projet", projet).gte("releve_le", new Date(Date.now() - 50 * 864e5).toISOString()).order("releve_le");
  const apres = abonnesApresPosts(posts, (points ?? []) as PointCompte[]);
  const visites = projet === "lpcs" ? await visitesParPost(posts).catch(e => { console.error(`visites : ${(e as Error).message}`); return null; }) : null;
  const parPlateforme: Record<string, any> = {};
  for (const plat of ["tiktok", "instagram"]) {
    const ps = posts.filter(p => p.plateforme === plat);
    if (!ps.length) continue;
    const normales = { v24: mediane(ps.map(p => aLAge(p.serie ?? [], 24))), v72: mediane(ps.map(p => aLAge(p.serie ?? [], 72))) };
    const lignes = ps.map(p => ({ ...chiffresPost(p, normales, apres.get(`${plat}:${p.post_id}`) ?? null), ...(visites ? { site_48h_apres: visites.get(`${plat}:${p.post_id}`) ?? null } : {}) }));
    // Nos 3 meilleurs posts des 4 dernières semaines (au moins 48 h d'âge), par rapport à notre normale à 72 h : ce qu'Iris
    // décortique EN PREMIER (règle 1 du 23/12 : nos succès avant les concurrents).
    const meilleurs = ps.map((p, i) => ({ p, l: lignes[i] }))
      .filter(({ p, l }) => l.age_h >= 48 && Date.now() - Date.parse(p.publie_le) < 28 * 864e5)
      .sort((a, b) => (b.l.x_normale_72h ?? (b.l.vues ?? 0) / (normales.v72 || 1)) - (a.l.x_normale_72h ?? (a.l.vues ?? 0) / (normales.v72 || 1)))
      .slice(0, 3).map(({ l }) => l);
    // Carrousel ≠ reel ≠ vidéo : jamais une moyenne qui les mélange.
    const fmts = [...new Set(lignes.map(l => l.format || "inconnu"))];
    const somme = (v: (number | null | undefined)[]) => v.some(x => x != null) ? v.reduce((t: number, x) => t + Number(x ?? 0), 0) : null;
    const parFormat = Object.fromEntries(fmts.map(f => {
      const l = lignes.filter(x => (x.format || "inconnu") === f);
      return [f, {
        posts: l.length, vues_mediane: mediane(l.map(x => x.vues)), vues_72h_mediane: mediane(l.map(x => x.vues_72h)),
        partages_pour_mille: mediane(l.map(x => x.partages_pour_mille)), enregistrements_pour_mille: mediane(l.map(x => x.enregistrements_pour_mille)),
        abonnes_gagnes_apres_total: somme(l.map(x => x.abonnes_gagnes_apres)),
        ...(visites ? { visites_site_total: somme(l.map((x: any) => x.site_48h_apres?.visites_site)), essais_total: somme(l.map((x: any) => x.site_48h_apres?.essais)) } : {}),
      }];
    }));
    parPlateforme[plat] = {
      nos_meilleurs_4_semaines: meilleurs,
      par_format: parFormat,
      normales: {
        vues_24h: normales.v24, vues_72h: normales.v72,
        likes_pour_cent: mediane(lignes.map(l => l.likes_pour_cent)), partages_pour_mille: mediane(lignes.map(l => l.partages_pour_mille)),
        commentaires_pour_mille: mediane(lignes.map(l => l.commentaires_pour_mille)), enregistrements_pour_mille: mediane(lignes.map(l => l.enregistrements_pour_mille)),
        duree_s: mediane(lignes.map(l => l.duree_s)),
      },
      posts: lignes,
      cadence_7j: ps.filter(p => Date.now() - Date.parse(p.publie_le) < 7 * 864e5).length,
    };
  }
  // Le compte dans le temps, et le bilan des 7 derniers jours face aux 7 d'avant.
  const compte: Record<string, any> = {};
  // 26/12 : 7 jours glissants (l'analyse tombe tous les 3 jours, plus le dimanche).
  const debut = Date.now() - 7 * 864e5, avant = debut - 7 * 864e5;
  const bilanSemaine: Record<string, any> = { du: jourDe(new Date(debut).toISOString()), lecture: "7 derniers jours glissants, face aux 7 jours d'avant (« semaine_precedente »)" };
  for (const plat of ["tiktok", "instagram"]) {
    const pts = ((points ?? []) as PointCompte[]).filter(x => x.plateforme === plat);
    const ps = posts.filter(p => p.plateforme === plat);
    if (!pts.length && !ps.length) continue;
    const dans = (a: number, b: number) => ps.filter(p => Date.parse(p.publie_le) >= a && Date.parse(p.publie_le) < b);
    const cette = dans(debut, Date.now()), prec = dans(avant, debut);
    const vues = (l: any[]) => l.reduce((t, p) => t + Number(p.dernier?.vues ?? 0), 0);
    bilanSemaine[plat] = {
      abonnes_gagnes: abonnesEntre(pts, debut, Date.now(), 36 * 3600e3), abonnes_gagnes_semaine_precedente: abonnesEntre(pts, avant, debut, 36 * 3600e3),
      posts: cette.length, posts_semaine_precedente: prec.length, vues_total: vues(cette), vues_total_semaine_precedente: vues(prec),
      vues_mediane: mediane(cette.map(p => p.dernier?.vues)), vues_mediane_semaine_precedente: mediane(prec.map(p => p.dernier?.vues)),
    };
  }
  for (const plat of ["tiktok", "instagram"]) {
    const ps = (points ?? []).filter((x: any) => x.plateforme === plat);
    if (!ps.length) continue;
    const der = ps[ps.length - 1];
    const a = (jours: number) => gainSur(ps, jours);
    // null = pas assez d'historique : Iris ne doit alors rien affirmer sur 7 ou 30 jours (gagnes_depuis donne la vraie durée).
    compte[plat] = { abonnes: der.abonnes, likes_total: der.likes, videos: der.videos, gagnes_24h: a(1), gagnes_7j: a(7), gagnes_30j: a(30), gagnes_depuis: gainDepuisDebut(ps) };
  }
  // Concurrents : par compte, ce qui compte pour juger une stratégie (rythme, normale, meilleurs posts, évolution).
  const comps = await concurrents(projet);
  const { data: rel } = comps.length ? await supabase.from("iris_releves_comptes").select("compte, jour, abonnes").in("compte", comps.map(c => c.id))
    .gte("jour", new Date(Date.now() - 9 * 864e5).toISOString().slice(0, 10)).order("jour") : { data: [] as any[] };
  const { data: pubs } = comps.length ? await supabase.from("iris_publications").select("compte, url, publie_le, legende, duree_s, dernier, hashtags")
    .in("compte", comps.map(c => c.id)).gte("publie_le", new Date(Date.now() - 28 * 864e5).toISOString()) : { data: [] as any[] };
  const conc = comps.map(c => {
    const ps = (pubs ?? []).filter((p: any) => p.compte === c.id);
    const recent = ps.filter((p: any) => Date.now() - Date.parse(p.publie_le) < 14 * 864e5);
    const avant = ps.filter((p: any) => Date.now() - Date.parse(p.publie_le) >= 14 * 864e5);
    const med = mediane(recent.map((p: any) => p.dernier?.vues));
    const medAvant = mediane(avant.map((p: any) => p.dernier?.vues));
    const heures = recent.map((p: any) => paris(new Date(p.publie_le)).getHours());
    const top = recent.filter((p: any) => p.dernier?.vues != null).sort((a: any, b: any) => (b.dernier.vues ?? 0) - (a.dernier.vues ?? 0)).slice(0, 3);
    const flop = recent.filter((p: any) => p.dernier?.vues != null && Number(p.dernier.age_h) > 48).sort((a: any, b: any) => (a.dernier.vues ?? 0) - (b.dernier.vues ?? 0)).slice(0, 2);
    const fiche = (p: any) => ({
      url: p.url, publie: String(p.publie_le).slice(0, 10), vues: p.dernier?.vues, x_sa_normale: med && p.dernier?.vues ? arrondi(p.dernier.vues / med, 1) : null,
      partages_pour_mille: pourMille(p.dernier?.partages, p.dernier?.vues), commentaires_pour_mille: pourMille(p.dernier?.commentaires, p.dernier?.vues),
      enregistrements_pour_mille: pourMille(p.dernier?.enregistrements, p.dernier?.vues), duree_s: p.duree_s,
      brut: { likes: p.dernier?.likes ?? null, partages: p.dernier?.partages ?? null, commentaires: p.dernier?.commentaires ?? null, enregistrements: p.dernier?.enregistrements ?? null },
      fiabilite: fragilite(p.dernier?.vues, { partages: p.dernier?.partages, commentaires: p.dernier?.commentaires, enregistrements: p.dernier?.enregistrements }),
      accroche: couper(String(p.legende || "").split("\n")[0], 140), legende: couper(p.legende, 300),
    });
    const r = (rel ?? []).filter((x: any) => x.compte === c.id && x.abonnes != null);
    const modele = /^\s*mod[eè]le/i.test(String(c.notes ?? ""));
    return {
      compte: `@${c.pseudo}`, plateforme: c.plateforme, nom: c.nom, abonnes: c.abonnes,
      ...(modele ? { modele: true, ce_qu_hippolyte_en_dit: c.notes } : {}),
      abonnes_gagnes_7j: gain7jJours(r),
      posts_14j: recent.length, posts_14j_avant: avant.length, vues_normales_14j: med, vues_normales_14j_avant: medAvant,
      tendance_vues: med && medAvant ? arrondi(med / medAvant, 2) : null,
      vues_par_abonne: med && c.abonnes ? arrondi(med / c.abonnes, 3) : null,
      partages_pour_mille: mediane(recent.map((p: any) => pourMille(p.dernier?.partages, p.dernier?.vues))),
      enregistrements_pour_mille: mediane(recent.map((p: any) => pourMille(p.dernier?.enregistrements, p.dernier?.vues))),
      duree_mediane_s: mediane(recent.map((p: any) => p.duree_s)), heure_habituelle: mediane(heures),
      meilleurs: top.map(fiche), moins_bons: flop.map(fiche),
      nouveaux_depuis_hier: sorte === "semaine" ? undefined : recent.filter((p: any) => Date.now() - Date.parse(p.publie_le) < 36 * 3600e3).map(fiche),
      // Analyse hebdomadaire : leurs posts des 7 derniers jours (10 au plus, les plus vus d'abord).
      posts_semaine: sorte === "semaine" ? recent.filter((p: any) => Date.now() - Date.parse(p.publie_le) < 7 * 864e5)
        .sort((a: any, b: any) => (b.dernier?.vues ?? 0) - (a.dernier?.vues ?? 0)).slice(0, 5).map(fiche) : undefined,
    };
  });
  const { data: notes } = await supabase.from("analyste_notes").select("sorte, cible, titre, resume, verdict, recommandations, cree_le").eq("projet", projet).neq("sorte", "demarrage").order("cree_le", { ascending: false }).limit(8);
  // Ce qui est prévu : l'agenda de LPCS (base) ; pour un autre compte, le rythme fixé dans DAEDALUS.
  let programme: any = null;
  if (projet === "lpcs") {
    const { data: ag } = await supabase.from("agenda_posts").select("creneau, format, contenu, sujet, statut, plateformes").gte("creneau", new Date().toISOString()).lte("creneau", new Date(Date.now() + 7 * 864e5).toISOString()).order("creneau");
    programme = ag ?? [];
  } else programme = (await etat<any>(`analyste_programme_${projet}`)).texte ?? "Une vidéo par jour à 18 h (créneaux de DAEDALUS).";
  const base: any = {
    projet, nom: PROJETS[projet].nom, contexte: PROJETS[projet].contexte, sorte, cible, genere_le: new Date().toISOString(),
    lecture: "Chiffres déjà calculés. « x_normale » = ce post ÷ la médiane de nos posts au même âge. Taux « pour mille » = pour 1 000 vues. Les concurrents sont comparés à leur propre normale. « brut » = les nombres derrière les taux ; « fiabilite » non nulle = trop peu de vues (< 500) ou d'actions (< 5) pour conclure. « site_48h_apres » (LPCS) = visites du site, inscriptions et essais arrivés par ce réseau dans les 48 h après le post et avant le suivant : une approximation (le lien en bio ne dit pas quel post a amené la visite ; TikTok ne transmet presque jamais sa provenance, donc 0 visite TikTok ne veut pas dire 0 visiteur).",
    notre_compte: compte, bilan_semaine: bilanSemaine, nos_posts: parPlateforme, concurrents: conc, programme, analyses_precedentes: notes ?? [],
  };
  if (sorte === "semaine") {
    const F = fenetrePlan(), derniere = await derniereAnalyse(projet, cible);
    base.plan_a_ecrire = F;
    base.derniere_analyse_le = derniere?.cree_le ?? null;
    // Au-delà de 21 jours, un post ne reste que dans les moyennes et les meilleurs : dossier plus court à lire.
    for (const p of Object.values(parPlateforme) as any[]) p.posts = p.posts.filter((l: any) => l.age_h < 21 * 24);
    for (const p of Object.values(parPlateforme) as any[]) for (const l of p.posts) { const o = posts.find(x => x.post_id === l.post_id); l.nouveau_depuis_la_derniere_analyse = !derniere || Date.parse(o?.publie_le) > Date.parse(derniere.cree_le); }
    const precedent = await etat<any>(`agenda_iris_${projet}`);
    base.agenda_precedent = precedent.posts ? precedent : null;
    // 23/12 : le suivi chiffré des recommandations précédentes, les consignes en cours et leurs destinataires.
    base.a_juger = await aJuger(projet, cible || aujourdhui());
    base.consignes_agents_en_cours = (await etat<any>(`consignes_agents_${projet}`)).regles ?? [];
    base.agents_destinataires = agentsDe(projet);
    base.reseaux_du_projet = reseauxDe(projet);
    base.regles_du_bilan = [
      "1. NOS succès d'abord (nos_posts.<réseau>.nos_meilleurs_4_semaines), les concurrents ensuite.",
      "2. Une règle exige au moins 3 posts qui vont dans le même sens ; sinon c'est un « indice » ou un « à tester ». Un chiffre marqué « fiabilite : trop peu pour conclure » ne prouve rien seul.",
      "3. Chaque recommandation a une « confiance » : solide (≥ 3 exemples, listés dans « exemples ») | indice | a_tester.",
      "4. UN SEUL test en cours à la fois (action « tester », une seule « variable »). S'il y en a déjà un dans a_juger dont la date n'est pas arrivée, n'en ajoute pas.",
      "5. Un verdict PAR RÉSEAU (« verdicts ») ; carrousel ≠ vidéo (par_format).",
      "6. Chaque sujet du plan cite ses « preuves » (les « ref » de sujets_eprouves). Le script calcule le potentiel (fort, moyen, pari) et refuse un sujet sans preuve.",
      "7. Chaque recommandation a « mesure », « seuil » et « juger_le ». Les « a_juger » échus reçoivent leur verdict dans « suivi_recommandations ».",
      "8. « consignes_agents » REMPLACENT celles en cours : recopie celles qui restent vraies.",
      "9. « recul » : regarde les images (planches), note le design de nos posts sans complaisance, dis ce qu'on répète et ce qu'on ne voit pas. Le message WhatsApp est écrit par le script.",
    ];
    if (projet === "lpcs") {
      const f = await faisabiliteLpcs();
      base.candidats = f.candidats;
      base.scrutins_disponibles = f.scrutins;
      base.lecture_candidats = "candidats = les candidats déclarés : bord politique (bloc gauche / centre / droite / autre), mesures sourcées de leur programme, tête disponible, vidéos déjà faites. Une entrée « video » ne peut nommer qu'un candidat « faisable_en_video ». scrutins_disponibles = textes votés à l'Assemblée ces 14 jours (format « Le vote ») ; « deja_fait » = déjà en vidéo. De nouveaux votes peuvent arriver dans la semaine.";
    }
    if (projet === "lpcs") {
      const gens = await gensLpcs(), nousBruts = await nosPosts(projet, 45);
      const vivier = await construireVivier(gens, nousBruts);
      base.sujets_eprouves = {
        lecture: "Calculé sans IA sur les posts de politique française des 21 derniers jours. « x » = ce post ÷ la normale de SON compte dans la même famille (« base » le dit ; pour une vidéo trouvée par recherche : vues ÷ abonnés). Percée = x ≥ 1,8. personnes et themes comptent AUSSI les échecs : percees ÷ posts = le vrai taux de réussite d'un sujet ; compare carrousel et video avant de choisir le format. Cite les « ref » dans « preuves ».",
        posts_juges: vivier.posts_juges, comptes_lus: vivier.comptes_lus, personnes: vivier.personnes, themes: vivier.themes,
        percees: vivier.percees.map(({ miniature: _m, base: b, ...p }) => ({ ...p, base: b })),
      };
      base.recettes = { lecture: "Les constructions qui reviennent chez ceux qui percent, avec leur vrai bilan sur 21 jours (posts essayés, percées, comptes). Chaque post du plan reprend UNE recette (« remake.recette ») et UN post modèle que tu as regardé (« remake.modele »).", liste: vivier.recettes, proposees: (await etat<any>("iris_recettes_lpcs")).proposees ?? [] };
      const v72 = Object.fromEntries(["tiktok", "instagram"].map(r => [r, mediane(nousBruts.filter(p => p.plateforme === r).map(p => aLAge(p.serie ?? [], 72)))]));
      base.mes_pronostics = await pronostics(nousBruts, gens, p => { const v = aLAge(p.serie ?? [], 72), n = v72[p.plateforme]; return v && n ? arrondi(v / n, 2) : null; });
      base.planches = await fairePlanches(vivier, nousBruts).catch(e => { console.error(`planches : ${(e as Error).message}`); return []; });
      // Ce qui a vraiment été ouvert : un modèle jamais regardé est refusé à l'enregistrement.
      await poserEtat("iris_regardes_lpcs", { le: new Date().toISOString(), fichiers: Object.fromEntries((base.planches as any[]).filter(p => p.ref).map(p => [p.ref, { fichier: p.fichier, vues: p.vues }])) });
    }
    // Captures de la rétention TikTok envoyées par Hippolyte sur WhatsApp le dimanche (16/12) : la courbe « qui décroche à
    // quelle seconde », que l'API ne donne pas. Seulement celles reçues depuis la dernière analyse.
    const ret = await etat<any>(`retention_${projet}`);
    const depuisRet = derniere ? Date.parse(derniere.cree_le) : Date.now() - 7 * 864e5;
    base.captures_retention = (ret.images ?? []).filter((i: any) => Date.parse(i.recu_le) > depuisRet);
    base.agenda_regles = projet === "lpcs"
      ? "Formats : video | carrousel ; réseaux : instagram et/ou tiktok. UN post par jour. "
        + "PLAN (Hippolyte, 26/12/2026) : 6 entrées, une par jour, du plan_a_ecrire.du au plan_a_ecrire.au. Les 3 premières sont FERMES, les 3 suivantes sont la RÉSERVE (refaites à la prochaine analyse). "
        + "C'est TOI qui choisis le format, sujet par sujet : un carrousel quand le sujet se lit, se compare, se garde (programme, parcours, liste de mesures) ; une vidéo quand il se raconte ou se montre (un vote serré, un mécanisme, une bascule). Appuie-toi sur les taux de percée carrousel / video de sujets_eprouves et sur nos chiffres par_format, et écris « pourquoi_ce_format ». Au moins 1 carrousel et 1 vidéo dans les 3 fermes, au moins 2 de chaque sur les 6. "
        + "« carrousel » = fait À LA MAIN par Hippolyte depuis le 23/12 (la fabrication automatique est arrêtée) ; ton entrée lui propose le sujet et l'angle : écris-le précis. "
        + "Trois types de carrousel, et seulement ceux-là (les faits viennent de la base du site) : 1) « Programme de <candidat> » (ou un seul thème de son programme), candidat avec au moins 15 mesures sourcées ; "
        + "2) un thème comparé : « <Candidat A> et <Candidat B> : <thème> », ou un thème seul (« Le logement : ce que proposent les candidats ») ; 3) « Le vote : <texte> », un texte des scrutins_disponibles. "
        + "« quoi » d'un carrousel = l'angle, le fait qui doit servir d'accroche, les thèmes à mettre en premier. Ne reprends pas un candidat déjà traité en carrousel « Programme » dans les 30 derniers jours (nos_posts). "
        + "« video » = la vidéo motion design fabriquée AUTOMATIQUEMENT sur le serveur la nuit des jours où tu en prévois une : "
        + "45 à 60 s, voix off, vraies photos libres, dessins animés. Depuis le 25/12/2026 (choix d'Hippolyte), elle est réalisée de bout en bout par Claude SONNET 5.6 et le STYLE dépend du type de sujet. Quatre types, et le SUJET doit commencer par le mot du type : "
        + "1) « Le vote : <texte> » = une loi votée à l'Assemblée ces 14 derniers jours, style reportage façon Vox (papier, photos annotées, surlignages, hémicycle) ; "
        + "2) « Portrait : <candidat> » = son parcours public en dates (études, métiers, fonctions, sans vie privée ni affaires), style album de papier découpé ; "
        + "3) « Programme : <candidat> » (avec un thème si tu veux) = ce qu'il propose, style économie illustrée (un objet du quotidien par mesure) ; "
        + "4) « Duel : <candidat A> et <candidat B> » (avec un thème) = mesure contre mesure, égalité stricte, style affiche. "
        + "VARIE les types : pas deux fois le même dans le plan sauf si nos chiffres le justifient. Tu ne choisis pas le style, il suit le type. « quoi » = l'angle, le fait qui sert d'accroche, le thème à mettre en premier ; pas de consigne de scène ou de bonhomme (l'ancien style). "
        + "Dans tes prochaines analyses, compare les vidéos d'avant et d'après le 25/12, et les quatre styles entre eux. "
        + "NOUVEAUX FORMATS : si nos chiffres, la rétention ou les concurrents montrent qu'un format qui n'existe pas encore marcherait mieux, PROPOSE-LE dans ton bilan (paragraphe « Nouveau format à construire » : quoi, pourquoi chiffré, exemple de vidéo) mais ne le mets PAS dans l'agenda : il est d'abord construit et testé dans la semaine (Hippolyte valide), puis tu pourras le demander à l'analyse suivante. "
        + "Il n'utilise que des mesures sourcées des programmes officiels (ou le scrutin officiel) et reste neutre (même traitement pour chaque candidat et chaque groupe). "
        + "« reel » : plus utilisé dans l'agenda."
      : (PROJETS[projet].ligne_agenda ?? `Formats possibles : ${PROJETS[projet].formats.join(" | ")} ; réseaux : ${[...new Set(PROJETS[projet].reseaux.map(r => r.plateforme))].join(" et/ou ")}. Une entrée par jour (6 entrées), à l'heure que nos chiffres justifient. « sujet » = le thème précis du post, « quoi » = l'angle, l'accroche et la durée, assez précis pour être fabriqué sans réfléchir.`);
  }
  if (sorte === "post") {
    const p = posts.find(x => x.post_id === cible);
    if (p) {
      const plat = parPlateforme[p.plateforme];
      base.post_analyse = { ...chiffresPost(p, { v24: plat?.normales?.vues_24h ?? null, v72: plat?.normales?.vues_72h ?? null }), miniature: p.miniature,
        courbe: (p.serie ?? []).filter((x: Point) => x.age_h <= 72).map((x: Point) => ({ age_h: Math.round(x.age_h * 10) / 10, vues: x.vues })).slice(-24) };
    }
  }
  if (projet === "lpcs") {
    // Le tunnel : visites du site venues de TikTok et d'Instagram (7 jours), pour juger ce qui AMÈNE du monde.
    const { data: ev } = await supabase.from("site_events").select("at, session, via, referrer").gte("at", new Date(Date.now() - 7 * 864e5).toISOString())
      .or("via.like.ig-%,via.like.tt-%,referrer.ilike.%instagram%,referrer.ilike.%tiktok%").limit(5000);
    const s = (re: RegExp) => new Set((ev ?? []).filter((e: any) => re.test(`${e.via ?? ""} ${e.referrer ?? ""}`)).map((e: any) => e.session)).size;
    base.visites_site_7j = { tiktok: s(/tt-|tiktok/i), instagram: s(/ig-|instagram/i) };
  }
  return base;
}

/* ─────────────────────────────── Enregistrer l'analyse d'Iris ─────────────────────────────── */

const ACTIONS = new Set(["continuer", "arreter", "essayer", "copier", "ameliorer", "eviter", "tester"]);
const CONFIANCES = new Set(["solide", "indice", "a_tester"]);
const STATUTS_SUIVI = new Set(["confirmee", "infirmee", "pas_appliquee", "trop_tot"]);
const VERDICTS = new Set(["au-dessus", "dans la norme", "en dessous"]);
const simple = (t: unknown) => sansAccents(String(t ?? "")).toLowerCase().trim();

const reseauxDe = (projet: Projet) => [...new Set((PROJETS[projet]?.reseaux ?? []).map(r => r.plateforme))];

/* ── 26/12/2026 : chaque sujet est prouvé, chaque carrousel ferme arrive avec son brief ── */

const nombresDe = (t: string) => [...String(t).matchAll(/\d+(?:[\s\u00a0\u202f.]\d{3})*(?:,\d+)?/g)].map(m => ({
  n: m[0].replace(/[\s\u00a0\u202f.]/g, ""), unite: /^\s*(%|€|ans?\b|euros?|milli|mois|heures?|h\b|jours?)/i.test(String(t).slice(m.index! + m[0].length)),
}));
/** Les faits du site sur des candidats (mesures sourcées, parcours) et des scrutins : la seule matière d'un brief. */
async function matiere(noms: string[], numeros: string[] = []): Promise<{ lignes: string[]; texte: string }> {
  const lignes: string[] = [];
  for (const nom of noms) {
    const { data: c } = await supabase.from("presidential_candidates").select("id, slug, full_name, party, summary, bio, declared_at").eq("full_name", nom).maybeSingle();
    if (!c) continue;
    lignes.push(`# ${c.full_name} (${c.party ?? "sans parti"}), candidature déclarée le ${c.declared_at ?? "?"} — fiche : https://lapolitiquecestsimple.fr/presidentielles-2027`, `Résumé : ${c.summary ?? ""}`);
    let bio: any = c.bio; if (typeof bio === "string") { try { bio = JSON.parse(bio); } catch { bio = { texte: bio }; } }
    for (const [k, v] of Object.entries(bio ?? {})) if (!k.startsWith("_") && !/legal|controvers|affaire/i.test(k)) for (const x of Array.isArray(v) ? v : [v]) if (x) lignes.push(`[parcours · ${k}] ${typeof x === "string" ? x : JSON.stringify(x)}`);
    for (let i = 0; ; i += 1000) {
      const { data: ms, error } = await supabase.from("candidate_proposals").select("theme, text, source_url").eq("candidate_id", c.id).not("source_url", "is", null).order("sort_order").order("id").range(i, i + 999);
      if (error) throw new Error(`candidate_proposals : ${error.message}`);
      for (const m of ms ?? []) lignes.push(`[${m.theme}] ${m.text} (${m.source_url})`);
      if ((ms?.length ?? 0) < 1000) break;
    }
  }
  if (numeros.length) {
    const { data: sc } = await supabase.from("scrutins").select("numero, date_scrutin, title, objet, resultat, pour, contre, abstention, summary, why_it_matters, group_results").eq("institution", "AN").in("numero", numeros);
    for (const x of (sc ?? []) as any[]) lignes.push(`# Scrutin n° ${x.numero} du ${String(x.date_scrutin).slice(0, 10)} : ${x.title || x.objet}`, `Résultat : ${x.resultat} — ${x.pour} pour, ${x.contre} contre, ${x.abstention} abstentions`,
      `Résumé : ${String(x.summary ?? "").split("|||")[0]}`, `Pourquoi c'est important : ${String(x.why_it_matters ?? "").split("|||")[0]}`,
      ...(x.group_results ?? []).map((g: any) => `Groupe ${g.group_label} : ${g.pour ?? 0} pour, ${g.contre ?? 0} contre, ${g.abstention ?? 0} abstentions`));
  }
  return { lignes, texte: lignes.join("\n") };
}
async function faitsPour(qui: string, mot = ""): Promise<string> {
  if (/^\d+$/.test(qui)) return (await matiere([], [qui])).texte || `Aucun scrutin n° ${qui}`;
  const g = (await gensLpcs()).find(x => x.slug === qui) ?? (await gensLpcs()).find(x => personnesDans(qui, [x]).length);
  if (!g) return `Candidat inconnu : ${qui}. Donne son slug (candidats[].slug du dossier).`;
  const { lignes } = await matiere([g.nom]);
  const m = norme(mot).trim();
  const l = m ? lignes.filter((x, i) => i < 2 || m.split(" ").some(k => norme(x).includes(k))) : lignes;
  return l.slice(0, 120).join("\n") + (l.length > 120 ? `\n(${l.length - 120} lignes de plus : ajoute un mot pour filtrer, ex. --faits ${g.slug} logement)` : "");
}

/** L'image de chaque lot (nos slides, celles des concurrents qui percent), prêtes à être regardées par Iris. */
async function fairePlanches(vivier: any, nous: any[]) {
  const py = `${process.env.HOME}/lpcs/venv-carrousel/bin/python`, script = `${process.env.HOME}/lpcs/planches-iris.py`;
  if (!existsSync(py) || !existsSync(script)) return [];
  const dos = `${process.env.HOME}/lpcs/iris/planches`;
  mkdirSync(dos, { recursive: true });
  writeFileSync(`${dos}/lots.json`, JSON.stringify(await visuels(vivier, nous)));
  return JSON.parse(execFileSync(py, [script, `${dos}/lots.json`, dos], { encoding: "utf8", timeout: 420_000, maxBuffer: 4e6 }));
}

/** Le texte à coller tel quel dans ChatGPT (Hippolyte fait ses carrousels lui-même). */
function promptCarrousel(p: any): string {
  const j = new Date(`${p.jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return [`🖼️ BRIEF À COLLER DANS CHATGPT · carrousel du ${j}`, "", `Fais-moi un carrousel de ${p.brief.slides.length} slides (1080 × 1350) dans notre DA habituelle, sur : ${p.sujet}.`,
    `Accroche de la slide 1 : « ${p.accroche} »`, "", ...p.brief.slides.map((s: any, i: number) => `Slide ${i + 1} — ${s.titre}${s.texte ? `\nTexte : ${s.texte}` : ""}${s.visuel ? `\nVisuel : ${s.visuel}` : ""}`),
    ...(p.remake ? ["", `Construction à reprendre (elle a déjà marché, ${p.remake.source.valeur.toLocaleString("fr-FR")} ${p.remake.source.mesure} chez ${p.remake.source.compte}) : ${p.remake.on_garde}`, `Ce qui doit être à nous : ${p.remake.on_change}`] : []),
    "", `Design : ${p.brief.design}`, "N'ajoute aucun chiffre ni aucun fait : seulement ce qui est écrit ici. Ne retouche pas le visage des personnes. Ne copie ni image, ni phrase, ni logo d'un autre compte."].join("\n");
}

/** Le recul d'Iris sur ce qu'on publie : design noté sur les images, répétitions, angles morts, une décision. */
async function verifierRecul(r: any) {
  if (!r || typeof r !== "object") throw new Error("« recul » obligatoire : { design: [{post, note, premier_regard, marche, a_corriger, face_a}], repetitions, angles_morts, decision }");
  const design = (Array.isArray(r.design) ? r.design : []).map((d: any) => ({ post: String(d.post ?? ""), note: Number(d.note), premier_regard: couper(d.premier_regard, 200), marche: couper(d.marche, 250), a_corriger: couper(d.a_corriger, 300), face_a: couper(d.face_a, 200) }));
  const mal = design.find((d: any) => !/^https:\/\//.test(d.post) || !(d.note >= 0 && d.note <= 10) || d.a_corriger.length < 15);
  if (mal) throw new Error(`recul.design : post (son adresse), note de 0 à 10 et « a_corriger » précis : ${JSON.stringify(mal)}`);
  const { data } = await supabase.from("iris_nos_posts").select("url").eq("projet", "lpcs").eq("plateforme", "instagram").gte("publie_le", new Date(Date.now() - 7 * 864e5).toISOString());
  if ((data?.length ?? 0) >= 2 && design.length < 2) throw new Error("recul.design : au moins 2 de nos posts récents, jugés sur leurs images (planches « nous-… »)");
  const recul = { design: design.slice(0, 6), repetitions: couper(r.repetitions, 400), angles_morts: couper(r.angles_morts, 400), decision: couper(r.decision, 250) };
  if (recul.repetitions.length < 15 || recul.angles_morts.length < 15 || recul.decision.length < 15) throw new Error("recul : « repetitions », « angles_morts » et « decision » (la seule chose à changer d'abord) obligatoires");
  return recul;
}

const PASTILLE: Record<string, string> = { fort: "🟢 Fort", moyen: "🟡 Moyen", pari: "🟠 Pari" };
/** Le message WhatsApp, écrit par le script pour que les chiffres soient exacts. */
function messagePlan(plan: any[], recos: any[], recul: any, verdicts: Record<string, any>): string {
  const j = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const f = (x: string) => x === "carrousel" ? "🖼️ Carrousel" : "🎬 Vidéo (faite par le serveur)";
  const un = (a: string) => recos.find(r => r.action === a)?.quoi;
  return ["🧠 *Iris · tes 3 prochains posts*", "",
    ...plan.filter(p => p.ferme).flatMap((p, i) => [`*${i + 1}. ${j(p.jour)} · ${p.heure}* · ${f(p.format)}`, p.sujet, `Accroche : « ${p.accroche} »`, ...(p.remake ? [`Inspiré de ${p.remake.source.compte === "nous" ? "notre post" : p.remake.source.compte} (${p.remake.source.valeur.toLocaleString("fr-FR")} ${p.remake.source.mesure}) : ${p.remake.recette_nom}`, p.remake.source.url] : []), `${PASTILLE[p.potentiel]} : ${p.preuve_resume}`, ""]),
    `*En réserve* : ${plan.filter(p => !p.ferme).map(p => `${p.sujet} (${p.format === "carrousel" ? "carrousel" : "vidéo"}, ${p.potentiel})`).join(" · ")}`, "",
    ...Object.entries(verdicts).map(([r, v]) => `${r === "tiktok" ? "TikTok" : "Instagram"} : ${v.verdict}. ${couper(v.resume, 160)}`),
    un("continuer") && `✅ On continue : ${couper(un("continuer"), 180)}`, un("arreter") && `⛔ On arrête : ${couper(un("arreter"), 180)}`,
    recul && `🎨 Design : ${recul.decision}`,
    "", "Le détail et les preuves : DAEDALUS › LPCS › Analyse. Les briefs des carrousels suivent."].filter(x => x !== undefined && x !== false && x !== null).join("\n");
}

/** Le vocabulaire de travail : interdit dans ce qu'Hippolyte lit en premier. */
const STATS = /×\s?\d|\d+\s?\/\s?\d+|percées?\b|médianes?\b|\bnormale\b|\btaux\b|\bp-[0-9a-f]{7}\b/i;
/** « Le post d'origine → notre version » : un modèle réel, regardé, démonté, et ce qu'on en garde et change. */
function verifierRemake(p: any, vivier: any, regardes: Record<string, any>) {
  const r = p.remake ?? {}, ou = `${p.jour} « ${p.sujet} » : remake`;
  const m = (vivier.percees ?? []).find((x: any) => x.ref === String(r.modele ?? ""));
  if (!m) throw new Error(`${ou}.modele : la « ref » d'un post de sujets_eprouves.percees (le post qu'on se réapproprie)`);
  if (!regardes[m.ref]) throw new Error(`${ou}.modele ${m.ref} : tu ne l'as pas regardé. Prends un modèle présent dans « planches » : ${Object.keys(regardes).join(", ")}`);
  const rec = RECETTES.find(x => x.id === r.recette);
  if (!rec || rec.format !== p.format) throw new Error(`${ou}.recette : ${RECETTES.filter(x => x.format === p.format).map(x => x.id).join(" | ")} pour un post « ${p.format} »`);
  if (rec.type && !norme(p.sujet).trim().startsWith(rec.type)) throw new Error(`${ou} : la recette « ${rec.id} » demande un sujet « ${rec.type} : … »`);
  const t = (k: string, n: number) => { const v = couper(String(r[k] ?? "").trim(), n); if (v.length < 20) throw new Error(`${ou}.${k} : obligatoire, précis (${k === "mecanique" ? "accroche, déroulé, objet visuel vus sur la planche" : k === "on_garde" ? "ce qu'on reprend de sa construction" : "ce qui devient à nous : DA, faits, ton neutre"})`); if (k !== "mecanique" && STATS.test(v)) throw new Error(`${ou}.${k} : une consigne de fabrication, sans statistique (« ${v.match(STATS)![0]} ») ; les chiffres vont dans « pourquoi »`); return v; };
  return { modele: m.ref, recette: rec.id, recette_nom: rec.nom, deroule: rec.deroule, visuel: rec.visuel, mecanique: t("mecanique", 450), on_garde: t("on_garde", 300), on_change: t("on_change", 300),
    source: { compte: m.compte, reseau: m.reseau, url: m.url, valeur: m.valeur, mesure: m.mesure === "likes" ? "j'aime" : "vues", x: m.x, accroche: m.accroche } };
}

/** La planche du post d'origine, gardée pour DAEDALUS (les liens des réseaux expirent en quelques heures). */
async function garderModeles(posts: any[]) {
  const vus = (await etat<any>("iris_regardes_lpcs")).fichiers ?? {};
  for (const ref of new Set<string>(posts.map(p => p.remake?.modele).filter(Boolean))) {
    const f = vus[ref]?.fichier; if (!f || !existsSync(f)) continue;
    const chemin = `iris/modeles/${ref}.jpg`, { error } = await supabase.storage.from("publications").upload(chemin, readFileSync(f), { contentType: "image/jpeg", upsert: true });
    if (error) { console.error(`planche ${ref} : ${error.message}`); continue; }
    for (const p of posts) if (p.remake?.modele === ref) p.remake.planche = supabase.storage.from("publications").getPublicUrl(chemin).data.publicUrl;
  }
}

/** Le plan écrit par Iris : vérifié (preuves, dosage, faisabilité, neutralité, chiffres), puis appliqué. */
async function verifierAgenda(projet: Projet, brut: unknown): Promise<any[]> {
  if (!Array.isArray(brut) || !brut.length) throw new Error("analyse sans « agenda » : le plan des prochains posts est obligatoire");
  const { du, ferme_au, au } = fenetrePlan();
  const posts: any[] = brut.map((x: any) => ({
    jour: String(x.jour ?? ""), heure: String(x.heure ?? "").replace(/h/i, ":").replace(/^(\d):/, "0$1:"),
    format: String(x.format ?? PROJETS[projet].formats[0]).toLowerCase(),
    plateformes: (Array.isArray(x.plateformes) ? x.plateformes : reseauxDe(projet)).map((r: string) => String(r).toLowerCase()).filter((r: string) => reseauxDe(projet).includes(r)),
    sujet: couper(String(x.sujet ?? "").trim(), 200), quoi: couper(String(x.quoi ?? "").trim(), 600), pourquoi: couper(String(x.pourquoi ?? "").trim(), 300),
    pilier: x.pilier ? String(x.pilier) : undefined, test: x.test === true ? true : undefined,
    accroche: couper(String(x.accroche ?? "").trim(), 140), pourquoi_ce_format: couper(String(x.pourquoi_ce_format ?? "").trim(), 300),
    refs: (Array.isArray(x.preuves) ? x.preuves : []).map((r: any) => String(r?.ref ?? r)), brief: x.brief, remake: x.remake,
  })).sort((a, b) => (a.jour + a.heure).localeCompare(b.jour + b.heure));
  const formats = projet === "lpcs" ? ["video", "carrousel"] : PROJETS[projet].formats;
  const faux = posts.find(p => !/^\d{4}-\d{2}-\d{2}$/.test(p.jour) || p.jour < du || p.jour > au || !/^\d{2}:\d{2}$/.test(p.heure) || !formats.includes(p.format) || !p.plateformes.length || !p.sujet || !p.quoi);
  if (faux) throw new Error(`entrée du plan refusée (jour entre ${du} et ${au}, heure HH:MM, format ${formats.join("|")}, sujet et quoi obligatoires) : ${JSON.stringify({ ...faux, brief: undefined })}`);
  for (const p of posts) p.ferme = p.jour <= ferme_au;
  if (projet === "lpcs") {
    if (posts.length !== 6 || new Set(posts.map(p => p.jour)).size !== 6) throw new Error(`il faut 6 entrées, une par jour du ${du} au ${au} (${posts.length} trouvée(s))`);
    const nb = (l: any[], x: string) => l.filter(p => p.format === x).length, fermes = posts.filter(p => p.ferme);
    if (!nb(fermes, "carrousel") || !nb(fermes, "video") || nb(posts, "carrousel") < 2 || nb(posts, "video") < 2) throw new Error(`dosage refusé : au moins 1 carrousel et 1 vidéo dans les 3 fermes, au moins 2 de chaque sur les 6 (ici ${nb(posts, "carrousel")} carrousel(s), ${nb(posts, "video")} vidéo(s))`);
    // Les preuves : elles doivent exister dans le vivier du dossier ; le potentiel est calculé ici.
    const vivier = await lireVivier(), gens = await gensLpcs(), regardes = (await etat<any>("iris_regardes_lpcs")).fichiers ?? {};
    if (!vivier.percees?.length) throw new Error("vivier de sujets absent : relance --dossier d'abord");
    for (const p of posts) {
      const n = noterSujet(p.sujet, p.refs, vivier, gens);
      if (n.inconnues.length) throw new Error(`${p.jour} : preuve(s) inconnue(s) ${n.inconnues.join(", ")} (prends des « ref » de sujets_eprouves.percees)`);
      if (!n.potentiel) throw new Error(`${p.jour} « ${p.sujet} » : aucune preuve sur ce sujet${n.hors_sujet.length ? ` (${n.hors_sujet.join(", ")} parle(nt) d'autre chose : même personnalité ou même thème exigé)` : ""}. Choisis un sujet éprouvé.`);
      Object.assign(p, { potentiel: n.potentiel, preuves: n.preuves, preuve_resume: n.resume });
      if (p.accroche.length < 10) throw new Error(`${p.jour} : « accroche » obligatoire (la première phrase vue, 110 signes environ)`);
      if (p.pourquoi_ce_format.length < 20) throw new Error(`${p.jour} : « pourquoi_ce_format » obligatoire (carrousel ou vidéo : la raison chiffrée)`);
      if (p.format === "video" && !/^(le vote|portrait|programme|duel)\b/.test(norme(p.sujet).trim())) throw new Error(`${p.jour} : le sujet d'une vidéo commence par « Le vote : », « Portrait : », « Programme : » ou « Duel : »`);
    }
    for (const p of posts) p.remake = verifierRemake(p, vivier, regardes);
    if (new Set(posts.filter(p => p.ferme).map(p => p.remake.recette)).size < 2) throw new Error("les 3 posts fermes reprennent tous la même recette : varie-les");
    if (posts.filter(p => p.ferme && p.potentiel === "pari").length > 1 || posts.filter(p => p.potentiel === "pari").length > 2) throw new Error(`trop de paris (1 au plus dans les fermes, 2 sur les 6) : ${posts.filter(p => p.potentiel === "pari").map(p => `${p.jour} ${p.preuve_resume}`).join(" ; ")}`);
    const f = await faisabiliteLpcs();
    for (const p of posts) {
      const texte = `${p.sujet} ${p.quoi}`;
      if (p.format === "carrousel") {
        const horsListe = nommesDans(p.sujet, f.non_declares).filter(n => !nommesDans(p.sujet, f.candidats).some(c => norme(c.nom) === norme(n.nom)));
        if (horsListe.length) throw new Error(`carrousel pas faisable (${p.jour}) : ${horsListe.map(c => c.nom).join(", ")} n'est pas candidat déclaré`);
        const maigres = nommesDans(p.sujet, f.candidats).filter(c => c.mesures_sourcees < 15);
        if (maigres.length) throw new Error(`carrousel pas faisable (${p.jour}) : ${maigres.map(c => `${c.nom} (${c.mesures_sourcees} mesures sourcées, il en faut 15)`).join(", ")}`);
      }
      const pasCandidats = nommesDans(texte, f.non_declares).filter(n => !nommesDans(texte, f.candidats).some(c => norme(c.nom) === norme(n.nom)));
      if (p.format === "video" && pasCandidats.length) throw new Error(`plan pas faisable (${p.jour}) : ${pasCandidats.map(c => c.nom).join(", ")} n'est pas candidat déclaré : la chaîne vidéo ne traite que les candidats du dossier (candidats[])`);
      const impossibles = nommesDans(texte, f.candidats).filter(c => p.format === "video" && !c.faisable_en_video);
      if (impossibles.length) throw new Error(`plan pas faisable (${p.jour}) : ${impossibles.map(c => `${c.nom} (${c.mesures_sourcees} mesures sourcées${c.tete_disponible === false ? ", pas de tête" : ""})`).join(", ")}. Candidats faisables en vidéo : ${f.candidats.filter(c => c.faisable_en_video).map(c => c.nom).join(", ")}`);
      if (/\ble vote\b|\bscrutin|\bhemicycle\b/.test(norme(p.format === "video" ? texte : p.sujet)) && !f.scrutins.some(s => !s.deja_fait))
        throw new Error(`plan pas faisable (${p.jour}) : « Le vote » demandé mais aucun scrutin des 14 derniers jours n'est encore à traiter (scrutins_disponibles)`);
      if (p.format === "carrousel" && p.ferme) {
        // Le brief : 6 à 10 slides, et chaque chiffre écrit doit exister dans les faits du site.
        const sl = (Array.isArray(p.brief?.slides) ? p.brief.slides : []).map((s: any) => ({ titre: couper(String(s.titre ?? "").trim(), 120), texte: couper(String(s.texte ?? "").trim(), 320), visuel: couper(String(s.visuel ?? "").trim(), 260) }));
        if (sl.length < 6 || sl.length > 10 || sl.some((s: any) => !s.titre || !s.visuel) || String(p.brief?.design ?? "").length < 20) throw new Error(`${p.jour} : « brief » obligatoire pour un carrousel ferme : { slides: 6 à 10 × {titre, texte, visuel}, design }`);
        p.brief = { slides: sl, design: couper(p.brief.design, 500) };
        const ecrit = [p.accroche, ...sl.flatMap((s: any) => [s.titre, s.texte])].join("\n");
        const m = await matiere(personnesDans(`${p.sujet} ${ecrit}`, gens), f.scrutins.filter(() => /\bvote\b/.test(norme(p.sujet))).map(s => String(s.numero)));
        const permis = new Set(nombresDe(m.texte).map(x => x.n)), inventes = [...new Set(nombresDe(ecrit).filter(x => (Number(x.n.replace(",", ".")) > 10 || x.unite) && !["2026", "2027"].includes(x.n) && !permis.has(x.n)).map(x => x.n))];
        if (inventes.length) throw new Error(`${p.jour} : chiffre(s) absent(s) des faits du site : ${inventes.join(", ")}. Lis-les avec --faits <slug> [mot] ou --faits <n° de scrutin>.`);
        p.prompt_chatgpt = promptCarrousel(p);
      } else delete p.brief;
      delete p.refs;
    }
    const parBloc: Record<string, string[]> = {};
    for (const p of posts) for (const c of nommesDans(`${p.sujet} ${p.quoi}`, f.candidats)) if (c.bloc !== "autre") (parBloc[c.bloc] ??= []).push(`${c.nom} (${p.jour})`);
    const n = Object.values(parBloc).reduce((t, l) => t + l.length, 0);
    const max = Math.max(0, ...Object.values(parBloc).map(l => l.length));
    const blocs = Object.keys(parBloc).length;
    if (n >= 3 && (blocs < 2 || (n >= 5 && blocs < 3) || max > Math.ceil(n * 0.6)))
      throw new Error(`plan pas neutre : ${Object.entries(parBloc).map(([b, l]) => `${b} ${l.length} (${l.join(", ")})`).join(" ; ")}. Alterne les bords : au moins 2 blocs (3 dès 5 personnalités nommées), aucun au-delà de 60 % des personnalités nommées.`);
  }
  return posts;
}

async function appliquerAgenda(projet: Projet, cycle: string, posts: any[]) {
  const { du, ferme_au, au } = fenetrePlan();
  // Ce que DAEDALUS affiche des recettes : leur bilan réel et leur meilleur exemple (« À créer » → Les recettes qui percent).
  const vivier = projet === "lpcs" ? await lireVivier() : null;
  const recettes = (vivier?.recettes ?? []).map(({ meilleures, ...r }: any) => { const m = vivier.percees.find((p: any) => p.ref === meilleures[0]); return { ...r, exemple: m ? { compte: m.compte, url: m.url, valeur: m.valeur, mesure: m.mesure } : null }; }).sort((x: any, y: any) => y.percees - x.percees);
  await poserEtat(`agenda_iris_${projet}`, { du, ferme_au, au, semaine: cycle, posts, ...(vivier ? { recettes, recettes_proposees: (await etat<any>("iris_recettes_lpcs")).proposees ?? [] } : {}), cree_le: new Date().toISOString() });
  if (projet !== "lpcs") return;
  await noterHistorique(posts, cycle);
  // Tous les créneaux à venir pas encore lancés sont refaits d'après ce plan (lib/agenda.ts le lit).
  const { error } = await supabase.from("agenda_posts").delete().eq("statut", "prevu").gte("creneau", parisVersIso(du, "00:00"));
  if (error) throw new Error(`agenda_posts : ${error.message}`);
  await ouvrirCreneaux(9);
}

/** Les consignes aux agents en cours (posées par le dernier bilan du dimanche), en texte prêt à coller dans un prompt. */
async function consignesPour(agent: string, projet?: Projet): Promise<string[]> {
  const projets = projet ? [projet] : Object.keys(PROJETS).filter(p => agentsDe(p)[agent]);
  const out: string[] = [];
  for (const p of projets) for (const r of (await etat<any>(`consignes_agents_${p}`)).regles ?? []) if (r.agent === agent) out.push(r.regle);
  return out;
}
const texteConsignes = (regles: string[]) => regles.length
  ? `RÈGLES EN COURS (dernière analyse d'Iris, tirées de nos chiffres) — à appliquer, sauf si elles contredisent une règle de vérité ou de neutralité :\n${regles.map(r => `- ${r}`).join("\n")}`
  : "";

async function enregistrer(fichier: string) {
  const a: any = JSON.parse(readFileSync(fichier.replace(/^~/, process.env.HOME || "~"), "utf8"));
  const projet = a.projet as Projet;
  if (!PROJETS[projet]) throw new Error(`projet inconnu : ${a.projet}`);
  if (!["post", "concurrents", "semaine"].includes(a.sorte)) throw new Error(`sorte inconnue : ${a.sorte}`);
  if (!a.titre || !a.resume) throw new Error("titre et resume obligatoires");
  const semaine = a.sorte === "semaine";
  const cible = String(a.cible ?? (semaine ? aujourdhui() : a.sorte === "concurrents" ? aujourdhui() : ""));
  const reseaux = reseauxDe(projet);
  const recos = (Array.isArray(a.recommandations) ? a.recommandations : []).map((r: any, i: number) => ({
    id: semaine ? `${cible}-${i + 1}` : undefined,
    action: simple(r.action), quoi: String(r.quoi || "").trim(), pourquoi: String(r.pourquoi || "").trim(), preuve: String(r.preuve || "").trim(),
    confiance: r.confiance ? simple(r.confiance).replace(/[\s-]+/g, "_").replace(/^a_tester$|^tester$/, "a_tester") : undefined,
    reseau: r.reseau ? simple(r.reseau) : undefined,
    exemples: Array.isArray(r.exemples) ? r.exemples.map((x: any) => String(x)).filter(Boolean).slice(0, 10) : undefined,
    variable: r.variable ? String(r.variable).trim() : undefined,
    mesure: r.mesure ? String(r.mesure).trim() : undefined, seuil: r.seuil ? String(r.seuil).trim() : undefined,
    juger_le: r.juger_le ? String(r.juger_le).trim() : undefined,
  }));
  const fautives = recos.filter((r: any) => !ACTIONS.has(r.action) || !r.quoi || !r.preuve);
  if (fautives.length) throw new Error(`recommandation sans action valable (${[...ACTIONS].join(", ")}), sans « quoi » ou sans « preuve » chiffrée : ${JSON.stringify(fautives[0])}`);
  if (!recos.length) throw new Error("au moins une recommandation (Hippolyte veut savoir quoi faire)");
  let suivi: any[] = [], verdicts: Record<string, any> = {}, consignes: any[] = [], nosSucces: any[] = [];
  if (semaine) {
    // 23/12 (critique du bilan du 21/12, choix d'Hippolyte) : un bilan vérifiable d'une semaine sur l'autre.
    const { du: suivante } = fenetrePlan();
    for (const r of recos) {
      const ou = `recommandation ${r.id} (« ${couper(r.quoi, 60)} »)`;
      if (!CONFIANCES.has(r.confiance)) throw new Error(`${ou} : « confiance » = solide | indice | a_tester`);
      if (r.confiance === "solide" && (r.exemples?.length ?? 0) < 3) throw new Error(`${ou} : « solide » exige au moins 3 exemples (posts) dans « exemples » ; sinon c'est un « indice »`);
      if (!r.reseau || ![...reseaux, "tous"].includes(r.reseau)) throw new Error(`${ou} : « reseau » = ${[...reseaux, "tous"].join(" | ")}`);
      if (!r.mesure || !r.seuil || !/^\d{4}-\d{2}-\d{2}$/.test(r.juger_le ?? "") || r.juger_le! < suivante) throw new Error(`${ou} : « mesure » (le chiffre qu'on regardera), « seuil » (à partir de quand c'est confirmé) et « juger_le » (AAAA-MM-JJ, à partir du ${suivante}) obligatoires`);
    }
    const tests = recos.filter((r: any) => r.action === "tester" || r.action === "essayer");
    const enCours = (await aJuger(projet, cible)).filter(r => r.action === "tester" && r.juger_le && r.juger_le > aujourdhui());
    if (enCours.length && tests.length) throw new Error(`un test est déjà en cours (${enCours[0].id}, jugé le ${enCours[0].juger_le}) : n'en ajoute pas, un seul à la fois`);
    if (!enCours.length && tests.length !== 1) throw new Error(`exactement UN test (action « tester ») : ${tests.length} trouvé(s)`);
    if (tests[0]) {
      tests[0].action = "tester";
      if (!tests[0].variable) throw new Error(`le test ${tests[0].id} doit dire la SEULE chose qui change (« variable », ex. « l'accroche en question ; même candidat, même thème, même heure »)`);
    }
    // Verdict par réseau : chaque réseau qui a publié cette semaine.
    const { data: pw } = await supabase.from("iris_nos_posts").select("plateforme").eq("projet", projet).gte("publie_le", new Date(Date.now() - 7 * 864e5).toISOString());
    const actifs = reseaux.filter(r => (pw ?? []).some((x: any) => x.plateforme === r));
    verdicts = Object.fromEntries(Object.entries(a.verdicts ?? {}).map(([k, v]: [string, any]) => [simple(k), { verdict: simple(v?.verdict), resume: couper(String(v?.resume ?? "").trim(), 300) }]));
    const sansVerdict = actifs.filter(r => !verdicts[r] || !VERDICTS.has(verdicts[r].verdict) || !verdicts[r].resume);
    if (sansVerdict.length) throw new Error(`« verdicts » obligatoire pour chaque réseau (${sansVerdict.join(", ")}) : { "verdict": "au-dessus | dans la norme | en dessous", "resume": "une phrase" } — jamais un verdict global qui mélange Instagram et TikTok`);
    // Suivi des recommandations précédentes arrivées à échéance.
    const attendues = (await aJuger(projet, cible)).filter(r => !r.juger_le || r.juger_le <= aujourdhui());
    suivi = (Array.isArray(a.suivi_recommandations) ? a.suivi_recommandations : []).map((s: any) => ({ id: String(s.id ?? ""), statut: simple(s.statut).replace(/\s+/g, "_"), chiffre: String(s.chiffre ?? "").trim(), lecon: couper(String(s.lecon ?? "").trim(), 300) }));
    const mal = suivi.find(s => !STATUTS_SUIVI.has(s.statut) || (s.statut !== "pas_appliquee" && !s.chiffre));
    if (mal) throw new Error(`suivi_recommandations : statut = ${[...STATUTS_SUIVI].join(" | ")}, avec le « chiffre » constaté : ${JSON.stringify(mal)}`);
    const oubliees = attendues.filter(r => !suivi.some(s => s.id === String(r.id)));
    if (oubliees.length) throw new Error(`suivi_recommandations : il manque le verdict des recommandations arrivées à échéance (a_juger du dossier) : ${oubliees.map(r => r.id).join(", ")}`);
    // Consignes aux agents : transmises automatiquement à ceux qui fabriquent.
    const agents = agentsDe(projet);
    consignes = (Array.isArray(a.consignes_agents) ? a.consignes_agents : []).map((c: any) => ({ agent: simple(c.agent).replace(/[\s-]+/g, "_"), regle: couper(String(c.regle ?? "").trim(), 300), preuve: couper(String(c.preuve ?? "").trim(), 200) }));
    const cMal = consignes.find(c => !agents[c.agent] || c.regle.length < 10 || !c.preuve);
    if (cMal) throw new Error(`consignes_agents : agent = ${Object.keys(agents).join(" | ")}, « regle » concrète et « preuve » : ${JSON.stringify(cMal)}`);
    if (!consignes.length) throw new Error(`consignes_agents obligatoire (au moins une règle pour ${Object.keys(agents).filter(k => k !== "hippolyte").join(" ou ")}) : recopie celles en cours qui restent vraies`);
    nosSucces = Array.isArray(a.nos_succes) ? a.nos_succes : [];
    if (!nosSucces.length) throw new Error("« nos_succes » obligatoire : ce que nos meilleurs posts des 4 dernières semaines ont en commun (nos_meilleurs_4_semaines), AVANT les concurrents");
  }
  if (semaine && projet === "lpcs") {
    if (STATS.test(a.titre) || String(a.titre).length > 110) throw new Error("titre : ce qu'Hippolyte doit retenir et faire, en une phrase de 110 signes au plus, sans statistique ni mot de métier (les preuves vont dans « points »)");
    if (STATS.test(a.recul?.decision ?? "") || String(a.recul?.decision ?? "").length > 160) throw new Error("recul.decision : un seul geste, 160 signes au plus, sans statistique");
  }
  const agenda = semaine ? await verifierAgenda(projet, a.agenda) : null;
  if (agenda && projet === "lpcs") {
    // La recette la plus prouvée du moment doit servir, ou Iris dit pourquoi non.
    const top = [...((await lireVivier()).recettes ?? [])].filter((r: any) => r.format === "video" && r.comptes_qui_percent >= 2).sort((x: any, y: any) => y.percees - x.percees)[0];
    if (top && !agenda.some(p => p.ferme && p.remake.recette === top.id) && String(a.recette_ecartee ?? "").trim().length < 30) throw new Error(`la recette vidéo la plus prouvée est « ${top.id} » (${top.percees} succès sur ${top.posts} essais, ${top.comptes_qui_percent} comptes) et aucun post ferme ne la prend : utilise-la, ou écris « recette_ecartee » (pourquoi, en une phrase)`);
  }
  if (semaine && projet === "lpcs") {
    // Aucun code de travail (« p-a43b0b7 ») dans ce qu'Hippolyte lit : remplacé par le compte.
    const comptes = new Map<string, string>(((await lireVivier()).percees ?? []).map((p: any) => [p.ref, p.compte === "nous" ? "notre post" : p.compte]));
    const clair = (x: any): any => typeof x === "string" ? x.replace(/\bp-[0-9a-f]{7}\b/g, r => comptes.get(r) ?? "un post") : Array.isArray(x) ? x.map(clair) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clair(v)])) : x;
    for (const k of ["titre", "resume", "recul", "points", "concurrents", "nos_succes"]) if (a[k]) a[k] = clair(a[k]);
    for (const l of [recos, suivi, consignes]) l.forEach((r: any) => Object.assign(r, Object.fromEntries(Object.entries(r).filter(([k]) => k !== "id").map(([k, v]) => [k, clair(v)]))));
    for (const p of agenda!) for (const k of ["quoi", "pourquoi", "pourquoi_ce_format"]) p[k] = clair(p[k]);
  }
  const recul = semaine && projet === "lpcs" ? await verifierRecul(a.recul) : null;
  const suivre = semaine && projet === "lpcs" ? (Array.isArray(a.suivre) ? a.suivre : []).map((x: any) => pseudoPropre(x?.pseudo ?? x)).filter(Boolean).slice(0, 2) : [];
  let whatsapp = String(a.whatsapp ?? "").trim();
  if (!semaine && (whatsapp.split("\n").length > 7 || whatsapp.length > 900)) throw new Error("whatsapp trop long : 5 lignes, 700 signes au plus");
  if (semaine) whatsapp = projet === "lpcs" ? messagePlan(agenda!, recos, recul, verdicts) : whatsapp || String(a.resume);
  if (ARG("--verifier")) {
    // 23/12 : contrôle à blanc (Iris peut corriger AVANT d'enregistrer ; rien n'est écrit ni envoyé).
    console.log(`Analyse valable : ${projet} · ${a.sorte} · ${cible} (${recos.length} recommandation(s)${agenda ? `, agenda de ${agenda.length} post(s)` : ""}${semaine ? `, ${consignes.length} consigne(s) aux agents` : ""}). Rien n'est enregistré (--verifier).${semaine && projet === "lpcs" ? `\nPotentiel calculé : ${agenda!.map(p => `${p.jour} ${p.potentiel} (${p.preuve_resume})`).join(" | ")}` : ""}`);
    return;
  }
  if (agenda && projet === "lpcs") await garderModeles(agenda);
  // Une recette neuve, vue chez au moins 2 posts : proposée à Hippolyte, construite seulement s'il le veut.
  if (semaine && projet === "lpcs" && Array.isArray(a.recettes_proposees) && a.recettes_proposees.length) {
    const connus = new Map<string, any>(((await lireVivier()).percees ?? []).map((p: any) => [p.ref, p]));
    const neuves = a.recettes_proposees.filter((r: any) => r?.nom && r?.mecanique && Array.isArray(r.modeles) && r.modeles.filter((x: any) => connus.has(String(x))).length >= 2).slice(0, 2)
      .map((r: any) => ({ nom: couper(r.nom, 60), mecanique: couper(r.mecanique, 400), pour_nous: couper(r.pour_nous, 300), le: cible, modeles: r.modeles.map((x: any) => connus.get(String(x))).filter(Boolean).slice(0, 4).map((x: any) => ({ compte: x.compte, url: x.url, valeur: x.valeur, mesure: x.mesure })) }));
    const deja = ((await etat<any>("iris_recettes_lpcs")).proposees ?? []).filter((r: any) => !neuves.some((n: any) => norme(n.nom) === norme(r.nom)));
    await poserEtat("iris_recettes_lpcs", { proposees: [...neuves, ...deja].slice(0, 6) });
  }
  const { error } = await supabase.from("analyste_notes").upsert({
    projet, sorte: a.sorte, cible, titre: couper(a.titre, 160), resume: couper(a.resume, 600), verdict: a.verdict ?? null,
    recommandations: recos.slice(0, 10).map((r: any) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))),
    details: {
      points: a.points ?? [], concurrents: a.concurrents ?? [], suivi: a.suivi ?? [], ...(agenda ? { agenda } : {}),
      ...(semaine ? { verdicts, suivi_recommandations: suivi, consignes_agents: consignes, nos_succes: nosSucces, ...(recul ? { recul } : {}), ...(a.recette_ecartee ? { recette_ecartee: couper(a.recette_ecartee, 250) } : {}) } : {}),
    },
    whatsapp: whatsapp || null, cree_le: new Date().toISOString(),
  }, { onConflict: "projet,sorte,cible" });
  if (error) throw new Error(`analyste_notes : ${error.message}`);
  if (agenda) await appliquerAgenda(projet, cible, agenda);
  if (semaine) await poserEtat(`consignes_agents_${projet}`, { semaine: cible, regles: consignes.map(c => ({ ...c, depuis: cible })), cree_le: new Date().toISOString() });
  if (suivre.length) {
    // Un compte de la niche repéré par Iris : suivi chaque jour ensuite (15 concurrents TikTok au plus, coût Treg).
    const deja = (await concurrents(projet)).filter(c => c.plateforme === "tiktok").length;
    if (deja < 15) await inscrireConcurrents(projet, "tiktok", suivre.slice(0, 15 - deja));
  }
  if (whatsapp) {
    const tete = `🧠 Analyste · ${PROJETS[projet].nom}`;
    if (semaine && projet === "lpcs") {
      await informer({ agent: "analyste", equipe: "marketing", societe: "lpcs", texte: whatsapp, cle: `analyste:lpcs:semaine:${cible}` });
      for (const p of agenda!.filter(x => x.ferme && x.format === "carrousel")) await informer({ agent: "analyste", equipe: "marketing", societe: "lpcs", texte: p.prompt_chatgpt, cle: `analyste:lpcs:brief:${cible}:${p.jour}` });
    } else await informer({ agent: "analyste", equipe: "marketing", societe: projet === "lpcs" ? "lpcs" : "daedalus", texte: `${tete}\n${whatsapp}\n(Le détail dans DAEDALUS › Projets › ${PROJETS[projet].nom} › Analyste)`, cle: `analyste:${projet}:${a.sorte}:${cible}` });
  }
  console.log(`Analyse enregistrée : ${projet} · ${a.sorte} · ${cible} (${recos.length} recommandation(s))${agenda ? `, agenda de ${agenda.length} post(s) appliqué` : ""}${semaine ? `, ${consignes.length} consigne(s) aux agents` : ""}${whatsapp ? ", WhatsApp envoyé" : ""}.`);
}

/* ─────────────────────────────── Liste des concurrents ─────────────────────────────── */

async function inscrireConcurrents(projet: Projet, plateforme: Plateforme, pseudos: string[]) {
  for (const brut of pseudos) {
    const pseudo = brut.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?(tiktok|instagram)\.com\/@?/, "").replace(/\/.*$/, "");
    if (!pseudo) continue;
    const { data: deja } = await supabase.from("iris_comptes").select("id, projet, categorie, statut").eq("plateforme", plateforme).ilike("pseudo", pseudo).eq("projet", projet).maybeSingle();
    const { error } = deja
      ? await supabase.from("iris_comptes").update({ categorie: "concurrent", statut: "analyste", maj_le: new Date().toISOString() }).eq("id", deja.id)
      : await supabase.from("iris_comptes").insert({ projet, plateforme, pseudo, url: urlCompte(plateforme, pseudo), categorie: "concurrent", statut: "analyste", ajoute_par: "hippolyte" });
    if (error) throw new Error(`@${pseudo} non inscrit : ${error.message}`);
    console.log(`+ ${projet} ${plateforme} @${pseudo}`);
  }
}

/**
 * Découverte de concurrents (15/12/2026) : quelques recherches TikTok par mots-clés (Treg, poste « analyste »), les
 * auteurs regroupés, puis chaque candidat lu (abonnés, vues médianes de ses derniers posts). RIEN n'est inscrit :
 * le résultat va dans qg_etat `analyste_decouverte_<projet>` pour être choisi, puis inscrit par --concurrents.
 * Entrées (env) : ANALYSTE_PROJET, ANALYSTE_MOTS (« mot1;mot2 »), ANALYSTE_GRAINES (pseudos à lire en plus).
 */
async function decouvrir() {
  const projet = (process.env.ANALYSTE_PROJET ?? VAL("--projet") ?? "") as Projet;
  if (!PROJETS[projet]) throw new Error(`ANALYSTE_PROJET = ${Object.keys(PROJETS).join(" | ")}`);
  const mots = String(process.env.ANALYSTE_MOTS ?? "").split(";").map(x => x.trim()).filter(Boolean).slice(0, 10);
  const graines = String(process.env.ANALYSTE_GRAINES ?? "").split(/[,;\s]+/).map(x => x.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/, "").replace(/[/?].*$/, "")).filter(Boolean);
  let usd = 0;
  const auteurs = new Map<string, { pseudo: string; nom: string | null; videos: number; vues: number; max: number; mots: Set<string>; exemple: string; region: string | null }>();
  for (const mot of mots) {
    const r = await chercherTikTok(mot, "analyste", 30);
    usd += r.usd;
    if (r.erreur) console.log(`  « ${mot} » : ${r.erreur}`);
    for (const v of r.videos) {
      if (!v.auteur) continue;
      const k = v.auteur.toLowerCase();
      const a = auteurs.get(k) ?? { pseudo: v.auteur, nom: v.auteur_nom, videos: 0, vues: 0, max: 0, mots: new Set<string>(), exemple: "", region: v.region };
      a.videos++; a.vues += v.vues ?? 0; a.max = Math.max(a.max, v.vues ?? 0); a.mots.add(mot);
      if (!a.exemple || (v.vues ?? 0) >= a.max) a.exemple = `${(v.legende || "").slice(0, 110)}${v.url ? ` — ${v.url}` : ""}`;
      auteurs.set(k, a);
    }
    console.log(`  « ${mot} » : ${r.videos.length} vidéos`);
  }
  // Les plus présents d'abord (plusieurs mots-clés, plusieurs vidéos), puis les plus vus ; 20 lus au plus.
  const tries = [...auteurs.values()].sort((a, b) => b.mots.size - a.mots.size || b.videos - a.videos || b.max - a.max);
  const aLire = [...new Set([...graines.map(g => g.toLowerCase()), ...tries.slice(0, 20).map(a => a.pseudo.toLowerCase())])].slice(0, 26);
  const candidats: any[] = [];
  for (const k of aLire) {
    const a = auteurs.get(k);
    const lu = await lireCompte("tiktok", a?.pseudo ?? k, "analyste");
    usd += lu.usd;
    const vues = lu.ok ? lu.publications.map((p: any) => Number(p.vues)).filter(n => n > 0).sort((x, y) => x - y) : [];
    const mediane = vues.length ? vues[Math.floor(vues.length / 2)] : null;
    const dernier = lu.ok ? lu.publications.map((p: any) => p.publie_le).filter(Boolean).sort().pop() ?? null : null;
    candidats.push({
      pseudo: a?.pseudo ?? k, nom: lu.ok ? lu.nom : a?.nom ?? null, graine: graines.some(g => g.toLowerCase() === k),
      existe: lu.ok, raison: lu.ok ? null : (lu as any).raison, abonnes: lu.ok ? lu.abonnes : null, posts_lus: vues.length, vues_mediane: mediane,
      dernier_post: dernier, trouve_par: a ? [...a.mots] : [], videos_trouvees: a?.videos ?? 0, meilleure_vue: a?.max ?? null, region: a?.region ?? null, exemple: a?.exemple ?? null,
    });
    console.log(`  @${a?.pseudo ?? k} : ${lu.ok ? `${lu.abonnes ?? "?"} abonnés, médiane ${mediane ?? "?"} vues, dernier ${String(dernier ?? "?").slice(0, 10)}` : `illisible (${(lu as any).raison})`}`);
  }
  const valeur = { le: new Date().toISOString(), projet, mots, graines, usd: Number(usd.toFixed(4)), candidats };
  await supabase.from("qg_etat").upsert({ cle: `analyste_decouverte_${projet}`, valeur, maj_le: new Date().toISOString() });
  console.log(`Découverte ${projet} : ${candidats.length} comptes lus, ${usd.toFixed(4)} $.`);
}

/** Le matin de l'analyse : demande (facultative) les captures de rétention TikTok, et ouvre la fenêtre pendant laquelle une
 *  image légendée du nom du compte (« lpcs ») leur est rangée (fonction qg). */
async function rappelRetention() {
  const fin = new Date(Date.now() + 5 * 3600e3).toISOString();
  await poserEtat("retention_attente", { depuis: new Date().toISOString(), jusqu_a: fin });
  await informer({
    agent: "analyste", societe: "lpcs", cle: `retention-rappel-${aujourdhui()}`,
    texte: "📉 Iris analyse tes comptes à 14 h. Si tu as 2 min, envoie-lui la courbe de rétention de tes derniers TikTok : elle verra à quelle seconde les gens partent.\n"
      + "TikTok : ouvre la vidéo → ••• → Statistiques → capture de « Rétention des spectateurs ». Légende : « lpcs » + le sujet (« lpcs Villepin »).\nSinon, ne fais rien : l'analyse se fait quand même.",
  });
  console.log("Rappel envoyé, fenêtre jusqu'à", fin);
}

async function etatGeneral() {
  const seul = VAL("--projet");   // --releve --projet <slug> : un seul compte (à la création d'un compte, sans attendre le passage suivant)
  for (const projet of (seul ? [seul].filter(p => PROJETS[p]) : Object.keys(PROJETS)) as Projet[]) {
    const c = await concurrents(projet);
    const { count } = await supabase.from("analyste_notes").select("id", { count: "exact", head: true }).eq("projet", projet);
    const lus = await Promise.all((await nosComptes(projet)).map(async x => [x.plateforme, await etat<any>(`analyste_lu_${projet}_${x.plateforme}`)] as const));
    console.log(`${projet} : ${c.length} concurrents (${c.map(x => `${x.plateforme}:@${x.pseudo}`).join(", ") || "aucun"}), ${count ?? 0} notes ; ${lus.map(([p, e]) => `${p} ${e.le ? `lu ${e.le.slice(0, 16)}` : "jamais lu"}${e.raison ? ` (${e.raison})` : ""}`).join(" ; ")}`);
  }
}

async function main() {
  await chargerProjets();
  if (ARG("--dossier")) {
    const projet = VAL("--projet") as Projet, sorte = VAL("--sorte") || "concurrents", cible = VAL("--cible") || "";
    if (!PROJETS[projet]) throw new Error(`--projet ${Object.keys(PROJETS).join("|")}`);
    const d = await dossier(projet, sorte, cible);
    const sortie = VAL("--sortie");
    if (sortie) { writeFileSync(sortie.replace(/^~/, process.env.HOME || "~"), JSON.stringify(d, null, 1)); console.log(`Dossier écrit : ${sortie}`); }
    else console.log(JSON.stringify(d, null, 1));
    return;
  }
  if (ARG("--enregistrer")) return enregistrer(VAL("--enregistrer")!);
  // --analyser lpcs [--refaire] [--consigne "…"] : confie l’analyse du jour tout de suite (--refaire : même si elle existe déjà).
  if (ARG("--analyser")) return console.log(await confier(VAL("--analyser") as Projet, "semaine", aujourdhui(), VAL("--consigne") ?? "", IRIS, ARG("--refaire")) ? "Analyse confiée à Iris" : "Analyse déjà faite ou en cours");
  if (ARG("--concurrents")) {
    const i = process.argv.indexOf("--concurrents");
    const [projet, plateforme, liste] = process.argv.slice(i + 1, i + 4);
    if (!PROJETS[projet as Projet] || !["tiktok", "instagram"].includes(plateforme) || !liste) throw new Error(`--concurrents <${Object.keys(PROJETS).join("|")}> <tiktok|instagram> <pseudo1,pseudo2>`);
    return inscrireConcurrents(projet as Projet, plateforme as Plateforme, liste.split(","));
  }
  if (ARG("--retirer")) {
    const i = process.argv.indexOf("--retirer");
    const [projet, plateforme, pseudo] = process.argv.slice(i + 1, i + 4);
    await supabase.from("iris_comptes").update({ statut: "pause", maj_le: new Date().toISOString() }).eq("projet", projet).eq("plateforme", plateforme).ilike("pseudo", pseudo.replace(/^@/, "")).eq("categorie", "concurrent");
    return console.log(`- ${projet} ${plateforme} @${pseudo}`);
  }
  if (ARG("--plan-du-jour")) {
    // Pour le rédacteur automatique d'un compte : l'entrée d'aujourd'hui de l'agenda d'Iris, ou rien.
    const projet = (VAL("--plan-du-jour") || "lpcs") as Projet;
    const jourVoulu = VAL("--jour") || aujourdhui();   // --jour AAAA-MM-JJ : la chaîne vidéo prépare le texte la veille
    const plan = await etat<any>(`agenda_iris_${projet}`);
    // LPCS (16/12/2026) : seule l'entrée « video » du jour concerne la chaîne automatique ; --json pour sujet.py.
    const x = (plan.posts ?? []).find((p: any) => p.jour === jourVoulu && (projet !== "lpcs" || p.format === "video"));
    // 23/12 : les « consignes aux agents » du bilan partent avec le plan du jour (même sans entrée ce jour-là).
    const regles = await consignesPour(projet === "lpcs" ? "chaine_video_lpcs" : `redacteur_${projet}`, projet);
    // 23/12 : la semaine a 3 vidéos ; un jour couvert par l'agenda sans entrée « video » est un jour sans vidéo (« repos »).
    const repos = projet === "lpcs" && !x && (plan.posts ?? []).some((p: any) => p.jour === jourVoulu);
    if (ARG("--json") && repos) return console.log(JSON.stringify({ repos: true }));
    if (ARG("--json")) { if (x || regles.length) console.log(JSON.stringify({ ...(x ?? { sans_entree: true }), ...(regles.length ? { consignes_agents: regles } : {}) })); return; }
    if (x) console.log(`Le plan d'Iris (d'après nos chiffres et ceux des concurrents) prévoit pour aujourd'hui : SUJET « ${x.sujet} » — ${x.quoi}${x.pourquoi ? ` (pourquoi : ${x.pourquoi})` : ""}. Suis-le, sauf s'il a déjà été traité un jour précédent (alors prends le plus proche dans le même esprit et dis-le dans le journal).`);
    if (regles.length) console.log(`${x ? "\n" : ""}${texteConsignes(regles)}`);
    return;
  }
  if (ARG("--faits")) {
    const i = process.argv.indexOf("--faits");
    return console.log(await faitsPour(process.argv[i + 1] ?? "", process.argv.slice(i + 2).join(" ")));
  }
  if (ARG("--consignes-agents")) {
    // 23/12 : pour Edgar (et tout agent) : les règles de la semaine posées par le bilan d'Iris (vide = aucune).
    const t = texteConsignes(await consignesPour(VAL("--consignes-agents") || "", VAL("--projet") as Projet | undefined));
    if (t) console.log(t);
    return;
  }
  if (ARG("--concurrent-modele")) {
    // Marque LE compte qu'Hippolyte veut reproduire (iris_comptes.notes commence par « MODÈLE »).
    const i = process.argv.indexOf("--concurrent-modele");
    const [projet, plateforme, pseudo, ...texte] = process.argv.slice(i + 1);
    const { error } = await supabase.from("iris_comptes").update({ notes: `MODÈLE — ${texte.join(" ") || "le style qu'Hippolyte veut reproduire"}`, maj_le: new Date().toISOString() })
      .eq("projet", projet).eq("plateforme", plateforme).ilike("pseudo", String(pseudo).replace(/^@/, "")).eq("categorie", "concurrent");
    if (error) throw new Error(error.message);
    return console.log(`Modèle : ${projet} ${plateforme} @${pseudo}`);
  }
  if (ARG("--etat")) return etatGeneral();
  if (ARG("--rappel-retention")) return rappelRetention();
  if (ARG("--decouvrir")) return decouvrir();
  if (ARG("--releve")) return releve();
  console.log("Options : --releve | --dossier | --enregistrer | --plan-du-jour | --consignes-agents | --concurrents | --retirer | --etat | --decouvrir");
}

main().catch(async e => {
  console.error(`[Analyste] ${(e as Error).message}`);
  if (ARG("--releve")) await passage(AGENT, "panne", (e as Error).message.slice(0, 300)).catch(() => {});
  process.exit(1);
});
