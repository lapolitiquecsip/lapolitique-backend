import "dotenv/config";
import { parse } from "csv-parse/sync";
import { supabase } from "../../config/supabase.js";

/**
 * Recensement des candidats à la présidentielle 2027 par le jeu ouvert data.gouv (07/12/2026, demande d'Hippolyte :
 * « tous les candidats, même les pas très connus »).
 *
 * Source : « Candidats à l'élection présidentielle 2027 : liste, statut daté de chaque candidature, parti et famille
 * politique » (Swipe Your President, Licence Ouverte 2.0, mis à jour chaque jour ; règle d'entrée publique : toute
 * personne qui a annoncé ELLE-MÊME sa candidature). Une ligne par personne, avec l'état daté de la candidature.
 *
 * Ce script n'écrit JAMAIS dans presidential_candidates : c'est une source tierce. Il compare avec la base et confie
 * chaque écart à Gustave (`claude:mecanicien`, qg_taches), qui vérifie dans 2 sources concordantes (ou l'annonce du
 * candidat) puis crée ou corrige la fiche. Écarts signalés :
 *   - nouveau   : déclaré dans le jeu, absent de la base        → vérifier puis créer la fiche ;
 *   - retrait   : retiré dans le jeu, « declared » en base       → vérifier puis passer en non_candidat ;
 *   - retour    : déclaré dans le jeu, non_candidat en base      → vérifier (nouvelle candidature ?) ;
 *   - divergence: déclaré en base, absent ou « pressentie » dans le jeu → vérifier le statut.
 * Un écart déjà confié (même personne, même cas, même date d'état) n'est pas reconfié.
 *
 *   npx tsx src/scripts/automation/recensement-candidats-datagouv.ts [--sec]   (--sec : affiche sans rien confier)
 */
const SEC = process.argv.includes("--sec");
const JEU = "candidats-a-lelection-presidentielle-2027-liste-statut-date-de-chaque-candidature-parti-et-famille-politique";
const PAGE_JEU = `https://www.data.gouv.fr/datasets/${JEU}`;
const GUSTAVE = "claude:mecanicien";
const ORIGINE = "recensement-datagouv";

type Ligne = { candidat: string; nom: string; parti: string; statut: string; etat_de_la_candidature: string; date_etat: string; wikidata: string; page_candidat: string };
type Ecart = { cas: "nouveau" | "retrait" | "retour" | "divergence"; slug: string; nom: string; detail: string; signature: string };

const norm = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

async function lireJeu(): Promise<Ligne[]> {
  const meta = await fetch(`https://www.data.gouv.fr/api/1/datasets/${JEU}/`, { signal: AbortSignal.timeout(30_000) }).then(r => {
    if (!r.ok) throw new Error(`data.gouv API HTTP ${r.status}`);
    return r.json() as Promise<{ resources: { title: string; format: string; url: string }[] }>;
  });
  const res = meta.resources.find(r => r.format?.toLowerCase() === "csv");
  if (!res) throw new Error("data.gouv : aucune ressource CSV dans le jeu");
  const r = await fetch(res.url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`data.gouv CSV HTTP ${r.status}`);
  const lignes = parse(await r.text(), { columns: true, skip_empty_lines: true, bom: true }) as Ligne[];
  // Garde-fou : un fichier tronqué ou au format changé ne doit pas faire croire à des dizaines de retraits.
  if (lignes.length < 10 || !("statut" in lignes[0]) || !("candidat" in lignes[0])) throw new Error(`data.gouv : fichier inattendu (${lignes.length} lignes)`);
  return lignes;
}

