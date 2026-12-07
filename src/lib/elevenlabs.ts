import { createHash } from "node:crypto";
import { supabase } from "../config/supabase.js";

/**
 * La voix des reels : ElevenLabs « Officielle » (nr2EGJNe96rzn9FRlTId, choisie par Hippolyte le 07/12/2026 pour
 * tous les reels et TikTok ; avant : « Choisie » i21CEl4V2LyRfaESBSjO), modèle eleven_v3, français, stabilité 0,5 — les réglages des reels faits à la main
 * (motion-lpcs/scripts/reel_voix2.py). UNE prise par passage : Hippolyte ne veut pas payer plusieurs prises.
 *
 * L'endpoint « with-timestamps » donne l'heure de chaque caractère : les sous-titres mot à mot viennent de là,
 * sans Whisper. Cache dans le stockage (publications/oscar/voix/<empreinte>) : une phrase déjà dite (la fin
 * de chaque reel, toujours la même) ne recoûte aucun crédit.
 */
export const VOIX_CHOISIE = "nr2EGJNe96rzn9FRlTId";
const MODELE = "eleven_v3";
const B = supabase.storage.from("publications");

export type MotVoix = { mot: string; debut: number; fin: number };
export type Prise = { mp3: Buffer; mots: MotVoix[]; duree: number; caracteres: number; cache: boolean };

/** Les mots et leurs temps, à partir de l'alignement caractère par caractère d'ElevenLabs. */
function motsDe(a: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }): MotVoix[] {
  const mots: MotVoix[] = [];
  let mot = "", debut = 0, fin = 0;
  a.characters.forEach((c, i) => {
    if (/\s/.test(c)) { if (mot) mots.push({ mot, debut, fin }); mot = ""; return; }
    if (!mot) debut = a.character_start_times_seconds[i];
    mot += c;
    fin = a.character_end_times_seconds[i];
  });
  if (mot) mots.push({ mot, debut, fin });
  // Les balises d'intonation d'eleven_v3 (« [calme] ») ne sont pas dites : pas de sous-titre.
  return mots.filter(m => !/^\[.*\]$/.test(m.mot));
}

export async function dire(texte: string, voix = VOIX_CHOISIE, stabilite = 0.5): Promise<Prise> {
  const cle = process.env.ELEVENLABS_API_KEY;
  const empreinte = createHash("sha1").update(`${voix}|${MODELE}|${stabilite}|${texte}`).digest("hex").slice(0, 20);
  const chemin = `oscar/voix/${empreinte}`;
  const [audio, meta] = await Promise.all([B.download(`${chemin}.mp3`), B.download(`${chemin}.json`)]);
  if (audio.data && meta.data) {
    const m = JSON.parse(await meta.data.text());
    return { mp3: Buffer.from(await audio.data.arrayBuffer()), mots: m.mots, duree: m.duree, caracteres: 0, cache: true };
  }
  if (!cle) throw new Error("ELEVENLABS_API_KEY manquante (secret GitHub du dépôt backend)");
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voix}/with-timestamps?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": cle, "Content-Type": "application/json" },
    body: JSON.stringify({ text: texte, model_id: MODELE, language_code: "fr", voice_settings: { stability: stabilite } }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status} : ${(await r.text()).slice(0, 300)}`);
  const d: any = await r.json();
  const mp3 = Buffer.from(d.audio_base64, "base64");
  const al = d.alignment ?? d.normalized_alignment;
  const mots = al ? motsDe(al) : [];
  const duree = (mots[mots.length - 1]?.fin ?? 0) + 0.15;
  await B.upload(`${chemin}.mp3`, mp3, { contentType: "audio/mpeg", upsert: true });
  await B.upload(`${chemin}.json`, JSON.stringify({ texte, mots, duree }), { contentType: "application/json", upsert: true });
  return { mp3, mots, duree, caracteres: texte.length, cache: false };
}
