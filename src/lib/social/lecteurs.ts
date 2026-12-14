import { igGet, instagram } from "../instagram.js";
import { appelerTreg } from "../treg.js";
import type { Poste } from "../budget-claude.js";

/**
 * Lecteurs de comptes pour la veille d'Iris (Iris 2.0, 02/12/2026) : UN appel par compte rend son
 * audience et ses publications récentes avec leurs chiffres, dans un format commun.
 *
 *   Instagram : API officielle Business Discovery (jeton système de jetons_reseaux) — GRATUIT,
 *               25 dernières publications, vues des reels ; pas de partages ni d'enregistrements.
 *   TikTok    : Treg `crawl4ai.tiktok.user.videos` — 0,0005 $ l'appel (gratuit s'il ne rend rien),
 *               30 vidéos avec vues, likes, commentaires, partages, enregistrements, durée.
 *   LinkedIn  : Treg `tikhub.x.linkedin-web-v2-get-company-posts` — 0,001 $ l'appel, 10 posts avec
 *               réactions, commentaires, partages (ScrapeCreators, plus cher, ne donne aucun chiffre).
 *
 * Budget : poste « veille » (1 $ par mois au plus, décision d'Hippolyte du 02/12).
 */
export type Plateforme = "instagram" | "tiktok" | "linkedin";
export type PublicationLue = {
  post_id: string; url: string | null; publie_le: string | null; format: string; legende: string;
  hashtags: string[]; duree_s: number | null; miniature: string | null;
  vues: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null;
};
export type CompteLu = { ok: true; nom: string | null; abonnes: number | null; nb_posts: number | null; publications: PublicationLue[]; source: string; usd: number }
  | { ok: false; raison: string; source: string; usd: number };

