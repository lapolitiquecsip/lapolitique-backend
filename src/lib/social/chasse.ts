import { igGet, instagram } from "../instagram.js";
import { appelerTreg } from "../treg.js";

/**
 * Iris 3 — chercher les vidéos qui surperforment dans notre niche (08/12/2026).
 *
 *   TikTok     : recherche par mot-clé, Treg `tikhub.tiktok.search.videos` (0,001 $ l'appel) ; secours
 *                `anyapi.tiktok.search.videos` (0,0012 $). Abonnés de l'auteur manquants → profil
 *                `crawl4ai.tiktok.user.profile` (0,00064 $), seulement pour les vidéos déjà prometteuses.
 *   Instagram  : recherche de reels, Treg `anyapi.instagram.search.reels` (0,0015 $) ; abonnés de l'auteur par
 *                l'API officielle Business Discovery (gratuit, comptes pro seulement).
 *
 * Les fournisseurs changent la forme de leurs réponses : on ne suit pas un chemin fixe, on PARCOURT la réponse et on
 * garde tout objet qui ressemble à une vidéo (un identifiant + des chiffres de lecture). Les champs sont lus sous
 * leurs différents noms (app TikTok, web TikTok, AnyAPI, Crawl4AI).
 */
export type VideoTrouvee = {
  plateforme: "tiktok" | "instagram"; post_id: string; url: string | null; auteur: string | null; auteur_nom: string | null;
  auteur_abonnes: number | null; publie_le: string | null; duree_s: number | null; legende: string; miniature: string | null;
  video: string | null; langue: string | null; region: string | null;
  vues: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null;
};

const nb = (...v: unknown[]): number | null => {
  for (const x of v) if (x !== null && x !== undefined && x !== "" && Number.isFinite(Number(x))) return Number(x);
  return null;
};
const str = (...v: unknown[]): string | null => {
  for (const x of v) if (typeof x === "string" && x.trim()) return x.trim();
  return null;
};
const premiere = (v: any): string | null => (Array.isArray(v) ? str(...v) : str(v, v?.url_list?.[0], v?.url, v?.urlList?.[0]));
const dateDe = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Parcourt une réponse et rend les objets qui ressemblent à des vidéos (au plus `max`). */
export function objetsVideo(racine: unknown, max = 200): any[] {
  const vus = new Set<any>(), sortie: any[] = [];
  const pile: unknown[] = [racine];
  while (pile.length && sortie.length < max) {
    const o = pile.pop();
    if (!o || typeof o !== "object" || vus.has(o)) continue;
    vus.add(o);
    if (Array.isArray(o)) { for (let i = o.length - 1; i >= 0; i--) pile.push(o[i]); continue; }
    const x: any = o;
    const enveloppe = x.aweme_info ?? x.item ?? x.media ?? null;
    if (enveloppe && typeof enveloppe === "object" && !Array.isArray(enveloppe)) { pile.push(enveloppe); continue; }
    const id = x.aweme_id ?? x.video_id ?? x.post_id ?? x.id ?? x.pk ?? x.code ?? x.shortcode;
    const st = x.statistics ?? x.stats ?? x.metrics ?? x;
    const lectures = nb(st?.play_count, st?.playCount, st?.plays, st?.views, st?.view_count, st?.video_view_count, st?.play_count_v2, x.play_count, x.view_count, x.views, x.video_play_count);
    if (id !== undefined && id !== null && lectures !== null) { sortie.push(x); continue; }
    for (const v of Object.values(x)) if (v && typeof v === "object") pile.push(v);
  }
  return sortie;
}

