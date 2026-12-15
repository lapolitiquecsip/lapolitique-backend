import "dotenv/config";
import * as cheerio from "cheerio";
import { supabase } from "../../config/supabase.js";
import { acheteurDe, silenceSondages } from "../../lib/sondage-notice.js";

/**
 * Sondages de la présidentielle 2027, relevés sur la liste tenue sur Wikipédia
 * (« Liste de sondages sur l'élection présidentielle française de 2027 »), mise à
 * jour dans les heures qui suivent chaque publication et sourcée sondage par sondage.
 *
 * Premier tour : un tableau par semestre ; une ligne par hypothèse testée, les
 * cellules institut / dates / échantillon couvrant (rowspan) les lignes d'un même
 * sondage. Second tour : un tableau par duel. Les dates n'ont pas toujours leur
 * année : elle vient du titre de section, ou de l'ordre des lignes (antichronologique).
 *
 * Un nouveau sondage de premier tour déclenche une alerte dans l'espace des abonnés.
 * SONDAGES_SANS_ALERTE=1 : import initial, sans alerte.
 * SONDAGES_PURGE=1 : efface toutes les lignes absentes de la liste, même nombreuses (après une correction de lecture).
 */

const PAGE = "Liste_de_sondages_sur_l'élection_présidentielle_française_de_2027";
const SOURCE = `https://fr.wikipedia.org/wiki/${encodeURIComponent(PAGE)}`;
const UA = "lapolitiquecestsimple/1.0 (https://lapolitiquecestsimple.fr ; lapolitiquecsimple@gmail.com)";

const norm = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const MOIS: Record<string, number> = {
  janvier: 1, janv: 1, jan: 1, fevrier: 2, fevr: 2, fev: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6,
  juillet: 7, juil: 7, aout: 8, septembre: 9, sept: 9, sep: 9, octobre: 10, oct: 10, novembre: 11, nov: 11, decembre: 12, dec: 12,
};

type Resultat = { nom: string; slug: string | null; pct: number; complet?: string; photo?: string | null };
type Ligne = { notice_url: string | null; cle: string; tour: 1 | 2; institut: string; date_debut: string | null; date_fin: string; echantillon: number | null; hypothese: number; resultats: Resultat[] };

/** Tableau HTML → grille, rowspan et colspan dépliés. */
function grille($: cheerio.CheerioAPI, table: any, liens: string[][] = []): string[][] {
  const g: string[][] = [];
  $(table).find("tr").each((r, tr) => {
    g[r] ||= [];
    let c = 0;
    $(tr).children("td,th").each((_, cell) => {
      while (g[r][c] !== undefined) c++;
      const $c = $(cell);
      $c.find("sup.reference, .reference, style").remove();
      // Lien de la cellule institut : la notice officielle déposée à la Commission des sondages.
      const notice = $c.find('a[href*="commission-des-sondages.fr"]').first().attr("href") || "";
      // Plusieurs candidats dans une même cellule (colonne « Autres ») : séparés par un filet.
      $c.find("hr").replaceWith(" ¦ ");
      $c.find("br").replaceWith(" ");   // « Elabe<br>pour BFM TV » → « Elabe pour BFM TV »
      const texte = $c.text().replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
      const rs = Math.max(1, parseInt($c.attr("rowspan") || "1", 10) || 1);
      const cs = Math.max(1, parseInt($c.attr("colspan") || "1", 10) || 1);
      for (let i = 0; i < rs; i++) for (let k = 0; k < cs; k++) { (g[r + i] ||= [])[c + k] = texte; (liens[r + i] ||= [])[c + k] = notice; }
      c += cs;
    });
  });
  return g;
}

