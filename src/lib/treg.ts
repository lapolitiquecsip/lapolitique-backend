import { randomUUID } from "node:crypto";
import { supabase } from "../config/supabase.js";
import { disponible, noter, type Poste } from "./budget-claude.js";

/**
 * Treg (treg.to) : passerelle vers des outils payants à l'appel, au prix du fournisseur (30/11/2026).
 * Remplace Agentik, à court de crédit depuis le 10/11/2026 (lectures de pages, recoupement presse,
 * sous-titres YouTube et réseaux sociaux en panne).
 *
 *   GET  https://treg.to/call/<outil>?param=…     (outils ScrapeCreators)
 *   POST https://treg.to/call/<outil>  {…}        (Crawl4AI, Exa, Serper…)
 *   En-tête X-Treg-Token ; coût réel dans X-Treg-Cost-Micro (millionièmes de dollar).
 *
 * Garde-fous : la part « treg » du plafond mensuel (budget-claude.ts), dépense inscrite dans
 * ia_depenses ; un `maxUsd` par appel ; le plafond quotidien posé chez Treg (0,20 $ par jour). Une
 * erreur du fournisseur n'est pas facturée ; la même clé d'idempotence sert au second essai réseau.
 * Sans jeton TREG_TOKEN, tout appel renvoie `{ ok: false, raison: "pas de jeton" }`.
 */
export type ResultatTreg = { ok: true; sortie: any; usd: number } | { ok: false; raison: string; usd: number };

/** 14/12/2026 : Treg EN PAUSE (demande d Hippolyte) : aucun appel payant, chaque appelant passe à son secours. Remettre false pour relancer. */
export const TREG_EN_PAUSE = true;
/** Seule exception à la pause (14/12/2026, accord d'Hippolyte) : le poste « analyste » (concurrents suivis et nos
 *  comptes, 0,50 $ par mois au plus, part `analyste` de budget-claude.ts). Tout autre appel reste coupé. */
const PERMIS_EN_PAUSE = new Set<string>(["analyste"]);
export const tregActif = (poste?: string) => (!TREG_EN_PAUSE || (poste != null && PERMIS_EN_PAUSE.has(poste))) && !!process.env.TREG_TOKEN;
const GET = /^(scrapecreators|tikhub)\./;

let depenseOperation = 0;

/** Opération ponctuelle (`TREG_PLAFOND_OPERATION`, en $) : ce plafond remplace celui du mois. */
export const plafondAtteint = () => {
  const operation = Number(process.env.TREG_PLAFOND_OPERATION || 0);
  return operation > 0 && depenseOperation >= operation;
};

/** `poste` : la part du budget qui paie (« treg » par défaut ; « veille » pour Iris, 1 $ par mois). */
export async function appelerTreg(outil: string, input: Record<string, unknown>, { maxUsd = 0.05, poste = "treg" as Poste } = {}): Promise<ResultatTreg> {
  if (!tregActif(poste)) return { ok: false, raison: !process.env.TREG_TOKEN ? "pas de jeton Treg" : "Treg en pause", usd: 0 };
  const operation = Number(process.env.TREG_PLAFOND_OPERATION || 0);
  if (operation ? depenseOperation >= operation : (await disponible(poste)) < maxUsd) return { ok: false, raison: `budget « ${poste} » épuisé`, usd: 0 };
  const get = GET.test(outil);
  const cle = randomUUID();
  const lancer = () => fetch(`https://treg.to/call/${outil}${get ? `?${new URLSearchParams(Object.entries(input).map(([k, v]) => [k, String(v)]))}` : ""}`, {
    method: get ? "GET" : "POST",
    headers: { "X-Treg-Token": process.env.TREG_TOKEN!, "Idempotency-Key": cle, ...(get ? {} : { "content-type": "application/json" }) },
    body: get ? undefined : JSON.stringify(input),
    signal: AbortSignal.timeout(120_000),
  });
  const r = await lancer().catch(() => null) ?? await lancer().catch(() => null);
  if (!r) return { ok: false, raison: "réseau", usd: 0 };
  const usd = Number(r.headers.get("x-treg-cost-micro") || 0) / 1e6;
  depenseOperation += usd;
  if (usd > 0) await noter(poste, "treg", usd, outil);
  const json: any = await r.json().catch(() => null);
  // ScrapeCreators peut répondre « success: true » en enveloppant une erreur : on la lit aussi.
  if (!r.ok || !json || json.success === false || (json.error && !json.output)) {
    const detail = json?.error?.message ?? json?.error ?? json?.detail?.error ?? json?.detail ?? json?.message ?? "";
    return { ok: false, raison: `HTTP ${r.status} ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 160)}`, usd };
  }
  return { ok: true, sortie: json, usd };
}

