import OpenAI from 'openai';
import { verrouDeepSeek } from './deepseek-verrou.js';

// ============================================================================
// Client LLM multi-provider : GRATUIT d'abord, DeepSeek en SECOURS payant.
// ----------------------------------------------------------------------------
// Historiquement ce fichier appelait uniquement DeepSeek. Pour couper le coût,
// on route désormais TOUT le volume vers un modèle GRATUIT compatible OpenAI
// (Gemini Flash par défaut) dès qu'une clé gratuite est fournie via
// LLM_FREE_API_KEY (ou GEMINI_API_KEY). DeepSeek ne sert plus qu'en SECOURS
// payant si le gratuit échoue/sature. Aucun call-site à modifier : l'interface
// `resilientDeepSeek.createMessage(...)` est inchangée.
//
// Si AUCUNE clé gratuite n'est configurée → comportement historique (DeepSeek
// primaire, avec sortie propre quand le solde est épuisé).
// ============================================================================

// Identifiants DeepSeek (secours payant)
export const DEEPSEEK_FLASH = 'deepseek-v4-flash';
export const DEEPSEEK_PRO   = 'deepseek-v4-pro';

/**
 * Le modèle réellement envoyé à DeepSeek.
 * — deepseek-v4-pro n'est jamais appelé en automatique : sans LLM_AUTORISER_PRO=1,
 *   il est ramené à flash (law-summarizer le listait en second essai, ce qui l'aurait
 *   appelé dès que le secours payant était allumé).
 * — l'alias retiré « deepseek-chat », encore écrit dans la plupart des scripts, va
 *   directement à flash au lieu de coûter un aller-retour en erreur 4xx.
 */
function modeleDeepSeek(m: string): string {
  if (m === 'deepseek-chat') return DEEPSEEK_FLASH;
  if (m === DEEPSEEK_PRO && process.env.LLM_AUTORISER_PRO !== '1') {
    console.warn(`[LLM/DEEPSEEK] ${DEEPSEEK_PRO} refusé en automatique (LLM_AUTORISER_PRO absent) → ${DEEPSEEK_FLASH}.`);
    return DEEPSEEK_FLASH;
  }
  return m;
}

const MAX_RETRIES = parseInt(process.env.DEEPSEEK_MAX_RETRIES || '3', 10);

// Scripts d'écriture non latins jamais légitimes dans le contenu français du site (CJK, kana,
// hangul, cyrillique, arabe, hébreu). Sert de détecteur de contamination des sorties LLM gratuites.
const FOREIGN_SCRIPT = /[぀-ヿ㐀-䶿一-鿿가-힯Ѐ-ӿ֐-׿؀-ۿ]/;

// --- Provider GRATUIT (primaire) ---
// Endpoint compatible OpenAI. Par défaut : Gemini (Google AI Studio, quota gratuit).
// Substituable (Groq, Mistral, OpenRouter…) via les variables d'env, sans toucher au code.
const FREE_KEY = process.env.LLM_FREE_API_KEY || process.env.GEMINI_API_KEY || '';
const FREE_BASE_URL = process.env.LLM_FREE_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/';
// Modèles gratuits essayés DANS L'ORDRE, et non un seul.
//
// Les quotas du palier gratuit sont comptés PAR LIGNÉE, pas par compte : 3.6 et
// 3.7 puisent au même seau, 3.5 au sien, la gamme « lite » au sien. Quand une
// lignée sature, elle répond 429 pendant que les autres servent normalement —
// changer de lignée est donc la bonne réponse, et attendre la mauvaise.
//
// C'est exactement ce qui faisait échouer « Votes des élus » et « Présidentielles
// 2027 » chaque nuit : le client était épinglé sur gemini-flash-lite-latest, seul
// modèle en 429 au moment du diagnostic, réessayait trois fois en six secondes,
// puis se rabattait sur un compte DeepSeek à découvert (-0,50 $).
//
// LLM_FREE_MODEL impose un modèle unique ; LLM_FREE_MODELS redéfinit la liste.
const FREE_MODELS = (
  process.env.LLM_FREE_MODEL ||
  process.env.LLM_FREE_MODELS ||
  'gemini-3.6-flash,gemini-3.5-flash,gemini-3.1-flash-lite,gemini-flash-latest,gemini-flash-lite-latest'
).split(',').map(m => m.trim()).filter(Boolean);
// Un modèle qui répond 429 est mis de côté le temps que son quota se reconstitue,
// plutôt que d'être représenté à chaque appel du même passage.
const FREE_PAUSE_MS = parseInt(process.env.LLM_FREE_PAUSE_MS || '300000', 10);
const freePausedUntil = new Map<string, number>();
const FREE_RPM = parseInt(process.env.LLM_FREE_RPM || '15', 10);   // quota gratuit → throttle prudent
const HAS_FREE = !!FREE_KEY;

