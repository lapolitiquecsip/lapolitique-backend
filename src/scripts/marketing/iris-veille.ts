import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { analyserDuJour, leconsDeLaSemaine } from "../../lib/iris-analyse.js";
import { construireRapport, termesDe, type RapportIris } from "../../lib/iris-rapport.js";
import { aExecuter, aRevoir, demander, executee, noter, passage } from "../../lib/qg.js";
import { lireCompte, urlCompte, type CompteLu, type Plateforme } from "../../lib/social/lecteurs.js";
import { releverSoldes } from "../../lib/soldes.js";

/**
 * Iris 2.0 — la veille des autres comptes, étape 1 : collecte et scores (02/12/2026).
 *
 * Décision d'Hippolyte : 1 $ par mois AU PLUS (poste « veille » de budget-claude.ts). Instagram par
 * l'API officielle (gratuit), TikTok et LinkedIn par Treg (≈ 0,0005 $ et 0,001 $ par compte et par
 * jour) : environ 0,30 $ par mois pour la liste de départ.
 *
 *   --proposer : inscrit la liste de départ, lit chaque compte (vérification = premier relevé) et
 *                envoie la liste sur WhatsApp. ✅ = suivre tous ces comptes ; ✏️ « retire tiktok
 *                konbini » / « ajoute instagram @compte » = liste corrigée et renvoyée ; ❌ = rien.
 *   ÉTAPE 3 (02/12) : dès 9 h (quota Gemini gratuit remis à zéro), les 6 meilleurs posts du rapport sont
 *     analysés (iris-analyse.ts : faits observables / hypothèses), puis ajoutés au rapport et au QG ;
 *     le dimanche, Iris propose sur WhatsApp 1 à 3 leçons de forme tirées de la semaine (✅ = rangées
 *     dans instagram_lecons, source « analyse » avec preuve.origine « veille » : Noémie les lit le lundi,
 *     Basile les reçoit en inspiration). `--analyser`, `--lecons` : tout de suite.
 *   --rapport  : refait le rapport du jour (iris-rapport.ts) sur les données déjà relevées.
 *   --scores   : recalcule scores et tendances sur les données déjà relevées (aucun appel payant).
 *   (sans option) : applique les décisions d'Hippolyte ; puis UNE fois par jour, le matin (premier
 *                passage entre 5 h et 13 h, heure de Paris) : relevé des comptes suivis, scores de
 *                surperformance, tendances, puis le RAPPORT du jour (étape 2) rangé dans iris_rapports
 *                et résumé dans le QG, avant la préparation de Noémie (8 h 10). `--forcer` : relevé
 *                même si déjà fait.
 *
 * Score (sans IA, reproductible) : chaque publication est comparée à SON auteur, même format, même
 * âge (tranches < 24 h, 24-72 h, 3-7 j, > 7 j), en écart robuste sur le logarithme :
 * z = (log(1+x) − médiane) / (1,4826 × écart absolu médian), sur ses 30 dernières publications (10 au
 * moins). S = 0,4·z(vues) + 0,4·z(engagement) + 0,2·z(vitesse) ; sans vues : 0,6·z(engagement) +
 * 0,4·z(commentaires). Engagement = likes + 2·commentaires + 3·partages + 3·enregistrements.
 * S ≥ 2 = exceptionnel, S ≥ 1,5 = fort, avec un plancher de 1 000 vues ou 100 interactions.
 *
 * Une publication concurrente n'est JAMAIS une source factuelle : la veille sert la forme (formats,
 * accroches, design) et signale des sujets porteurs, qui ne deviennent des posts que s'ils
 * correspondent à une donnée officielle (étapes 2 et 3).
 */
const AGENT = "tache:back:instagram-apprentissage.yml";   // Iris dans le QG
const ACTION = "valider_veille_comptes";
const FORCER = process.argv.includes("--forcer");
const PROPOSER = process.argv.includes("--proposer");
const SCORES = process.argv.includes("--scores");   // recalcul des scores et tendances seulement (sans relevé)
const RAPPORT = process.argv.includes("--rapport");   // refait le rapport du jour (sans relevé ni appel payant)
const ANALYSER = process.argv.includes("--analyser"); // analyses du jour (étape 3) tout de suite
const LECONS = process.argv.includes("--lecons");     // leçons de la semaine proposées tout de suite
const ACTION_LECONS = "valider_lecons_veille";
const PRIX: Record<Plateforme, number> = { instagram: 0, tiktok: 0.0005, linkedin: 0.001 };

