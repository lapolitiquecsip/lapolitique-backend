import { createHash } from "node:crypto";
import { supabase } from "../config/supabase.js";
import { igGet, instagram } from "./instagram.js";
import { lireCompte, type CompteLu } from "./social/lecteurs.js";
import { chercherTikTok, enFrancais } from "./social/chasse.js";
import { aRegarder, bilanRecettes } from "./iris-recettes.js";

/**
 * Iris 4 (26/12/2026, demande d'Hippolyte) : « des sujets éprouvés par la concurrence, on prend ceux qui marchent ».
 * Ici, AUCUNE IA : ce fichier prouve par les chiffres quels sujets marchent ; Iris (ChatGPT) choisit ensuite, et le script
 * refuse tout sujet dont les preuves n'existent pas.
 *
 *   sources    : comptes Instagram suivis (API officielle, gratuite, chaque jour) ; le jour de l'analyse, recherche TikTok
 *                dans la niche et grands comptes TikTok (Treg, poste « analyste », 0,50 $ par mois au plus).
 *   vivier     : tous leurs posts de politique française des 21 derniers jours, chacun face à la normale de SON compte
 *                (même famille : carrousel ou vidéo). Taux de percée par personnalité et par thème : les échecs comptent aussi.
 *   noter      : le potentiel d'un sujet (fort | moyen | pari), calculé sur les preuves citées, jamais donné par l'IA.
 *   pronostics : ce que nos posts ont vraiment donné face au potentiel annoncé.
 */
export type Personne = { nom: string; slug: string };
export type Famille = "carrousel" | "video";
export type Preuve = {
  ref: string; origine: "concurrent" | "recherche" | "nous"; compte: string; reseau: string; famille: Famille; publie: string; url: string | null;
  mesure: "vues" | "likes"; valeur: number; x: number; base: string; personnes: string[]; themes: string[]; accroche: string;
  partages_pour_mille: number | null; enregistrements_pour_mille: number | null; miniature?: string | null;
};
export type Potentiel = "fort" | "moyen" | "pari";