// --- Provider DeepSeek (secours payant, ou primaire si pas de clé gratuite) ---
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_RPM = parseInt(process.env.DEEPSEEK_REQUESTS_PER_MINUTE || '60', 10);

// File d'attente : sérialise et throttle les requêtes à un débit donné (par provider).
class RequestQueue {
  private lastRequestTime = 0;
  private queue: (() => Promise<any>)[] = [];
  private processing = false;
  constructor(private intervalMs: number) {}

  async enqueue<T>(requestFn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        try { resolve(await requestFn()); } catch (err) { reject(err); }
      });
      this.process();
    });
  }

  private async process() {
    if (this.processing) return;
    this.processing = true;
    while (this.queue.length > 0) {
      const delay = Math.max(0, this.intervalMs - (Date.now() - this.lastRequestTime));
      if (delay > 0) await new Promise(r => setTimeout(r, delay));
      const nextTask = this.queue.shift();
      if (nextTask) { this.lastRequestTime = Date.now(); await nextTask(); }
    }
    this.processing = false;
  }
}

const freeQueue = new RequestQueue(Math.ceil(60000 / Math.max(1, FREE_RPM)));
const deepseekQueue = new RequestQueue(Math.ceil(60000 / Math.max(1, DEEPSEEK_RPM)));

