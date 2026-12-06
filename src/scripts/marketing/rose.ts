import "dotenv/config";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { supabase } from "../../config/supabase.js";
import { demander, passage, tacheFinie } from "../../lib/qg.js";

/**
 * Rose, directrice artistique (Claude, compte 2, orchestrateur du VPS — 06/12/2026).
 * Elle monte chaque carrousel sur mesure (HTML/CSS rendu en JPEG, charte LPCS v2) à partir des textes d'Edgar, puis :
 *
 *   npx tsx src/scripts/marketing/rose.ts --deposer <dossier>
 *
 * <dossier>/meta.json : { titre, legende, sources: string[], slides: ["01.jpg", …], story?: "story.jpg",
 *                         type?: "loi" | "candidat" | "biographie" | "chiffres" | …, slug?, test?: bool, tache?: id, version?: n }
 * Le post part en validation sur WhatsApp (galerie complète) dans le circuit habituel de Noémie : ✅ = publié au prochain
 * créneau libre (13 h ou 18 h, 2 posts par jour au plus) ; ✏️ + consigne = Rose le refait (tâche « claude:rose ») ; ❌ = abandonné.
 */
const NOEMIE = "tache:back:publications-reseaux.yml";
const ROSE = "claude:rose";
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
const jourIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

async function deposer(dossier: string) {
  const meta = JSON.parse(readFileSync(join(dossier, "meta.json"), "utf8"));
  const slides: string[] = meta.slides ?? [];
  if (!meta.titre || !meta.legende || slides.length < 2) throw new Error("meta.json : titre, legende et au moins 2 slides sont obligatoires");
  if (slides.length > 10) throw new Error("Instagram accepte 10 slides au plus");
  for (const f of [...slides, ...(meta.story ? [meta.story] : [])]) if (!existsSync(join(dossier, f))) throw new Error(`fichier introuvable : ${f}`);
  const id = Date.now().toString(36);
  const base = `ig/${jourIso()}/rose-${id}`;
  const envoyer = async (f: string, nom: string) => {
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(join(dossier, f)), { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`Stockage (${nom}) : ${error.message}`);
    return pub(`${base}/${nom}`);
  };
  const images: string[] = [];
  for (const [i, f] of slides.entries()) images.push(await envoyer(f, `${String(i + 1).padStart(2, "0")}.jpg`));
  const story = meta.story ? await envoyer(meta.story, "story.jpg") : null;
  const essai = !!meta.test;
  const version = Number(meta.version ?? 1);
  const ref = `rose-${id}`;
  if (!essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { gabarit: "rose-sur-mesure", type: meta.type ?? "post", slug: meta.slug ?? null, accroche: meta.titre, slides: images.length, prepare_le: new Date().toISOString(), par: "claude-opus-5.5", version } });
  const sources: string[] = meta.sources ?? [];
  const d = await demander({
    agent: NOEMIE, equipe: "marketing", action: "publier_instagram", cle: `ig-rose-${id}`,
    titre: `Post de Rose : ${essai ? "🧪 TEST — " : ""}${meta.titre}${version > 1 ? ` (v${version})` : ""}`,
    resume: `${essai ? "TEST : RIEN n'est publié · " : ""}Carrousel sur mesure (${images.length} slides${story ? " + story" : ""}), textes d'Edgar relus · publication au prochain créneau libre (13 h ou 18 h)`,
    apercu: {
      format: "rose", image: images[0], images, story, legende: meta.legende,
      // Le publieur attend que l'heure soit passée, puis place le post au prochain créneau libre (sujet.file).
      heure: new Date(Date.now() + 15 * 60e3).toISOString(), ref, version, etape: "post", dossier, parametres: { tache: meta.tache ?? null },
      sujet: { type: meta.type ?? "rose", nom: meta.titre, slug: meta.slug ?? null, file: true, essai },
      creneau: { heure: "13:00 ou 18:00", format: "carrousel", contenu: "Post sur mesure de Rose" },
      texte: `LÉGENDE\n${meta.legende}\n\nSOURCES\n${sources.map((s, i) => `${i + 1}. ${s}`).join("\n") || "(aucune)"}`,
      effet: essai
        ? "✅ = Instagram contrôle les images, RIEN n'est publié (test)\n✏️ puis une consigne = Rose le refait\n❌ = post abandonné"
        : "✅ = publié au prochain créneau libre (13 h ou 18 h, 2 posts par jour au plus)\n✏️ puis une consigne = Rose le refait\n❌ = post abandonné, rien n'est publié",
    },
    risque: "faible", expire_dans_heures: 72,
  });
  if (meta.tache) {
    const { data: t } = await supabase.from("qg_taches").select("id, agent, consigne").eq("id", meta.tache).maybeSingle();
    if (t) await tacheFinie(t, true, `Post « ${meta.titre} » prêt (${images.length} slides) : il attend ta validation sur WhatsApp.`, "marketing", d?.id);
  }
  await passage(ROSE, "ok");
  console.log(JSON.stringify({ demande: d?.id ?? null, images: images.length }));
}

async function main() {
  const arg = process.argv.slice(2);
  if (arg[0] === "--deposer" && arg[1]) return deposer(arg[1]);
  console.log("Usage : --deposer <dossier contenant meta.json et les slides JPEG>");
}

main().then(() => process.exit(process.exitCode ?? 0)).catch(e => { console.error(String(e?.message ?? e)); process.exit(1); });
