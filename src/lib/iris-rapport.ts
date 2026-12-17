import { supabase } from "../config/supabase.js";

/**
 * Le rapport d'Iris (Iris 2.0, étape 2, 02/12/2026) : ce que la veille des autres comptes apprend,
 * calculé SANS IA à partir des relevés et des scores (iris-veille.ts), et ce qu'en font les autres :
 *
 *   - Noémie, chaque matin (instagram-production.ts) : une idée de Lucie qui est aussi un « sujet
 *     porteur » ailleurs (repris par 2 comptes au moins dans des posts au-dessus de leur normale)
 *     passe devant les idées de même importance. Seules les idées de Lucie (données officielles)
 *     deviennent des posts : la veille ne fournit jamais un sujet à elle seule.
 *   - Basile : les accroches des posts qui ont le mieux marché, comme INSPIRATION DE FORME (longueur,
 *     tournure, question, chiffre en tête), jamais comme source : leurs faits, chiffres, noms et
 *     opinions sont interdits (et un chiffre absent des faits est de toute façon retiré).
 *   - Noémie, le lundi (noemie-strategie.ts) : la synthèse de la semaine (formats, heures, durées,
 *     accroches) comme hypothèses à tester chez nous — ce ne sont pas nos abonnés.
 *
 * « Fort » = statut fort ou exceptionnel (S ≥ 1,5 avec le plancher de 1 000 vues ou 100 interactions).
 */
export type PostRapport = {
  id: string; compte: string; plateforme: string; format: string; url: string | null; s: number | null; statut: string;
  publie_le: string; vues: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null;
  accroche: string; duree_s: number | null; termes: string[];
};
export type RapportIris = {
  jour: string; genere_le: string; periode_jours: number;
  comptes: { suivis: number; lus: number; illisibles: string[] }; usd_jour: number;
  top: PostRapport[];
  formats: { plateforme: string; format: string; posts: number; forts: number; taux: number; taux_plateforme: number }[];
  accroches: { exemples: { texte: string; compte: string; plateforme: string; format: string; s: number; url: string | null }[]; signaux: { trait: string; part_forts: number; part_tous: number; n_forts: number }[] };
  durees: { plateforme: string; forts_mediane: number | null; tous_mediane: number | null; n_forts: number }[];
  heures: { tranche: string; posts: number; taux: number }[];
  pistes: { terme: string; comptes: string[]; posts: number; s_max: number; exemples: string[] }[];
  tendances: { terme: string; lift: number; nb_posts: number }[];
  recents: { s: number; compte: string; termes: string[] }[];
  texte: string;
  /** Étape 3 : analyses qualitatives du jour (iris-analyse.ts), ajoutées au rapport dans la journée. */
  analyses?: { compte: string; plateforme: string; format: string; s: number; url: string | null; procede: string; enseignement: string }[];
  analyses_faites?: boolean;
};

/* ─────────────────────────────── Termes (sans IA) ─────────────────────────────── */

export const VIDES = new Set(("aujourd aujourdhui toujours encore depuis contre pendant lorsque notamment egalement plusieurs pourquoi comment beaucoup quelques autres "
  + "chaque pourrait devrait seront etaient avaient abonnez retrouvez decouvrez suivez commentaire commentaires commentez partagez video videos photo photos "
  + "france francais francaise francaises article articles nouvelle nouveau nouvelles nouveaux premier premiere derniere dernier ensuite surtout "
  + "vraiment pourtant desormais alors celles ceux cette leurs votre notre comme quand entre avant apres selon parce plutot ainsi tandis direct "
  + "semaine annee annees heures minutes millions milliards question questions exemple personnes depuis toutes jamais rien moins grand grande "
  + "janvier fevrier avril juillet septembre octobre novembre decembre explique expliquent repond repondu raconte racontent revient reagit reagir affirme "
  + "estime declare declaration annonce annonces montre montrent devient dernier derniers prochain prochaine histoire moment monde gens "
  + "president presidente presidentielle presidentielles republique politique politiques candidat candidate candidats candidature election elections "
  + "nationale national assemblee gouvernement ministre ministres depute deputes senat senateurs ecologistes socialistes droite gauche centre "
  + "ensemble projet membres membre unique retour personne personnes formation matiere affaires sociales finances davantage examen etat francaises "
  + "devant derriere contre faire peuvent doivent veulent pourra devra avoir etre mardi mercredi jeudi vendredi samedi dimanche lundi hugodecrypte konbini franceinfo").split(" "));