const JOUR = 864e5;
const PERCEE = 1.8;          // une percée = au moins 1,8 fois la normale du compte
const FENETRE = 21;          // jours regardés
const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const norme = (t: unknown) => ` ${sansAccents(String(t ?? "")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const mediane = (v: number[]) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const r1 = (x: number) => Math.round(x * 10) / 10;
const pm = (a: any, v: any) => a == null || !v ? null : r1((Number(a) / Number(v)) * 1000);
const refDe = (cle: string) => `p-${createHash("sha1").update(cle).digest("hex").slice(0, 7)}`;
/** Le même média sur deux réseaux ne compte qu'une fois (hugodecrypte, @hugodecrypte_). */
export const cleCompte = (c: string) => norme(c).replace(/ /g, "").replace(/(officiel|official|media|off|fr|france)$/g, "").replace(/\d+$/, "");

export const THEMES: Record<string, RegExp> = {
  "logement": / (logement|logements|loyer|loyers|locataire|locataires|proprietaire|proprietaires|immobilier|hlm) /,
  "salaires et pouvoir d'achat": / (salaire|salaires|smic|pouvoir d achat|prime|primes|heures sup|heures supplementaires|inflation|carburant|essence) /,
  "retraites": / (retraite|retraites|retraites|age legal|pension|pensions) /,
  "impôts": / (impot|impots|taxe|taxes|fiscalite|tva|csg|isf|zucman|heritage|succession|successions) /,
  "travail et chômage": / (travail|chomage|cdi|cdd|35 heures|emploi|emplois|france travail|rsa) /,
  "immigration": / (immigration|immigre|immigres|migrants|sans papiers|oqtf|asile|frontieres|nationalite) /,
  "sécurité et justice": / (securite|police|policiers|justice|prison|prisons|delinquance|narcotrafic|peine|peines|violences) /,
  "santé": / (sante|hopital|hopitaux|medecin|medecins|medicaments|secu|securite sociale|fin de vie|deserts medicaux) /,
  "jeunes et école": / (jeunes|jeunesse|etudiant|etudiants|ecole|college|lycee|professeurs|parcoursup|permis de conduire|service militaire) /,
  "écologie et énergie": / (ecologie|climat|nucleaire|eoliennes|energie|electricite|zfe|pesticides|agriculteurs|agriculture) /,
  "dette et budget": / (dette|budget|deficit|plf|49 3|milliards d economies) /,
  "Europe et défense": / (defense|armee|otan|ukraine|russie|union europeenne|bruxelles|europe|mercosur) /,
  "élus et institutions": / (deputes|depute|senateurs|senateur|assemblee nationale|referendum|constitution|motion de censure|dissolution|privileges|indemnite) /,
  "sondages": / (sondage|sondages|intentions de vote|second tour|premier tour) /,
  "parcours et portrait": / (parcours|qui est|biographie|portrait|son histoire|d ou vient) /,
};
/** Politique française : un mot net suffit ; « loi », « ministre », « 2027 » seuls trompent (Miss France 2027, ministre argentin). */
const NET = / (presidentielle|presidentielles|assemblee nationale|depute|deputes|senateur|senateurs|motion de censure|projet de loi|proposition de loi|elysee|matignon|macron|premier ministre|budget de l etat|dette publique|politique francaise|49 3) /;
const FLOU = / (loi|lois|senat|ministre|ministres|gouvernement|referendum|2027|vote|votee|adopte|dissolution|candidat|candidats) /g;
const ETRANGER = / (israel|israelien|israelienne|knesset|netanyahou|argentin|argentine|milei|trump|etats unis|americain|americaine|belgique|belge|quebec|canada|suisse|maroc|algerie|tebboune|russie|poutine|kremlin|chine|allemagne|allemand|espagne|italie|royaume uni|britannique|turquie|iran|miss france|miss) /;
const politique = (l: unknown) => { const t = norme(l); return !ETRANGER.test(t) && (NET.test(t) || new Set(t.match(FLOU) ?? []).size >= 2); };
/** Un nom de famille qui est aussi un prénom ou un mot courant : il faut le nom complet. */
const AMBIGUS = new Set(["philippe", "bertrand", "royal", "faure", "brun", "maurel", "mathieu", "robert", "dupont"]);
export function personnesDans(texte: unknown, gens: Personne[]): string[] {
  const t = norme(texte), colle = t.replace(/ /g, "");
  return gens.filter(g => {
    const n = norme(g.nom), famille = norme(g.nom.split(/\s+/).slice(1).join(" ")), seul = famille.trim();
    if (t.includes(n) || colle.includes(n.replace(/ /g, ""))) return true;   // « #edouardphilippe »
    return seul.length > 4 && !AMBIGUS.has(seul) && t.includes(famille);
  }).map(g => g.nom);
}
export const themesDans = (texte: unknown) => { const t = norme(texte); return Object.entries(THEMES).filter(([, re]) => re.test(t)).map(([k]) => k); };
const mots = (t: string) => new Set(norme(t).trim().split(" ").filter(m => m.length >= 6 && !/^(programme|portrait|candidat|candidats|presidentielle|france|francais|politique|proposent|propose|vraiment|president)$/.test(m)));

/* ─────────────── Relever les sources ─────────────── */

const etat = async (cle: string): Promise<any> => (await supabase.from("qg_etat").select("valeur").eq("cle", cle).maybeSingle()).data?.valeur ?? {};
const poser = (cle: string, valeur: unknown) => supabase.from("qg_etat").upsert({ cle, valeur, maj_le: new Date().toISOString() });

type Ranger = (c: any, lu: CompteLu, jour: string) => Promise<number>;
const pause = /budget|pause|pas de jeton/;

/** Comptes Instagram suivis : gratuits, une fois par jour. */
export async function releverInstagram(jour: string, ranger: Ranger): Promise<string> {
  const { data } = await supabase.from("iris_comptes").select("id, plateforme, pseudo, nom, abonnes").eq("projet", "lpcs").eq("plateforme", "instagram").eq("statut", "suivi");
  const file = [...(data ?? [])]; let lus = 0; const rates: string[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c = file.shift(); c; c = file.shift()) {
      const lu = await lireCompte("instagram", c.pseudo, "analyste");
      await ranger(c, lu, jour).then(() => { if (lu.ok) lus++; else rates.push(c!.pseudo); }).catch(() => rates.push(c!.pseudo));
    }
  }));
  return `${lus} comptes Instagram lus${rates.length ? `, illisibles : ${rates.join(", ")}` : ""}`;
}

/** 01/01/2027 : chaque matin, trois recherches tournées vers les vidéos fabriquées (« si … est élu », programmes, lois) pour
 *  découvrir des comptes de motion design politique. Le serveur regarde ensuite leurs couvertures (videos-choc/concurrents.py). */
const DECOUVERTE = ["si élu président 2027 ce qui change", "programme candidat 2027 mesures", "nouvelle loi ce qui change pour toi", "comparatif programmes présidentielle 2027", "présidentielle 2027 carte de France",
  "qui est candidat présidentielle 2027", "politique française expliquée en 60 secondes", "budget 2027 expliqué", "sondage présidentielle 2027"];
export async function chercherComptes(jour: string): Promise<string> {
  const avant = await etat("iris_recherche_lpcs"), rang = Number(avant.rang_decouverte ?? 0); let usd = 0, n = 0, erreur = "";
  const garde = new Map<string, any>(((avant.videos ?? []) as any[]).filter(v => Date.now() - Date.parse(v.publie_le) < FENETRE * JOUR).map(v => [v.id, v]));
  for (const q of [0, 1, 2].map(i => DECOUVERTE[(rang + i) % DECOUVERTE.length])) {
    const r = await chercherTikTok(q, "analyste", 7);
    usd += r.usd;
    if (r.erreur) { erreur = r.erreur; if (pause.test(r.erreur)) break; }
    for (const v of r.videos) if (v.auteur && v.publie_le && enFrancais(v)) { n++; garde.set(v.post_id, videoDe(v)); }
  }
  const videos = [...garde.values()].sort((a, b) => (b.vues ?? 0) - (a.vues ?? 0)).slice(0, 350);
  await poser("iris_recherche_lpcs", { ...avant, videos, rang_decouverte: rang + 3, decouverte_le: jour });
  return `3 recherches de nouveaux comptes (${n} vidéos, ${usd.toFixed(4)} $)${erreur ? ` — ${erreur}` : ""}`;
}
const videoDe = (v: any) => ({
  id: v.post_id, url: v.url, auteur: v.auteur, abonnes: v.auteur_abonnes, publie_le: v.publie_le, duree_s: v.duree_s, legende: v.legende.slice(0, 260), miniature: v.miniature,
  vues: v.vues, partages: v.partages, enregistrements: v.enregistrements,
});

/** Le jour de l'analyse : ce que TikTok fait percer dans la niche (recherche), puis les grands comptes. S'arrête au budget. */
export async function releverTikTok(jour: string, gens: Personne[], ranger: Ranger): Promise<{ texte: string; usd: number }> {
  const avant = await etat("iris_recherche_lpcs");
  // 2 recherches fixes, puis 4 noms : les candidats que les autres font percer en ce moment, puis un tour des suivants.
  const rang = Number(avant.rang ?? 0), noms = gens.map(g => g.nom);
  const tour = noms.length ? [0, 1].map(i => noms[(rang + i) % noms.length]) : [];
  const chauds = ((avant.chauds ?? []) as string[]).filter(n => noms.includes(n) && !tour.includes(n)).slice(0, 2);
  const requetes = ["présidentielle 2027 programme", "loi votée assemblée nationale", ...chauds.map(n => `${n} 2027`), ...tour.map(n => `${n} 2027`)];
  let usd = 0; const trouvees: any[] = []; const erreurs: string[] = [];
  for (const q of requetes) {
    const r = await chercherTikTok(q, "analyste", 7);
    usd += r.usd;
    if (r.erreur) { erreurs.push(r.erreur); if (pause.test(r.erreur)) break; }
    for (const v of r.videos) if (v.auteur && v.publie_le && enFrancais(v)) trouvees.push(videoDe(v));
  }
  const garde = new Map<string, any>(((avant.videos ?? []) as any[]).filter(v => Date.now() - Date.parse(v.publie_le) < FENETRE * JOUR).map(v => [v.id, v]));
  for (const v of trouvees) garde.set(v.id, v);
  const videos = [...garde.values()].sort((a, b) => (b.vues ?? 0) - (a.vues ?? 0)).slice(0, 350);
  await poser("iris_recherche_lpcs", { ...avant, jour, rang: rang + 2, requetes, videos, usd, erreurs });
  const { data } = await supabase.from("iris_comptes").select("id, plateforme, pseudo, nom, abonnes").eq("projet", "lpcs").eq("plateforme", "tiktok").eq("statut", "suivi");
  // Déjà lus gratuitement ce matin par le serveur (source « tiktok_page ») : on ne paie pas une seconde lecture.
  const { data: faits } = await supabase.from("iris_releves_comptes").select("compte").eq("jour", jour).is("erreur", null);
  const deja = new Set((faits ?? []).map((f: any) => f.compte));
  let lus = 0;
  for (const c of data ?? []) {
    if (deja.has(c.id)) { lus++; continue; }
    const lu = await lireCompte("tiktok", c.pseudo, "analyste");
    usd += lu.usd;
    if (lu.ok === false) { erreurs.push(`@${c.pseudo} : ${lu.raison}`); if (pause.test(lu.raison)) break; continue; }
    await ranger(c, lu, jour); lus++;
  }
  return { usd, texte: `${requetes.length} recherches TikTok (${trouvees.length} vidéos), ${lus} grands comptes${erreurs.length ? ` — ${erreurs.slice(0, 3).join(" ; ")}` : ""}` };
}

/* ─────────────── Le vivier ─────────────── */

async function toutes(f: (a: number, b: number) => PromiseLike<{ data: any[] | null; error: any }>) {
  const l: any[] = [];
  for (let i = 0; ; i += 1000) { const { data, error } = await f(i, i + 999); if (error) throw new Error(error.message); l.push(...(data ?? [])); if ((data?.length ?? 0) < 1000) return l; }
}
/** Un carrousel photo TikTok est rendu comme une « vidéo » de 0 seconde. */
export const familleDe = (reseau: string, format: string | null, duree: number | null): Famille | null =>
  reseau === "tiktok" ? (duree === 0 ? "carrousel" : "video") : format === "carrousel" ? "carrousel" : format === "reel" || format === "video" ? "video" : null;

export async function construireVivier(gens: Personne[], nous: any[]) {
  const { data: comptes } = await supabase.from("iris_comptes").select("id, pseudo, plateforme").eq("projet", "lpcs").in("statut", ["suivi", "analyste"]).in("plateforme", ["tiktok", "instagram"]);
  const parId = new Map((comptes ?? []).map((c: any) => [c.id, c]));
  const pubs = parId.size ? await toutes((a, b) => supabase.from("iris_publications").select("compte, post_id, url, publie_le, format, duree_s, legende, miniature, dernier")
    .in("compte", [...parId.keys()]).gte("publie_le", new Date(Date.now() - 45 * JOUR).toISOString()).order("post_id").range(a, b)) : [];
  const groupes = new Map<string, any[]>();
  for (const p of pubs) {
    const c = parId.get(p.compte), fam = familleDe(c.plateforme, p.format, p.duree_s);
    if (!fam) continue;
    p.c = c; p.fam = fam;
    p.mesure = p.dernier?.vues != null ? "vues" : p.dernier?.likes != null ? "likes" : null;
    if (!p.mesure) continue;
    p.valeur = Number(p.dernier[p.mesure]);
    const k = `${p.compte}|${fam}|${p.mesure}`;
    groupes.set(k, [...(groupes.get(k) ?? []), p]);
  }
  const tous: Preuve[] = [];
  const recent = (d: string) => Date.now() - Date.parse(d) < FENETRE * JOUR;
  const accroche = (l: string) => Array.from(String(l || "").replace(/\s+/g, " ").trim()).slice(0, 170).join("");
  for (const g of groupes.values()) {
    const normale = mediane(g.map(p => p.valeur));
    if (g.length < 6 || !normale) continue;   // pas de normale fiable : on ne juge pas
    for (const p of g) {
      if (!recent(p.publie_le)) continue;
      const personnes = personnesDans(p.legende, gens);
      if (!personnes.length && !politique(p.legende)) continue;
      tous.push({
        ref: refDe(`${p.c.plateforme}:${p.post_id}`), origine: "concurrent", compte: `@${p.c.pseudo}`, reseau: p.c.plateforme, famille: p.fam, publie: String(p.publie_le).slice(0, 10), url: p.url,
        mesure: p.mesure, valeur: p.valeur, x: r1(p.valeur / normale), base: `normale du compte : ${Math.round(normale)} ${p.mesure}`, personnes, themes: themesDans(p.legende), accroche: accroche(p.legende),
        partages_pour_mille: pm(p.dernier.partages, p.dernier.vues), enregistrements_pour_mille: pm(p.dernier.enregistrements, p.dernier.vues), miniature: p.miniature,
      });
    }
  }
  const connus = new Set(tous.map(t => t.url));
  const suivis = new Set((comptes ?? []).map((c: any) => cleCompte(c.pseudo)));
  const recherche = await etat("iris_recherche_lpcs");
  for (const v of (recherche.videos ?? []) as any[]) {
    if (!recent(v.publie_le) || connus.has(v.url) || suivis.has(cleCompte(v.auteur)) || !v.vues || !v.abonnes) continue;
    const personnes = personnesDans(v.legende, gens);
    if (!personnes.length && !politique(v.legende)) continue;
    // Auteur inconnu : ses abonnés servent de repère (plancher 5 000, sinon un compte vide paraît toujours percer).
    tous.push({
      ref: refDe(`tiktok:${v.id}`), origine: "recherche", compte: `@${v.auteur}`, reseau: "tiktok", famille: familleDe("tiktok", null, v.duree_s)!, publie: String(v.publie_le).slice(0, 10), url: v.url,
      mesure: "vues", valeur: v.vues, x: r1(v.vues / Math.max(5000, v.abonnes)), base: `vues ÷ abonnés (${v.abonnes})`, personnes, themes: themesDans(v.legende), accroche: accroche(v.legende),
      partages_pour_mille: pm(v.partages, v.vues), enregistrements_pour_mille: pm(v.enregistrements, v.vues), miniature: v.miniature,
    });
  }
  for (const p of nous) {
    const fam = familleDe(p.plateforme, p.format, p.duree_s), v = p.dernier?.vues;
    const memes = nous.filter(q => q.plateforme === p.plateforme && familleDe(q.plateforme, q.format, q.duree_s) === fam && Number(q.dernier?.age_h ?? 0) >= 48).map(q => Number(q.dernier?.vues ?? NaN));
    const n = mediane(memes);
    if (!fam || !v || !n || memes.length < 4 || Date.now() - Date.parse(p.publie_le) > 45 * JOUR) continue;
    tous.push({
      ref: refDe(`${p.plateforme}:${p.post_id}`), origine: "nous", compte: "nous", reseau: p.plateforme, famille: fam, publie: String(p.publie_le).slice(0, 10), url: p.url, mesure: "vues", valeur: v, x: r1(v / n),
      base: `notre normale : ${Math.round(n)} vues`, personnes: personnesDans(p.legende, gens), themes: themesDans(p.legende), accroche: accroche(p.legende),
      partages_pour_mille: pm(p.dernier.partages, v), enregistrements_pour_mille: pm(p.dernier.enregistrements, v), miniature: p.miniature,
    });
  }
  const assez = (t: Preuve) => t.origine === "nous" || (t.mesure === "likes" ? t.valeur >= 800 : t.valeur >= 8000);
  // Sans personnalité ni thème reconnu, le post ne peut prouver aucun sujet (tombe égyptienne, fait divers à l’Élysée) : écarté.
  const percees = tous.filter(t => t.x >= PERCEE && assez(t) && (t.origine === "nous" || t.personnes.length || t.themes.length)).sort((a, b) => Math.min(b.x, 30) * (Date.parse(b.publie) > Date.now() - 8 * JOUR ? 1.5 : 1) - Math.min(a.x, 30) * (Date.parse(a.publie) > Date.now() - 8 * JOUR ? 1.5 : 1));
  // Au plus 6 percées par compte : un seul compte très actif ne doit pas remplir le vivier.
  const parCompte = new Map<string, number>();
  const retenues = percees.filter(t => { if (t.origine === "nous") return true; const k = cleCompte(t.compte), n = parCompte.get(k) ?? 0; parCompte.set(k, n + 1); return n < 6; }).slice(0, 70);
  const autres = tous.filter(t => t.origine !== "nous");
  const bilan = (l: Preuve[]) => {
    const p = l.filter(t => t.x >= PERCEE && assez(t));
    const fam = (f: Famille) => { const k = l.filter(t => t.famille === f); return k.length ? { posts: k.length, percees: k.filter(t => t.x >= PERCEE && assez(t)).length, x_median: r1(mediane(k.map(t => t.x))!) } : null; };
    const j7 = l.filter(t => Date.parse(t.publie) > Date.now() - 8 * JOUR).length;
    return { posts: l.length, comptes: new Set(l.map(t => cleCompte(t.compte))).size, percees: p.length, comptes_qui_percent: new Set(p.map(t => cleCompte(t.compte))).size, x_median: r1(mediane(l.map(t => t.x)) ?? 0),
      posts_7_derniers_jours: j7, posts_avant: l.length - j7, carrousel: fam("carrousel"), video: fam("video"), meilleures: p.sort((a, b) => b.x - a.x).slice(0, 5).map(t => t.ref) };
  };
  const tri = (o: [string, ReturnType<typeof bilan>][]) => Object.fromEntries(o.filter(([, b]) => b.posts >= 2).sort((a, b) => b[1].comptes_qui_percent - a[1].comptes_qui_percent || b[1].percees - a[1].percees));
  const personnes = tri(gens.map(g => [g.nom, bilan(autres.filter(t => t.personnes.includes(g.nom)))]));
  const themes = tri(Object.keys(THEMES).map(k => [k, bilan(autres.filter(t => t.themes.includes(k)))]));
  await poser("iris_recherche_lpcs", { ...recherche, chauds: Object.keys(personnes).slice(0, 4) });
  // Les recettes : la même construction refaite sur plusieurs personnalités. Leurs meilleurs posts restent toujours citables.
  const recettes = bilanRecettes(autres, t => t.x >= PERCEE && assez(t), norme, cleCompte);
  const cites = new Set(retenues.map(t => t.ref));
  for (const ref of recettes.flatMap(r => r.meilleures)) if (!cites.has(ref)) { cites.add(ref); retenues.push(tous.find(t => t.ref === ref)!); }
  const vivier = { le: new Date().toISOString(), posts_juges: autres.length, comptes_lus: new Set(autres.map(t => cleCompte(t.compte))).size, percees: retenues, personnes, themes, recettes };
  await poser("iris_vivier_lpcs", vivier);
  return vivier;
}
export const lireVivier = () => etat("iris_vivier_lpcs");

/* ─────────────── Noter un sujet ─────────────── */

export function noterSujet(sujet: string, refs: string[], vivier: any, gens: Personne[]) {
  const connues = new Map<string, Preuve>((vivier.percees ?? []).map((p: Preuve) => [p.ref, p]));
  const inconnues = refs.filter(r => !connues.has(r));
  const ps = [...new Set(refs)].map(r => connues.get(r)).filter((p): p is Preuve => !!p);
  const qui = personnesDans(sujet, gens), quoi = themesDans(sujet), m = mots(sujet);
  const surLeSujet = ps.filter(p => p.personnes.some(n => qui.includes(n)) || p.themes.some(t => quoi.includes(t)) || [...mots(p.accroche)].some(x => m.has(x)));
  const dehors = surLeSujet.filter(p => p.origine !== "nous");
  const comptes = new Set(dehors.map(p => cleCompte(p.compte))).size, nous = surLeSujet.some(p => p.origine === "nous");
  // « Fort » : si le sujet nomme quelqu’un, au moins 2 percées doivent parler de cette personne (un thème commun ne suffit pas).
  const directes = qui.length ? dehors.filter(p => p.personnes.some(n => qui.includes(n))) : dehors;
  const potentiel: Potentiel | null = directes.length >= 2 && ((dehors.length >= 3 && comptes >= 2) || (nous && comptes >= 2)) ? "fort"
    : comptes >= 2 || nous || (dehors.length >= 1 && ps.length >= 2) ? "moyen" : dehors.length ? "pari" : null;
  const top = [...surLeSujet].sort((a, b) => b.x - a.x);
  return {
    potentiel, inconnues, hors_sujet: ps.filter(p => !surLeSujet.includes(p)).map(p => p.ref),
    preuves: top.slice(0, 5).map(({ ref, compte, reseau, famille, url, x, mesure, valeur, base, accroche }) => ({ ref, compte, reseau, famille, url, x, mesure, valeur, base, accroche })),
    resume: top.length ? resumer(surLeSujet, comptes, nous) : "aucune preuve",
  };
}

/* ─────────────── Le bulletin d'Iris : annoncé / constaté ─────────────── */

/** `x72(post)` = résultat à 72 h face à notre normale, ou null s'il est trop tôt. */
/** « 5 posts sur ce sujet ont percé chez 2 comptes ; le plus vu : 925 300 vues (@games_leaks) » */
function resumer(l: Preuve[], comptes: number, nous: boolean): string {
  const m = [...l].sort((a, b) => (b.mesure === "vues" ? b.valeur : 0) - (a.mesure === "vues" ? a.valeur : 0))[0];
  const chez = comptes ? `chez ${comptes} compte${comptes > 1 ? "s" : ""}${nous ? " et chez nous" : ""}` : "chez nous";
  return `${l.length} post${l.length > 1 ? "s" : ""} sur ce sujet ${l.length > 1 ? "ont" : "a"} percé ${chez} ; le plus ${m.mesure === "vues" ? "vu" : "aimé"} : ${m.valeur.toLocaleString("fr-FR")} ${m.mesure === "vues" ? "vues" : "j'aime"} (${m.compte})`;
}

export async function pronostics(nous: any[], gens: Personne[], x72: (p: any) => number | null) {
  const h = ((await etat("iris_sujets_historique")).sujets ?? []) as any[];
  const suivis = h.filter(s => Date.parse(s.jour) < Date.now()).slice(-40).map(s => {
    const qui = personnesDans(s.sujet, gens), m = mots(s.sujet);
    const posts = nous.filter(p => {
      const ecart = Date.parse(p.publie_le) - Date.parse(`${s.jour}T12:00:00Z`);
      if (Math.abs(ecart) > 2.5 * JOUR || familleDe(p.plateforme, p.format, p.duree_s) !== s.format) return false;
      return qui.length ? personnesDans(p.legende, gens).some(n => qui.includes(n)) : [...mots(p.legende ?? "")].some(x => m.has(x));
    }).map(p => ({ reseau: p.plateforme, url: p.url, vues: p.dernier?.vues ?? null, x_normale_72h: x72(p) }));
    return { jour: s.jour, sujet: s.sujet, format: s.format, recette: s.recette, potentiel: s.potentiel, poste: posts.length > 0, posts };
  });
  const parPotentiel = Object.fromEntries(["fort", "moyen", "pari"].map(k => {
    const v = suivis.filter(s => s.potentiel === k).flatMap(s => s.posts.map(p => p.x_normale_72h)).filter((x): x is number => x != null);
    return [k, v.length ? { posts_mesures: v.length, au_dessus_de_la_normale: v.filter(x => x > 1).length, x_median: mediane(v) } : null];
  }));
  return { suivis, par_potentiel: parPotentiel };
}
export async function noterHistorique(posts: any[], cycle: string) {
  const h = ((await etat("iris_sujets_historique")).sujets ?? []) as any[];
  const jours = new Set(posts.map(p => p.jour));
  const garde = h.filter(s => !(jours.has(s.jour) || s.jour > (posts[posts.length - 1]?.jour ?? "")));   // une réserve remplacée n'a jamais été annoncée
  await poser("iris_sujets_historique", { sujets: [...garde, ...posts.map(p => ({ jour: p.jour, sujet: p.sujet, format: p.format, recette: p.remake?.recette, potentiel: p.potentiel, cycle }))].slice(-200) });
}

/* ─────────────── Les images à regarder ─────────────── */

/** Les visuels de nos derniers posts et des meilleurs carrousels concurrents (API officielle, gratuite). */
export async function visuels(vivier: any, nous: any[]) {
  const ig = await instagram();
  const lots: { nom: string; titre: string; url: string | null; images: string[]; video: string | null; ref?: string; page?: string }[] = [];
  const refParUrl = new Map<string, string>((vivier.percees ?? []).filter((p: Preuve) => p.url).map((p: Preuve) => [p.url!, p.ref]));
  const champs = "permalink,media_type,media_url,thumbnail_url,caption,timestamp,children{media_url,media_type}";
  const lot = (m: any, nom: string, titre: string) => ({
    nom, titre, url: m.permalink, ref: refParUrl.get(m.permalink), images: m.media_type === "CAROUSEL_ALBUM" ? (m.children?.data ?? []).filter((c: any) => c.media_type !== "VIDEO" && c.media_url).slice(0, 10).map((c: any) => c.media_url) : [m.thumbnail_url].filter(Boolean),
    video: m.media_type === "VIDEO" ? m.media_url ?? null : null,
  });
  if (ig) {
    const r: any = await igGet(`${ig.compte}/media`, { fields: champs, limit: "40" }).catch(() => null);
    const recents = (r?.data ?? []).filter((m: any) => Date.now() - Date.parse(m.timestamp) < 10 * JOUR).slice(0, 6);
    recents.forEach((m: any, i: number) => lots.push(lot(m, `nous-${i + 1}`, `NOUS · ${String(m.timestamp).slice(0, 10)} · ${String(m.caption ?? "").slice(0, 80)}`)));
    // Nos posts qui ont percé, même plus anciens : des modèles aussi.
    const gagnants = (r?.data ?? []).filter((m: any) => !recents.includes(m) && refParUrl.has(m.permalink)).slice(0, 2);
    gagnants.forEach((m: any, i: number) => lots.push(lot(m, `nous-succes-${i + 1}`, `NOTRE SUCCÈS · ${refParUrl.get(m.permalink)} · ${String(m.caption ?? "").slice(0, 80)}`)));
    const vus = new Set<string>(); let n = 0;
    for (const p of (vivier.percees ?? []) as Preuve[]) {
      if (n >= 5) break;
      if (p.origine !== "concurrent" || p.reseau !== "instagram" || vus.has(p.compte)) continue;
      vus.add(p.compte);
      const b: any = await igGet(ig.compte, { fields: `business_discovery.username(${p.compte.slice(1)}){media.limit(40){${champs.replace("thumbnail_url,", "")}}}` }).catch(() => null);
      const m = (b?.business_discovery?.media?.data ?? []).find((x: any) => x.permalink === p.url);
      if (!m || (!m.media_url && !m.children)) continue;
      n++; lots.push(lot(m, `concurrent-${n}`, `${p.compte} · ×${p.x} · ${p.ref} · ${p.accroche.slice(0, 80)}`));
    }
  }
  // 26/12 : les vidéos qui percent, ouvertes image par image avec leurs paroles (lues sur la page publique, rien n'est gardé).
  aRegarder(vivier).forEach((p, i) => lots.push({ nom: `modele-${i + 1}`, titre: `${p.compte} · ${p.valeur} ${p.mesure} · ×${p.x} · ${p.ref} · ${p.accroche.slice(0, 80)}`, url: p.url, ref: p.ref, images: p.miniature ? [p.miniature] : [], video: null, page: p.url! }));
  const mur = (l: any[]) => l.filter(x => x.miniature).slice(0, 12).map(x => x.miniature as string);
  lots.push({ nom: "mur-nous", titre: "NOS DERNIÈRES COUVERTURES", url: null, images: mur(nous), video: null });
  lots.push({ nom: "mur-concurrents", titre: "LES COUVERTURES QUI PERCENT AILLEURS", url: null, images: mur((vivier.percees ?? []).filter((p: Preuve) => p.origine !== "nous")), video: null });
  return lots.filter(l => l.images.length || l.video);
}
