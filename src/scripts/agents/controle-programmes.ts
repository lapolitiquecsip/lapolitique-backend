import "dotenv/config";
import crypto from "crypto";
import * as cheerio from "cheerio";
import { supabase } from "../../config/supabase.js";
import { lireCycle, signaler } from "../../lib/cycles.js";
import { lirePageOfficielle, liensDuTexte } from "../../lib/lecture-officielle.js";
import { PROGRAMS, SANS_PROGRAMME, texteStructure } from "../data/sync-candidate-proposals.js";
import { aUnDefaut } from "../data/explain-proposals.js";

/**
 * Contrôle des programmes de TOUS les candidats déclarés (13/12/2026, demande d'Hippolyte : « assure-toi
 * que chaque semaine, c'est bien à jour pour chaque candidat »). Quotidien, sans IA, 0 €.
 *
 * Pour chaque candidat déclaré :
 *  - programme écrit relu par sync-candidate-proposals : relu il y a moins de 8 jours ?
 *  - programme tenu par un script à la main (Mélenchon livre, Philippe, Villepin) : la page officielle
 *    a-t-elle changé depuis le dernier passage ? (empreinte du texte) → relancer le script ;
 *  - candidat sans programme : son site affiche-t-il un NOUVEAU lien « programme / projet / propositions » ?
 *  - candidat inconnu de ces listes : personne ne surveille son programme → à vérifier ;
 *  - « ? » : propositions sans explication depuis plus de 3 jours, ou explication défectueuse.
 * Écarts → une tâche pour Gustave (qg_taches), jamais deux fois le même écart dans la semaine.
 *
 *   npx tsx src/scripts/agents/controle-programmes.ts [--sec]   (--sec : rapport seul, rien n'est écrit)
 */
const SEC = process.argv.includes("--sec");
const AGENT = "controle-programmes";
const GUSTAVE = "claude:mecanicien";
const md5 = (s: string) => crypto.createHash("md5").update(s).digest("hex");