/** « 25-29 septembre », « 30 sept.-2 oct. 2026 », « 1er-3 octobre » → [début, fin]. */
function dates(txt: string, anneeParDefaut: number, plafond: Date): [string | null, string] | null {
  // On isole les jours, mois et années dans l'ordre où ils apparaissent.
  const toks = norm(txt.replace(/1er/g, "1")).split(/\s+/);
  const jours: number[] = [], mois: number[] = [], ans: number[] = [];
  for (const k of toks) {
    if (/^\d{4}$/.test(k)) ans.push(+k);
    else if (/^\d{1,2}$/.test(k)) jours.push(+k);
    else if (MOIS[k] || MOIS[k.slice(0, 4)] || MOIS[k.slice(0, 3)]) mois.push(MOIS[k] || MOIS[k.slice(0, 4)] || MOIS[k.slice(0, 3)]);
  }
  if (!jours.length || !mois.length) return null;
  const jf = jours[jours.length - 1], mf = mois[mois.length - 1];
  let af = ans.length ? ans[ans.length - 1] : anneeParDefaut;
  let fin = new Date(Date.UTC(af, mf - 1, jf));
  // Sans année explicite, une date « dans le futur » appartient à l'année précédente.
  if (!ans.length && fin.getTime() > plafond.getTime() + 3 * 86400000) { af -= 1; fin = new Date(Date.UTC(af, mf - 1, jf)); }
  const jd = jours[0], md = mois.length > 1 ? mois[0] : mf;
  let ad = ans.length > 1 ? ans[0] : af;
  if (md > mf && ans.length <= 1) ad = af - 1;
  const debut = jours.length > 1 ? new Date(Date.UTC(ad, md - 1, jd)) : null;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return [debut ? iso(debut) : null, iso(fin)];
}

const nombre = (s: string): number | null => {
  const m = (s || "").replace(/\s/g, "").match(/^<?(\d+(?:[.,]\d+)?)/);
  return m ? parseFloat(m[1].replace(",", ".")) : null;
};

type Fiche = { slug: string | null; complet: string; photo: string | null };

/**
 * Reconnaît une personne testée dans un sondage d'après le nom affiché (souvent le
 * seul nom de famille). D'abord les fiches candidats, quel que soit leur statut
 * (Hollande ou Bardella ne sont pas candidats mais sont testés) ; ensuite les autres
 * fiches d'élus et de ministres, pour le nom complet et la photo — à condition
 * qu'un seul élu porte ce nom, faute de quoi on ne devine pas.
 */
async function personnes() {
  const parNom = new Map<string, Fiche>();
  const ajouter = (complet: string, fiche: Fiche, ecraser: boolean) => {
    const n = norm(complet); const mots = n.split(" ");
    const cles = [n, ...mots.slice(1).map((_, i) => mots.slice(i + 1).join(" "))];
    for (const k of cles) if (ecraser || !parNom.has(k)) parNom.set(k, fiche);
  };
  const { data: cands } = await supabase.from("presidential_candidates").select("slug, full_name, photo_url");
  for (const c of cands || []) ajouter(c.full_name, { slug: c.slug, complet: c.full_name, photo: c.photo_url }, false);

  // Autres fiches : un nom de famille porté par deux personnes différentes est écarté.
  const autres = new Map<string, Fiche | null>();
  const proposer = (complet: string, photo: string | null) => {
    if (!complet) return;
    const n = norm(complet); const mots = n.split(" ");
    for (const k of [n, ...mots.slice(1).map((_, i) => mots.slice(i + 1).join(" "))]) {
      const deja = autres.get(k);
      if (deja === undefined) autres.set(k, { slug: null, complet, photo });
      else if (deja && norm(deja.complet) !== n) autres.set(k, null);
    }
  };
  for (const [table, champs] of [["minister_profiles", "full_name, photo_url"], ["meps", "full_name, photo_url"], ["presidents", "full_name, photo_url"]] as const) {
    const { data } = await supabase.from(table).select(champs);
    for (const r of (data || []) as any[]) proposer(r.full_name, r.photo_url);
  }
  for (const table of ["deputies", "senators"]) {
    const { data } = await supabase.from(table).select("first_name, last_name, photo_url").limit(2000);
    for (const r of (data || []) as any[]) proposer(`${r.first_name} ${r.last_name}`, r.photo_url);
  }
  for (const [k, f] of autres) if (f && !parNom.has(k)) parNom.set(k, f);
  return (nom: string): Fiche | null => parNom.get(norm(nom)) ?? null;
}

