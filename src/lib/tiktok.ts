import { supabase } from "../config/supabase.js";

/**
 * Publier sur TikTok (09/12/2026, demande d'Hippolyte : « brancher TikTok pour qu'on puisse poster automatiquement »).
 * API officielle « Content Posting » : https://developers.tiktok.com/doc/content-posting-api-get-started
 *
 * Le jeton vient de la fonction Edge `tiktok` (dépôt du site) : c'est elle qui garde les secrets de l'application et
 * rafraîchit le jeton (24 h). Deux façons de publier, choisies seules :
 *   - « direct » (droit video.publish) : la vidéo est publiée avec sa légende. TANT QUE l'application TikTok n'est pas
 *     auditée, TikTok refuse la publication sur un compte public (erreur unaudited_client_can_only_post_to_private_accounts)
 *     → on bascule tout seul en brouillon ;
 *   - « brouillon » (droit video.upload) : la vidéo arrive dans la boîte de réception TikTok du compte ; Hippolyte
 *     colle la légende (envoyée sur WhatsApp) et appuie sur Publier.
 * qg_etat « tiktok_publication » { mode: "auto" | "brouillon" | "off" } permet de forcer (défaut : auto).
 * Envoi du fichier (FILE_UPLOAD) : pas besoin de vérifier un domaine, la vidéo est lue puis envoyée par morceaux.
 */

const API = "https://open.tiktokapis.com/v2";
const MO = 1024 * 1024;

export type ResultatTikTok = { mode: "direct" | "brouillon"; publish_id: string; statut: string; lien: string | null; prive?: boolean; note?: string };