export type PageTreg = { markdown: string; html: string | null };

/**
 * Page web lue par un navigateur distant (pour les sites qui bloquent nos serveurs) : Crawl4AI
 * (0,00025 $ la page, Markdown + HTML pour retrouver la date de publication), puis la lecture
 * routée de Treg (même prix, plusieurs fournisseurs) en secours.
 */
export async function lirePageTreg(url: string): Promise<PageTreg | null> {
  const c = await appelerTreg("crawl4ai.web.scrape", { url, format: "both" }, { maxUsd: 0.01 });
  if (c.ok === true && c.sortie?.ok !== false && typeof c.sortie?.markdown === "string" && c.sortie.markdown.trim().length > 200) {
    return { markdown: c.sortie.markdown, html: typeof c.sortie.html === "string" ? c.sortie.html : null };
  }
  const t = await appelerTreg("treg.web.extract", { url }, { maxUsd: 0.01 });
  const page = t.ok === true ? (t.sortie?.output?.pages?.[0] ?? t.sortie?.raw) : null;
  if (page && typeof page.markdown === "string" && page.markdown.trim().length > 200) return { markdown: page.markdown, html: typeof page.html === "string" ? page.html : null };
  if (t.ok === false && t.raison !== "pas de jeton") console.log(`[Treg] lecture de ${url} : ${t.raison}`);
  return null;
}

/** Sous-titres d'une vidéo YouTube (ScrapeCreators, 0,00188 $), quand yt-dlp n'y arrive pas. */
export async function transcriptionTreg(url: string): Promise<string> {
  const r = await appelerTreg("scrapecreators.x.v1-youtube-video-transcript", { url, language: "fr" }, { maxUsd: 0.01 });
  if (r.ok === false) { if (r.raison !== "pas de jeton") console.log(`[Treg] transcription de ${url} : ${r.raison}`); return ""; }
  const texte = r.sortie?.transcript_only_text;
  return typeof texte === "string" ? texte.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim() : "";
}

/**
 * Relève le solde Treg (gratuit) et le range dans qg_etat « treg_solde » : le QG l'envoie chaque matin
 * sur WhatsApp (demande d'Hippolyte du 02/12). `hier` = dernier relevé de la veille, pour la dépense du jour.
 */
export async function releverSoldeTreg(): Promise<number | null> {
  if (!process.env.TREG_TOKEN) return null;   // lire le solde est gratuit : la pause des appels payants ne s'y applique pas (27/12)
  const org = process.env.TREG_ORG_ID || "119090";
  const r = await fetch(`https://treg.to/orgs/${org}/balance`, { headers: { "X-Treg-Token": process.env.TREG_TOKEN! }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const j: any = r?.ok ? await r.json().catch(() => null) : null;
  const solde = Number(j?.balance_usd);
  if (!Number.isFinite(solde)) return null;
  const jour = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", "treg_solde").maybeSingle();
  const avant: any = data?.valeur ?? null;
  // `debut` = premier relevé du jour ; `hier` = premier relevé de la veille : 24 h d'écart, pas 6.
  const nouveau = !avant || avant.jour !== jour;
  const hier = nouveau ? (avant ? { jour: avant.jour, solde: avant.debut ?? avant.solde } : null) : avant.hier ?? null;
  const debut = nouveau ? solde : avant.debut ?? solde;
  await supabase.from("qg_etat").upsert({ cle: "treg_solde", valeur: { jour, solde, debut, le: new Date().toISOString(), hier }, maj_le: new Date().toISOString() });
  return solde;
}
