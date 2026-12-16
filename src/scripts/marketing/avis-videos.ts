import "dotenv/config";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { supabase } from "../../config/supabase.js";
import { informer } from "../../lib/qg.js";

/**
 * L'avis d'Hippolyte rattaché aux scènes types (16/12/2026, point 3 du plan motion design).
 *
 * Après chaque vidéo (LPCS ou Chinois), Hippolyte répond sur WhatsApp « avis … » (« avis trop lent au début, super la
 * carte »). La fonction qg range le texte avec la liste des scènes de la vidéo (qg_etat `avis_videos`). Ici, sur le
 * serveur, avant chaque fabrication :
 *   --rattacher                 chaque avis non traité → Claude Sonnet (compte n° 2, abonnement : 0 €) le découpe en
 *                               remarques rattachées à une scène type (ou « general »), positives ou négatives →
 *                               qg_etat `avis_recettes_<projet>`. DEUX remarques négatives sur une même scène type (depuis
 *                               sa dernière remise en service) = « à retravailler » : elle est refusée par le vérificateur
 *                               et Hippolyte est prévenu.
 *   --consigne <projet>         le bloc « RETOURS D'HIPPOLYTE » ajouté à la consigne du rédacteur.
 *   --exclues <projet>          les scènes types mises de côté (séparées par des virgules), pour le vérificateur.
 *   --retablir <projet> <recette>   remet une scène type en service (après l'avoir retravaillée).
 */
type Projet = "lpcs" | "chinois";
type Avis = { id: string; projet: Projet; video: string; titre?: string; scenes?: string[]; texte: string; recu_le: string; traite?: boolean };
type Remarque = { le: string; sens: "positif" | "negatif" | "neutre"; quoi: string; video?: string };
type Recette = { plus: number; moins: number; moins_depuis: number; a_retravailler: boolean; depuis?: string; remarques: Remarque[] };
type Bilan = { recettes: Record<string, Recette>; general: Remarque[] };

const ARG = (n: string) => process.argv.includes(n);
const apres = (n: string, k = 1) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + k] : undefined; };
const PROJETS: Projet[] = ["lpcs", "chinois"];
const NOM: Record<Projet, string> = { lpcs: "LPCS", chinois: "Chinois" };
const OBLIGATOIRES = new Set(["accroche", "fin", "fin_site", "fin_avis"]);   // jamais mises de côté : la vidéo ne peut pas s'en passer

async function lire<T>(cle: string, defaut: T): Promise<T> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", cle).maybeSingle();
  return (data?.valeur as T) ?? defaut;
}
const ecrire = (cle: string, valeur: unknown) => supabase.from("qg_etat").upsert({ cle, valeur, maj_le: new Date().toISOString() });
const bilanVide = (): Bilan => ({ recettes: {}, general: [] });

/** Claude Sonnet (compte n° 2, sans outils) découpe l'avis en remarques. null si indisponible : l'avis reste à traiter. */
function decouper(a: Avis): { recette: string; sens: Remarque["sens"]; quoi: string }[] | null {
  const consigne = `Hippolyte a regardé la vidéo ${NOM[a.projet]} « ${a.titre ?? a.video} » et a donné son avis :
« ${a.texte} »

Les scènes de la vidéo, dans l'ordre (scène type) : ${(a.scenes ?? []).map((s, i) => `${i + 1}. ${s}`).join(" ; ") || "inconnues"}.

Découpe l'avis en remarques. Rattache chacune à UNE scène type de la liste (écris son nom exact) si elle vise une scène (« la carte », « le quiz », « le bulletin de paie », « au début » = la 1re scène, « la fin »…), sinon à "general" (rythme, voix, musique, durée, sujet, ton, accroche en général…). Sens : "positif", "negatif" ou "neutre". « quoi » = la remarque reformulée en une phrase courte et actionnable pour le rédacteur (« trop lent : couper les silences », « la carte animée plaît : en mettre plus »). N'invente rien qui n'est pas dans l'avis.
Réponds par UN tableau JSON, rien d'autre : [{"recette": "...", "sens": "...", "quoi": "..."}]`;
  const r = spawnSync(`${homedir()}/.local/bin/claude`, ["-p", "--model", "claude-sonnet-5-5", "--tools", ""], {
    input: consigne, encoding: "utf8", timeout: 300_000, env: { ...process.env, CLAUDE_CONFIG_DIR: `${homedir()}/.claude-c2` },
  });
  try {
    const t = r.stdout ?? ""; const j = JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1));
    if (!Array.isArray(j)) return null;
    const connues = new Set(a.scenes ?? []);
    return j.filter((x: any) => x?.quoi).map((x: any) => ({
      recette: connues.has(x.recette) ? x.recette : "general",
      sens: (["positif", "negatif", "neutre"].includes(x.sens) ? x.sens : "neutre") as Remarque["sens"],
      quoi: String(x.quoi).slice(0, 240),
    }));
  } catch { return null; }
}