/**
 * Personnalités testées sans fiche sur le site : nom complet donné ici (un nom de
 * famille seul ne suffit pas à chercher sans risque — « Rousseau »), photo prise
 * sur leur article Wikipédia.
 */
const HORS_FICHES: Record<string, string> = {
  "villepin": "Dominique de Villepin", "le maire": "Bruno Le Maire", "villiers": "Philippe de Villiers",
  "delga": "Carole Delga", "lassalle": "Jean Lassalle", "poutou": "Philippe Poutou", "rousseau": "Sandrine Rousseau",
};
async function photoWikipedia(titre: string): Promise<string | null> {
  try {
    const r = await fetch(`https://fr.wikipedia.org/w/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=250&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(titre)}`, { headers: { "User-Agent": UA } });
    const j: any = await r.json();
    return j?.query?.pages?.[0]?.thumbnail?.source ?? null;
  } catch { return null; }
}

/** « Glucksmann(PP) », « CandidatRN » → nom affichable. */
const libelle = (s: string) => s.replace(/\([^)]*\)/g, "").replace(/\[[^\]]*\]/g, "").trim();

async function main() {
  const rep = await fetch(`https://fr.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(PAGE)}&prop=text|revid&format=json&formatversion=2`, { headers: { "User-Agent": UA } });
  if (!rep.ok) throw new Error(`Wikipédia : HTTP ${rep.status}`);
  const j: any = await rep.json();
  const $ = cheerio.load(j.parse.text);
  const ficheDe = await personnes();
  const horsFiches = new Map<string, Fiche>();
  for (const [k, complet] of Object.entries(HORS_FICHES)) horsFiches.set(k, { slug: null, complet, photo: await photoWikipedia(complet) });
  const maintenant = new Date();

  const lignes: Ligne[] = [];
  let section2 = false, annee = maintenant.getUTCFullYear(), titre = "";
  $("h2, h3, h4, table.wikitable").each((_, el) => {
    if (el.tagName !== "table") {
      const t = $(el).text();
      if (/second tour/i.test(t)) section2 = true;
      else if (/premier tour/i.test(t)) section2 = false;
      const a = t.match(/20\d\d/); if (a) annee = +a[0];
      titre = t.replace(/\[.*$/, "").trim();
      return;
    }
    if (/^autres$/i.test(titre)) return;   // hypothèses anciennes hors candidats (Macron…)
    const liensNotice: string[][] = [];
    const g = grille($, el, liensNotice);
    if (g.length < 4) return;
    // Ligne d'en-tête des noms courts : la première où plusieurs cellules portent
    // « Nom(PARTI) » — jamais une ligne de résultats (« 8Hollande (PS) » commence par un chiffre).
    const iEntete = g.findIndex(r => (r || []).slice(3).filter(x => /^[^\d<—\s].*\(/.test(x || "")).length >= 2);
    if (iEntete < 0) return;
    const entete = g[iEntete];
    const tour: 1 | 2 = section2 ? 2 : 1;
    let anneeCourante = tour === 1 ? annee : maintenant.getUTCFullYear();
    let plafond = tour === 1 ? new Date(Date.UTC(annee, 11, 31)) : maintenant;
    if (plafond > maintenant) plafond = maintenant;
    const parSondage = new Map<string, number>();

    for (let r = iEntete + 1; r < g.length; r++) {
      const row = g[r]; if (!row || row.length < 5) continue;
      // « Elabe pour BFM TV et… » : l'institut seul (l'acheteur vient de la notice officielle).
      const institut = (row[0] || "").split(/\s+pour\s+/i)[0].trim();
      if (!institut || /sondeur/i.test(institut)) continue;
      // Ligne de note sur toute la largeur (« X déclare sa candidature le… ») : pas un sondage.
      if (row.filter(Boolean).every(x => x === row[0])) continue;
      const d = dates(row[1] || "", anneeCourante, plafond);
      if (!d) continue;
      // Ordre antichronologique : la ligne suivante n'est pas plus récente que celle-ci.
      plafond = new Date(d[1] + "T00:00:00Z"); anneeCourante = plafond.getUTCFullYear();
      const echantillon = nombre((row[2] || "").replace(/\s/g, ""));

      const vus = new Map<string, Resultat>();
      for (let c = 3; c < entete.length; c++) {
        const col = libelle(entete[c] || "");
        if (!col || /^(blanc|abst|nsp)/i.test(norm(col))) continue;
        // « Autres » regroupe des petits candidats nommés dans la cellule (Lisnard, Ruffin…).
        const autres = /^autres?$/i.test(col);
        // « 1,5Polony1,5Riner » : plusieurs candidats collés dans la cellule « Autres ».
        for (const brut of (row[c] || "").split(/¦|(?<=\p{L})\s*(?=<?\d)/u).map(x => x.trim()).filter(Boolean)) {
          const pct = nombre(brut);
          if (pct == null) continue;
          // « 36Bardella » : la colonne (CandidatRN) porte le nom du candidat testé.
          const nomCellule = libelle(brut.replace(/^<?\s*[\d.,]+\s*%?/, ""));
          const nomme = !!nomCellule && /^[A-ZÉ]/.test(nomCellule);
          if (autres && !nomme) continue;   // total des « autres » sans nom : pas un candidat
          const nom = (nomme ? nomCellule : col).replace(/^Candidat(?=[A-Z])/, "Candidat ");
          const cle = norm(nom);
          if (vus.has(cle)) continue;   // colonne fusionnée (colspan) : même candidat
          const f = /^Candidat /.test(nom) ? null : ficheDe(nom) ?? horsFiches.get(norm(nom)) ?? null;
          vus.set(cle, { nom, slug: f?.slug ?? null, pct, ...(f ? { complet: f.complet, photo: f.photo } : {}) });
        }
      }
      const resultats = [...vus.values()].sort((a, b) => b.pct - a.pct);
      if (resultats.length < 2) continue;
      // En-tête décalée (page en cours d'édition) : des « noms » comme « 32 » ou « 8Hollande ».
      // Toute la ligne est alors mal lue : on l'écarte.
      if (resultats.some(x => /^\d/.test(x.nom) || !/[a-zà-ÿ]{3}/i.test(x.nom))) continue;
      const total = resultats.reduce((s, x) => s + x.pct, 0);
      if (total < 60 || total > 140) continue;   // ligne de notes ou mal lue

      const idSondage = `${norm(institut)}|${d[1]}`;
      const hyp = (parSondage.get(idSondage) || 0) + 1; parSondage.set(idSondage, hyp);
      const duel = tour === 2 ? resultats.map(x => x.slug || norm(x.nom)).sort().join("-") : "";
      lignes.push({
        cle: tour === 1 ? `${idSondage}|1|h${hyp}` : `${idSondage}|2|${duel}`,
        tour, institut, date_debut: d[0], date_fin: d[1], echantillon, hypothese: tour === 1 ? hyp : 1, resultats,
        notice_url: liensNotice[r]?.[0] || null,
      });
    }
  });

  // Doublons de clé (même duel publié deux fois dans la page) : la première lecture gagne.
  const uniques = [...new Map(lignes.map(l => [l.cle, l])).values()];
  console.log(`[Sondages] ${uniques.length} hypothèse(s) lue(s) : ${uniques.filter(l => l.tour === 1).length} au 1er tour, ${uniques.filter(l => l.tour === 2).length} au 2nd.`);
  if (uniques.length < 20) throw new Error("Lecture anormalement maigre : la structure de la page a peut-être changé.");
  if (process.env.SONDAGES_DRY === "1") {
    for (const l of uniques.slice(0, 12)) console.log(l.cle, l.date_debut, l.echantillon, l.resultats.map(x => `${x.nom}${x.slug ? "" : "?"} ${x.pct}`).join(" · "));
    for (const l of uniques.filter(x => x.tour === 2).slice(0, 6)) console.log(l.cle, l.resultats.map(x => `${x.nom} ${x.pct}`).join(" · "));
    const inconnus = new Set(uniques.flatMap(l => l.resultats.filter(x => !x.slug).map(x => x.nom)));
    console.log("Sans fiche :", [...inconnus].join(", "));
    const parAn = uniques.reduce((m: any, l) => (m[l.date_fin.slice(0, 7)] = (m[l.date_fin.slice(0, 7)] || 0) + 1, m), {});
    console.log("Par mois :", JSON.stringify(parAn));
    return;
  }

  const existants: { cle: string }[] = [];
  for (let de = 0; ; de += 1000) {
    const { data } = await supabase.from("sondages").select("cle").eq("source_url", SOURCE).order("cle").range(de, de + 999);
    existants.push(...(data || [])); if (!data || data.length < 1000) break;
  }
  const connues = new Set(existants.map(e => e.cle));
  const sansAlerte = process.env.SONDAGES_SANS_ALERTE === "1";
  const rows = uniques.map(l => ({ ...l, source_url: SOURCE, maj_le: new Date().toISOString(), ...(connues.has(l.cle) ? {} : { notifie: sansAlerte }) }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from("sondages").upsert(rows.slice(i, i + 200), { onConflict: "cle", defaultToNull: false });
    if (error) throw error;
  }
  console.log(`[Sondages] ${rows.filter(r => !connues.has(r.cle)).length} nouvelle(s) hypothèse(s).`);
  // Lignes qui ne sont plus dans la liste (mal lues autrefois, ou retirées par Wikipédia) :
  // effacées, si la lecture du jour est complète (jamais plus de la moitié d'un coup).
  const lues = new Set(rows.map(r => r.cle));
  const perimees = existants.map(e => e.cle).filter(c => !lues.has(c));
  if (perimees.length && (perimees.length <= rows.length / 2 || process.env.SONDAGES_PURGE === "1")) {
    for (let i = 0; i < perimees.length; i += 100) await supabase.from("sondages").delete().eq("source_url", SOURCE).in("cle", perimees.slice(i, i + 100));
    console.log(`[Sondages] ${perimees.length} ligne(s) absente(s) de la liste effacée(s).`);
  } else if (perimees.length) console.warn(`[Sondages] ${perimees.length} ligne(s) absente(s) de la liste : trop pour effacer sans contrôle.`);

  await commanditaires();
  await alerter();
}

/**
 * Loi du 19 juillet 1977 (art. 2) : un sondage publié doit nommer son acheteur. Wikipédia
 * ne le donne pas ; la notice officielle si (« Ifop-Fiducial pour LCI, Le Figaro… »,
 * « Sondage réalisé par Elabe pour BFMTV »). Lue une fois par notice.
 */
async function commanditaires() {
  const { data } = await supabase.from("sondages").select("notice_url").not("notice_url", "is", null).is("commanditaire", null).limit(400);
  const urls = [...new Set((data || []).map(x => x.notice_url as string))];
  if (!urls.length) return;
  const { default: pdf } = await import("pdf-parse/lib/pdf-parse.js" as string);
  let lus = 0;
  for (const url of urls) {
    let acheteur = "";
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA } });
      if (r.ok) acheteur = acheteurDe((await pdf(Buffer.from(await r.arrayBuffer()), { max: 3 })).text);
    } catch { /* notice illisible : on retentera au prochain passage */ }
    // « — » : notice lue sans acheteur repérable ; l'affichage renvoie alors à la notice.
    await supabase.from("sondages").update({ commanditaire: acheteur || "—" }).eq("notice_url", url);
    lus++;
    await new Promise(res => setTimeout(res, 400));
  }
  console.log(`[Sondages] ${lus} notice(s) lue(s) pour le commanditaire.`);
}