const paris = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
const aujourdhui = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/**
 * Liste de départ (02/12) : comptes qui expliquent l'actualité et la politique à un public jeune,
 * médias généralistes de toutes sensibilités, chaînes parlementaires et institutions. Aucun compte
 * militant, aucun média banni (lib medias-bannis). Instagram vérifié gratuitement le 02/12.
 */
const DEPART: { plateforme: Plateforme; pseudo: string; categorie: string }[] = [
  ...["hugodecrypte", "brutofficiel", "konbini", "loopsider"].map(p => ({ plateforme: "instagram" as const, pseudo: p, categorie: "vulgarisation" })),
  ...["lemondefr", "franceinfo", "leparisien", "20minutesfrance", "lefigaro", "tf1info", "ouestfrance", "lesechos", "afpfr"].map(p => ({ plateforme: "instagram" as const, pseudo: p, categorie: "generaliste" })),
  ...["publicsenat", "lcp_an"].map(p => ({ plateforme: "instagram" as const, pseudo: p, categorie: "politique" })),
  ...["assembleenationale", "gouvernementfr"].map(p => ({ plateforme: "instagram" as const, pseudo: p, categorie: "institution" })),
  // TikTok et LinkedIn vérifiés par Treg le 02/12 (Contexte, Acteurs publics, HugoDécrypte et Public Sénat
  // introuvables sur LinkedIn sous ces noms ; Brut = brutofficiel, 20 Minutes = 20minutesfrance sur TikTok).
  ...["hugodecrypte", "brutofficiel", "konbini", "franceinfo", "lemondefr", "20minutesfrance", "lefigaro", "publicsenat", "lcp_an"].map(p => ({ plateforme: "tiktok" as const, pseudo: p, categorie: ["publicsenat", "lcp_an"].includes(p) ? "politique" : ["hugodecrypte", "brutofficiel", "konbini"].includes(p) ? "vulgarisation" : "generaliste" })),
  // LinkedIn retiré le 02/12 à la demande d'Hippolyte (lecteur gardé dans lecteurs.ts : le-monde, le-figaro,
  // france-info, les-echos, konbini lisibles à 0,001 $). Pour y revenir : ✏️ « ajoute linkedin le-monde ».
];

type Compte = { id: string; plateforme: Plateforme; pseudo: string; nom: string | null; statut: string; categorie: string | null; abonnes: number | null };
type Instantane = { vues: number | null; likes: number | null; commentaires: number | null; partages: number | null; enregistrements: number | null; age_h: number; le: string; vitesse: number | null };

/** La raison d'un échec de lecture (null si la lecture a réussi). */
const raisonDe = (lu: CompteLu) => (lu.ok === false ? lu.raison : null);
/** Lecture non tentée par choix (Treg en pause) : jamais comptée comme compte illisible. */
export const EN_PAUSE = /en pause/i;
const tranche = (h: number) => (h < 24 ? "<24h" : h < 72 ? "24-72h" : h < 168 ? "3-7j" : ">7j");
const engagement = (x: Partial<Instantane>) => {
  const v = [x.likes, x.commentaires, x.partages, x.enregistrements];
  return v.every(n => n == null) ? null : (x.likes ?? 0) + 2 * (x.commentaires ?? 0) + 3 * (x.partages ?? 0) + 3 * (x.enregistrements ?? 0);
};
const millions = (n: number | null) => n == null ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n);

/* ─────────────────────────────── Enregistrement d'un relevé ─────────────────────────────── */

