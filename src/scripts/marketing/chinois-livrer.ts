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
 * Hippolyte poste à la main sur TikTok à 18 h. Rien de publié automatiquement.
 */
const AGENT = "tache:pc:chinois-reel";
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
const jour = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

async function livrer(fichier: string) {
  const a = JSON.parse(readFileSync(fichier, "utf8").replace(/^﻿/, ""));
  for (const k of ["jour", "video", "whatsapp", "legende"]) if (!a[k]) throw new Error(`aujourdhui.json : « ${k} » manque`);
  for (const f of [a.video, a.whatsapp]) if (!existsSync(f)) throw new Error(`fichier absent : ${f}`);
  if (statSync(a.whatsapp).size > 15.8e6) throw new Error(`la version WhatsApp fait ${(statSync(a.whatsapp).size / 1e6).toFixed(1)} Mo (16 Mo au plus)`);
  const legende = readFileSync(a.legende, "utf8").replace(/^﻿/, "").trim();
  const base = `chinois/${jour()}`;
  const nn = String(a.jour).padStart(2, "0");
  for (const [f, nom] of [[a.video, `jour-${nn}.mp4`], [a.whatsapp, `jour-${nn}-whatsapp.mp4`]] as const) {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: "video/mp4", upsert: true });
    if (error) throw new Error(`Storage : ${error.message}`);
  }
  const texte = [
    `🐼 Chinois chaque jour · Jour ${nn}${a.titre ? ` : ${a.titre}` : ""}`,
    `À poster sur TikTok à 18 h. La vidéo est juste au-dessus. Version pleine qualité : ${pub(`${base}/jour-${nn}.mp4`)}`,
    "",
    "Légende à copier :",
    legende,
  ].join("\n");
  await informer({
    agent: "chinois", equipe: "marketing", societe: "daedalus", cle: `chinois-jour-${jour()}`,
    images: [{ url: pub(`${base}/jour-${nn}-whatsapp.mp4`), legende: `Jour ${nn}${a.titre ? ` · ${a.titre}` : ""}` }],
    texte,
  });
  // La légende seule, dans son propre message : appui long → Copier.
  await informer({ agent: "chinois", equipe: "marketing", societe: "daedalus", cle: `chinois-legende-${jour()}`, texte: legende });
  await passage(AGENT, "ok", `Jour ${nn} livré sur WhatsApp.`);
  console.log(`Jour ${nn} livré.`);
}

async function echec(cause: string) {
  await informer({
    agent: "chinois", equipe: "marketing", societe: "daedalus", cle: `chinois-echec-${jour()}`,
    texte: `🐼 Chinois chaque jour : pas de vidéo prête ce matin.\nCause : ${cause.slice(0, 600)}\nJe réessaie demain ; dis-moi si tu veux que je la relance aujourd'hui.`,
  });
  await passage(AGENT, "panne", cause.slice(0, 300));
}

const i = process.argv.indexOf("--livrer"), e = process.argv.indexOf("--echec");
(i > 0 ? livrer(process.argv[i + 1]) : e > 0 ? echec(process.argv[e + 1] || "inconnue") : Promise.reject(new Error("--livrer <json> | --echec <cause>")))
  .catch(async err => { console.error(`[Chinois] ${(err as Error).message}`); if (i > 0) await echec(`livraison impossible : ${(err as Error).message}`).catch(() => {}); process.exit(1); });
