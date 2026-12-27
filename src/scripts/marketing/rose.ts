import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { supabase } from "../../config/supabase.js";
import type { ActuAtelier } from "../../lib/basile.js";
import { demander, passage, tacheFinie } from "../../lib/qg.js";
import { heureParis, quandParis } from "../../lib/agenda.js";
import { couleursAtelier, rendreActuAjuste, rendreActuAtelier } from "../../lib/visuels/atelier.js";
import { plancheCouleurs } from "../../lib/visuels/charte.js";
import { couleursPubliees, proposerCouleurs } from "../../lib/visuels/couleurs.js";
import { rendrePages } from "../../lib/visuels/rendu.js";

/**
 * Rose, directrice artistique (Claude, compte 2, orchestrateur du VPS — 06/12/2026).
 * Elle dessine dans L'ATELIER d'Hippolyte (assets/visuels/atelier/atelier-lpcs.html : modèle « Post explicatif »,
 * palettes, bibliothèque d'objets), à partir des textes d'Edgar :
 *
 *   npx tsx src/scripts/marketing/rose.ts --rendre <projet.json> <dossier>
 *       projet.json = carrousel au format de l'atelier (ActuAtelier : slides { layout cover|list|facts|steps|compare,
 *       kicker, title, accent, intro, noteTitle, note, rows [{ value, title, body }] }, legende, hashtags, a_verifier).
 *       Rend 4 couleurs de l'atelier pas encore publiées (la 1re ajustée : texte trop long → raccourci), écrit
 *       <dossier>/variantes.json et la planche des couleurs. Rose regarde ensuite chaque image.
 *
 *   npx tsx src/scripts/marketing/rose.ts --deposer <dossier>
 *       <dossier>/meta.json : { titre, legende, sources: string[], type?, slug?, test?, tache?, version?,
 *         slides?: ["01.jpg", …], story? }  — sans `slides`, les variantes de --rendre sont prises.
 *       Le post part en validation sur WhatsApp dans le circuit de Noémie : ✅ = publié au prochain créneau libre
 *       (13 h ou 18 h, 2 par jour au plus) ; ✏️ « 2 », « 3 », « 4 » = cette couleur ; ✏️ + consigne = Rose le refait ; ❌ = abandonné.
 */
const NOEMIE = "tache:back:publications-reseaux.yml";
const ROSE = "claude:rose";
const B = supabase.storage.from("publications");
const pub = (chemin: string) => B.getPublicUrl(chemin).data.publicUrl;
const jourIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const NAV = process.platform === "win32" ? { channel: "chrome" } : {};

type VarianteLocale = { couleur: string; libelle: string; rvb: unknown; slides: string[]; story: string | null };

async function rendre(projetFichier: string, dossier: string) {
  const brut = JSON.parse(readFileSync(projetFichier, "utf8"));
  const projet: ActuAtelier = { legende: "", hashtags: [], a_verifier: [], usd: 0, ...brut };
  if (!projet.slides?.length) throw new Error("projet.json : aucune slide");
  mkdirSync(dossier, { recursive: true });
  const usages = await couleursPubliees(NAV).catch(() => []);
  const gamme = (await couleursAtelier(NAV)).post;
  const couleurs = proposerCouleurs(gamme.map(x => ({ nom: x.id, couleur: x.rvb })), usages, 4).map(id => gamme.find(x => x.id === id)!);
  const variantes: VarianteLocale[] = [];
  const premier = await rendreActuAjuste(projet, couleurs[0].id, join(dossier, `1-${couleurs[0].id}`), NAV);
  if (premier.erreur || !premier.slides.length) throw new Error(`l'atelier refuse le projet : ${premier.erreur ?? "aucune slide"}`);
  variantes.push({ couleur: couleurs[0].id, libelle: couleurs[0].nom, rvb: couleurs[0].rvb, slides: premier.slides, story: null });
  for (const [i, c] of couleurs.slice(1).entries()) {
    const r = await rendreActuAtelier(premier.texte, c.id, join(dossier, `${i + 2}-${c.id}`), NAV);
    if (!r.erreur && r.slides.length) variantes.push({ couleur: c.id, libelle: c.nom, rvb: c.rvb, slides: r.slides, story: null });
  }
  const planche = variantes.length > 1
    ? (await rendrePages([plancheCouleurs(variantes.map(v => ({ image: pathToFileURL(v.slides[0]).href, libelle: v.libelle })))], join(dossier, "planche"), { ...NAV, tolerer: true }))[0] ?? null
    : null;
  writeFileSync(join(dossier, "variantes.json"), JSON.stringify({ variantes, planche, texte: premier.texte, objets: premier.objets }, null, 1));
  console.log(JSON.stringify({ couleurs: variantes.map(v => v.libelle), slides: variantes[0].slides, planche, raccourcis: premier.texte.a_verifier }, null, 1));
}