/** Un sondage de 1er tour récent et pas encore annoncé → une alerte par abonné. */
async function alerter() {
  // Veille et jour du vote : aucune diffusion. Ces sondages ne seront pas annoncés.
  if (silenceSondages()) { await marquer(); return; }
  const depuis = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const { data: nouveaux } = await supabase.from("sondages").select("id, institut, date_debut, date_fin, echantillon, commanditaire, hypothese, resultats, tour")
    .eq("notifie", false).eq("tour", 1).gte("date_fin", depuis).order("hypothese");
  const parSondage = new Map<string, any[]>();
  for (const s of nouveaux || []) { const k = `${s.institut}|${s.date_fin}`; parSondage.set(k, [...(parSondage.get(k) || []), s]); }
  // Déjà annoncé sous un ancien libellé (« Elabepour BFM TV… » avant la correction de lecture) : pas de deuxième alerte.
  const { data: annonces } = await supabase.from("user_notifications").select("dedup_key").eq("type", "sondage").gte("event_at", depuis).limit(5000);
  const dejaAnnonces = new Set((annonces || []).map(a => { const [i, d] = String(a.dedup_key).replace(/^sondage:/, "").split("|"); return `${norm(i).split(" pour ")[0].replace(/pour .*$/, "").trim()}|${d}`; }));
  for (const k of [...parSondage.keys()]) { const [i, d] = k.split("|"); if (dejaAnnonces.has(`${norm(i)}|${d}`)) parSondage.delete(k); }
  if (!parSondage.size) { await marquer(); return; }

  const { data: abonnes } = await supabase.from("profiles").select("id").in("subscription_tier", ["elite", "pro"]);
  const fmt = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  const rows: any[] = [];
  for (const [k, hyps] of parSondage) {
    const h1 = hyps[0];
    const tete = (h1.resultats as Resultat[]).slice(0, 3).map(x => `${x.nom.split(" ").pop()} ${String(x.pct).replace(".", ",")} %`).join(", ");
    const titre = `Nouveau sondage ${h1.institut} : ${tete}`;
    // Mentions de l'article 2 de la loi de 1977 : acheteur, échantillon, dates, notice.
    const pour = h1.commanditaire && h1.commanditaire !== "—" ? ` pour ${h1.commanditaire}` : "";
    const detail = `Présidentielle 2027, premier tour — sondage ${h1.institut}${pour}${h1.echantillon ? ` auprès de ${Number(h1.echantillon).toLocaleString("fr-FR")} personnes` : ""}, réalisé ${h1.date_debut ? `du ${fmt(h1.date_debut)} ` : ""}au ${fmt(h1.date_fin)}${hyps.length > 1 ? `, ${hyps.length} hypothèses testées` : ""}. Notice consultable auprès de la Commission des sondages.`;
    for (const u of abonnes || []) rows.push({
      user_id: u.id, type: "sondage", title: titre.slice(0, 300), detail, domain: "institutions", importance: 4,
      url: "/presidentielles-2027/#sondages", event_at: h1.date_fin, read: false, dedup_key: `sondage:${k}`,
    });
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from("user_notifications").upsert(rows.slice(i, i + 500), { onConflict: "user_id,dedup_key", ignoreDuplicates: true });
    if (error) { console.warn(`[Sondages] alertes : ${error.message}`); return; }
  }
  console.log(`[Sondages] ${parSondage.size} nouveau(x) sondage(s) annoncé(s) à ${(abonnes || []).length} abonné(s).`);
  await marquer();
}

async function marquer() {
  await supabase.from("sondages").update({ notifie: true }).eq("notifie", false);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
