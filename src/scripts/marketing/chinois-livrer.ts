import "dotenv/config";
import { readFileSync, statSync, existsSync } from "node:fs";
import { supabase } from "../../config/supabase.js";
import { informer, passage } from "../../lib/qg.js";

/**
 * « Chinois chaque jour » (14/12/2026, demande d'Hippolyte : « chaque jour Claude Opus 5.5 fait un motion design comme
 * le premier ; je veux en poster un par jour à 18 h, le recevoir sur WhatsApp le matin vers 9 h »).
 * Appelé par Desktop/motion-lpcs/chinois-lancer.ps1 (tâche Windows du matin), APRÈS 9 h :
 *   --livrer <aujourdhui.json>   { jour, titre, video, whatsapp, legende } → Storage + WhatsApp (vidéo + légende à copier)
 *   --echec "<cause>"            prévient qu'il n'y aura pas de vidéo aujourd'hui (et pourquoi)
 *   --etape <NN> <etape>         fil de vie (table contenus, 15/12) : ex. « script » quand le rédacteur commence
 *   --pret <aujourdhui.json>     fil de vie : vidéo montée et contrôlée (étape « pret »)
 * Hippolyte poste à la main sur TikTok à 18 h. Rien de publié automatiquement.
 */
const AGENT = "tache:pc:chinois-reel";
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
const jour = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** Fil de vie du contenu (table contenus, compte « chinois »). Ne bloque jamais la livraison. */
// Studio DAEDALUS (16/12) : une version corrigée à la demande d'Hippolyte → RETOUCHE=<n°>, RETOUCHE_DEMANDE=<sa demande>.
const RN = process.env.RETOUCHE ? Number(process.env.RETOUCHE) : 0;
const SUF = RN ? `-v${RN}` : "";
const DEMANDE = (process.env.RETOUCHE_DEMANDE ?? "").slice(0, 300);
async function fil(numero: number | null, etape: string, extra: Record<string, unknown> = {}) {
  const source = numero ? `chinois:jour-${String(numero).padStart(2, "0")}` : `chinois:echec-${jour()}`;
  const ligne: Record<string, unknown> = { compte: "chinois", source, numero, jour: jour(), plateformes: ["tiktok"], etape, ...extra };
  if (RN) delete ligne.etape;   // une version corrigée ne fait pas reculer l'étape (déjà publiée, etc.)
  const { error } = await supabase.from("contenus").upsert(ligne, { onConflict: "source" });
  if (error) console.error(`[Chinois] contenus : ${error.message}`);
}
const details = (a: any) => ({
  titre: a.titre || null, format: a.format || null, duree_s: a.duree ? Number(a.duree) : null,
  sujet: Array.isArray(a.mots) ? a.mots : null,
  legende: a.legende && existsSync(a.legende) ? readFileSync(a.legende, "utf8").replace(/^\uFEFF/, "").trim() : null,
  controle: { ok: true, remarques: a.remarques || null, scenes: a.scenes || null, moteur: a.moteur || null },
});