/** Programmes repris par un script dédié (front, scripts/programmes/*.py) : on guette la page officielle. */
type PageGuettee = {
  url: string;
  script: string;
  /** Sommaire seul (21/12/2026) : l'empreinte se prend sur les pages de chapitres liées, dont `chapitre`
   *  reconnaît l'adresse, et sur leur seul `contenu` (comme le script de reprise). La page sommaire ne
   *  contient aucune mesure (titres, partage, cookies) : guettée seule, elle alertait pour rien et ne voyait
   *  pas un changement dans un chapitre. */
  chapitres?: { chapitre: RegExp; contenu: (html: string) => string };
};
const PAGES_SCRIPTS: Record<string, PageGuettee[]> = {
  "jean-luc-melenchon": [{
    url: "https://melenchon2027.fr/programme/livre/", script: "scripts/programmes/melenchon-avenir-en-commun.py (front)",
    // Même lecture que corps() de melenchon-avenir-en-commun.py : la balise <main> du bloc de contenu.
    chapitres: {
      chapitre: /\/programme\/livre\/(?:[^/?#]+\/)*chapitre\d+\/?$/,
      contenu: html => {
        const s = html.slice(Math.max(0, html.indexOf("elementor-widget-theme-post-content")));
        const m = /<main[^>]*>([\s\S]*?)<\/main>/.exec(s);
        if (!m) throw new Error("contenu du chapitre introuvable (structure du site changée ?)");
        return texteStructure(m[1]);
      },
    },
  }],
  "edouard-philippe": [{ url: "https://www.edouardphilippe.fr/programme", script: "scripts/programmes/philippe-programme.py (front)" }],
  "dominique-de-villepin": [{ url: "https://lafrancehumaniste.fr/programme/reussir-a-nouveau/", script: "scripts/programmes/villepin-programme.py (front)" }],
};
/** Programmes présentés en vidéo (programmes-videos.ts, toutes les 3 h) : rien à guetter ici. */
const PAR_VIDEO = new Set(["gabriel-attal", "marine-le-pen"]);
const MOT_PROGRAMME = /programme|projet|propositions|mesures|engagements|livret|plan /i;

function semaine(d = new Date()): string {
  const j = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  j.setUTCDate(j.getUTCDate() + 4 - (j.getUTCDay() || 7));
  const debut = new Date(Date.UTC(j.getUTCFullYear(), 0, 1));
  return `${j.getUTCFullYear()}-S${String(Math.ceil(((+j - +debut) / 864e5 + 1) / 7)).padStart(2, "0")}`;
}

/** 24/12 (faux positif NPA-R) : un lien « programme » est une page de programme, pas un article d'actualité qui contient
 *  « projet » (« projet de loi », « projet de budget ») ni une page de presse ou de blog. */
const RUBRIQUE_ACTU = /\/(actu|actus|actualites?|news|articles?|blog|presse|communiques?|tribunes?|agenda|evenements?|videos?|tag|categor(y|ie))(\/|$)|\/\d{4}\/\d{2}\//i;
const CHEMIN_PROGRAMME = /(^|\/)(le-|notre-|mon-)?(programme|projet|propositions|mesures)([-_/.]|$)/i;
const estLienProgramme = (h: string) => { const c = new URL(h).pathname; return !RUBRIQUE_ACTU.test(c) && !/projets?-de-(loi|budget|decret)/i.test(c) && (CHEMIN_PROGRAMME.test(c) || h.endsWith(".pdf") && /programme|projet|propositions|mesures/i.test(c)); };

/** Texte et liens « programme » d'une page (lecture directe, sinon voie de secours). */
async function lire(url: string): Promise<{ texte: string; liens: string[] }> {
  const lue = await lirePageOfficielle(url);
  if (lue.html !== undefined) {
    const $ = cheerio.load(lue.html);
    const liens = new Set<string>();
    $("a[href]").each((_, a) => {
      const t = $(a).text().replace(/\s+/g, " ").trim();
      let h: string; try { const u = new URL($(a).attr("href") || "", url); u.hash = ""; h = u.toString(); } catch { return; }
      if (new URL(h).hostname.replace(/^www\./, "") !== new URL(url).hostname.replace(/^www\./, "") && !h.endsWith(".pdf")) return;
      if ((MOT_PROGRAMME.test(t) && !RUBRIQUE_ACTU.test(new URL(h).pathname)) || estLienProgramme(h)) liens.add(h);
    });
    return { texte: texteStructure(lue.html), liens: [...liens].sort() };
  }
  return { texte: lue.texte, liens: liensDuTexte(lue.texte, url).filter(h => { try { return estLienProgramme(h); } catch { return false; } }).sort() };
}

/** Empreinte de chaque chapitre lié depuis le sommaire : { adresse: md5 du contenu }. Une page illisible fait
 *  échouer tout le contrôle de ce programme (pas d'empreinte partielle, qui alerterait à tort le lendemain). */
async function empreintesChapitres(p: PageGuettee): Promise<Record<string, string>> {
  const som = await lirePageOfficielle(p.url);
  if (som.html === undefined) throw new Error("sommaire lu sans HTML : chapitres introuvables");
  const $ = cheerio.load(som.html);
  const urls: string[] = [];
  $("a[href]").each((_, a) => {
    let u: URL; try { u = new URL($(a).attr("href") || "", p.url); } catch { return; }
    u.hash = ""; u.search = "";
    if (u.hostname !== new URL(p.url).hostname || !p.chapitres!.chapitre.test(u.pathname)) return;
    const h = u.toString().replace(/\/$/, "");
    if (!urls.includes(h)) urls.push(h);
  });
  if (!urls.length) throw new Error("aucun chapitre lié depuis le sommaire (structure du site changée ?)");
  const out: Record<string, string> = {};
  for (const u of urls.sort()) {
    const page = await lirePageOfficielle(u + "/");
    if (page.html === undefined) throw new Error(`${u} lu sans HTML`);
    out[u] = md5(p.chapitres!.contenu(page.html));
  }
  return out;
}

async function main() {
  console.log(`=== Contrôle des programmes des candidats${SEC ? " (sec)" : ""} ===`);
  const { data: candidats, error } = await supabase.from("presidential_candidates").select("id, slug, full_name").eq("status", "declared").order("full_name");
  if (error) throw error;
  const suivi = await lireCycle("programmes");
  const ecarts: { signature: string; texte: string }[] = [];
  const ecart = (signature: string, texte: string) => { ecarts.push({ signature, texte }); console.log(`  ⚠ ${texte}`); };
  const lignesRapport: string[] = [];

  for (const c of candidats ?? []) {
    // Propositions en ligne (lecture par tranches : J.-L. Mélenchon en a plus de 3 000).
    const lignes: any[] = [];
    for (let de = 0; ; de += 1000) {
      const { data } = await supabase.from("candidate_proposals").select("subsection, explanation, updated_at, source_url").eq("candidate_id", c.id).range(de, de + 999);
      lignes.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    const props = lignes.filter(l => l.subsection !== "__contexte__");
    const sansExpl = props.filter(l => !l.explanation && Date.now() - new Date(l.updated_at).getTime() > 3 * 864e5).length;
    const defauts = props.filter(l => l.explanation && aUnDefaut(l.explanation)).length;
    let etat = "";

    if (PROGRAMS[c.slug]) {
      const { data: srcs } = await supabase.from("programmes_sources").select("source_url, traite_le").in("source_url", PROGRAMS[c.slug].docs.map(d => d.url));
      for (const d of PROGRAMS[c.slug].docs) {
        const s = (srcs ?? []).find(x => x.source_url === d.url);
        const age = s ? Math.floor((Date.now() - new Date(s.traite_le).getTime()) / 864e5) : null;
        if (age === null) ecart(`jamais-lu:${d.url}`, `${c.full_name} : « ${d.titre} » n'a jamais été repris (document illisible ?) — ${d.url}`);
        else if (age > 8) ecart(`perime:${d.url}:${semaine()}`, `${c.full_name} : « ${d.titre} » n'a pas été relu depuis ${age} jours (page illisible ou passage en échec) — ${d.url}`);
      }
      etat = "programme écrit, relu chaque jour";
    } else if (PAGES_SCRIPTS[c.slug]) {
      for (const p of PAGES_SCRIPTS[c.slug]) {
        const cle = `controle:${p.url}`;
        try {
          const connu = suivi.get(cle);
          if (p.chapitres) {
            const chap = await empreintesChapitres(p);
            const empreinte = md5(Object.entries(chap).map(([u, h]) => `${u} ${h}`).join("\n"));
            const avant: Record<string, string> | undefined = connu?.donnees?.chapitres;
            if (avant && connu?.donnees?.empreinte !== empreinte) {
              const changes = Object.keys({ ...avant, ...chap }).filter(u => avant[u] !== chap[u]);
              ecart(`change:${p.url}:${empreinte}`, `${c.full_name} : ${changes.length} chapitre(s) du programme modifié(s), ajouté(s) ou retiré(s) → ${changes.slice(0, 5).join(" ")} → relire et relancer ${p.script} (en --dry-run d'abord)`);
            }
            console.log(`  ${c.full_name} : ${Object.keys(chap).length} chapitres guettés (empreinte ${empreinte})`);
            if (!SEC) await signaler(AGENT, connu, { cycle: "programmes", cle, etape: "en_ligne", sujet: c.slug, titre: `Programme de ${c.full_name} (chapitres guettés)`, source_url: p.url, donnees: { empreinte, chapitres: chap } });
          } else {
            const { texte } = await lire(p.url);
            const empreinte = md5(texte);
            if (connu?.donnees?.empreinte && connu.donnees.empreinte !== empreinte)
              ecart(`change:${p.url}:${empreinte}`, `${c.full_name} : la page du programme a changé (${p.url}) → relire et relancer ${p.script}`);
            if (!SEC) await signaler(AGENT, connu, { cycle: "programmes", cle, etape: "en_ligne", sujet: c.slug, titre: `Programme de ${c.full_name} (page guettée)`, source_url: p.url, donnees: { empreinte } });
          }
        } catch (e: any) { console.warn(`  ! ${p.url} illisible : ${e.message}`); }
      }
      etat = "programme repris par script, page officielle guettée";
    } else if (PAR_VIDEO.has(c.slug)) {
      etat = "programme présenté en vidéo (programmes-videos.ts, toutes les 3 h)";
    } else if (SANS_PROGRAMME[c.slug]) {
      const sp = SANS_PROGRAMME[c.slug];
      for (const site of sp.site) {
        const cle = `controle:${site}`;
        try {
          const { liens } = await lire(site);
          const connu = suivi.get(cle);
          const avant: string[] = connu?.donnees?.liens ?? [];
          const neufs = connu ? liens.filter(l => !avant.includes(l)) : [];
          if (neufs.length) ecart(`parution:${c.slug}:${md5(neufs.join(" "))}`, `${c.full_name} : nouveau lien « programme » sur son site → ${neufs.slice(0, 5).join(" ")} (vérifier, puis l'ajouter dans PROGRAMS de sync-candidate-proposals.ts)`);
          if (!SEC) await signaler(AGENT, connu, { cycle: "programmes", cle, etape: "en_ligne", sujet: c.slug, titre: `Site de ${c.full_name} (parution guettée)`, source_url: site, donnees: { liens } });
        } catch (e: any) { console.warn(`  ! ${site} illisible : ${e.message}`); }
      }
      etat = `sans programme (${sp.note})`;
    } else if (!props.length) {
      ecart(`inconnu:${c.slug}`, `${c.full_name} : candidat déclaré dont personne ne surveille le programme → chercher son site officiel, puis l'ajouter dans PROGRAMS (programme publié) ou SANS_PROGRAMME (sync-candidate-proposals.ts)`);
      etat = "NON SURVEILLÉ";
    } else etat = "programme en ligne (autre filière)";

    if (sansExpl > 0) ecart(`sans-expl:${c.slug}:${semaine()}`, `${c.full_name} : ${sansExpl} proposition(s) sans « ? » depuis plus de 3 jours (explain-proposals en panne ou quota épuisé)`);
    if (defauts > 0) ecart(`defauts:${c.slug}:${semaine()}`, `${c.full_name} : ${defauts} explication(s) « ? » défectueuse(s) (phrases internes au modèle) → explain-proposals --refaire-defauts`);
    lignesRapport.push(`${c.full_name.padEnd(28)} ${String(props.length).padStart(5)} prop. · ${String(props.length - props.filter(l => !l.explanation).length).padStart(5)} « ? » · ${etat}`);
    await new Promise(r => setTimeout(r, 200));
  }

  console.log("\n" + lignesRapport.join("\n"));
  if (!ecarts.length) { console.log("\nTout est à jour."); return; }
  const { data: deja } = await supabase.from("qg_taches").select("parametres").eq("agent", GUSTAVE)
    .contains("parametres", { origine: AGENT }).gte("cree_le", new Date(Date.now() - 30 * 864e5).toISOString());
  const dejaSig = new Set((deja ?? []).flatMap((t: any) => t.parametres?.signatures ?? []));
  const neufs = ecarts.filter(e => !dejaSig.has(e.signature));
  for (const e of ecarts) console.log(`::warning title=Programmes des candidats::${e.texte}`);
  if (!neufs.length) { console.log(`\n${ecarts.length} écart(s), déjà confiés à Gustave.`); return; }
  if (SEC) { console.log(`\n(sec) ${neufs.length} écart(s) seraient confiés à Gustave.`); return; }
  const consigne = `Contrôle des programmes des candidats à la présidentielle (controle-programmes.ts, backend). Pour chaque point : vérifier sur la source OFFICIELLE du candidat, corriger à la source (PROGRAMS / SANS_PROGRAMME dans src/scripts/data/sync-candidate-proposals.ts, ou relancer le script indiqué), puis rendre compte. Jamais de programme tiré d'un comparateur ou d'un article.\n`
    + neufs.map(e => `- ${e.texte}`).join("\n");
  const { data: t, error: e2 } = await supabase.from("qg_taches").insert({
    agent: GUSTAVE, consigne: consigne.slice(0, 4000), donnee_par: AGENT,
    parametres: { origine: AGENT, signatures: neufs.map(e => e.signature) },
  }).select("id").single();
  if (e2) throw e2;
  console.log(`\n${neufs.length} écart(s) confiés à Gustave : tâche ${t.id}`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
