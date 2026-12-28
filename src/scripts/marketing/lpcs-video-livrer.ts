import "dotenv/config";
import { readFileSync, statSync, existsSync } from "node:fs";
import { supabase } from "../../config/supabase.js";
import { informer, passage } from "../../lib/qg.js";

/**
 * Vidéos LPCS « Et s'il était élu ? » (16/12/2026, « Branche la chaîne sur le serveur »).
 * Appelé par ~/lpcs/lpcs-studio/lpcs-lancer.sh sur le serveur, après 9 h :
 *   --livrer <aujourdhui.json>   { date, titre, nom, slug, video, whatsapp, legende, duree } → Storage + WhatsApp
 *   --echec "<cause>"            prévient qu'il n'y aura pas de vidéo aujourd'hui (et pourquoi)
 * Depuis le 28/12 : montage unique « Teddy Riner / 40 % » (~/lpcs/videos-choc) ; secours : Sonnet (~/lpcs/videos-sonnet), style selon le sujet ; aucun chiffre absent
 * des faits officiels (contrôle sans IA). Secours : ancienne chaîne Remotion. Hippolyte valide et poste à la main. Rien n'est publié automatiquement.
 */
const AGENT = "serveur:lpcs-video-livraison";
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
const jour = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
// Studio DAEDALUS (16/12) : une version corrigée à la demande d'Hippolyte → RETOUCHE=<n°>, RETOUCHE_DEMANDE=<sa demande>.
const RN = process.env.RETOUCHE ? Number(process.env.RETOUCHE) : 0;
const SUF = RN ? `-v${RN}` : "";
const DEMANDE = (process.env.RETOUCHE_DEMANDE ?? "").slice(0, 300);

/** Fil de vie du contenu (table contenus, compte « lpcs »). Ne bloque jamais la livraison. */
async function fil(source: string, etape: string, extra: Record<string, unknown> = {}) {
  const ligne: Record<string, unknown> = { compte: "lpcs", source, jour: jour(), plateformes: ["tiktok", "instagram"], etape, ...extra };
  if (RN) delete ligne.etape;   // une version corrigée ne fait pas reculer l'étape (déjà publiée, etc.)
  const { error } = await supabase.from("contenus").upsert(ligne, { onConflict: "source" });
  if (error) console.error(`[LPCS vidéo] contenus : ${error.message}`);
}

/** Pour l'avis d'Hippolyte (16/12, « avis … » sur WhatsApp) : la vidéo du jour et ses scènes types, lues par la fonction qg. */
async function derniereVideo(v: { projet: string; video: string; titre: string; scenes: string[] }) {
  const valeur = { ...v, le: new Date().toISOString() };
  for (const cle of ["derniere_video", `derniere_video_${v.projet}`]) await supabase.from("qg_etat").upsert({ cle, valeur, maj_le: valeur.le });
}

