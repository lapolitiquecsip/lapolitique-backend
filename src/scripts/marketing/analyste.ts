import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { supabase } from "../../config/supabase.js";
import { igGet } from "../../lib/instagram.js";
import { informer, passage } from "../../lib/qg.js";
import { lireCompte, urlCompte, type CompteLu, type Plateforme } from "../../lib/social/lecteurs.js";
import { chercherTikTok } from "../../lib/social/chasse.js";

/** Coupe un texte sans casser un emoji (une moitié d'emoji = JSON refusé par Supabase, « Empty or invalid json », 14/12/2026). */
const couper = (t: unknown, n: number) => Array.from(String(t ?? "")).slice(0, n).join("");

/**
 * L'ANALYSTE (14/12/2026, demande d'Hippolyte) — « je ne dois pas voir plein de données : seulement le résultat de
 * l'analyse, avec des recommandations sur notre stratégie de croissance ». Remplace, pour la lecture d'Hippolyte,
 * les listes de vidéos brutes de la chasse d'Iris.
 *
 * Deux projets : « lpcs » (Instagram + TikTok de La Politique c'est Simple) et « chinois » (TikTok
 * @chinois_chaque_jour, lu par l'API OFFICIELLE de TikTok une fois le compte connecté — décision d'Hippolyte).
 *
 *   --releve      (toutes les 20 min, pg_cron → analyste.yml) : nos comptes (posts + abonnés) ; les concurrents
 *                 une fois par jour (Treg, poste « analyste », 0,50 $/mois au plus) ; détecte chaque nouveau post
 *                 (note « démarrage » chiffrée sans IA vers 2 h, analyse complète confiée à Iris vers 24 h) ;
 *                 confie l'analyse des concurrents chaque matin et la stratégie de la semaine le lundi.
 *   --dossier --projet X --sorte post|concurrents|semaine [--cible ID] --sortie f.json
 *                 le dossier PRÉ-CALCULÉ qu'Iris lit (normales, taux, écarts : pas de données brutes à trier).
 *   --enregistrer f.json   l'analyse écrite par Iris (partie L de sa consigne) → analyste_notes + WhatsApp court.
 *   --concurrents <projet> <plateforme> <pseudo1,pseudo2…>   inscrit la liste donnée par Hippolyte.
 *   --retirer <projet> <plateforme> <pseudo>   retire un concurrent.
 *   --etat        ce qui est connecté, suivi, analysé.
 */

type Projet = "lpcs" | "chinois";
type Point = { le: string; age_h: number; vues: number | null; portee?: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null; abonnements?: number | null; visionnage_ms?: number | null };
type NotreCompte = { plateforme: "instagram" | "tiktok"; pseudo: string; lecture: "instagram_officiel" | "tiktok_officiel" | "tiktok_treg" };

const ARG = (n: string) => process.argv.includes(n);
const VAL = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const IRIS = "codex:iris";
const AGENT = "tache:back:analyste.yml";
const COMPTE_IG = process.env.INSTAGRAM_USER_ID || "17841472097024685";
const FONCTIONS = `${process.env.SUPABASE_URL}/functions/v1`;

/** Ce que l'analyste doit savoir de chaque projet pour juger (cible, objectif, ton). */
const PROJETS: Record<Projet, { nom: string; contexte: string }> = {
  lpcs: {
    nom: "La Politique c'est Simple",
    contexte: "Média citoyen neutre : la politique française expliquée simplement à partir des sources officielles (lois, votes des élus, programmes des candidats à la présidentielle 2027). Public : 18-35 ans sur TikTok et Instagram. Objectif : abonnés ET visites du site (lien en bio → page Présidentielle 2027 → essai Premium 7 jours). Jamais militant, jamais de fausse information.",
  },
  chinois: {
    nom: "Chinois chaque jour",
    contexte: "Compte TikTok @chinois_chaque_jour : une vidéo motion design par jour pour apprendre le chinois (un caractère ou un mot, sa décomposition, sa prononciation et ses tons). Accroche imposée : « Le chinois c'est facile, en une vidéo tu vas apprendre… ». Voix posée, DA « Encre & soleil », panda mascotte. Public : francophones débutants. Objectif : abonnés et habitude quotidienne (revenir chaque jour).",
  },
};