export function normaliserTikTok(x: any): VideoTrouvee | null {
  const st = x.statistics ?? x.stats ?? x;
  const au = x.author ?? x.author_info ?? {};
  const auStats = x.authorStats ?? x.author_stats ?? au.stats ?? {};
  const post_id = String(x.aweme_id ?? x.video_id ?? x.post_id ?? x.id ?? "");
  if (!post_id) return null;
  const auteur = str(au.unique_id, au.uniqueId, au.username, x.author_unique_id, typeof x.author === "string" ? x.author : null);
  const dureeBrute = nb(x.video?.duration, x.duration, x.duration_s, x.video_duration);
  return {
    plateforme: "tiktok", post_id,
    url: str(x.share_url, x.url, auteur ? `https://www.tiktok.com/@${auteur}/video/${post_id}` : null)?.split("?")[0] ?? null,
    auteur, auteur_nom: str(au.nickname, au.name, au.display_name),
    auteur_abonnes: nb(au.follower_count, au.followerCount, au.followers, auStats.followerCount, auStats.follower_count),
    publie_le: dateDe(x.create_time ?? x.createTime ?? x.created_at ?? x.create_at),
    // L'app TikTok donne la durée en millisecondes, le web en secondes.
    duree_s: dureeBrute === null ? null : dureeBrute > 1000 ? Math.round(dureeBrute / 1000) : dureeBrute,
    legende: String(x.desc ?? x.description ?? x.title ?? x.caption ?? ""),
    miniature: premiere(x.video?.cover) ?? premiere(x.video?.origin_cover) ?? str(x.cover, x.cover_url, x.thumbnail),
    video: premiere(x.video?.play_addr) ?? premiere(x.video?.download_addr) ?? str(x.video?.playAddr, x.play_url, x.video_url, x.download_url),
    langue: str(x.desc_language, x.language, x.lang), region: str(x.region, au.region, x.author_region),
    vues: nb(st.play_count, st.playCount, st.plays, st.views, st.view_count),
    likes: nb(st.digg_count, st.diggCount, st.likes, st.like_count),
    commentaires: nb(st.comment_count, st.commentCount, st.comments),
    partages: nb(st.share_count, st.shareCount, st.shares),
    enregistrements: nb(st.collect_count, st.collectCount, st.saves, st.save_count),
  };
}

function normaliserInstagram(x: any): VideoTrouvee | null {
  const code = str(x.code, x.shortcode);
  const post_id = String(x.pk ?? x.id ?? code ?? "");
  if (!post_id) return null;
  const u = x.user ?? x.owner ?? x.author ?? {};
  const legende = typeof x.caption === "string" ? x.caption : String(x.caption?.text ?? x.description ?? x.text ?? "");
  return {
    plateforme: "instagram", post_id,
    url: str(x.url, x.permalink, code ? `https://www.instagram.com/reel/${code}/` : null),
    auteur: str(u.username, typeof x.author === "string" ? x.author : null, x.username), auteur_nom: str(u.full_name, u.name),
    auteur_abonnes: nb(u.follower_count, u.followers, u.edge_followed_by?.count),
    publie_le: dateDe(x.taken_at ?? x.taken_at_timestamp ?? x.timestamp ?? x.created_at),
    duree_s: nb(x.video_duration, x.duration),
    legende, miniature: str(x.thumbnail_url, x.display_url, x.image_versions2?.candidates?.[0]?.url, x.thumbnail),
    video: str(x.video_url, x.video_versions?.[0]?.url), langue: null, region: null,
    vues: nb(x.play_count, x.ig_play_count, x.view_count, x.video_view_count, x.views, x.video_play_count),
    likes: nb(x.like_count, x.likes, x.edge_liked_by?.count), commentaires: nb(x.comment_count, x.comments, x.edge_media_to_comment?.count),
    partages: nb(x.share_count, x.reshare_count), enregistrements: null,
  };
}

export type Recherche = { videos: VideoTrouvee[]; usd: number; erreur: string | null; outil: string | null; brut?: unknown };