async function enregistrer(c: Compte, lu: CompteLu, jour: string): Promise<number> {
  await supabase.from("iris_releves_comptes").upsert({
    compte: c.id, jour, abonnes: lu.ok ? lu.abonnes : null, nb_posts: lu.ok ? lu.nb_posts : null,
    lus: lu.ok ? lu.publications.length : 0, source: lu.source, usd: lu.usd, erreur: raisonDe(lu),
  }, { onConflict: "compte,jour" });
  if (lu.ok === false) return 0;
  await supabase.from("iris_comptes").update({ nom: c.nom ?? lu.nom, abonnes: lu.abonnes ?? c.abonnes, maj_le: new Date().toISOString() }).eq("id", c.id);
  const pubs = lu.publications.filter(p => p.post_id);
  if (!pubs.length) return 0;
  const { data: avant } = await supabase.from("iris_publications").select("post_id, dernier, par_tranche").eq("plateforme", c.plateforme).in("post_id", pubs.map(p => p.post_id));
  const connus = new Map((avant ?? []).map((a: any) => [a.post_id, a]));
  const maintenant = new Date();
  const lignes = pubs.map(p => {
    const age_h = p.publie_le ? Math.max(0, (maintenant.getTime() - Date.parse(p.publie_le)) / 3600e3) : 9999;
    const ancien = connus.get(p.post_id);
    const prec: Instantane | null = ancien?.dernier ?? null;
    // Vitesse : vues (à défaut engagement) gagnées par heure depuis le relevé précédent.
    let vitesse: number | null = null;
    if (prec?.le) {
      const dh = (maintenant.getTime() - Date.parse(prec.le)) / 3600e3;
      const a = p.vues ?? engagement(p), b = prec.vues ?? engagement(prec);
      if (dh >= 1 && a != null && b != null) vitesse = Math.max(0, (a - b) / dh);
    }
    const inst: Instantane = { vues: p.vues, likes: p.likes, commentaires: p.commentaires, partages: p.partages, enregistrements: p.enregistrements, age_h: Math.round(age_h * 10) / 10, le: maintenant.toISOString(), vitesse };
    return {
      plateforme: c.plateforme, post_id: p.post_id, compte: c.id, url: p.url, publie_le: p.publie_le, format: p.format,
      legende: p.legende.slice(0, 4000), hashtags: p.hashtags.slice(0, 40), duree_s: p.duree_s, miniature: p.miniature,
      dernier: inst, precedent: prec, par_tranche: { ...(ancien?.par_tranche ?? {}), [tranche(age_h)]: inst },
    };
  });
  const { data: ecrites, error } = await supabase.from("iris_publications").upsert(lignes, { onConflict: "plateforme,post_id" }).select("id, post_id");
  if (error) throw new Error(`iris_publications : ${error.message}`);
  const id = new Map((ecrites ?? []).map((e: any) => [e.post_id, e.id]));
  await supabase.from("iris_releves").insert(lignes.filter(l => id.has(l.post_id)).map(l => ({
    publication: id.get(l.post_id), releve_le: l.dernier.le, age_h: l.dernier.age_h, vues: l.dernier.vues, likes: l.dernier.likes,
    commentaires: l.dernier.commentaires, partages: l.dernier.partages, enregistrements: l.dernier.enregistrements,
  })));
  return lignes.filter(l => !connus.has(l.post_id)).length;
}

/* ─────────────────────────────── Liste des comptes ─────────────────────────────── */

async function proposer() {
  const { data: connus } = await supabase.from("iris_comptes").select("plateforme, pseudo");
  const deja = new Set((connus ?? []).map((c: any) => `${c.plateforme}:${c.pseudo}`));
  const nouveaux = DEPART.filter(d => !deja.has(`${d.plateforme}:${d.pseudo}`));
  if (nouveaux.length) await supabase.from("iris_comptes").insert(nouveaux.map(d => ({ ...d, url: urlCompte(d.plateforme, d.pseudo), statut: "propose", ajoute_par: "iris" })));

  const { data: proposes } = await supabase.from("iris_comptes").select("*").eq("statut", "propose").order("plateforme").order("cree_le");
  const jour = aujourdhui();
  const { data: lusAujourdhui } = await supabase.from("iris_releves_comptes").select("compte, erreur").eq("jour", jour);
  const dejaLu = new Map((lusAujourdhui ?? []).map((r: any) => [r.compte, r.erreur]));
  const retenus: Compte[] = [];
  let usd = 0;
  for (const c of (proposes ?? []) as Compte[]) {
    // Vérification = premier relevé (l'historique commence tout de suite). Déjà lu aujourd'hui : pas relu.
    if (dejaLu.has(c.id) && !dejaLu.get(c.id)) { retenus.push(c); continue; }
    const lu = await lireCompte(c.plateforme, c.pseudo);
    usd += lu.usd;
    await enregistrer(c, lu, jour);
    if (lu.ok) { retenus.push({ ...c, nom: c.nom ?? lu.nom, abonnes: lu.abonnes ?? c.abonnes }); console.log(`✓ ${c.plateforme} ${c.pseudo} : ${lu.nom} (${millions(lu.abonnes)}), ${lu.publications.length} publications`); continue; }
    const raison = raisonDe(lu) ?? "?";
    console.log(`✗ ${c.plateforme} ${c.pseudo} : ${raison}`);
    // Budget épuisé ou panne réseau : le compte reste proposé, on réessaiera.
    if (!/budget|réseau|pas de jeton|en pause/.test(raison)) await supabase.from("iris_comptes").update({ statut: "refuse", notes: `illisible le ${jour} : ${raison}`.slice(0, 300) }).eq("id", c.id);
  }
  if (!retenus.length) { console.log("Aucun compte à proposer."); return; }
  const { count } = await supabase.from("qg_demandes").select("id", { count: "exact", head: true }).eq("action", ACTION);
  const parPlateforme = (["instagram", "tiktok", "linkedin"] as Plateforme[]).map(p => {
    const l = retenus.filter(c => c.plateforme === p);
    if (!l.length) return "";
    const cout = l.length * PRIX[p] * 30;
    return `${p.toUpperCase()} (${l.length} comptes, ${cout ? `≈ ${cout.toFixed(2).replace(".", ",")} $ par mois` : "gratuit"})\n${l.map(c => `• ${c.pseudo} — ${c.nom ?? "?"}${c.abonnes ? `, ${millions(c.abonnes)} abonnés` : ""} (${c.categorie ?? "?"})`).join("\n")}`;
  }).filter(Boolean);
  const mois = retenus.reduce((t, c) => t + PRIX[c.plateforme] * 30, 0);
  await demander({
    agent: AGENT, equipe: "marketing", action: ACTION, cle: `iris-comptes-v${(count ?? 0) + 1}`,
    titre: `Iris : ${retenus.length} comptes à suivre pour la veille (≈ ${mois.toFixed(2).replace(".", ",")} $ par mois)`,
    resume: `Relevé chaque matin : publications, vues, réactions ; scores des posts qui sortent du lot. Plafond 1 $ par mois. ✅ = suivre tous ces comptes · ✏️ « retire tiktok konbini » ou « ajoute instagram @compte » · ❌ = rien.`,
    apercu: {
      texte: `${parPlateforme.join("\n\n")}\n\nCoût estimé : ${mois.toFixed(2).replace(".", ",")} $ par mois (plafond 1 $). Vérification faite aujourd'hui : ${usd.toFixed(4)} $.\n✅ = suivre tous ces comptes · ✏️ « retire tiktok konbini » / « ajoute instagram @compte » · ❌ = rien.`,
      ids: retenus.map(c => c.id),
    },
    risque: "faible",
    expire_dans_heures: 7 * 24,
  });
  console.log(`Liste envoyée : ${retenus.length} comptes, ≈ ${mois.toFixed(2)} $ par mois (vérification : ${usd.toFixed(4)} $).`);
}