const paris = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
const aujourdhui = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const mediane = (v: (number | null | undefined)[]) => { const s = v.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const arrondi = (x: number | null | undefined, d = 1) => x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;
const pourMille = (a: number | null | undefined, vues: number | null | undefined) => a == null || !vues ? null : arrondi((a / vues) * 1000, 1);
const nombre = (n: number | null | undefined) => n == null ? "?" : n.toLocaleString("fr-FR");
const semaineISO = (d = paris()) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const j = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - j); const a = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return `${t.getUTCFullYear()}-S${String(Math.ceil(((t.getTime() - a.getTime()) / 864e5 + 1) / 7)).padStart(2, "0")}`; };

async function etat<T = any>(cle: string): Promise<T> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", cle).maybeSingle();
  return (data?.valeur ?? {}) as T;
}
const poserEtat = (cle: string, valeur: unknown) => supabase.from("qg_etat").upsert({ cle, valeur, maj_le: new Date().toISOString() });

/** Nos comptes par projet. LPCS : pseudo TikTok réglable (qg_etat iris_nos_comptes) ; Chinois : API officielle. */
async function nosComptes(projet: Projet): Promise<NotreCompte[]> {
  if (projet === "chinois") return [{ plateforme: "tiktok", pseudo: "chinois_chaque_jour", lecture: "tiktok_officiel" }];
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

async function lireTikTokTreg(pseudo: string): Promise<Lecture> {
  const c = await lireCompte("tiktok", pseudo, "analyste");
  if (c.ok === false) return { ok: false, raison: c.raison, usd: c.usd };
  return {
    ok: true, abonnes: c.abonnes, likes: null, videos: c.nb_posts, usd: c.usd,
    posts: c.publications.filter(p => p.publie_le).map(p => ({
      post_id: p.post_id, url: p.url, publie_le: p.publie_le!, format: "video", legende: p.legende, duree_s: p.duree_s, miniature: p.miniature,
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

/** Faut-il relire ce compte maintenant ? (officiel et Instagram : à chaque passage ; TikTok par Treg : 2 h si un post a moins de 72 h, sinon 8 h). */
async function aRelire(projet: Projet, c: NotreCompte): Promise<boolean> {
  if (c.lecture !== "tiktok_treg") return true;
  const e = await etat<any>(`analyste_lu_${projet}_${c.plateforme}`);
  const { data } = await supabase.from("iris_nos_posts").select("publie_le").eq("projet", projet).eq("plateforme", c.plateforme).order("publie_le", { ascending: false }).limit(1);
  const recent = data?.[0] && Date.now() - Date.parse(data[0].publie_le) < 72 * 3600e3;
  return !e.le || Date.now() - Date.parse(e.le) > (recent ? 2 : 8) * 3600e3;
}

async function releverNous(projet: Projet): Promise<{ nouveaux: number; lus: number; usd: number; erreurs: string[] }> {
  let nouveaux = 0, lus = 0, usd = 0; const erreurs: string[] = [];
  for (const c of await nosComptes(projet)) {
    if (!(await aRelire(projet, c))) continue;
    const l = c.lecture === "tiktok_officiel" ? await lireTikTokOfficiel(projet) : c.lecture === "instagram_officiel" ? await lireInstagramOfficiel() : await lireTikTokTreg(c.pseudo);
    usd += l.usd;
    await poserEtat(`analyste_lu_${projet}_${c.plateforme}`, { le: new Date().toISOString(), ok: l.ok, raison: l.ok === false ? l.raison : null });
    if (l.ok === false) { erreurs.push(`${c.plateforme} : ${l.raison}`); continue; }
    // Un point « compte » par heure au plus (abonnés dans le temps).
    const { data: dernier } = await supabase.from("analyste_compte").select("releve_le, abonnes").eq("projet", projet).eq("plateforme", c.plateforme).order("releve_le", { ascending: false }).limit(1);
    if (!dernier?.[0] || Date.now() - Date.parse(dernier[0].releve_le) > 55 * 60e3 || dernier[0].abonnes !== l.abonnes)
      await supabase.from("analyste_compte").insert({ projet, plateforme: c.plateforme, pseudo: c.pseudo, abonnes: l.abonnes, likes: l.likes, videos: l.videos, source: c.lecture });
    for (const p of l.posts) { if (await rangerPost(projet, c.plateforme, p)) nouveaux++; lus++; }
  }
  return { nouveaux, lus, usd, erreurs };
}

/* ─────────────────────────────── Concurrents ─────────────────────────────── */

type Concurrent = { id: string; plateforme: Plateforme; pseudo: string; nom: string | null; abonnes: number | null };

async function concurrents(projet: Projet): Promise<Concurrent[]> {
  const { data } = await supabase.from("iris_comptes").select("id, plateforme, pseudo, nom, abonnes").eq("projet", projet).eq("categorie", "concurrent").eq("statut", "analyste");
  return (data ?? []) as Concurrent[];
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

async function noteExiste(projet: Projet, sorte: string, cible: string) {
  const { data } = await supabase.from("analyste_notes").select("id").eq("projet", projet).eq("sorte", sorte).eq("cible", cible).maybeSingle();
  return !!data;
}

async function tacheOuverte(projet: Projet, sorte: string, cible: string) {
  const { data } = await supabase.from("qg_taches").select("id").eq("agent", IRIS).in("statut", ["a_faire", "en_cours"])
    .eq("parametres->>origine", "analyste").eq("parametres->>projet", projet).eq("parametres->>sorte", sorte).eq("parametres->>cible", cible).limit(1);
  return !!data?.length;
}

const CONSIGNE: Record<string, string> = {
  post: "analyse COMPLÈTE d'un de nos posts (24 h après sa publication)",
  concurrents: "analyse des CONCURRENTS du jour (ce qu'ils font, est-ce bien, devons-nous le faire)",
  semaine: "BILAN ET STRATÉGIE DE LA SEMAINE : CHACUN de nos posts des 7 derniers jours (nos_posts) comparé à notre normale ET aux posts des concurrents de la même semaine (concurrents[].posts_semaine) — ce qui marche chez eux et pas chez nous (sujet, accroche, format, durée, heure), ce que nous faisons mieux, ce qu'il faut améliorer post par post ; puis la stratégie (continuer, arrêter, essayer), 3 recommandations au plus",
};

async function confier(projet: Projet, sorte: "post" | "concurrents" | "semaine", cible: string, quoi: string) {
  if (await noteExiste(projet, sorte, cible) || await tacheOuverte(projet, sorte, cible)) return false;
  const fichier = `~/lpcs/iris/analyste-${projet}-${sorte}.json`;
  const consigne = `ANALYSTE (partie L de ta consigne : « consigne iris tache L ») — projet « ${PROJETS[projet].nom} », ${CONSIGNE[sorte]}${quoi ? ` : ${quoi}` : ""}. Dossier pré-calculé : \`npx tsx src/scripts/marketing/analyste.ts --dossier --projet ${projet} --sorte ${sorte} --cible ${cible} --sortie ${fichier}\`. Écris ton analyse au format de la partie L dans ~/lpcs/iris/analyse-${projet}-${sorte}.json puis \`npx tsx src/scripts/marketing/analyste.ts --enregistrer ~/lpcs/iris/analyse-${projet}-${sorte}.json\`. Hippolyte ne veut PAS de données brutes : des verdicts et des recommandations, chacune prouvée par un chiffre du dossier.`;
  const { error } = await supabase.from("qg_taches").insert({ agent: IRIS, societe: "lpcs", consigne, donnee_par: "analyste", parametres: { origine: "analyste", projet, sorte, cible } });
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
    const whatsapp = `👀 ${PROJETS[projet].nom} · nouveau post ${reseau} repéré\n« ${titre} »\n${ligneChiffres}.\n${verdict === "au-dessus" ? "Bon départ." : verdict === "en dessous" ? "Départ lent : à confirmer demain." : verdict ? "Départ normal." : ""} Analyse complète lundi, avec toute la semaine.`;
    await supabase.from("analyste_notes").insert({
      projet, sorte: "demarrage", cible: p.post_id, titre: `Départ : « ${titre} »`, resume: ligneChiffres, verdict,
      details: { url: p.url, plateforme: p.plateforme, age_h: Math.round(age * 10) / 10, vues, reference, x: arrondi(x, 2) }, whatsapp,
    });
    await informer({ agent: "analyste", equipe: "marketing", societe: projet === "chinois" ? "daedalus" : "lpcs", texte: whatsapp, cle: `analyste:demarrage:${p.post_id}` });
    n++;
  }
  return n;
}

async function planifier(projet: Projet): Promise<string[]> {
  const faits: string[] = [];
  // 15/12/2026, choix d'Hippolyte : UNE analyse par semaine (plus d'analyse par post à 24 h ni de concurrents chaque
  // matin). Le lundi dès 9 h : tous nos posts de la semaine comparés à ceux des concurrents, puis la stratégie.
  // Les relevés (nos posts, concurrents 1×/jour) et la note de départ sans IA continuent chaque jour.
  const h = paris();
  if (h.getDay() === 1 && h.getHours() >= 9 && await confier(projet, "semaine", semaineISO(), "")) faits.push("semaine");
  return faits;
}

async function releve() {
  const h = paris();
  const resume: string[] = [];
  for (const projet of Object.keys(PROJETS) as Projet[]) {
    const nous = await releverNous(projet).catch(e => ({ nouveaux: 0, lus: 0, usd: 0, erreurs: [(e as Error).message] }));
    // Concurrents : une fois par jour, dès 6 h.
    let conc = { lus: 0, nouvelles: 0, usd: 0, erreurs: [] as string[] };
    const e = await etat<any>(`analyste_concurrents_${projet}`);
    if (h.getHours() >= 6 && e.jour !== aujourdhui()) {
      conc = await releverConcurrents(projet);
      if (!conc.erreurs.some(x => /budget|pause|pas de jeton/.test(x))) await poserEtat(`analyste_concurrents_${projet}`, { jour: aujourdhui(), lus: conc.lus, erreurs: conc.erreurs });
    }
    const dem = await demarrages(projet);
    const conf = await planifier(projet);
    resume.push(`${projet} : ${nous.lus} posts relus (${nous.nouveaux} nouveaux), ${conc.lus} concurrents, ${dem} départ(s), confié : ${conf.join(", ") || "rien"}${nous.erreurs.length ? ` — ${nous.erreurs.join(" ; ")}` : ""} (${(nous.usd + conc.usd).toFixed(4)} $)`);
  }
  console.log(resume.join("\n"));
  await passage(AGENT, "ok", couper(resume.join(" | "), 500));
}

/* ─────────────────────────────── Le dossier pré-calculé ─────────────────────────────── */

function chiffresPost(p: any, normales: { v24: number | null; v72: number | null }) {
  const d: Point = p.dernier ?? {};
  const v24 = aLAge(p.serie ?? [], 24), v72 = aLAge(p.serie ?? [], 72);
  const t = paris(new Date(p.publie_le));
  return {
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
  };
}

async function dossier(projet: Projet, sorte: string, cible: string) {
  const posts = await nosPosts(projet, 45);
  const parPlateforme: Record<string, any> = {};
  for (const plat of ["tiktok", "instagram"]) {
    const ps = posts.filter(p => p.plateforme === plat);
    if (!ps.length) continue;
    const normales = { v24: mediane(ps.map(p => aLAge(p.serie ?? [], 24))), v72: mediane(ps.map(p => aLAge(p.serie ?? [], 72))) };
    const lignes = ps.map(p => chiffresPost(p, normales));
    parPlateforme[plat] = {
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
  // Le compte dans le temps.
  const { data: points } = await supabase.from("analyste_compte").select("plateforme, releve_le, abonnes, likes, videos").eq("projet", projet).gte("releve_le", new Date(Date.now() - 35 * 864e5).toISOString()).order("releve_le");
  const compte: Record<string, any> = {};
  for (const plat of ["tiktok", "instagram"]) {
    const ps = (points ?? []).filter((x: any) => x.plateforme === plat);
    if (!ps.length) continue;
    const der = ps[ps.length - 1];
    const a = (jours: number) => { const t = Date.now() - jours * 864e5; const p = [...ps].reverse().find((x: any) => Date.parse(x.releve_le) <= t); return p && der.abonnes != null && p.abonnes != null ? der.abonnes - p.abonnes : null; };
    compte[plat] = { abonnes: der.abonnes, likes_total: der.likes, videos: der.videos, gagnes_24h: a(1), gagnes_7j: a(7), gagnes_30j: a(30) };
  }
  // Concurrents : par compte, ce qui compte pour juger une stratégie (rythme, normale, meilleurs posts, évolution).
  const comps = await concurrents(projet);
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
      accroche: couper(String(p.legende || "").split("\n")[0], 140), legende: couper(p.legende, 300),
    });
    return {
      compte: `@${c.pseudo}`, plateforme: c.plateforme, nom: c.nom, abonnes: c.abonnes,
      posts_14j: recent.length, posts_14j_avant: avant.length, vues_normales_14j: med, vues_normales_14j_avant: medAvant,
      tendance_vues: med && medAvant ? arrondi(med / medAvant, 2) : null,
      vues_par_abonne: med && c.abonnes ? arrondi(med / c.abonnes, 3) : null,
      partages_pour_mille: mediane(recent.map((p: any) => pourMille(p.dernier?.partages, p.dernier?.vues))),
      enregistrements_pour_mille: mediane(recent.map((p: any) => pourMille(p.dernier?.enregistrements, p.dernier?.vues))),
      duree_mediane_s: mediane(recent.map((p: any) => p.duree_s)), heure_habituelle: mediane(heures),
      meilleurs: top.map(fiche), moins_bons: flop.map(fiche),
      nouveaux_depuis_hier: recent.filter((p: any) => Date.now() - Date.parse(p.publie_le) < 36 * 3600e3).map(fiche),
      // Analyse hebdomadaire : leurs posts des 7 derniers jours (10 au plus, les plus vus d'abord).
      posts_semaine: sorte === "semaine" ? recent.filter((p: any) => Date.now() - Date.parse(p.publie_le) < 7 * 864e5)
        .sort((a: any, b: any) => (b.dernier?.vues ?? 0) - (a.dernier?.vues ?? 0)).slice(0, 10).map(fiche) : undefined,
    };
  });
  const { data: notes } = await supabase.from("analyste_notes").select("sorte, cible, titre, resume, verdict, recommandations, cree_le").eq("projet", projet).neq("sorte", "demarrage").order("cree_le", { ascending: false }).limit(8);
  // Ce qui est prévu : l'agenda de LPCS (base) ; pour Chinois, le rythme fixé dans DAEDALUS.
  let programme: any = null;
  if (projet === "lpcs") {
    const { data: ag } = await supabase.from("agenda_posts").select("creneau, format, contenu, sujet, statut, plateformes").gte("creneau", new Date().toISOString()).lte("creneau", new Date(Date.now() + 7 * 864e5).toISOString()).order("creneau");
    programme = ag ?? [];
  } else programme = (await etat<any>("analyste_programme_chinois")).texte ?? "Une vidéo par jour à 18 h (créneaux de DAEDALUS).";
  const base: any = {
    projet, nom: PROJETS[projet].nom, contexte: PROJETS[projet].contexte, sorte, cible, genere_le: new Date().toISOString(),
    lecture: "Chiffres déjà calculés. « x_normale » = ce post ÷ la médiane de nos posts au même âge. Taux « pour mille » = pour 1 000 vues. Les concurrents sont comparés à leur propre normale.",
    notre_compte: compte, nos_posts: parPlateforme, concurrents: conc, programme, analyses_precedentes: notes ?? [],
  };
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

const ACTIONS = new Set(["continuer", "arreter", "essayer", "copier", "eviter", "tester"]);

async function enregistrer(fichier: string) {
  const a: any = JSON.parse(readFileSync(fichier.replace(/^~/, process.env.HOME || "~"), "utf8"));
  const projet = a.projet as Projet;
  if (!PROJETS[projet]) throw new Error(`projet inconnu : ${a.projet}`);
  if (!["post", "concurrents", "semaine"].includes(a.sorte)) throw new Error(`sorte inconnue : ${a.sorte}`);
  if (!a.titre || !a.resume) throw new Error("titre et resume obligatoires");
  const recos = (Array.isArray(a.recommandations) ? a.recommandations : []).map((r: any) => ({
    action: String(r.action || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""), quoi: String(r.quoi || "").trim(),
    pourquoi: String(r.pourquoi || "").trim(), preuve: String(r.preuve || "").trim(),
  }));
  const fautives = recos.filter((r: any) => !ACTIONS.has(r.action) || !r.quoi || !r.preuve);
  if (fautives.length) throw new Error(`recommandation sans action valable (${[...ACTIONS].join(", ")}), sans « quoi » ou sans « preuve » chiffrée : ${JSON.stringify(fautives[0])}`);
  if (!recos.length) throw new Error("au moins une recommandation (Hippolyte veut savoir quoi faire)");
  let whatsapp = String(a.whatsapp ?? "").trim();
  if (whatsapp.split("\n").length > 7 || whatsapp.length > 900) throw new Error("whatsapp trop long : 5 lignes, 700 signes au plus");
  const cible = String(a.cible ?? (a.sorte === "semaine" ? semaineISO() : a.sorte === "concurrents" ? aujourdhui() : ""));
  const { error } = await supabase.from("analyste_notes").upsert({
    projet, sorte: a.sorte, cible, titre: couper(a.titre, 160), resume: couper(a.resume, 600), verdict: a.verdict ?? null,
    recommandations: recos.slice(0, 8), details: { points: a.points ?? [], concurrents: a.concurrents ?? [], suivi: a.suivi ?? [] }, whatsapp: whatsapp || null,
    cree_le: new Date().toISOString(),
  }, { onConflict: "projet,sorte,cible" });
  if (error) throw new Error(`analyste_notes : ${error.message}`);
  if (whatsapp) {
    const tete = `🧠 Analyste · ${PROJETS[projet].nom}`;
    await informer({ agent: "analyste", equipe: "marketing", societe: projet === "chinois" ? "daedalus" : "lpcs", texte: `${tete}\n${whatsapp}\n(Le détail dans DAEDALUS › Projets › ${PROJETS[projet].nom} › Analyste)`, cle: `analyste:${projet}:${a.sorte}:${cible}` });
  }
  console.log(`Analyse enregistrée : ${projet} · ${a.sorte} · ${cible} (${recos.length} recommandation(s))${whatsapp ? ", WhatsApp envoyé" : ""}.`);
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
  if (!PROJETS[projet]) throw new Error("ANALYSTE_PROJET = lpcs | chinois");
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

async function etatGeneral() {
  for (const projet of Object.keys(PROJETS) as Projet[]) {
    const c = await concurrents(projet);
    const { count } = await supabase.from("analyste_notes").select("id", { count: "exact", head: true }).eq("projet", projet);
    const lus = await Promise.all((await nosComptes(projet)).map(async x => [x.plateforme, await etat<any>(`analyste_lu_${projet}_${x.plateforme}`)] as const));
    console.log(`${projet} : ${c.length} concurrents (${c.map(x => `${x.plateforme}:@${x.pseudo}`).join(", ") || "aucun"}), ${count ?? 0} notes ; ${lus.map(([p, e]) => `${p} ${e.le ? `lu ${e.le.slice(0, 16)}` : "jamais lu"}${e.raison ? ` (${e.raison})` : ""}`).join(" ; ")}`);
  }
}

async function main() {
  if (ARG("--dossier")) {
    const projet = VAL("--projet") as Projet, sorte = VAL("--sorte") || "concurrents", cible = VAL("--cible") || "";
    if (!PROJETS[projet]) throw new Error("--projet lpcs|chinois");
    const d = await dossier(projet, sorte, cible);
    const sortie = VAL("--sortie");
    if (sortie) { writeFileSync(sortie.replace(/^~/, process.env.HOME || "~"), JSON.stringify(d, null, 1)); console.log(`Dossier écrit : ${sortie}`); }
    else console.log(JSON.stringify(d, null, 1));
    return;
  }
  if (ARG("--enregistrer")) return enregistrer(VAL("--enregistrer")!);
  if (ARG("--concurrents")) {
    const i = process.argv.indexOf("--concurrents");
    const [projet, plateforme, liste] = process.argv.slice(i + 1, i + 4);
    if (!PROJETS[projet as Projet] || !["tiktok", "instagram"].includes(plateforme) || !liste) throw new Error("--concurrents <lpcs|chinois> <tiktok|instagram> <pseudo1,pseudo2>");
    return inscrireConcurrents(projet as Projet, plateforme as Plateforme, liste.split(","));
  }
  if (ARG("--retirer")) {
    const i = process.argv.indexOf("--retirer");
    const [projet, plateforme, pseudo] = process.argv.slice(i + 1, i + 4);
    await supabase.from("iris_comptes").update({ statut: "pause", maj_le: new Date().toISOString() }).eq("projet", projet).eq("plateforme", plateforme).ilike("pseudo", pseudo.replace(/^@/, "")).eq("categorie", "concurrent");
    return console.log(`- ${projet} ${plateforme} @${pseudo}`);
  }
  if (ARG("--etat")) return etatGeneral();
  if (ARG("--decouvrir")) return decouvrir();
  if (ARG("--releve")) return releve();
  console.log("Options : --releve | --dossier | --enregistrer | --concurrents | --retirer | --etat | --decouvrir");
}

main().catch(async e => {
  console.error(`[Analyste] ${(e as Error).message}`);
  if (ARG("--releve")) await passage(AGENT, "panne", (e as Error).message.slice(0, 300)).catch(() => {});
  process.exit(1);
});