async function livrer(fichier: string) {
  const a = JSON.parse(readFileSync(fichier, "utf8").replace(/^﻿/, ""));
  for (const k of ["date", "video", "whatsapp", "legende", "slug"]) if (!a[k]) throw new Error(`aujourdhui.json : « ${k} » manque`);
  for (const f of [a.video, a.whatsapp]) if (!existsSync(f)) throw new Error(`fichier absent : ${f}`);
  if (statSync(a.whatsapp).size > 15.8e6) throw new Error(`la version WhatsApp fait ${(statSync(a.whatsapp).size / 1e6).toFixed(1)} Mo (16 Mo au plus)`);
  const legende = readFileSync(a.legende, "utf8").replace(/^﻿/, "").trim();
  const base = `lpcs-videos/${a.date}`;
  for (const [f, nom] of [[a.video, `${a.slug}${SUF}.mp4`], [a.whatsapp, `${a.slug}${SUF}-whatsapp.mp4`]] as const) {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: "video/mp4", upsert: true });
    if (error) throw new Error(`Storage : ${error.message}`);
  }
  // 25/12 : une description par réseau et une miniature, préparées par ~/lpcs/videos-sonnet/publication.py (absentes si elle a échoué).
  const lireSi = (f?: string) => (f && existsSync(f) ? readFileSync(f, "utf8").trim() : "");
  const insta = lireSi(a.description_instagram) || legende, tiktok = lireSi(a.description_tiktok);
  let miniature = "";
  if (a.miniature && existsSync(a.miniature)) {
    const { error } = await B.upload(`${base}/${a.slug}${SUF}-miniature.jpg`, readFileSync(a.miniature), { contentType: "image/jpeg", upsert: true });
    if (error) console.error(`[LPCS vidéo] miniature : ${error.message}`); else miniature = pub(`${base}/${a.slug}${SUF}-miniature.jpg`);
  }
  const texte = [
    RN ? `🛠️ Vidéo LPCS corrigée (version ${RN}) : ${a.titre || a.nom}${a.duree ? ` (${Math.round(Number(a.duree))} s)` : ""}`
       : `🎬 Vidéo LPCS du jour : ${a.titre || a.nom}${a.duree ? ` (${Math.round(Number(a.duree))} s)` : ""}`,
    RN ? `Ta demande (studio DAEDALUS) : « ${DEMANDE} ». Chiffres revérifiés sur les sources officielles. Si ça te va, poste celle-ci.`
       : `${a.auteur ? `Faite par ${a.auteur}, style « ${a.style} ».` : "Faite par l'ancienne chaîne (la nouvelle a échoué cette nuit)."} Chiffres contrôlés sur les sources officielles. À valider, puis à poster à la main (TikTok + Instagram).`,
    // 28/12 : montage « Teddy Riner / 40 % » pour toutes les vidéos (~/lpcs/videos-choc/quotidienne.py).
    ...(a.prudence ? [`⚠️ À savoir avant de poster : ${String(a.prudence).slice(0, 500)}`] : []),
    ...(Array.isArray(a.paroles) && a.paroles.length ? [`🎤 Vraies paroles :\n${a.paroles.slice(0, 4).map((p: string) => `• ${p}`).join("\n")}`] : a.note ? [`🎤 Pas de vraie parole cette fois : ${a.note}.`] : []),
    ...(a.voix_secours ? ["⚠️ Voix gratuite de secours : ElevenLabs a refusé (crédits du mois épuisés ?)."] : []),
    "💬 Ton avis ? Réponds « avis » + ce que tu en penses (ex. « avis trop lent au début, super la carte ») : il sera rattaché aux scènes pour les prochaines vidéos.",
    // Critique avant rendu (16/12) : ce qu'elle voyait encore de bloquant après la correction des scènes.
    ...(Array.isArray(a.critique) && a.critique.length ? [`⚠️ À regarder avant de poster (critique de mise en page) : ${a.critique.slice(0, 3).join(" · ")}`] : []),
    `Version pleine qualité : ${pub(`${base}/${a.slug}${SUF}.mp4`)}`,
    "",
    tiktok ? "⬇️ Juste après : la miniature, la description Instagram et la description TikTok, chacune dans son message." : "⬇️ Juste après : la légende (les descriptions par réseau n'ont pas pu être préparées cette fois).",
  ].join("\n");
  await informer({
    agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-${a.date}${SUF}`,
    images: [{ url: pub(`${base}/${a.slug}${SUF}-whatsapp.mp4`), legende: a.titre || a.nom }],
    texte,
  });
  if (miniature) await informer({
    agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-miniature-${a.date}${SUF}`,
    images: [{ url: miniature, legende: "Miniature" }], texte: `🖼️ Miniature à choisir comme couverture (Instagram et TikTok).\nPleine qualité : ${miniature}`,
  });
  // Chaque description seule, dans son propre message : appui long → Copier.
  if (tiktok) await informer({ agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-titre-instagram-${a.date}${SUF}`, texte: "📸 Description Instagram, à copier :" });
  await informer({ agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-legende-${a.date}${SUF}`, texte: insta });
  if (tiktok) {
    await informer({ agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-titre-tiktok-${a.date}${SUF}`, texte: "🎵 Description TikTok, à copier :" });
    await informer({ agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-tiktok-${a.date}${SUF}`, texte: tiktok });
  }
  await fil(`lpcs-video:${a.date}`, "envoye", {
    jour: a.date, titre: a.titre || null, format: a.format || "et-s-il-etait-elu", duree_s: a.duree ? Number(a.duree) : null, sujet: [a.slug], legende: insta,
    fichiers: { video: pub(`${base}/${a.slug}${SUF}.mp4`), whatsapp: pub(`${base}/${a.slug}${SUF}-whatsapp.mp4`), serveur: a.video, dossier: a.dossier ?? null, version: RN || 1, miniature: miniature || null, legende_tiktok: tiktok || null },
  });
  if (Array.isArray(a.scenes)) await derniereVideo({ projet: "lpcs", video: a.date, titre: a.titre || a.nom, scenes: a.scenes });
  await passage(AGENT, "ok", `${a.nom} livré sur WhatsApp.`);
  console.log(`${a.nom} livré.`);
}

async function echec(cause: string) {
  await informer({
    agent: "lpcs-video", equipe: "marketing", societe: "lpcs", cle: `lpcs-video-echec-${jour()}`,
    texte: `🎬 Vidéo LPCS : pas de vidéo prête ce matin.\nCause : ${cause.slice(0, 600)}\nJe réessaie demain ; dis-moi si tu veux que je la relance aujourd'hui.`,
  });
  await fil(`lpcs-video:echec-${jour()}`, "echec", { echec: cause.slice(0, 600) });
  await passage(AGENT, "panne", cause.slice(0, 300));
}

const i = process.argv.indexOf("--livrer"), e = process.argv.indexOf("--echec");
(i > 0 ? livrer(process.argv[i + 1]) : e > 0 ? echec(process.argv[e + 1] || "inconnue") : Promise.reject(new Error("--livrer <json> | --echec <cause>")))
  .then(() => process.exit(0))
  .catch(async err => { console.error(`[LPCS vidéo] ${(err as Error).message}`); if (i > 0) await echec(`livraison impossible : ${(err as Error).message}`).catch(() => {}); process.exit(1); });