// Garde-fou budget DeepSeek : n'a de sens QUE lorsque DeepSeek est le provider PRIMAIRE
// (aucune clé gratuite). Quand le gratuit est primaire, un solde DeepSeek à 0 n'est plus
// bloquant : on tourne en gratuit et DeepSeek reste un simple secours optionnel.
let budgetChecked = false;
async function ensureBudgetOrExit(): Promise<void> {
  if (budgetChecked) return;
  budgetChecked = true;
  if (!DEEPSEEK_KEY || process.env.DEEPSEEK_SKIP_BUDGET_CHECK === '1') return;
  try {
    const res = await fetch('https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { is_available?: boolean; balance_infos?: { total_balance?: string }[] };
    if (data.is_available === false) {
      const bal = data.balance_infos?.[0]?.total_balance ?? '?';
      console.log('='.repeat(72));
      console.log('[BUDGET] Solde DeepSeek epuise (' + bal + ' USD) — etape IA ignoree, sortie propre.');
      console.log('[BUDGET] Configurer LLM_FREE_API_KEY (Gemini) pour tourner GRATUITEMENT, ou recharger DeepSeek.');
      console.log('='.repeat(72));
      process.exit(0);
    }
  } catch { /* réseau : on laisse tenter */ }
}

// Cache léger de la disponibilité budgétaire DeepSeek pour le SECOURS (ne fait jamais exit).
let deepseekBudgetOk: boolean | null = null;
async function deepseekHasBudget(): Promise<boolean> {
  if (!DEEPSEEK_KEY) return false;
  if (deepseekBudgetOk !== null) return deepseekBudgetOk;
  try {
    const res = await fetch('https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${DEEPSEEK_KEY}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) { deepseekBudgetOk = true; return true; } // solde indispo → on laisse tenter
    const data = (await res.json()) as { is_available?: boolean };
    deepseekBudgetOk = data.is_available !== false;
    return deepseekBudgetOk;
  } catch { deepseekBudgetOk = true; return true; }
}

export interface DeepSeekMessageParams {
  model: string;
  max_tokens: number;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  system?: string;
  responseFormat?: 'json_object';
  /**
   * DeepSeek seulement : coupe le raisonnement interne (« thinking »). Il est facturé
   * comme du texte produit — la moitié du coût d'une analyse — et n'apporte guère à
   * un travail de rédaction à partir d'un document fourni.
   */
  sansReflexion?: boolean;
}

export interface DeepSeekMessage {
  content: Array<{ type: 'text'; text: string }>;
  // cache_hit_tokens : part de l'entrée déjà vue, facturée ~50× moins cher (DeepSeek) ;
  // reasoning_tokens : réflexion du modèle, comprise dans output_tokens et facturée.
  usage?: { input_tokens: number; output_tokens: number; cache_hit_tokens?: number; reasoning_tokens?: number };
  /** « length » = réponse coupée au plafond max_tokens (le raisonnement des modèles « thinking » y est compté). */
  finish_reason?: string;
}

// Client robuste multi-provider — drop-in (interface inchangée pour les 57 call-sites).
export class ResilientDeepSeek {
  private freeClient: OpenAI | null;
  private deepseekClient: OpenAI;

  constructor() {
    this.freeClient = HAS_FREE ? new OpenAI({ apiKey: FREE_KEY, baseURL: FREE_BASE_URL }) : null;
    this.deepseekClient = new OpenAI({
      apiKey: DEEPSEEK_KEY || 'dummy-key-for-compilation',
      baseURL: 'https://api.deepseek.com',
    });
  }

  async createMessage(params: DeepSeekMessageParams, options?: { timeoutMs?: number; payant?: boolean }): Promise<DeepSeekMessage> {
    const timeoutMs = options?.timeoutMs || 45000;

    // 0) PAYANT demandé explicitement (campagne budgétée) : DeepSeek directement,
    //    sans passer par le gratuit. Solde épuisé = erreur, jamais de sortie du process.
    if (options?.payant) {
      if (!(await deepseekHasBudget())) throw new Error('Solde DeepSeek épuisé.');
      return await this.callProvider(this.deepseekClient, deepseekQueue, params, timeoutMs, 'DEEPSEEK');
    }

    // 1) GRATUIT d'abord (si configuré) : on descend la cascade de lignées.
    if (this.freeClient) {
      let derniere: any = null;
      let tente = 0;
      for (const modele of FREE_MODELS) {
        if (Date.now() < (freePausedUntil.get(modele) || 0)) continue;   // lignée encore saturée
        tente++;
        try {
          return await this.callProvider(this.freeClient, freeQueue, { ...params, model: modele }, timeoutMs, 'FREE');
        } catch (err: any) {
          derniere = err;
          const status = err?.status ?? err?.response?.status;
          if (status === 429) {
            freePausedUntil.set(modele, Date.now() + FREE_PAUSE_MS);
            console.warn(`[LLM/FREE] ${modele} saturé (429) — écarté ${Math.round(FREE_PAUSE_MS / 60000)} min, on passe à la lignée suivante.`);
            continue;
          }
          break;   // panne qui n'a rien à voir avec le quota : changer de modèle n'y ferait rien
        }
      }
      if (!tente) console.warn('[LLM/FREE] toutes les lignées gratuites sont en pause.');

      // 2) SECOURS DeepSeek payant : seulement si LLM_SECOURS_PAYANT=1. Le solde
      //    DeepSeek est rechargé pour des campagnes précises (analyses approfondies) :
      //    sans ce verrou, n'importe quel cron à court de quota gratuit le vidait.
      if (process.env.LLM_SECOURS_PAYANT === '1' && await deepseekHasBudget()) {
        console.warn(`[LLM] Gratuit indisponible (${derniere?.message ?? 'toutes lignées en pause'}) → secours DeepSeek payant.`);
        return await this.callProvider(this.deepseekClient, deepseekQueue, params, timeoutMs, 'DEEPSEEK');
      }
      // ni gratuit ni budget → l'appelant gère (la plupart des scripts try/catch par item)
      throw derniere ?? new Error('Aucun modèle gratuit disponible et solde DeepSeek épuisé.');
    }

    // Pas de clé gratuite → DeepSeek primaire (comportement historique + sortie propre si solde 0).
    await ensureBudgetOrExit();
    return await this.callProvider(this.deepseekClient, deepseekQueue, params, timeoutMs, 'DEEPSEEK');
  }

  private async callProvider(
    client: OpenAI, queue: RequestQueue, params: DeepSeekMessageParams, timeoutMs: number, label: string,
  ): Promise<DeepSeekMessage> {
    if (label === 'DEEPSEEK') verrouDeepSeek();
    if (label === 'DEEPSEEK') params = { ...params, model: modeleDeepSeek(params.model) };
    const exec = async (): Promise<DeepSeekMessage> => {
      let attempt = 0, delay = 2000;
      while (true) {
        attempt++;
        const startTime = Date.now();
        try {
          console.log(`[LLM/${label}] Appel ${params.model} (essai ${attempt}/${MAX_RETRIES})...`);
          const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [];
          if (params.system) messages.push({ role: 'system', content: params.system });
          for (const m of params.messages) messages.push({ role: m.role, content: m.content });

          const requestPromise = client.chat.completions.create({
            model: params.model,
            max_tokens: params.max_tokens,
            messages,
            response_format: params.responseFormat ? { type: params.responseFormat } : undefined,
            ...(params.sansReflexion && label === 'DEEPSEEK' ? { thinking: { type: 'disabled' } } : {}),
          } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming);
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`API request timed out after ${timeoutMs}ms`)), timeoutMs));
          const response = (await Promise.race([requestPromise, timeoutPromise])) as OpenAI.Chat.ChatCompletion;

          const duration = Date.now() - startTime;
          const tokensInput = response.usage?.prompt_tokens || 0;
          const tokensOutput = response.usage?.completion_tokens || 0;
          const u: any = response.usage || {};
          const cacheHit = Number(u.prompt_cache_hit_tokens || u.prompt_tokens_details?.cached_tokens || 0);
          const reasoning = Number(u.completion_tokens_details?.reasoning_tokens || 0);
          console.log(`[LLM/${label}] ✅ OK ${duration}ms — In=${tokensInput}${cacheHit ? ` (cache ${cacheHit})` : ''}/Out=${tokensOutput}${reasoning ? ` (raisonnement ${reasoning})` : ''}`);
          const text = response.choices[0]?.message?.content || '';
          // Garde-fou QUALITÉ : les LLM laissent parfois fuiter des caractères non latins (idéogrammes
          // CJK, hangul, cyrillique, arabe) dans un texte français — DeepSeek (modèle chinois) autant
          // que Gemini Flash-lite. Le contenu du site est 100 % français → toute contamination = défaut.
          // On réessaie ; si ça persiste on remonte l'erreur : côté FREE → secours DeepSeek ; côté
          // DEEPSEEK → l'appelant saute l'item (mieux vaut pas de résumé qu'un résumé au charabia).
          if (FOREIGN_SCRIPT.test(text)) {
            if (attempt < MAX_RETRIES) {
              console.warn(`[LLM/${label}] ⚠️ sortie contaminée (caractères non latins) — nouvel essai ${attempt + 1}/${MAX_RETRIES}...`);
              await new Promise(r => setTimeout(r, 800));
              continue;
            }
            throw new Error('Sortie non-latine persistante');
          }
          return { content: [{ type: 'text', text }], usage: { input_tokens: tokensInput, output_tokens: tokensOutput, cache_hit_tokens: cacheHit, reasoning_tokens: reasoning }, finish_reason: response.choices[0]?.finish_reason ?? undefined };
        } catch (err: any) {
          const duration = Date.now() - startTime;
          console.warn(`[LLM/${label}] ⚠️ essai ${attempt} échoué (${duration}ms) : ${err.message}`);
          const status = err.status ?? err.response?.status;
          const isRateLimit = status === 429;
          // Côté gratuit, un 429 vient du quota de la LIGNÉE : le retenter six
          // secondes plus tard échoue pareil. On remonte tout de suite pour que
          // l'appelant passe à la lignée suivante.
          if (isRateLimit && label === 'FREE') throw err;
          const is4xx = status >= 400 && status < 500;

          if (is4xx && !isRateLimit) {
            // Repli DeepSeek : alias "deepseek-chat" retiré → bascule sur le modèle supporté.
            if (label === 'DEEPSEEK' && params.model === 'deepseek-chat' &&
                /model|support|invalid|not found|404|exist/i.test(err.message || '')) {
              console.warn('[LLM/DEEPSEEK] deepseek-chat indisponible → repli deepseek-v4-flash.');
              params.model = 'deepseek-v4-flash';
              continue;
            }
            throw err; // 4xx non-429 : erreur définitive (remonte pour permettre le secours)
          }

          const isServerError = status >= 500;
          const isTimeout = err.message?.includes('timed out');
          const isNetworkError = !status && err.message?.includes('fetch');
          if (!(attempt < MAX_RETRIES && (isRateLimit || isServerError || isTimeout || isNetworkError))) throw err;

          const backoffDelay = delay * Math.pow(2, attempt - 1) + Math.random() * 1000;
          console.log(`[LLM/${label}] nouvelle tentative dans ${(backoffDelay / 1000).toFixed(1)}s...`);
          await new Promise(r => setTimeout(r, backoffDelay));
        }
      }
    };
    return queue.enqueue(exec);
  }
}

export const resilientDeepSeek = new ResilientDeepSeek();