async function deposer(dossier: string) {
  const meta = JSON.parse(readFileSync(join(dossier, "meta.json"), "utf8"));
  if (!meta.titre || !meta.legende) throw new Error("meta.json : titre et legende sont obligatoires");
  const { data: atelier } = await supabase.from("qg_etat").select("valeur").eq("cle", "ancien_atelier").maybeSingle();
  if ((atelier?.valeur as any)?.actif !== true) throw new Error("Carrousels sur WhatsApp arrêtés (Hippolyte, 27/12/2026) : il les fait avec ChatGPT, à partir du mail d'idées de 21 h.");
  const rendu = existsSync(join(dossier, "variantes.json")) ? JSON.parse(readFileSync(join(dossier, "variantes.json"), "utf8")) : null;
  // Variantes : celles de l'atelier (--rendre), sinon les slides montées à la main (une seule couleur).
  const locales: VarianteLocale[] = meta.slides?.length
    ? [{ couleur: "sur-mesure", libelle: "sur mesure", rvb: null, slides: meta.slides.map((f: string) => join(dossier, f)), story: meta.story ? join(dossier, meta.story) : null }]
    : rendu?.variantes ?? [];
  if (!locales.length || locales[0].slides.length < 2) throw new Error("aucune slide : lancer --rendre, ou donner slides dans meta.json");
  if (locales[0].slides.length > 10) throw new Error("Instagram accepte 10 slides au plus");
  const id = Date.now().toString(36);
  const base = `ig/${jourIso()}/rose-${id}`;
  const envoyer = async (f: string, nom: string) => {
    if (!existsSync(f)) throw new Error(`fichier introuvable : ${f}`);
    const { error } = await B.upload(`${base}/${nom}`, readFileSync(f), { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`Stockage (${nom}) : ${error.message}`);
    return pub(`${base}/${nom}`);
  };
  const variantes: VarianteLocale[] = [];
  for (const [n, v] of locales.entries()) {
    const slides: string[] = [];
    for (const [i, f] of v.slides.entries()) slides.push(await envoyer(f, `${n + 1}-${v.couleur}/${String(i + 1).padStart(2, "0")}.jpg`));
    variantes.push({ ...v, slides, story: v.story ? await envoyer(v.story, `${n + 1}-${v.couleur}/story.jpg`) : null });
  }
  const planche = rendu?.planche && !meta.slides?.length ? await envoyer(rendu.planche, "couleurs.jpg") : null;
  const v1 = variantes[0];
  const essai = !!meta.test;
  const version = Number(meta.version ?? 1);
  const ref = `rose-${id}`;
  if (!essai) await supabase.from("instagram_fiches").upsert({ ref, fiche: { gabarit: "rose-atelier", atelier: !meta.slides?.length, type: meta.type ?? "post", slug: meta.slug ?? null, accroche: meta.titre, slides: v1.slides.length, palette_atelier: v1.couleur, couleur: v1.rvb, couleurs: variantes.map(v => v.couleur), objets: rendu?.objets ?? [], prepare_le: new Date().toISOString(), par: "claude-opus-5.5", version } });
  const sources: string[] = meta.sources ?? [];
  const choix = variantes.map((v, i) => `${i + 1}. ${v.libelle}`).join(" · ");
  const d = await demander({
    agent: NOEMIE, equipe: "marketing", action: "publier_instagram", cle: `ig-rose-${id}`,
    titre: `${meta.agenda ? "Carrousel" : "Post de Rose"} : ${essai ? "🧪 TEST — " : ""}${meta.titre}${version > 1 ? ` (v${version})` : ""}`,
    resume: meta.agenda ? `${v1.slides.length} slides · texte d'Edgar, relu et mis en page par ChatGPT · pour ${quandParis(meta.heure)}${(meta.a_regarder ?? []).length ? ` · ⚠️ À vérifier : ${meta.a_regarder.slice(0, 3).join(" / ").slice(0, 500)}` : ""}` : `${essai ? "TEST : RIEN n'est publié · " : ""}${variantes.length > 1 ? `Couleurs : ${choix} · ` : ""}${v1.slides.length} slides, textes d'Edgar relus · publication au prochain créneau libre (13 h ou 18 h)`,
    apercu: {
      format: "rose", image: planche ?? v1.slides[0], images: [...(planche ? [planche] : []), ...v1.slides], story: v1.story,
      planche, variantes, couleur: 1, legende: meta.legende,
      // Le publieur attend que l'heure soit passée, puis place le post au prochain créneau libre (sujet.file).
      heure: meta.agenda ? new Date(meta.heure).toISOString() : new Date(Date.now() + 15 * 60e3).toISOString(), ref, version, etape: "post", dossier, parametres: { tache: meta.tache ?? null },
      sujet: { type: meta.type ?? "rose", nom: meta.titre, slug: meta.slug ?? null, ...(meta.agenda ? { agenda: true } : { file: true }), essai },
      creneau: { heure: "13:00 ou 18:00", format: "carrousel", contenu: "Post de Rose (atelier)" },
      texte: `${variantes.length > 1 ? `COULEURS : ${choix}\n\n` : ""}LÉGENDE\n${meta.legende}\n\nSOURCES\n${sources.map((s, i) => `${i + 1}. ${s}`).join("\n") || "(aucune)"}`,
      effet: meta.agenda
        ? `✅ = bon : je te renvoie les images et la légende à ${heureParis(meta.heure)}, tu postes à la main\n✏️ puis ta consigne = ChatGPT corrige et te renvoie une nouvelle version\n❌ = abandonné`
        : essai
        ? "✅ = Instagram contrôle les images, RIEN n'est publié (test)\n✏️ puis « 2 », « 3 » ou « 4 » = cette couleur ; ✏️ puis une consigne = Rose le refait\n❌ = post abandonné"
        : "✅ = publié au prochain créneau libre (13 h ou 18 h, 2 posts par jour au plus), en couleur 1\n✏️ puis « 2 », « 3 » ou « 4 » = cette couleur ; ✏️ puis une consigne = Rose le refait\n❌ = post abandonné, rien n'est publié",
    },
    risque: "faible", expire_dans_heures: meta.agenda ? Math.max(6, (Date.parse(meta.heure) - Date.now()) / 3600e3 + 6) : 72,
  });
  if (meta.tache) {
    const { data: t } = await supabase.from("qg_taches").select("id, agent, consigne").eq("id", meta.tache).maybeSingle();
    if (t) await tacheFinie(t, true, `Post « ${meta.titre} » prêt (${v1.slides.length} slides, ${variantes.length} couleurs) : il attend ta validation sur WhatsApp.`, "marketing", d?.id);
  }
  await passage(ROSE, "ok");
  console.log(JSON.stringify({ demande: d?.id ?? null, slides: v1.slides.length, couleurs: variantes.length }));
}

async function main() {
  const arg = process.argv.slice(2);
  if (arg[0] === "--rendre" && arg[1] && arg[2]) return rendre(arg[1], arg[2]);
  if (arg[0] === "--deposer" && arg[1]) return deposer(arg[1]);
  console.log("Usage : --rendre <projet.json> <dossier> | --deposer <dossier>");
}

main().then(() => process.exit(process.exitCode ?? 0)).catch(e => { console.error(String(e?.message ?? e)); process.exit(1); });