async function rattacher() {
  const etat = await lire<{ liste: Avis[] }>("avis_videos", { liste: [] });
  const aFaire = etat.liste.filter(a => !a.traite);
  if (!aFaire.length) { console.log("aucun avis à rattacher"); return; }
  for (const a of aFaire) {
    const parts = decouper(a);
    if (!parts) { console.log(`avis ${a.id} : Claude indisponible, réessai à la prochaine fabrication`); continue; }
    const cle = `avis_recettes_${a.projet}`;
    const b = await lire<Bilan>(cle, bilanVide());
    const mises: string[] = [];
    for (const p of parts) {
      const rem: Remarque = { le: a.recu_le, sens: p.sens, quoi: p.quoi, video: a.video };
      if (p.recette === "general") { b.general = [rem, ...b.general].slice(0, 30); continue; }
      const r = b.recettes[p.recette] ??= { plus: 0, moins: 0, moins_depuis: 0, a_retravailler: false, remarques: [] };
      r.remarques = [rem, ...r.remarques].slice(0, 20);
      if (p.sens === "positif") r.plus++;
      if (p.sens === "negatif") {
        r.moins++; r.moins_depuis++;
        if (!r.a_retravailler && r.moins_depuis >= 2 && !OBLIGATOIRES.has(p.recette)) { r.a_retravailler = true; r.depuis = new Date().toISOString(); mises.push(p.recette); }
      }
    }
    await ecrire(cle, b);
    a.traite = true;
    console.log(`avis ${a.id} (${a.projet}) : ${parts.map(p => `${p.recette}/${p.sens}`).join(", ")}`);
    for (const m of mises) {
      const dernieres = b.recettes[m].remarques.filter(x => x.sens === "negatif").slice(0, 3).map(x => `« ${x.quoi} »`).join(" ; ");
      await informer({
        agent: "motion-design", societe: a.projet === "chinois" ? "daedalus" : "lpcs", cle: `avis-retravailler-${a.projet}-${m}-${Date.now()}`,
        texte: `🛠️ ${NOM[a.projet]} : la scène « ${m} » a reçu 2 avis négatifs de ta part (${dernieres}). Elle est mise de côté : le rédacteur ne l'utilise plus jusqu'à ce qu'elle soit retravaillée.`,
      });
    }
  }
  // Relu juste avant d'écrire : un avis arrivé pendant le traitement n'est pas perdu.
  const faits = new Set(aFaire.filter(a => a.traite).map(a => a.id));
  const maintenant = await lire<{ liste: Avis[] }>("avis_videos", { liste: [] });
  for (const a of maintenant.liste) if (faits.has(a.id)) a.traite = true;
  await ecrire("avis_videos", { liste: maintenant.liste.slice(-60) });
}

async function consigne(projet: Projet) {
  const b = await lire<Bilan>(`avis_recettes_${projet}`, bilanVide());
  const entrees = Object.entries(b.recettes);
  const exclues = entrees.filter(([, r]) => r.a_retravailler).map(([n]) => n);
  const aimees = entrees.filter(([, r]) => !r.a_retravailler && r.plus > r.moins).sort((x, y) => (y[1].plus - y[1].moins) - (x[1].plus - x[1].moins)).map(([n]) => n);
  const precisions = entrees.filter(([, r]) => !r.a_retravailler).flatMap(([n, r]) => r.remarques.slice(0, 2).map(x => `${n} (${x.sens}) : ${x.quoi}`)).slice(0, 10);
  const general = b.general.slice(0, 8).map(x => `(${x.sens}) ${x.quoi}`);
  if (!exclues.length && !aimees.length && !precisions.length && !general.length) return;
  console.log([
    "## RETOURS D'HIPPOLYTE sur les vidéos précédentes (il les a regardées : prioritaires sur le format par défaut ; les règles de vérité ne changent jamais)",
    exclues.length ? `- Scènes types MISES DE CÔTÉ (2 avis négatifs, refusées par le vérificateur) : ${exclues.join(", ")}.` : "",
    aimees.length ? `- Scènes types qu'il apprécie (à privilégier quand elles servent le propos) : ${aimees.join(", ")}.` : "",
    general.length ? `- Remarques générales (les plus récentes d'abord) :\n${general.map(x => `  - ${x}`).join("\n")}` : "",
    precisions.length ? `- Sur des scènes précises :\n${precisions.map(x => `  - ${x}`).join("\n")}` : "",
  ].filter(Boolean).join("\n"));
}

async function exclues(projet: Projet) {
  const b = await lire<Bilan>(`avis_recettes_${projet}`, bilanVide());
  console.log(Object.entries(b.recettes).filter(([, r]) => r.a_retravailler).map(([n]) => n).join(","));
}

async function retablir(projet: Projet, recette: string) {
  const cle = `avis_recettes_${projet}`;
  const b = await lire<Bilan>(cle, bilanVide());
  const r = b.recettes[recette];
  if (!r) throw new Error(`scène type inconnue : ${recette}`);
  r.a_retravailler = false; r.moins_depuis = 0; delete r.depuis;
  await ecrire(cle, b);
  console.log(`${projet} : « ${recette} » remise en service`);
}

async function main() {
  if (ARG("--rattacher")) return rattacher();
  const p = (apres("--consigne") ?? apres("--exclues") ?? apres("--retablir")) as Projet;
  if (!PROJETS.includes(p)) throw new Error("projet : lpcs | chinois");
  if (ARG("--consigne")) return consigne(p);
  if (ARG("--exclues")) return exclues(p);
  if (ARG("--retablir")) return retablir(p, apres("--retablir", 2) ?? "");
}
main().then(() => process.exit(0)).catch(e => { console.error(e?.message ?? e); process.exit(1); });
