import { supabase } from "../config/supabase.js";

/**
 * Budget de l'IA rédactionnelle payante (Claude ET DeepSeek V4-Pro, voir redaction-ia.ts) :
 * 20 $ par MOIS au plus, tous usages confondus (29/10/2026 — l'éditeur est étudiant ; ne jamais
 * relever ce plafond sans son accord).
 *
 * Chaque poste a sa part du mois. Chaque jour, il peut dépenser ce qui reste de sa part divisé
 * par le nombre de jours restants : un jour calme laisse davantage aux jours chargés, et le
 * mois ne peut pas dépasser la part. Les dépenses réelles (jetons facturés, calculés sur
 * l'usage renvoyé par l'API) sont inscrites dans la table ia_depenses. Si ce journal est
 * illisible, rien n'est dépensé : mieux vaut un jour sans IA qu'une facture inattendue.
 *
 * Filet de sécurité supplémentaire, côté Anthropic : limite de dépense mensuelle de la console.
 */
export const BUDGET_MOIS = Number(process.env.CLAUDE_BUDGET_MOIS || 20);
// Niches parlementaires (22/11/2026) : 1 $ pris sur le récapitulatif (10,60 $ → 10 $), pour ≈ 0,05 $
// par niche analysée, une à deux fois par niche (avant le jour, puis une fois les votes connus).
// Réseaux (25-26/11/2026) : 2 $ pour l'équipe Instagram — analyse du lundi de Noémie (≈ 0,03 $) et
// rédaction des posts par Basile (≈ 0,02-0,04 $ le post, une vingtaine par mois).
// Veille (02/12/2026, Iris 2.0 ; porté à 2 $ le 08/12 pour Iris 3, la chasse aux formats, accord d'Hippolyte) : 1 $ par mois AU PLUS, décision d'Hippolyte — lecture des comptes
// TikTok et LinkedIn suivis (Treg) ; Instagram passe par l'API officielle, gratuite.
// Aucune enveloppe mensuelle attribuée à Agentik. Sans poste explicite, le calcul renvoyait NaN.
export const PARTS = { agentik: 0, executif: 0.42, digest: 0.50, programmes: 0.05, treg: 0.35, niches: 0.05, reseaux: 0.10, veille: 0.10, analyste: 0.025 } as const;   // analyste (14/12) : 0,50 $ (Treg : concurrents et nos comptes)   // 8,40 $ · 10 $ · 1 $ · 7 $ · 1 $ · 2 $ · 2 $
// Treg (lecture des pages web, recherche presse, sous-titres : lib/treg.ts ; remplace Agentik le
// 02/12/2026) n'est pas de l'IA mais se paie aussi : sa part de 7 $ s'ajoute au journal. Les parts se recoupent (somme > 100 %) : c'est le plafond
// global BUDGET_MOIS qui tranche, dans `disponible`.
export type Poste = keyof typeof PARTS;

/** Tarifs ($ par million de jetons, entrée / sortie). */
export const PRIX: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20], "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5],
};

/**
 * DeepSeek ($ par million de jetons, tarif de pointe : entrée hors cache, entrée en cache,
 * sortie, réflexion comprise). Tarif divisé par deux en heures creuses : tout sauf 01h-04h et
 * 06h-10h UTC en semaine (api-docs.deepseek.com, relevé le 29/10/2026). Les anciens noms
 * deepseek-v4-flash / deepseek-chat sont servis et facturés comme deepseek-flash.
 */
const PRIX_DEEPSEEK: Record<string, [number, number, number]> = {
  "deepseek-v4-pro": [1.32, 0.044, 3.96], "deepseek-flash": [0.3, 0.006, 1.2],
};
export const heurePleineDeepSeek = (d = new Date()) => {
  const h = d.getUTCHours(), j = d.getUTCDay();
  return j >= 1 && j <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
};

/** Coût réel d'un appel, d'après l'usage renvoyé par l'API. `lot` : API Batches, moitié prix. */
export function coutUsage(modele: string, u: any, { lot = false } = {}): number {
  if (modele.startsWith("deepseek")) {
    const [miss, hit, sortie] = PRIX_DEEPSEEK[modele] || PRIX_DEEPSEEK["deepseek-flash"];
    const enCache = Number(u?.cache_hit_tokens || 0);
    const brut = ((Number(u?.input_tokens || 0) - enCache) * miss + enCache * hit + Number(u?.output_tokens || 0) * sortie) / 1e6;
    return heurePleineDeepSeek() ? brut : brut / 2;
  }
  const [e, s] = PRIX[modele] || PRIX["claude-opus-5-5"];
  const jetons = ((u?.input_tokens || 0) * e + (u?.cache_creation_input_tokens || 0) * e * 1.25
    + (u?.cache_read_input_tokens || 0) * e * 0.1 + (u?.output_tokens || 0) * s) / 1e6;
  return jetons * (lot ? 0.5 : 1) + (u?.server_tool_use?.web_search_requests || 0) * 0.01;
}

const paris = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));

/** Ce que le poste peut encore dépenser aujourd'hui (dollars). 0 si le journal est illisible. */
export async function disponible(poste: Poste): Promise<number> {
  if (process.env.LLM_CLAUDE === "1") return 5;   // abonnement : rien n'est facturé, seul le nombre de rédactions par passage est borné
  const p = paris();
  const debutMois = new Date(Date.UTC(p.getFullYear(), p.getMonth(), 1) - 2 * 36e5);   // marge de fuseau : quelques centimes du mois précédent au pire
  const { data, error } = await supabase.from("ia_depenses").select("poste, usd, cree_le").gte("cree_le", debutMois.toISOString()).limit(20000);
  if (error) { console.log(`::warning::[Budget Claude] journal ia_depenses illisible (${error.message}) : aucune dépense.`); return 0; }
  const duMois = (data || []).filter((r: any) => paris(new Date(r.cree_le)).getMonth() === p.getMonth());
  const total = duMois.reduce((t: number, r: any) => t + Number(r.usd || 0), 0);
  const lignes = duMois.filter((r: any) => r.poste === poste);
  const jour = (r: any) => paris(new Date(r.cree_le)).getDate() === p.getDate();
  const avant = lignes.filter((r: any) => !jour(r)).reduce((t: number, r: any) => t + Number(r.usd || 0), 0);
  const aujourdhui = lignes.filter(jour).reduce((t: number, r: any) => t + Number(r.usd || 0), 0);
  const part = BUDGET_MOIS * PARTS[poste];
  const joursRestants = new Date(p.getFullYear(), p.getMonth() + 1, 0).getDate() - p.getDate() + 1;
  const duJour = Math.max(0, (part - avant) / joursRestants - aujourdhui);
  // Pas plus du double d'une journée ordinaire, même en fin de mois avec un reste : la dépense
  // reste régulière. Et jamais au-delà de la part du mois, ni du plafond global.
  const plafondJour = 2 * part / new Date(p.getFullYear(), p.getMonth() + 1, 0).getDate() - aujourdhui;
  return Math.max(0, Math.min(duJour, plafondJour, part - avant - aujourdhui, BUDGET_MOIS - total));
}

/** Inscrit une dépense réelle. */
export async function noter(poste: Poste, modele: string, usd: number, detail = ""): Promise<void> {
  if (!(usd > 0)) return;
  const { error } = await supabase.from("ia_depenses").insert({ poste, modele, usd: Number(usd.toFixed(5)), detail: detail.slice(0, 200) || null });
  if (error) console.log(`::warning::[Budget Claude] dépense non inscrite (${error.message}) : ${usd.toFixed(4)} $ ${poste}.`);
}