/** Le jeton (rafraîchi au besoin) ou null si TikTok n'est pas connecté. */
export async function jetonTikTok(): Promise<{ jeton: string; scopes: string; compte: string | null; open_id: string | null } | null> {
  const r = await fetch(`${process.env.SUPABASE_URL}/functions/v1/tiktok?action=jeton`, {
    method: "POST", headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  const j: any = await r.json().catch(() => ({}));
  if (r.status === 404) return null;
  if (!r.ok || !j.jeton) throw new Error(`TikTok : ${j.erreur ?? `HTTP ${r.status}`}`);
  return j;
}

async function appel(chemin: string, jeton: string, corps: unknown): Promise<any> {
  const r = await fetch(`${API}${chemin}`, {
    method: "POST", headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(corps),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || (j.error?.code && j.error.code !== "ok")) {
    const e = new Error(`TikTok ${chemin} : ${j.error?.code ?? r.status} ${j.error?.message ?? ""}`.trim());
    (e as any).code = j.error?.code;
    throw e;
  }
  return j.data ?? {};
}

/** Ce que le compte permet (pseudo, confidentialités possibles, durée max) : obligatoire avant une publication directe. */
export async function createurTikTok(jeton: string) {
  return appel("/post/publish/creator_info/query/", jeton, {}) as Promise<{
    creator_username?: string; creator_nickname?: string; privacy_level_options?: string[]; max_video_post_duration_sec?: number;
    comment_disabled?: boolean; duet_disabled?: boolean; stitch_disabled?: boolean;
  }>;
}

/** Morceaux pour FILE_UPLOAD : un seul jusqu'à 64 Mo, sinon des morceaux de 10 Mo (le dernier prend le reste). */
function morceaux(taille: number) {
  if (taille <= 64 * MO) return { chunk_size: taille, total_chunk_count: 1 };
  const chunk = 10 * MO;
  return { chunk_size: chunk, total_chunk_count: Math.floor(taille / chunk) };
}

async function envoyerFichier(uploadUrl: string, video: Buffer, chunk: number, total: number) {
  for (let i = 0; i < total; i++) {
    const debut = i * chunk, fin = i === total - 1 ? video.length : debut + chunk;
    const r = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Length": String(fin - debut), "Content-Range": `bytes ${debut}-${fin - 1}/${video.length}` },
      body: new Uint8Array(video.subarray(debut, fin)),
    });
    if (!r.ok) throw new Error(`TikTok envoi du morceau ${i + 1}/${total} : HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
}

async function attendre(jeton: string, publishId: string, fini: string[]): Promise<any> {
  for (let i = 0; i < 40; i++) {
    const d = await appel("/post/publish/status/fetch/", jeton, { publish_id: publishId });
    if (d.status === "FAILED") throw new Error(`TikTok a refusé la vidéo : ${d.fail_reason ?? "raison inconnue"}`);
    if (fini.includes(d.status)) return d;
    await new Promise(r => setTimeout(r, 6000));
  }
  return { status: "EN_COURS" };
}

/**
 * Publie une vidéo (URL publique, MP4 H.264) avec sa légende. `essai` : vérifie seulement la connexion et les droits.
 */
export async function publierTikTok(videoUrl: string, legende: string, opts: { essai?: boolean; brouillon?: boolean } = {}): Promise<ResultatTikTok | { essai: true; compte: string | null; scopes: string; confidentialites: string[] } | null> {
  const { data: reglage } = await supabase.from("qg_etat").select("valeur").eq("cle", "tiktok_publication").maybeSingle();
  const mode = ((reglage?.valeur as any)?.mode ?? "auto") as "auto" | "brouillon" | "off";
  if (mode === "off") return null;
  const t = await jetonTikTok();
  if (!t) return null;
  const peutPublier = /video\.publish/.test(t.scopes), peutDeposer = /video\.upload/.test(t.scopes);
  const createur = peutPublier ? await createurTikTok(t.jeton) : null;
  if (opts.essai) return { essai: true, compte: createur?.creator_username ?? t.compte, scopes: t.scopes, confidentialites: createur?.privacy_level_options ?? [] };

  const r = await fetch(videoUrl);
  if (!r.ok) throw new Error(`vidéo illisible (${r.status}) : ${videoUrl}`);
  const video = Buffer.from(await r.arrayBuffer());
  const { chunk_size, total_chunk_count } = morceaux(video.length);
  const source_info = { source: "FILE_UPLOAD", video_size: video.length, chunk_size, total_chunk_count };
  // Légende : 2 200 signes au plus (TikTok compte en UTF-16).
  const titre = legende.length > 2200 ? legende.slice(0, 2199) : legende;

  if (mode === "auto" && !opts.brouillon && peutPublier && createur) {
    const options = createur.privacy_level_options ?? [];
    const confidentialite = options.includes("PUBLIC_TO_EVERYONE") ? "PUBLIC_TO_EVERYONE" : options[0] ?? "SELF_ONLY";
    try {
      const init = await appel("/post/publish/video/init/", t.jeton, {
        post_info: {
          title: titre, privacy_level: confidentialite, disable_comment: !!createur.comment_disabled, disable_duet: !!createur.duet_disabled,
          disable_stitch: !!createur.stitch_disabled, video_cover_timestamp_ms: 1000, brand_content_toggle: false, brand_organic_toggle: false, is_aigc: false,
        },
        source_info,
      });
      await envoyerFichier(init.upload_url, video, chunk_size, total_chunk_count);
      const fin = await attendre(t.jeton, init.publish_id, ["PUBLISH_COMPLETE"]);
      const id = fin.publicaly_available_post_id?.[0] ?? fin.publicly_available_post_id?.[0] ?? null;
      const pseudo = createur.creator_username ?? t.compte;
      return {
        mode: "direct", publish_id: init.publish_id, statut: fin.status, prive: confidentialite !== "PUBLIC_TO_EVERYONE",
        lien: id && pseudo ? `https://www.tiktok.com/@${pseudo}/video/${id}` : null,
        note: confidentialite !== "PUBLIC_TO_EVERYONE" ? `publiée en « ${confidentialite} » (seule option permise)` : undefined,
      };
    } catch (e) {
      // Application pas encore auditée par TikTok : publication publique refusée → brouillon.
      if (!peutDeposer || !/unaudited|private_account|scope_not_authorized|privacy_level/i.test(`${(e as any).code} ${(e as Error).message}`)) throw e;
    }
  }
  if (!peutDeposer) throw new Error(`TikTok : droit video.upload absent (droits : ${t.scopes})`);
  const init = await appel("/post/publish/inbox/video/init/", t.jeton, { source_info });
  await envoyerFichier(init.upload_url, video, chunk_size, total_chunk_count);
  const fin = await attendre(t.jeton, init.publish_id, ["SEND_TO_USER_INBOX", "PUBLISH_COMPLETE"]);
  return { mode: "brouillon", publish_id: init.publish_id, statut: fin.status, lien: null, note: "dans la boîte de réception TikTok : coller la légende et appuyer sur Publier" };
}