/** Décisions d'Hippolyte sur la liste (WhatsApp ou QG). */
async function decisions() {
  for (const d of await aExecuter(AGENT, ACTION)) {
    const ids: string[] = ((d.apercu as any)?.ids ?? []).filter(Boolean);
    const { data } = await supabase.from("iris_comptes").update({ statut: "suivi", maj_le: new Date().toISOString() }).in("id", ids).eq("statut", "propose").select("id");
    await executee(d, { suivis: data?.length ?? 0 });
    console.log(`Liste validée : ${data?.length ?? 0} comptes suivis.`);
  }
  for (const d of (await aRevoir(AGENT)).filter(x => x.action === ACTION)) {
    const consigne = (d.commentaire ?? "").replace(/📎\s*\S+/g, " ");
    let changes = 0;
    for (const m of consigne.matchAll(/(?:retire|enl[eè]ve|supprime|sans)\s+(?:(instagram|insta|tiktok|linkedin)\s+)?@?([\w.\-]+)/giu)) {
      let q = supabase.from("iris_comptes").update({ statut: "refuse", notes: `retiré par Hippolyte le ${aujourdhui()}` }).ilike("pseudo", m[2]);
      if (m[1]) q = q.eq("plateforme", m[1].toLowerCase().startsWith("insta") ? "instagram" : m[1].toLowerCase());
      await q; changes++;
    }
    for (const m of consigne.matchAll(/(?:ajoute|rajoute|suis|\+)\s+(instagram|insta|tiktok|linkedin)\s+@?([\w.\-]+)/giu)) {
      const plateforme = m[1].toLowerCase().startsWith("insta") ? "instagram" : (m[1].toLowerCase() as Plateforme);
      await supabase.from("iris_comptes").upsert({ plateforme, pseudo: m[2], url: urlCompte(plateforme as Plateforme, m[2]), statut: "propose", ajoute_par: "hippolyte" }, { onConflict: "plateforme,pseudo" });
      changes++;
    }
    await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true, changements: changes } }).eq("id", d.id);
    if (!changes) {
      await noter({ agent: AGENT, equipe: "marketing", genre: "attention", demande: d.id, message: `Consigne sur la veille non comprise : « ${consigne.slice(0, 160)} ». Écris par exemple « retire tiktok konbini » ou « ajoute instagram @compte ».` });
      continue;
    }
    await proposer();
  }
}

/* ─────────────────────────────── Relevé du jour ─────────────────────────────── */