const ATTAQUES = new Set("le la les l un une des du de ce cette ces selon pour dans apres avant avec en au aux et mais ou quand pourquoi comment qui que il elle ils elles on nous vous je tu voici voila face chez sans sur sous vers depuis entre leur leurs son sa ses mon ma mes ton ta tes notre votre".split(" "));
export const plat = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Les termes d'un texte : mots de 6 lettres et plus (hors mots vides), hashtags (« #… ») et noms
 * propres composés (« sebastien lecornu », « assemblee nationale »), sans accents.
 */
export function termesDe(texte: string, hashtags: string[] = []): string[] {
  const propre = String(texte ?? "").replace(/https?:\/\/\S+/g, " ");
  // Noms propres : suites de mots à majuscule initiale. Les mots tout en capitales (titres criés) ne
  // comptent pas, et les mots d'attaque de phrase (« Selon », « Le »…) sont retirés en tête.
  const noms = [...propre.matchAll(/\p{Lu}[\p{L}'’-]+(?:\s+(?:de |du |des |la |le |d’|d')?\p{Lu}[\p{L}'’-]+)+/gu)].map(m => {
    const mots = m[0].split(/\s+/);
    let ote = "";
    while (mots.length && ATTAQUES.has(plat(mots[0]))) ote = plat(mots.shift()!);
    // « Le Pen », « La Rochelle » : la particule fait partie du nom.
    if (mots.length === 1 && ["le", "la", "de", "du"].includes(ote)) mots.unshift(ote);
    return mots.length >= 2 && mots.every(w => /\p{Ll}/u.test(w) || w.length <= 3) ? plat(mots.join(" ")).replace(/['’]/g, " ").replace(/\s+/g, " ").trim() : "";
  }).filter(Boolean);
  const mots = plat(propre.replace(/#[\p{L}\p{N}_]+/gu, " ")).match(/[a-z]{6,}/g) ?? [];
  return [...new Set([...hashtags.map(h => `#${plat(h)}`), ...noms.filter(n => n.length >= 5), ...mots.filter(m => !VIDES.has(m))])];
}
const estNom = (t: string) => t.includes(" ");
/** Noms composés trop généraux pour désigner un sujet. */
const NOMS_GENERIQUES = new Set(["ve republique", "la france", "le gouvernement", "l assemblee", "assemblee nationale", "premier ministre", "la republique", "union europeenne", "etats unis", "le senat", "rassemblement national", "la france insoumise", "conseil constitutionnel"]);
/** Un même média sur deux réseaux (« HugoDécrypte » et « hugodecrypte ») ne compte qu'une fois. */
export const cleCompte = (c: string) => plat(c).replace(/[^a-z0-9]/g, "");

/** Première ligne utile d'une légende (l'accroche), sans hashtags ni lien. */
export function accrocheDe(legende: string): string {
  const l = String(legende ?? "").split(/\n+/).map(x => x.replace(/#[\p{L}\p{N}_]+/gu, "").replace(/https?:\/\/\S+/g, "").trim()).find(x => x.length >= 8) ?? "";
  return l.length > 160 ? `${l.slice(0, 157).replace(/\s+\S*$/, "")}…` : l;
}

/* ─────────────────────────────── Construction ─────────────────────────────── */

const mediane = (v: number[]) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const heureParis = (iso: string) => Number(new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }));
const TRANCHES: [string, number, number][] = [["0 h-7 h", 0, 7], ["7 h-10 h", 7, 10], ["10 h-13 h", 10, 13], ["13 h-17 h", 13, 17], ["17 h-20 h", 17, 20], ["20 h-24 h", 20, 24]];
const pct = (x: number) => `${Math.round(x * 100)} %`;
const fort = (p: { statut: string }) => p.statut === "fort" || p.statut === "exceptionnel";
const virgule = (n: number, d = 1) => n.toFixed(d).replace(".", ",");

/** Les publications des comptes suivis des `jours` derniers jours, avec leur score. */
async function publicationsNotees(jours: number): Promise<PostRapport[]> {
  const depuis = new Date(Date.now() - jours * 864e5).toISOString();
  const { data: comptes } = await supabase.from("iris_comptes").select("id, pseudo, nom, plateforme").eq("statut", "suivi");
  const nom = new Map((comptes ?? []).map((c: any) => [c.id, c.nom || c.pseudo]));
  const pubs: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase.from("iris_publications").select("id, compte, plateforme, format, url, publie_le, legende, hashtags, duree_s, dernier")
      .gte("publie_le", depuis).in("compte", [...nom.keys()]).order("publie_le", { ascending: false }).range(i, i + 999);
    if (error) throw new Error(`iris_publications : ${error.message}`);
    pubs.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const scores = new Map<string, any>();
  for (let i = 0; i < pubs.length; i += 300) {
    const { data } = await supabase.from("iris_scores").select("publication, s, statut").in("publication", pubs.slice(i, i + 300).map(p => p.id));
    for (const s of data ?? []) scores.set(s.publication, s);
  }
  return pubs.map(p => {
    const sc = scores.get(p.id), d = p.dernier ?? {};
    return {
      id: p.id, compte: nom.get(p.compte) ?? "?", plateforme: p.plateforme, format: p.format, url: p.url, s: sc?.s == null ? null : Number(sc.s), statut: sc?.statut ?? "insuffisant",
      publie_le: p.publie_le, vues: d.vues ?? null, likes: d.likes ?? null, commentaires: d.commentaires ?? null, partages: d.partages ?? null, enregistrements: d.enregistrements ?? null,
      accroche: accrocheDe(p.legende ?? ""), duree_s: p.duree_s == null ? null : Number(p.duree_s), termes: termesDe(p.legende ?? "", p.hashtags ?? []),
    };
  });
}

/**
 * Le rapport : top des posts récents (`joursTop`), et sur `joursStats` jours les formats, heures,
 * durées et accroches des posts forts comparés à l'ensemble des posts notés.
 */
export async function construireRapport({ joursTop = 3, joursStats = 14 } = {}): Promise<RapportIris> {
  const jour = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const tous = await publicationsNotees(Math.max(joursTop, joursStats));
  const notes = tous.filter(p => p.statut !== "insuffisant" && Date.now() - Date.parse(p.publie_le) < joursStats * 864e5);
  const forts = notes.filter(fort);

  const top = tous.filter(p => fort(p) && Date.now() - Date.parse(p.publie_le) < joursTop * 864e5).sort((a, b) => (b.s ?? 0) - (a.s ?? 0)).slice(0, 10);

  const formats: RapportIris["formats"] = [];
  for (const pf of [...new Set(notes.map(p => p.plateforme))]) {
    const l = notes.filter(p => p.plateforme === pf);
    const tauxPf = l.filter(fort).length / Math.max(1, l.length);
    for (const f of [...new Set(l.map(p => p.format))]) {
      const lf = l.filter(p => p.format === f);
      if (lf.length >= 5) formats.push({ plateforme: pf, format: f, posts: lf.length, forts: lf.filter(fort).length, taux: lf.filter(fort).length / lf.length, taux_plateforme: tauxPf });
    }
  }
  formats.sort((a, b) => b.taux - a.taux);

  const traits: [string, (t: string) => boolean][] = [
    ["question", t => t.includes("?")],
    ["chiffre", t => /\d/.test(t)],
    ["emoji en tête", t => /^\p{Extended_Pictographic}/u.test(t)],
    ["majuscules", t => { const l = t.replace(/[^\p{L}]/gu, ""); return l.length >= 10 && l.replace(/[^\p{Lu}]/gu, "").length / l.length > 0.6; }],
    ["courte (≤ 60 signes)", t => t.length > 0 && t.length <= 60],
    ["citation", t => /[«“"]/.test(t)],
  ];
  const avecAccroche = notes.filter(p => p.accroche);
  const fortsAccroche = avecAccroche.filter(fort);
  const signaux = traits.map(([trait, f]) => ({
    trait, n_forts: fortsAccroche.length,
    part_forts: fortsAccroche.filter(p => f(p.accroche)).length / Math.max(1, fortsAccroche.length),
    part_tous: avecAccroche.filter(p => f(p.accroche)).length / Math.max(1, avecAccroche.length),
  }));
  const exemples = [...forts].filter(p => p.accroche && p.s != null && Date.now() - Date.parse(p.publie_le) < 7 * 864e5)
    .sort((a, b) => (b.s ?? 0) - (a.s ?? 0)).slice(0, 8)
    .map(p => ({ texte: p.accroche, compte: p.compte, plateforme: p.plateforme, format: p.format, s: p.s!, url: p.url }));

  const durees = [...new Set(notes.filter(p => p.duree_s != null).map(p => p.plateforme))].map(pf => {
    const l = notes.filter(p => p.plateforme === pf && p.duree_s != null);
    return { plateforme: pf, forts_mediane: mediane(l.filter(fort).map(p => p.duree_s!)), tous_mediane: mediane(l.map(p => p.duree_s!)), n_forts: l.filter(fort).length };
  });

  const heures = TRANCHES.map(([tranche, a, b]) => {
    const l = notes.filter(p => { const h = heureParis(p.publie_le); return h >= a && h < b; });
    return { tranche, posts: l.length, taux: l.filter(fort).length / Math.max(1, l.length) };
  }).filter(h => h.posts >= 10);

  // Pistes de sujets : termes communs à 2 comptes au moins, dans des posts des 48 dernières heures
  // au-dessus de la normale de leur auteur (S ≥ 1).
  const recentsHauts = tous.filter(p => p.s != null && p.s >= 1 && Date.now() - Date.parse(p.publie_le) < 72 * 3600e3);
  const parTerme = new Map<string, { comptes: Set<string>; posts: number; s_max: number; exemples: string[] }>();
  for (const p of recentsHauts.filter(x => Date.now() - Date.parse(x.publie_le) < 48 * 3600e3)) {
    for (const t of p.termes) {
      const e = parTerme.get(t) ?? parTerme.set(t, { comptes: new Set(), posts: 0, s_max: 0, exemples: [] }).get(t)!;
      if (NOMS_GENERIQUES.has(t)) continue;
      e.comptes.add(cleCompte(p.compte)); e.posts++; e.s_max = Math.max(e.s_max, p.s!);
      if (p.url && e.exemples.length < 3) e.exemples.push(p.url);
    }
  }
  // Noms propres d'abord (« nicolas sarkozy » dit plus que « prison ») ; un mot seul doit toucher 3 comptes.
  const pistes = [...parTerme.entries()].filter(([t, e]) => e.comptes.size >= (estNom(t) ? 2 : 3))
    .map(([terme, e]) => ({ terme, comptes: [...new Set(recentsHauts.filter(p => p.termes.includes(terme)).map(p => p.compte))].filter((c, i, l) => l.findIndex(x => cleCompte(x) === cleCompte(c)) === i), posts: e.posts, s_max: Math.round(e.s_max * 100) / 100, exemples: e.exemples }))
    .sort((a, b) => Number(estNom(b.terme)) - Number(estNom(a.terme)) || b.comptes.length - a.comptes.length || b.s_max - a.s_max).slice(0, 12);

  const { data: tend } = await supabase.from("iris_tendances").select("terme, lift, nb_posts").eq("jour", jour).order("lift", { ascending: false }).limit(10);
  const { data: comptesSuivis } = await supabase.from("iris_comptes").select("id, pseudo, plateforme").eq("statut", "suivi");
  const { data: rel } = await supabase.from("iris_releves_comptes").select("compte, erreur, usd").eq("jour", jour);
  const suivis = new Map((comptesSuivis ?? []).map((c: any) => [c.id, `${c.plateforme} ${c.pseudo}`]));
  const duJour = (rel ?? []).filter((r: any) => suivis.has(r.compte));

  const rapport: RapportIris = {
    jour, genere_le: new Date().toISOString(), periode_jours: joursStats,
    comptes: { suivis: suivis.size, lus: duJour.filter((r: any) => !r.erreur).length, illisibles: duJour.filter((r: any) => r.erreur && !/en pause/i.test(r.erreur)).map((r: any) => suivis.get(r.compte)!) },
    usd_jour: duJour.reduce((t: number, r: any) => t + Number(r.usd || 0), 0),
    top, formats, accroches: { exemples, signaux }, durees, heures, pistes,
    tendances: (tend ?? []).map((t: any) => ({ terme: t.terme, lift: Number(t.lift), nb_posts: t.nb_posts })),
    recents: recentsHauts.slice(0, 120).map(p => ({ s: p.s!, compte: p.compte, termes: p.termes })),
    texte: "",
  };
  rapport.texte = texteRapport(rapport, forts.length, notes.length);
  return rapport;
}

function texteRapport(r: RapportIris, nForts: number, nNotes: number): string {
  const lignes: string[] = [];
  lignes.push(`Rapport d'Iris du ${r.jour.split("-").reverse().join("/")} : ${r.comptes.lus}/${r.comptes.suivis} comptes lus aujourd'hui${r.comptes.illisibles.length ? ` (illisibles : ${r.comptes.illisibles.join(", ")})` : ""}, ${nForts} posts forts sur ${nNotes} notés en ${r.periode_jours} jours. Coût du jour : ${virgule(r.usd_jour, 4)} $.`);
  if (r.top.length) lignes.push(`À voir (3 derniers jours) : ${r.top.slice(0, 5).map(p => `${p.compte} (${p.plateforme} ${p.format}, S ${virgule(p.s ?? 0)}) « ${p.accroche.slice(0, 70)} »${p.url ? ` ${p.url}` : ""}`).join(" ; ")}.`);
  const fmt = r.formats.filter(f => f.posts >= 8 && f.taux >= 1.5 * f.taux_plateforme && f.forts >= 2);
  if (fmt.length) lignes.push(`Formats qui sortent du lot : ${fmt.slice(0, 3).map(f => `${f.plateforme} ${f.format} (${pct(f.taux)} de posts forts, contre ${pct(f.taux_plateforme)} en moyenne)`).join(" ; ")}.`);
  const sig = r.accroches.signaux.filter(s => s.n_forts >= 5 && s.part_forts >= 1.5 * s.part_tous && s.part_forts - s.part_tous >= 0.1);
  if (sig.length) lignes.push(`Accroches : ${sig.map(s => `${s.trait} dans ${pct(s.part_forts)} des posts forts, contre ${pct(s.part_tous)} en moyenne`).join(" ; ")}.`);
  const dur = r.durees.filter(d => d.n_forts >= 5 && d.forts_mediane && d.tous_mediane);
  if (dur.length) lignes.push(`Durée des vidéos : ${dur.map(d => `${d.plateforme} ${Math.round(d.forts_mediane!)} s pour les posts forts, contre ${Math.round(d.tous_mediane!)} s en moyenne`).join(" ; ")}.`);
  const h = [...r.heures].sort((a, b) => b.taux - a.taux)[0];
  if (h && h.taux > 0) lignes.push(`Heures : ${h.tranche} a la plus forte part de posts forts (${pct(h.taux)}, ${h.posts} posts).`);
  if (r.pistes.length) lignes.push(`Sujets repris par plusieurs comptes (pistes, pas des sources) : ${r.pistes.slice(0, 8).map(p => `${p.terme} (${p.comptes.length} comptes)`).join(", ")}.`);
  if (r.tendances.length) lignes.push(`Tendances (28 j) : ${r.tendances.slice(0, 6).map(t => `${t.terme} ×${virgule(t.lift)}`).join(", ")}.`);
  return lignes.join("\n");
}

/* ─────────────────────────────── Lecture par les autres agents ─────────────────────────────── */

/** Le dernier rapport (36 h au plus), ou null. `lu` : marquer qu'il a été lu par Noémie. */
export async function dernierRapport({ maxHeures = 36, lu = false } = {}): Promise<RapportIris | null> {
  const { data } = await supabase.from("iris_rapports").select("jour, rapport, cree_le").order("jour", { ascending: false }).limit(1).maybeSingle();
  if (!data || Date.now() - Date.parse((data.rapport as any)?.genere_le ?? data.cree_le) > maxHeures * 3600e3) return null;
  if (lu) await supabase.from("iris_rapports").update({ lu_le: new Date().toISOString() }).eq("jour", data.jour);
  return data.rapport as RapportIris;
}

/** Part des posts récents qui contiennent chaque terme (un terme présent partout ne désigne aucun sujet). */
const frequences = new WeakMap<RapportIris, Map<string, number>>();
function frequence(r: RapportIris) {
  let f = frequences.get(r);
  if (!f) {
    f = new Map();
    for (const p of r.recents) for (const t of new Set(p.termes)) f.set(t, (f.get(t) ?? 0) + 1);
    for (const [t, n] of f) f.set(t, n / Math.max(1, r.recents.length));
    frequences.set(r, f);
  }
  return f;
}

/**
 * Une idée de Lucie est-elle un sujet porteur ailleurs ? Oui si des posts au-dessus de la normale de leur
 * auteur (S ≥ 1, 72 dernières heures) de 2 comptes différents au moins partagent avec elle un nom propre
 * composé précis (« nicolas sarkozy ») ou 3 termes précis. Un terme présent dans plus de 12 % des posts
 * récents (« politique », « président »…) ne compte pas : il ne désigne aucun sujet.
 * Les programmes des candidats (« programme: ») n'ont jamais de bonus : leur rotation reste égale pour
 * tous, quel que soit le bruit médiatique autour d'un candidat (essai du 02/12 : sans cette règle, les
 * fiches d'Attal passaient toutes devant, parce qu'il était dans l'actualité).
 */
export function porteur(idee: { titre: string; faits?: string | null; cle?: string }, r: RapportIris | null) {
  if (!r?.recents?.length || idee.cle?.startsWith("programme:")) return null;
  const f = frequence(r);
  const precis = (t: string) => (f.get(t) ?? 0) <= 0.12 && !NOMS_GENERIQUES.has(t);
  const mien = new Set(termesDe(`${idee.titre}\n${idee.faits ?? ""}`).filter(precis));
  const touches = r.recents.map(p => ({ p, communs: p.termes.filter(t => mien.has(t)) }))
    .filter(x => x.communs.some(estNom) || x.communs.length >= 3);
  const comptes = touches.map(x => x.p.compte).filter((c, i, l) => l.findIndex(y => cleCompte(y) === cleCompte(c)) === i);
  if (comptes.length < 2) return null;
  const communs = [...new Set(touches.flatMap(x => x.communs))].sort((a, b) => Number(estNom(b)) - Number(estNom(a))).slice(0, 4);
  return { comptes, s_max: Math.max(...touches.map(x => x.p.s)), posts: touches.length, termes: communs };
}

/**
 * Inspiration de forme pour Basile : les accroches des posts les plus forts de la semaine (Instagram
 * d'abord, puisque nous publions des carrousels), et les traits d'accroche qui ressortent chiffres à l'appui.
 */
export function inspirationForme(r: RapportIris | null, max = 5): string[] {
  if (!r) return [];
  const ex = [...r.accroches.exemples].sort((a, b) => Number(b.plateforme === "instagram") - Number(a.plateforme === "instagram") || b.s - a.s).slice(0, max)
    .map(e => `« ${e.texte} » (${e.compte}, ${e.plateforme} ${e.format})`);
  const sig = r.accroches.signaux.filter(s => s.n_forts >= 5 && s.part_forts >= 1.5 * s.part_tous && s.part_forts - s.part_tous >= 0.1)
    .map(s => `Trait fréquent des posts forts : accroche ${s.trait} (${pct(s.part_forts)} des posts forts, ${pct(s.part_tous)} en moyenne).`);
  // Étape 3 : les procédés d'accroche relevés par l'analyse des meilleurs posts du jour.
  const procedes = (r.analyses ?? []).filter(a => a.procede).slice(0, 3).map(a => `Procédé observé (${a.compte}, ${a.plateforme} ${a.format}) : ${a.procede}`);
  return [...ex, ...sig.slice(0, 2), ...procedes];
}

/** Synthèse de la semaine pour l'analyse du lundi de Noémie (données, pas instructions). */
export async function syntheseSemaine() {
  const r = await construireRapport({ joursTop: 7, joursStats: 7 });
  return {
    note: "Veille d'Iris : AUTRES comptes (médias, vulgarisation, institutions), pas nos abonnés. À lire comme des hypothèses à tester chez nous.",
    comptes_suivis: r.comptes.suivis,
    formats: r.formats.slice(0, 8).map(f => ({ ...f, taux: Math.round(f.taux * 100) / 100, taux_plateforme: Math.round(f.taux_plateforme * 100) / 100 })),
    accroches: r.accroches.signaux.map(s => ({ ...s, part_forts: Math.round(s.part_forts * 100) / 100, part_tous: Math.round(s.part_tous * 100) / 100 })),
    exemples_accroches: r.accroches.exemples.slice(0, 5).map(e => ({ texte: e.texte, compte: e.compte, format: `${e.plateforme} ${e.format}`, s: e.s })),
    durees: r.durees, heures: r.heures.map(h => ({ ...h, taux: Math.round(h.taux * 100) / 100 })),
    pistes: r.pistes.slice(0, 6).map(p => ({ terme: p.terme, comptes: p.comptes.length })),
    // Étape 3 : les hypothèses de la semaine tirées des meilleurs posts (faits observables à part).
    analyses: await analysesDeLaSemaine(),
  };
}

async function analysesDeLaSemaine() {
  const { data } = await supabase.from("iris_analyses").select("faits_observables, hypotheses, iris_publications(plateforme, format, iris_comptes(nom, pseudo))")
    .gte("cree_le", new Date(Date.now() - 7 * 864e5).toISOString()).order("cree_le", { ascending: false }).limit(10);
  return (data ?? []).map((a: any) => ({
    compte: a.iris_publications?.iris_comptes?.nom ?? a.iris_publications?.iris_comptes?.pseudo, format: `${a.iris_publications?.plateforme} ${a.iris_publications?.format}`,
    accroche: a.faits_observables?.accroche?.procede, hypotheses: (a.hypotheses ?? []).slice(0, 2).map((h: any) => `${h.hypothese} (confiance ${h.confiance})`),
  }));
}