async function main() {
  const jeu = await lireJeu();
  const { data: base, error } = await supabase.from("presidential_candidates").select("slug, full_name, normalized_name, status");
  if (error) throw error;
  const parSlug = new Map((base ?? []).map(c => [c.slug, c]));
  const parNom = new Map((base ?? []).map(c => [norm(c.full_name), c]));
  const trouve = (l: Ligne) => parSlug.get(l.candidat) ?? parNom.get(norm(l.nom));

  const ecarts: Ecart[] = [];
  const vus = new Set<string>();
  for (const l of jeu) {
    const c = trouve(l);
    const st = norm(l.statut);
    const declare = st.startsWith("candidature declaree"), retire = st.startsWith("retire"), pressenti = st.startsWith("candidature pressentie");
    const detail = `${l.nom} (${l.parti}) — data.gouv : « ${l.etat_de_la_candidature} »${l.wikidata ? ` · Wikidata ${l.wikidata}` : ""} · ${l.page_candidat}`;
    const ec = (cas: Ecart["cas"], slug: string) => ecarts.push({ cas, slug, nom: l.nom, detail, signature: `${slug}|${cas}|${l.date_etat}` });
    if (c) vus.add(c.slug);
    if (!c && declare) ec("nouveau", l.candidat);
    else if (c && retire && c.status === "declared") ec("retrait", c.slug);
    else if (c && declare && c.status === "non_candidat") ec("retour", c.slug);
    else if (c && pressenti && c.status === "declared") ec("divergence", c.slug);
  }
  // Déclarés en base, absents du jeu : à confirmer (le jeu peut être en retard, ou la base dans l'erreur).
  for (const c of base ?? []) {
    if (c.status === "declared" && !vus.has(c.slug))
      ecarts.push({ cas: "divergence", slug: c.slug, nom: c.full_name, detail: `${c.full_name} — « declared » en base, absent du jeu data.gouv`, signature: `${c.slug}|absent` });
  }

  console.log(`data.gouv : ${jeu.length} personnes ; base : ${base?.length ?? 0} fiches ; écarts : ${ecarts.length}`);
  for (const e of ecarts) console.log(`  [${e.cas}] ${e.detail}`);

  // Ne pas reconfier ce qui l'a déjà été (60 derniers jours).
  const { data: deja } = await supabase.from("qg_taches").select("parametres").eq("agent", GUSTAVE)
    .contains("parametres", { origine: ORIGINE }).gte("cree_le", new Date(Date.now() - 60 * 864e5).toISOString());
  const dejaSig = new Set((deja ?? []).flatMap((t: any) => t.parametres?.signatures ?? []));
  const neufs = ecarts.filter(e => !dejaSig.has(e.signature));
  if (!neufs.length) { console.log("Rien de nouveau à confier."); return; }
  if (SEC) { console.log(`(--sec) ${neufs.length} écart(s) seraient confiés à Gustave.`); return; }

  const bloc = (cas: Ecart["cas"], titre: string) => {
    const l = neufs.filter(e => e.cas === cas);
    return l.length ? `\n${titre}\n${l.map(e => `- ${e.detail}`).join("\n")}` : "";
  };
  const consigne = `Recensement automatique des candidats à la présidentielle 2027 (jeu data.gouv ${PAGE_JEU}, source tierce : NE PAS recopier sans vérifier). Pour chaque personne : vérifier dans 2 sources concordantes (ou l'annonce publique du candidat lui-même), puis appliquer en base avec la preuve (candidature_preuve, source_urls) ; si la vérification échoue, ne rien changer et le dire dans le rapport. Fiche créée : status declared, declared_at, party, résumé factuel neutre, photo seulement sous licence libre.`
    + bloc("nouveau", "NOUVEAUX (déclarés, absents du site) → créer la fiche :")
    + bloc("retrait", "RETRAITS (déclarés sur le site) → passer en non_candidat :")
    + bloc("retour", "RETOURS (non_candidat sur le site, déclarés dans le jeu) → vérifier :")
    + bloc("divergence", "DIVERGENCES → vérifier le statut :");
  const { data: t, error: e2 } = await supabase.from("qg_taches").insert({
    agent: GUSTAVE, consigne: consigne.slice(0, 4000), donnee_par: "recensement-datagouv",
    parametres: { origine: ORIGINE, signatures: neufs.map(e => e.signature), ecarts: neufs, source: PAGE_JEU },
  }).select("id").single();
  if (e2) throw e2;
  console.log(`${neufs.length} écart(s) confiés à Gustave : tâche ${t.id}`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