async function collecter(): Promise<{ lus: number; essais: number; nouvelles: number; usd: number; budget: boolean; erreurs: string[] }> {
  const jour = aujourdhui();
  const { data: comptes } = await supabase.from("iris_comptes").select("*").eq("statut", "suivi");
  const { data: faits } = await supabase.from("iris_releves_comptes").select("compte, erreur").eq("jour", jour);
  const reussis = new Set((faits ?? []).filter((f: any) => !f.erreur).map((f: any) => f.compte));
  let lus = 0, essais = 0, nouvelles = 0, usd = 0, budget = false;
  const erreurs: string[] = [];
  for (const c of (comptes ?? []) as Compte[]) {
    if (reussis.has(c.id) && !FORCER) continue;
    essais++;
    const lu = await lireCompte(c.plateforme, c.pseudo);
    usd += lu.usd;
    // 17/12/2026 : Treg en pause VOULUE (14/12) = comptes TikTok/LinkedIn mis de côté, pas une panne.
    // Rien n'est enregistré : ni « illisible » dans le rapport, ni alarme, ni co-CEO qui s'inquiète.
    if (EN_PAUSE.test(raisonDe(lu) ?? "")) { essais--; continue; }
    try { nouvelles += await enregistrer(c, lu, jour); } catch (e) { erreurs.push(`${c.plateforme} ${c.pseudo} : ${(e as Error).message}`); continue; }
    if (lu.ok) lus++;
    else if (/budget/.test(raisonDe(lu) ?? "")) budget = true;
    else erreurs.push(`${c.plateforme} ${c.pseudo} : ${raisonDe(lu)}`);
  }
  return { lus, essais, nouvelles, usd, budget, erreurs };
}

/* ─────────────────────────────── Scores ─────────────────────────────── */

const mediane = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
/** Écart robuste de x à la série, sur log(1+·) ; null sans 10 valeurs. */
function ecart(x: number | null | undefined, serie: (number | null | undefined)[]) {
  const v = serie.filter((n): n is number => n != null && Number.isFinite(n)).map(n => Math.log1p(Math.max(0, n)));
  if (x == null || v.length < 10) return null;
  const m = mediane(v), mad = mediane(v.map(n => Math.abs(n - m)));
  return { z: (Math.log1p(Math.max(0, x)) - m) / (1.4826 * Math.max(mad, 0.05)), m, mad, n: v.length };
}
const groupeFormat = (f: string) => (["reel", "video"].includes(f) ? "video" : ["carrousel", "image"].includes(f) ? "image" : "texte");

async function toutesPublications(depuisJours: number) {
  const depuis = new Date(Date.now() - depuisJours * 864e5).toISOString();
  const sortie: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase.from("iris_publications").select("id, compte, plateforme, format, publie_le, legende, hashtags, dernier, par_tranche")
      .gte("publie_le", depuis).order("publie_le", { ascending: false }).range(i, i + 999);
    if (error) throw new Error(`iris_publications : ${error.message}`);
    sortie.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return sortie;
}

async function scorer() {
  const { data: suivis } = await supabase.from("iris_comptes").select("id").eq("statut", "suivi");
  const ok = new Set((suivis ?? []).map((c: any) => c.id));
  const pubs = (await toutesPublications(120)).filter(p => ok.has(p.compte) && p.dernier);
  const parCompte = new Map<string, any[]>();
  for (const p of pubs) (parCompte.get(p.compte) ?? parCompte.set(p.compte, []).get(p.compte)!).push(p);
  const recentes = pubs.filter(p => Date.now() - Date.parse(p.publie_le) < 14 * 864e5);
  const lignes = recentes.map(p => {
    const t = tranche(p.dernier.age_h), g = groupeFormat(p.format);
    const autres = (parCompte.get(p.compte) ?? []).filter(o => o.id !== p.id && o.par_tranche?.[t]);
    let base = autres.filter(o => groupeFormat(o.format) === g).slice(0, 30), formatBase = g;
    if (base.length < 10) { base = autres.slice(0, 30); formatBase = "tous"; }
    const snaps: Instantane[] = base.map(o => o.par_tranche[t]);
    const x: Instantane = p.dernier;
    const z = {
      vues: ecart(x.vues, snaps.map(s => s.vues)),
      engagement: ecart(engagement(x), snaps.map(s => engagement(s))),
      commentaires: ecart(x.commentaires, snaps.map(s => s.commentaires)),
      vitesse: ecart(x.vitesse, snaps.map(s => s.vitesse)),
    };
    const poids: [keyof typeof z, number][] = z.vues ? [["vues", 0.4], ["engagement", 0.4], ["vitesse", 0.2]] : [["engagement", 0.6], ["commentaires", 0.4]];
    const dispo = poids.filter(([k]) => z[k]);
    const total = dispo.reduce((t, [, w]) => t + w, 0);
    const s = total && z.engagement ? dispo.reduce((t, [k, w]) => t + w * z[k]!.z, 0) / total : null;
    const plancher = (x.vues ?? 0) >= 1000 || (engagement(x) ?? 0) >= 100;
    const statut = s == null ? "insuffisant" : s >= 2 && plancher ? "exceptionnel" : s >= 1.5 && plancher ? "fort" : "normal";
    return {
      publication: p.id, calcule_le: new Date().toISOString(), s: s == null ? null : Math.round(s * 100) / 100, statut,
      ecarts: Object.fromEntries(Object.entries(z).filter(([, v]) => v).map(([k, v]) => [k, Math.round(v!.z * 100) / 100])),
      base: { tranche: t, format: formatBase, n: base.length, ...Object.fromEntries(Object.entries(z).filter(([, v]) => v).map(([k, v]) => [k, { m: +v!.m.toFixed(3), mad: +v!.mad.toFixed(3), n: v!.n }])) },
    };
  });
  for (let i = 0; i < lignes.length; i += 500) await supabase.from("iris_scores").upsert(lignes.slice(i, i + 500), { onConflict: "publication" });
  return lignes;
}

