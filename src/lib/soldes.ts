import Anthropic from "@anthropic-ai/sdk";
import { supabase } from "../config/supabase.js";
import { releverSoldeTreg } from "./treg.js";

/**
 * Les soldes des fournisseurs payants, relevés par le backend (où sont les clés, secrets GitHub) et
 * rangés dans qg_etat ; la fonction qg du site les envoie chaque matin sur WhatsApp, en un seul message
 * d'information (demande d'Hippolyte du 02/12/2026).
 *
 *   Treg     : solde exact (API gratuite) — qg_etat « treg_solde ».
 *   DeepSeek : solde exact (GET /user/balance, gratuit) — qg_etat « deepseek_solde ».
 *   Anthropic : l'API ne donne PAS le crédit prépayé (le rapport de coûts de l'Admin API est « avant
 *     crédits » et demande une clé admin). On donne donc : l'état du crédit (un appel minuscule à
 *     Claude, une fois par jour : accepté = crédit OK, refusé = épuisé), la dépense du mois d'après le
 *     journal ia_depenses, et une estimation du reste si Hippolyte a donné un solde de référence
 *     (qg_etat « anthropic_reference » : { solde, le }) — qg_etat « anthropic_etat ».
 */
const jourParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

async function lireEtat(cle: string): Promise<any> {
  const { data } = await supabase.from("qg_etat").select("valeur").eq("cle", cle).maybeSingle();
  return data?.valeur ?? null;
}
const ecrireEtat = (cle: string, valeur: unknown) => supabase.from("qg_etat").upsert({ cle, valeur, maj_le: new Date().toISOString() });

/** Range un solde avec le premier relevé du jour et celui de la veille (dépense sur 24 h). */
async function suivreSolde(cle: string, solde: number) {
  const jour = jourParis();
  const avant = await lireEtat(cle);
  const nouveau = !avant || avant.jour !== jour;
  const hier = nouveau ? (avant ? { jour: avant.jour, solde: avant.debut ?? avant.solde } : null) : avant.hier ?? null;
  await ecrireEtat(cle, { jour, solde, debut: nouveau ? solde : avant.debut ?? solde, le: new Date().toISOString(), hier });
}

export async function releverSoldeDeepSeek(): Promise<number | null> {
  if (!process.env.DEEPSEEK_API_KEY) return null;
  const r = await fetch("https://api.deepseek.com/user/balance", { headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const j: any = r?.ok ? await r.json().catch(() => null) : null;
  const usd = (j?.balance_infos ?? []).find((b: any) => b.currency === "USD") ?? j?.balance_infos?.[0];
  const solde = Number(usd?.total_balance);
  if (!Number.isFinite(solde)) return null;
  await suivreSolde("deepseek_solde", solde);
  return solde;
}

/** Dépense Claude depuis une date, d'après le journal ia_depenses (modèles « claude-… »). */
async function depenseClaude(depuis: string): Promise<number> {
  let total = 0;
  for (let i = 0; ; i += 1000) {
    const { data } = await supabase.from("ia_depenses").select("usd").like("modele", "claude%").gte("cree_le", depuis).range(i, i + 999);
    total += (data ?? []).reduce((t: number, r: any) => t + Number(r.usd || 0), 0);
    if ((data ?? []).length < 1000) break;
  }
  return total;
}

/**
 * État du crédit Anthropic (une fois par jour) : un appel minimal à Claude Opus 5.5 (≈ 0,0004 $,
 * effort bas, 16 jetons au plus). Accepté = crédit disponible ; requête refusée (400) alors qu'elle est
 * valide = crédit épuisé, presque toujours ; clé refusée = clé à vérifier.
 */
export async function releverEtatAnthropic(): Promise<string | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const jour = jourParis();
  const avant = await lireEtat("anthropic_etat");
  let etat: string = avant?.etat ?? "inconnu", detail: string | null = avant?.detail ?? null;
  if (avant?.verifie_jour !== jour) {
    try {
      await new Anthropic({ maxRetries: 1, timeout: 60_000 }).messages.create({
        model: "claude-opus-5-5", max_tokens: 16, output_config: { effort: "low" },
        messages: [{ role: "user", content: "Réponds « ok »." }],
      } as any);
      etat = "ok"; detail = null;
    } catch (e) {
      if (e instanceof Anthropic.BadRequestError) { etat = "refuse"; detail = String(e.message).slice(0, 200); }
      else if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) { etat = "cle"; detail = String(e.message).slice(0, 200); }
      else if (e instanceof Anthropic.APIError) { etat = "inconnu"; detail = `HTTP ${e.status}`; }
      else { etat = "inconnu"; detail = String((e as Error)?.message ?? e).slice(0, 200); }
    }
  }
  const debutMois = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const mois = await depenseClaude(debutMois);
  const ref = await lireEtat("anthropic_reference");
  const estimation = ref && Number.isFinite(Number(ref.solde)) && ref.le ? Number(ref.solde) - (await depenseClaude(ref.le)) : null;
  await ecrireEtat("anthropic_etat", {
    // « inconnu » (réseau…) : pas noté comme vérifié, le passage suivant réessaie.
    etat, detail, verifie_jour: etat === "inconnu" ? avant?.verifie_jour ?? null : jour, le: new Date().toISOString(),
    depense_mois: mois, estimation, reference: ref ? { solde: Number(ref.solde), le: ref.le } : null,
  });
  return etat;
}

/** Les trois relevés (chaque passage d'Iris) ; une erreur sur l'un n'empêche pas les autres. */
export async function releverSoldes() {
  const [treg, deepseek, anthropic] = await Promise.all([
    releverSoldeTreg().catch(() => null), releverSoldeDeepSeek().catch(() => null), releverEtatAnthropic().catch(() => null),
  ]);
  return { treg, deepseek, anthropic };
}