/** Recherche TikTok par mot-clé : TikHub, puis AnyAPI en secours. */
export async function chercherTikTok(motcle: string, poste: "veille" | "analyste" = "veille", jours = 7): Promise<Recherche> {
  let usd = 0, erreur: string | null = null;
  const essais: [string, Record<string, unknown>][] = [
    // publish_time 7 = 7 derniers jours ; sort_type 0 = pertinence (le « plus aimé » ramène de vieux succès).
    ["tikhub.tiktok.search.videos", { keyword: motcle, count: 30, offset: 0, sort_type: 0, publish_time: jours }],
    ["anyapi.tiktok.search.videos", { query: motcle, keyword: motcle, count: 30 }],
  ];
  for (const [outil, entree] of essais) {
    const r = await appelerTreg(outil, entree, { maxUsd: 0.004, poste });
    usd += r.usd;
    if (r.ok === false) { erreur = `${outil} : ${r.raison}`; if (/budget|pas de jeton/.test(r.raison)) break; continue; }
    const videos = objetsVideo(r.sortie).map(normaliserTikTok).filter((v): v is VideoTrouvee => !!v);
    if (videos.length) return { videos, usd, erreur: null, outil, brut: r.sortie };
    erreur = `${outil} : réponse sans vidéo`;
  }
  return { videos: [], usd, erreur, outil: null };
}

/** Recherche de reels Instagram par mot-clé (AnyAPI). */
export async function chercherInstagram(motcle: string): Promise<Recherche> {
  const r = await appelerTreg("anyapi.instagram.search.reels", { query: motcle, keyword: motcle }, { maxUsd: 0.004, poste: "veille" });
  if (r.ok === false) return { videos: [], usd: r.usd, erreur: `anyapi.instagram.search.reels : ${r.raison}`, outil: null };
  const videos = objetsVideo(r.sortie).map(normaliserInstagram).filter((v): v is VideoTrouvee => !!v);
  return { videos, usd: r.usd, erreur: videos.length ? null : "réponse sans reel", outil: "anyapi.instagram.search.reels", brut: r.sortie };
}

/** Abonnés exacts d'un compte TikTok (0,00064 $). */
export async function abonnesTikTok(pseudo: string): Promise<{ abonnes: number | null; usd: number }> {
  const r = await appelerTreg("crawl4ai.tiktok.user.profile", { account: pseudo }, { maxUsd: 0.002, poste: "veille" });
  if (r.ok === false) return { abonnes: null, usd: r.usd };
  const s = r.sortie;
  const u = s?.user ?? s?.profile ?? s?.rows?.[0] ?? s?.data ?? s;
  return { abonnes: nb(u?.followers, u?.follower_count, u?.followerCount, u?.stats?.followerCount, u?.stats?.followers), usd: r.usd };
}

/** Abonnés d'un compte Instagram pro (Business Discovery, gratuit) ; null pour un compte personnel. */
export async function abonnesInstagram(pseudo: string): Promise<number | null> {
  try {
    const ig = await instagram();
    if (!ig) return null;
    const r: any = await igGet(ig.compte, { fields: `business_discovery.username(${pseudo}){followers_count}` });
    return nb(r?.business_discovery?.followers_count);
  } catch { return null; }
}

/** Notre niche = la politique FRANÇAISE : la région de l'auteur d'abord (le Québec parle français mais pas de nos
 *  élections : 1er passage du 08/12, une vidéo sur Charles Milliard), puis la langue, puis les mots de la légende. */
const FRANCOPHONES = new Set(["FR", "BE", "CH", "LU", "MC", "RE", "GP", "MQ", "GF", "YT", "NC", "PF", "PM", "WF", "BL", "MF"]);
const MOTS_FR = /\b(le|la|les|des|une|est|pas|que|qui|pour|dans|sur|avec|il|elle|on|nous|vous|du|au|aux|ce|cette|son|sa|ses|c'est|qu'il|politique|député|gouvernement|président)\b/giu;
export function enFrancais(v: VideoTrouvee): boolean {
  if (v.region && !FRANCOPHONES.has(v.region.toUpperCase())) return false;
  if (v.langue && /^fr/i.test(v.langue)) return true;
  const t = v.legende.replace(/#[\p{L}\p{N}_]+/gu, " ");
  if (t.trim().length < 25) return true;   // légende trop courte pour juger : la requête était en français
  return (t.match(MOTS_FR) ?? []).length >= 2;
}