/* ─────────────────────────────── Tendances (sans IA) ─────────────────────────────── */

const termes = (p: any) => termesDe(p.legende ?? "", p.hashtags ?? []);

async function tendances(scores: Map<string, number | null>) {
  // Un relevé ne rend que les 10 à 30 dernières publications d'un compte (deux jours pour un média
  // d'info) : la fréquence « habituelle » d'un terme n'existe qu'après deux semaines de relevés.
  // Avant, tout paraît « en hausse » (essai du 02/12 : « question », « exemple »…). Rien avant 14 jours.
  const { data: premier } = await supabase.from("iris_releves_comptes").select("jour").order("jour").limit(1).maybeSingle();
  if (!premier || Date.now() - Date.parse(premier.jour) < 14 * 864e5) return [];
  const pubs = await toutesPublications(28);
  const { data: suivis } = await supabase.from("iris_comptes").select("id").eq("statut", "suivi");
  const ok = new Set((suivis ?? []).map((c: any) => c.id));
  const stats = new Map<string, { f72: number; f28: number; comptes: Set<string>; s: number[] }>();
  for (const p of pubs.filter(x => ok.has(x.compte))) {
    const recent = Date.now() - Date.parse(p.publie_le) < 72 * 3600e3;
    for (const t of termes(p)) {
      const e = stats.get(t) ?? stats.set(t, { f72: 0, f28: 0, comptes: new Set(), s: [] }).get(t)!;
      e.f28++;
      if (recent) { e.f72++; e.comptes.add(p.compte); const s = scores.get(p.id); if (s != null) e.s.push(s); }
    }
  }
  const jour = aujourdhui();
  const top = [...stats.entries()]
    .filter(([, e]) => e.f72 >= 3 && e.comptes.size >= 2)
    .map(([terme, e]) => {
      const lift = (e.f72 + 1) / (e.f28 * 3 / 28 + 1);
      const sMoyen = e.s.length ? e.s.reduce((a, b) => a + b, 0) / e.s.length : null;
      return { jour, plateforme: "toutes", terme, lift: Math.round(lift * 100) / 100, nb_posts: e.f72, s_moyen: sMoyen == null ? null : Math.round(sMoyen * 100) / 100, source: "calcul", poids: lift * (1 + Math.max(0, sMoyen ?? 0)) };
    })
    .sort((a, b) => b.poids - a.poids).slice(0, 20).map(({ poids, ...t }) => t);
  await supabase.from("iris_tendances").delete().eq("jour", jour).eq("source", "calcul");
  if (top.length) await supabase.from("iris_tendances").insert(top);
  return top;
}

/* ─────────────────────────────── Rapport du jour (étape 2) ─────────────────────────────── */

async function rapport(noterQG = true) {
  const r = await construireRapport();
  const { error } = await supabase.from("iris_rapports").upsert({ jour: r.jour, rapport: r, texte: r.texte, usd: r.usd_jour }, { onConflict: "jour" });
  if (error) throw new Error(`iris_rapports : ${error.message}`);
  console.log(r.texte);
  if (noterQG) await noter({ agent: AGENT, equipe: "marketing", genre: r.comptes.illisibles.length ? "attention" : "info", message: r.texte, lien: r.top[0]?.url ?? undefined });
  return r;
}

/**
 * L'alarme suit le relevé du jour, pas le passage : rejouée à chaque passage (4 par jour), elle n'est
 * pas effacée par les autres étapes d'Iris (statistiques du compte, stratégie) qui écrivent « ok ».
 */
