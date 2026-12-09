import "dotenv/config";
import { informer } from "../../lib/qg.js";
import { publierTikTok } from "../../lib/tiktok.js";

/**
 * TikTok (09/12/2026) — l'outil de branchement :
 *   --etat               : connecté ? quel compte, quels droits, jusqu'à quand (rien n'est envoyé).
 *   --lien               : demande un lien de connexion (1 h) à la fonction Edge `tiktok` et l'envoie sur WhatsApp à
 *                          Hippolyte (il l'ouvre sur son téléphone, connecté au compte TikTok du site, et appuie sur Autoriser).
 *   --essai              : vérifie le jeton et les droits de publication (rien n'est publié).
 *   --publier <url mp4> --legende "…" : publie une vidéo à la main (test).
 * Les reels validés sur WhatsApp partent seuls (instagram-production.ts → lib/tiktok.ts).
 */
const VAL = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

async function fonction(action: string) {
  const r = await fetch(`${process.env.SUPABASE_URL}/functions/v1/tiktok?action=${action}`, {
    method: "POST", headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  return { ok: r.ok, j: await r.json().catch(() => ({})) as any };
}

async function main() {
  if (process.argv.includes("--etat")) { console.log(JSON.stringify((await fonction("etat")).j, null, 1)); return; }
  if (process.argv.includes("--lien")) {
    const { ok, j } = await fonction("lien");
    if (!ok) throw new Error(j.erreur ?? "lien impossible");
    await informer({ agent: "tiktok", texte: `🎵 Pour brancher TikTok : ouvre ce lien sur ton téléphone (connecté au compte TikTok du site), puis appuie sur « Autoriser ». Valable 1 h.\n${j.url}` });
    console.log("Lien envoyé sur WhatsApp.");
    return;
  }
  if (process.argv.includes("--essai")) { console.log(JSON.stringify(await publierTikTok("", "", { essai: true }), null, 1)); return; }
  const video = VAL("--publier");
  if (video) { console.log(JSON.stringify(await publierTikTok(video, VAL("--legende") ?? ""), null, 1)); return; }
  console.log("Usage : tiktok.ts --etat | --lien | --essai | --publier <url> --legende \"…\"");
}

main().then(() => process.exit(0)).catch(e => { console.log(`::error::${(e as Error).message}`); process.exit(1); });