async function livrer(fichier: string) {
  const a = JSON.parse(readFileSync(fichier, "utf8").replace(/^﻿/, ""));
  for (const k of ["jour", "video", "whatsapp", "legende"]) if (!a[k]) throw new Error(`aujourdhui.json : « ${k} » manque`);
  for (const f of [a.video, a.whatsapp]) if (!existsSync(f)) throw new Error(`fichier absent : ${f}`);
  if (statSync(a.whatsapp).size > 15.8e6) throw new Error(`la version WhatsApp fait ${(statSync(a.whatsapp).size / 1e6).toFixed(1)} Mo (16 Mo au plus)`);
  const legende = readFileSync(a.legende, "utf8").replace(/^﻿/, "").trim();
  const J = RN && a.date ? String(a.date) : jour();   // une correction garde la date de la vidéo d'origine
  const base = `chinois/${J}`;
  const nn = String(a.jour).padStart(2, "0");
  for (const [f, nom] of [[a.video, `jour-${nn}${SUF}.mp4`], [a.whatsapp, `jour-${nn}${SUF}-whatsapp.mp4`]] as const) {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: "video/mp4", upsert: true });
    if (error) throw new Error(`Storage : ${error.message}`);
  }
  const texte = [
    RN ? `🛠️ Chinois · Jour ${nn} corrigé (version ${RN})${a.titre ? ` : ${a.titre}` : ""}` : `🐼 Chinois chaque jour · Jour ${nn}${a.titre ? ` : ${a.titre}` : ""}`,
    ...(RN ? [`Ta demande (studio DAEDALUS) : « ${DEMANDE} ». Si ça te va, poste celle-ci.`] : []),
    `À poster sur TikTok à 18 h. La vidéo est juste au-dessus. Version pleine qualité : ${pub(`${base}/jour-${nn}${SUF}.mp4`)}`,
    "",
    "💬 Ton avis ? Réponds « avis » + ce que tu en penses (ex. « avis trop lent, super le quiz ») : il sera rattaché aux scènes pour les prochaines vidéos.",
    // Critique avant rendu (16/12) : ce qu'elle voyait encore de bloquant après la correction des scènes.
    ...(Array.isArray(a.critique) && a.critique.length ? ["", `⚠️ À regarder avant de poster (critique de mise en page) : ${a.critique.slice(0, 3).join(" · ")}`] : []),
    "",
    "Légende à copier :",
    legende,
  ].join("\n");
  await informer({
    agent: "chinois", equipe: "marketing", societe: "daedalus", cle: `chinois-jour-${J}${SUF}`,
    images: [{ url: pub(`${base}/jour-${nn}${SUF}-whatsapp.mp4`), legende: `Jour ${nn}${a.titre ? ` · ${a.titre}` : ""}` }],
    texte,
  });
  // Pour l'avis d'Hippolyte (16/12) : la vidéo du jour et ses scènes types, lues par la fonction qg.
  if (Array.isArray(a.scenes)) {
    const valeur = { projet: "chinois", video: J, titre: `Jour ${nn}${a.titre ? ` · ${a.titre}` : ""}`, scenes: a.scenes, le: new Date().toISOString() };
    for (const cle of ["derniere_video", "derniere_video_chinois"]) await supabase.from("qg_etat").upsert({ cle, valeur, maj_le: valeur.le });
  }
  // La légende seule, dans son propre message : appui long → Copier.
  await informer({ agent: "chinois", equipe: "marketing", societe: "daedalus", cle: `chinois-legende-${J}${SUF}`, texte: legende });
  await fil(Number(a.jour), "envoye", { jour: J, ...details(a), fichiers: { video: pub(`${base}/jour-${nn}${SUF}.mp4`), whatsapp: pub(`${base}/jour-${nn}${SUF}-whatsapp.mp4`), serveur: a.video, dossier: a.episode ?? null, version: RN || 1 } });
  await passage(AGENT, "ok", `Jour ${nn} livré sur WhatsApp.`);
  console.log(`Jour ${nn} livré.`);
}

async function echec(cause: string) {
  await informer({
    agent: "chinois", equipe: "marketing", societe: "daedalus", cle: `chinois-echec-${jour()}`,
    texte: `🐼 Chinois chaque jour : pas de vidéo prête ce matin.\nCause : ${cause.slice(0, 600)}\nJe réessaie demain ; dis-moi si tu veux que je la relance aujourd'hui.`,
  });
  await fil(null, "echec", { echec: cause.slice(0, 600) });
  await passage(AGENT, "panne", cause.slice(0, 300));
}

const i = process.argv.indexOf("--livrer"), e = process.argv.indexOf("--echec");
const t = process.argv.indexOf("--etape"), p = process.argv.indexOf("--pret");
if (t > 0) fil(Number(process.argv[t + 1]), process.argv[t + 2]).then(() => process.exit(0));
else if (p > 0) { const a = JSON.parse(readFileSync(process.argv[p + 1], "utf8").replace(/^\uFEFF/, "")); fil(Number(a.jour), "pret", details(a)).then(() => process.exit(0)); }
else (i > 0 ? livrer(process.argv[i + 1]) : e > 0 ? echec(process.argv[e + 1] || "inconnue") : Promise.reject(new Error("--livrer <json> | --echec <cause>")))
  .catch(async err => { console.error(`[Chinois] ${(err as Error).message}`); if (i > 0) await echec(`livraison impossible : ${(err as Error).message}`).catch(() => {}); process.exit(1); });