async function etatDuJour() {
  const { data: suivis } = await supabase.from("iris_comptes").select("id").eq("statut", "suivi");
  const ids = new Set((suivis ?? []).map((c: any) => c.id));
  const { data: rel } = await supabase.from("iris_releves_comptes").select("compte, erreur").eq("jour", aujourdhui());
  const l = (rel ?? []).filter((r: any) => ids.has(r.compte));
  const ko = l.filter((r: any) => r.erreur && !/budget|en pause/i.test(r.erreur));
  if (l.length >= 3 && ko.length / l.length > 0.3) await passage(AGENT, "panne", `Veille : ${ko.length}/${l.length} comptes illisibles aujourd'hui (${ko[0].erreur})`);
}

/* ─────────────────────────────── Passage ─────────────────────────────── */

/** Relevé, scores, tendances et rapport : une fois par jour, le matin. */
async function releveDuMatin() {
  const r = await collecter();
  if (!r.essais && !FORCER) { console.log("Veille : relevé du jour déjà fait."); return; }
  const lignes = await scorer();
  const top = await tendances(new Map(lignes.map(l => [l.publication, l.s])));
  for (const e of r.erreurs) console.log(`  ✗ ${e}`);
  console.log(`Veille : ${r.lus}/${r.essais} comptes lus, ${r.nouvelles} nouvelles publications, ${top.length} tendance(s), coût ${r.usd.toFixed(4)} $.`);
  await rapport();
  if (r.budget) await noter({ agent: AGENT, equipe: "marketing", genre: "attention", message: "Veille : plafond du mois (1 $) atteint pour TikTok ; Instagram continue (gratuit)." });
}

/** Étape 3 : les meilleurs posts du rapport du jour, analysés une fois (Gemini gratuit, sinon au passage suivant). */
async function analyses() {
  const { data: rap } = await supabase.from("iris_rapports").select("jour, rapport, texte").eq("jour", aujourdhui()).maybeSingle();
  const r = rap?.rapport as RapportIris | undefined;
  if (!r || (r.analyses_faites && !ANALYSER)) return;
  if (!r.top.length) { await supabase.from("iris_rapports").update({ rapport: { ...r, analyses: [], analyses_faites: true } }).eq("jour", rap!.jour); return; }
  const a = await analyserDuJour(r);
  if (a.indisponible) { console.log("Analyses : Gemini indisponible, nouvel essai au prochain passage."); return; }
  const tous = [...(r.analyses ?? []), ...a.resumes];
  const ajout = a.resumes.length ? `\nAnalyses (IA, forme seulement) : ${a.resumes.map(x => `${x.compte} (${x.plateforme} ${x.format}) — ${x.procede}${x.enseignement ? ` ; hypothèse : ${x.enseignement}` : ""}`).join(" | ")}` : "";
  const texte = `${rap!.texte ?? r.texte}${ajout}`;
  await supabase.from("iris_rapports").update({ rapport: { ...r, analyses: tous, analyses_faites: true, texte }, texte, usd: Number(((r.usd_jour ?? 0) + a.usd).toFixed(6)) }).eq("jour", rap!.jour);
  console.log(`Analyses : ${a.resumes.length} post(s), coût ${a.usd.toFixed(4)} $.${ajout}`);
  if (a.resumes.length) await noter({ agent: AGENT, equipe: "marketing", genre: "info", message: `Analyses d'Iris (${a.resumes.length} posts, ${a.usd.toFixed(4)} $) :${ajout.replace(/^\nAnalyses \(IA, forme seulement\) :/, "")}`.slice(0, 1000) });
}

const semaineIso = (d = new Date()) => {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const j = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - j);
  return `${t.getUTCFullYear()}-s${Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7)}`;
};

/** Le dimanche : 1 à 3 leçons de forme tirées des analyses de la semaine, à valider sur WhatsApp. */
async function proposerLecons(consigne = "", version = 1) {
  const cle = `iris-lecons-${semaineIso(paris())}${version > 1 ? `-v${version}` : ""}`;
  const { data: deja } = await supabase.from("qg_demandes").select("id").eq("cle", cle).maybeSingle();
  if (deja && !consigne) return;
  const lecons = await leconsDeLaSemaine(consigne);
  if (!lecons) { console.log("Leçons : pas assez d'analyses cette semaine (5 au moins), ou Gemini indisponible."); return; }
  if (!lecons.length) { console.log("Leçons : rien d'assez solide cette semaine."); return; }
  await demander({
    agent: AGENT, equipe: "marketing", action: ACTION_LECONS, cle,
    titre: `Iris propose ${lecons.length} leçon${lecons.length > 1 ? "s" : ""} tirée${lecons.length > 1 ? "s" : ""} de la veille de la semaine`,
    resume: "Leçons de FORME tirées des posts d'autres comptes qui ont le mieux marché. ✅ = Noémie et Basile en tiennent compte (à tester chez nous) · ✏️ = à reformuler · ❌ = rien.",
    apercu: {
      texte: lecons.map((l, i) => `${i + 1}. ${l.lecon} (confiance ${l.confiance} ; vu chez ${[...new Set(l.posts.map(p => p.compte))].join(", ")})`).join("\n"),
      lecons, version,
    },
    risque: "faible", expire_dans_heures: 6 * 24,
  });
  console.log(`Leçons proposées : ${lecons.length}.`);
}