const nb = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
export const hashtagsDe = (t: string) => [...new Set([...(t || "").matchAll(/#([\p{L}\p{N}_]+)/gu)].map(m => m[1].toLowerCase()))];

async function lireInstagram(pseudo: string): Promise<CompteLu> {
  const source = "instagram_officiel";
  try {
    const ig = await instagram();
    if (!ig) return { ok: false, raison: "pas de jeton Instagram", source, usd: 0 };
    const champs = "id,permalink,caption,timestamp,media_type,media_product_type,like_count,comments_count,view_count,thumbnail_url,media_url";
    const r: any = await igGet(ig.compte, { fields: `business_discovery.username(${pseudo}){name,followers_count,media_count,media.limit(25){${champs}}}` });
    const b = r?.business_discovery;
    if (!b) return { ok: false, raison: "compte illisible", source, usd: 0 };
    const publications: PublicationLue[] = (b.media?.data ?? []).map((m: any) => ({
      post_id: String(m.id), url: m.permalink ?? null, publie_le: m.timestamp ? new Date(m.timestamp).toISOString() : null,
      format: m.media_product_type === "REELS" ? "reel" : m.media_type === "CAROUSEL_ALBUM" ? "carrousel" : m.media_type === "VIDEO" ? "video" : "image",
      legende: String(m.caption ?? ""), hashtags: hashtagsDe(m.caption ?? ""), duree_s: null,
      miniature: m.thumbnail_url ?? (m.media_type === "VIDEO" ? null : m.media_url ?? null),
      vues: nb(m.view_count), likes: nb(m.like_count), commentaires: nb(m.comments_count), partages: null, enregistrements: null,
    }));
    return { ok: true, nom: b.name ?? null, abonnes: nb(b.followers_count), nb_posts: nb(b.media_count), publications, source, usd: 0 };
  } catch (e) {
    // « Invalid user id » : compte inexistant, privé ou personnel (seuls les comptes pro sont lisibles).
    return { ok: false, raison: String((e as Error).message).replace(/^Instagram \S+ /, "").slice(0, 200), source, usd: 0 };
  }
}

async function lireTikTok(pseudo: string, poste: Poste = "veille"): Promise<CompteLu> {
  const source = "tiktok_crawl4ai";
  const r = await appelerTreg("crawl4ai.tiktok.user.videos", { account: pseudo, limit: 30 }, { maxUsd: 0.002, poste });
  if (r.ok === false) return { ok: false, raison: r.raison, source, usd: r.usd };
  const rows: any[] = r.sortie?.rows ?? [];
  if (!rows.length) return { ok: false, raison: "aucune vidéo (compte introuvable ?)", source, usd: r.usd };
  const publications: PublicationLue[] = rows.map(v => ({
    post_id: String(v.post_id), url: v.url ?? null, publie_le: v.created_at ? new Date(v.created_at).toISOString() : null, format: "video",
    legende: String(v.description ?? ""), hashtags: (v.hashtags?.length ? v.hashtags : hashtagsDe(v.description ?? "")).map((h: string) => String(h).replace(/^#/, "").toLowerCase()),
    duree_s: nb(v.duration_s), miniature: v.cover ?? null,
    vues: nb(v.stats?.plays), likes: nb(v.stats?.likes), commentaires: nb(v.stats?.comments), partages: nb(v.stats?.shares), enregistrements: nb(v.stats?.saves),
  }));
  // Abonnés arrondis par TikTok dans cette réponse (« 2 000 000 ») : une indication, pas une mesure.
  return { ok: true, nom: rows[0]?.author?.name ?? null, abonnes: nb(rows[0]?.author?.followers), nb_posts: null, publications, source, usd: r.usd };
}

async function lireLinkedIn(pseudo: string): Promise<CompteLu> {
  const source = "linkedin_tikhub";
  const url = /^https?:/.test(pseudo) ? pseudo : `https://www.linkedin.com/company/${pseudo}/`;
  const r = await appelerTreg("tikhub.x.linkedin-web-v2-get-company-posts", { url, sort_by: "recent" }, { maxUsd: 0.003, poste: "veille" });
  if (r.ok === false) return { ok: false, raison: r.raison, source, usd: r.usd };
  const posts: any[] = r.sortie?.data?.data ?? r.sortie?.data ?? [];
  if (!Array.isArray(posts) || !posts.length) return { ok: false, raison: "aucun post (page introuvable ?)", source, usd: r.usd };
  const publications: PublicationLue[] = posts.map(p => {
    const c = p.content ?? {};
    const format = c.video ? "video" : c.document ? "document" : c.images?.length ? (c.images.length > 1 ? "carrousel" : "image") : c.article ? "lien" : "texte";
    const image = c.images?.[0]?.url ?? c.article?.image?.[0]?.url ?? null;
    return {
      post_id: String(p.id), url: p.url ?? null, publie_le: p.created_at ? new Date(p.created_at).toISOString() : null, format,
      legende: String(p.text ?? ""), hashtags: hashtagsDe(p.text ?? ""), duree_s: null, miniature: image,
      vues: null, likes: nb(p.activity?.num_likes), commentaires: nb(p.activity?.num_comments), partages: nb(p.activity?.num_shares), enregistrements: null,
    };
  });
  return { ok: true, nom: posts[0]?.author?.name ?? null, abonnes: null, nb_posts: null, publications, source, usd: r.usd };
}

/** `poste` : qui paie l'appel Treg (« veille » pour Iris, « analyste » pour l'analyste du 14/12). */
export function lireCompte(plateforme: Plateforme, pseudo: string, poste: Poste = "veille"): Promise<CompteLu> {
  return plateforme === "instagram" ? lireInstagram(pseudo) : plateforme === "tiktok" ? lireTikTok(pseudo, poste) : lireLinkedIn(pseudo);
}

export const urlCompte = (plateforme: Plateforme, pseudo: string) => ({
  instagram: `https://www.instagram.com/${pseudo}/`, tiktok: `https://www.tiktok.com/@${pseudo}`, linkedin: `https://www.linkedin.com/company/${pseudo}/`,
})[plateforme];