/** Décisions d'Hippolyte sur les leçons proposées. */
async function decisionsLecons() {
  for (const d of await aExecuter(AGENT, ACTION_LECONS)) {
    const lecons: any[] = (d.apercu as any)?.lecons ?? [];
    if (lecons.length) await supabase.from("instagram_lecons").insert(lecons.map(l => ({
      source: "analyse", lecon: `Veille : ${l.lecon}`, preuve: { origine: "veille", confiance: l.confiance, posts: l.posts, demande: d.id },
    })));
    await executee(d, { lecons: lecons.length });
  }
  for (const d of (await aRevoir(AGENT)).filter(x => x.action === ACTION_LECONS)) {
    await supabase.from("qg_demandes").update({ statut: "annulee", resultat: { refait: true } }).eq("id", d.id);
    await proposerLecons((d.commentaire ?? "").replace(/📎\s*\S+/g, "").trim(), Number((d.apercu as any)?.version ?? 1) + 1);
  }
}

async function main() {
  // Soldes Treg, DeepSeek et état du crédit Anthropic (lib/soldes.ts) : le QG les envoie sur WhatsApp chaque matin.
  await releverSoldes().then(v => console.log(`Soldes : Treg ${v.treg ?? "?"} $, DeepSeek ${v.deepseek ?? "?"} $, Anthropic ${v.anthropic ?? "?"}.`)).catch(() => null);
  // 17/12/2026 (Hippolyte) : Iris = analyse du dimanche + suivi de NOS comptes, c'est tout. La veille quotidienne
  // des médias (FranceInfo, Le Monde…) est arrêtée ; ce script ne relève plus que les soldes du matin.
  if (process.argv.includes("--soldes")) return;
  await decisions();
  await decisionsLecons();
  if (PROPOSER) { await proposer(); return; }
  if (RAPPORT) { await rapport(false); return; }
  if (SCORES) {
    const l = await scorer();
    const t = await tendances(new Map(l.map(x => [x.publication, x.s])));
    const par = (st: string) => l.filter(x => x.statut === st).length;
    console.log(`Scores : ${l.length} publications récentes — ${par("exceptionnel")} exceptionnelles, ${par("fort")} fortes, ${par("normal")} normales, ${par("insuffisant")} sans base suffisante.`);
    console.log(`Tendances : ${t.map(x => `${x.terme} (×${x.lift}, ${x.nb_posts} posts)`).join(", ") || "aucune"}`);
    return;
  }
  const h = paris().getHours();
  const { count: suivis } = await supabase.from("iris_comptes").select("id", { count: "exact", head: true }).eq("statut", "suivi");
  if (!suivis) { console.log("Veille : aucun compte suivi (liste à valider)."); return; }
  if (FORCER || (h >= 5 && h < 13)) await releveDuMatin();
  else console.log("Veille : relevé du matin seulement (5 h-13 h).");
  // 08/12/2026 (Hippolyte : « je ne veux pas utiliser la version gratuite de Gemini pour ça ») : les analyses et les
  // leçons du dimanche passent à Iris (Codex, iris-chasse.ts → tâches codex:iris) ; les posts exceptionnels des comptes
  // suivis y entrent comme pépites. L'ancienne analyse Gemini ne tourne plus que si IRIS_GEMINI=1 ou à la demande.
  const gemini = process.env.IRIS_GEMINI === "1";
  if (ANALYSER || (gemini && h >= 9 && h < 23)) await analyses();
  if (LECONS || (gemini && paris().getDay() === 0 && h >= 9)) await proposerLecons();
  await etatDuJour();
}

main().then(() => process.exit(0)).catch(async e => {
  const m = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 300);
  console.log(`::error::Veille : ${m}`);
  await noter({ agent: AGENT, equipe: "marketing", genre: "panne", message: `Veille en panne : ${m}` }).catch(() => null);
  process.exit(1);
});
