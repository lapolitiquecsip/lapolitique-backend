import "dotenv/config";
import { supabase } from "../../config/supabase.js";
import { resilientDeepSeek } from "../../lib/deepseek-client.js";
import { matchDomains } from "../../lib/interest-domains.js";
import { chiffresAbsents } from "../../lib/verification-source.js";

// Explication pédagogique de chaque proposition d'un candidat (le « ? » de la fiche) :
// définit le jargon (C3S, CVAE…), explique le POURQUOI, et met en contexte avec des CHIFFRES
// NATIONAUX VÉRIFIÉS (INSEE/officiels). deepseek-chat, GROUNDED : interdiction absolue d'inventer
// un chiffre — on ne fournit à l'IA que des chiffres vérifiés + ceux déjà dans la proposition.
// Idempotent : ne (re)génère que les propositions sans `explanation`.
// `--refaire-defauts` (13/12/2026, Gustave) : régénère aussi les explications déjà en ligne qui
// présentent un défaut (commentaire sur les « chiffres fournis », « le·la candidat·e »…). L'ancienne
// n'est remplacée que si la nouvelle passe le contrôle ; sinon elle reste telle quelle.
//
// 17/12/2026 (Gustave) : le quota gratuit de Gemini se compte en APPELS, et le script en dépensait un
// par proposition : ~200 à 300 « ? » par jour au mieux, pour 3 657 manquants. Désormais PAR_APPEL
// propositions d'un même candidat par appel, les candidats déclarés servis à tour de rôle, et arrêt
// dès que l'IA gratuite ne répond plus. Chaque explication est contrôlée contre SA proposition (aucun
// nombre absent d'elle ni des chiffres nationaux fournis pour elle).
// `--essai` : génère et affiche, n'écrit rien en base.

const BATCH = Number(process.env.EXPLAIN_BATCH || 60);
const PAR_APPEL = Math.max(1, Number(process.env.EXPLAIN_PAR_APPEL || 6));
const DUREE_MAX_MS = Number(process.env.EXPLAIN_MINUTES || 15) * 60000;
const REFAIRE = process.argv.includes("--refaire-defauts");
const ESSAI = process.argv.includes("--essai");

// Chiffres NATIONAUX VÉRIFIÉS (sources officielles), par domaine — servent de contexte à l'IA.
// Alignés sur les données curées du site (campaignThemes/publicFinance). À réviser si les sources
// publient de nouveaux chiffres.
const NATIONAL_FIGURES: Record<string, string[]> = {
  economie: [
    "Déficit public : 5,1 % du PIB en 2025 (INSEE).",
    "Dette publique : 115,6 % du PIB fin 2025 (INSEE).",
  ],
  emploi: [
    "Taux de chômage : 7,9 % fin 2025, au sens du BIT (INSEE).",
  ],
  retraites: [
    // 20/12/2026 : l'ancien texte (« 64 ans, montée en charge jusqu'en 2030 ») ignorait la suspension.
    "Âge légal de départ à la retraite : entre 62 ans et 9 mois et 63 ans et 9 mois pour les personnes nées de 1964 à 1968, 64 ans à partir de la génération 1969 ; la hausse prévue par la réforme de 2023 est suspendue jusqu'en 2028 (loi de financement de la Sécurité sociale pour 2026).",
    "27,7 % de la population a 60 ans ou plus (1ᵉʳ janvier 2024, INSEE).",
  ],
  immigration: [
    "8,0 millions d'immigrés vivent en France, soit 11,6 % de la population (2025, INSEE).",
    "Solde migratoire : +152 000 en 2024 (INSEE).",
    "Demandes d'asile : environ 140 000 par an (guichet unique, ministère de l'Intérieur).",
  ],
  ecologie: [
    "Intensité carbone de l'électricité : 21,7 gCO₂/kWh en 2024, le plus bas de l'histoire (RTE).",
    "Émissions du secteur électrique : −30 % en un an en 2024 (RTE).",
  ],
  securite: [
    "Homicides : 976 victimes en 2024, en baisse de 2 % (SSMSI, ministère de l'Intérieur).",
    "Violences sexuelles enregistrées : +9 % en 2024 (SSMSI).",
  ],
  education: [
    "Score PISA en mathématiques : 474 points en 2022 (OCDE), en recul de 21 points depuis 2018.",
    "Dépense intérieure d'éducation : 197,1 Md€, soit 6,8 % du PIB (2024, ministère de l'Éducation nationale).",
  ],
  // Santé, agriculture, prélèvements obligatoires : retirés le 17/12/2026. Ces chiffres étaient donnés
  // sans source et l'IA leur en inventait une (« (INSEE) », « (OCDE) »). N'ajouter ici qu'un chiffre
  // daté, avec sa source entre parenthèses.
};

const SYS = `Tu expliques UNE proposition d'un candidat ou d'une candidate (son nom t'est donné) à l'élection présidentielle française, à un citoyen NON expert. On te fournit la proposition et, parfois, des CHIFFRES NATIONAUX VÉRIFIÉS (sources officielles).

Ta réponse (TEXTE simple, 3 à 5 phrases, neutre et factuelle) doit :
1. DÉFINIR simplement le jargon ou les sigles présents dans la proposition (ex. « la C3S est une contribution des entreprises assise sur leur chiffre d'affaires »).
2. Expliquer POURQUOI le candidat ou la candidate propose cela (l'objectif visé), sans jugement de valeur. Désigne-le par son nom (ex. « Bruno Retailleau propose… »), jamais par « le·la candidat·e », « le ou la candidate », « il ou elle ».
3. METTRE EN CONTEXTE avec 1 ou 2 des chiffres nationaux FOURNIS (en citant la source entre parenthèses), SEULEMENT s'ils portent sur le sujet MÊME de la proposition. Dans le doute, et c'est le cas le plus fréquent, n'en mets aucun (jamais le déficit, la dette ou l'électricité pour « situer » une mesure qui n'en parle pas).

RÈGLES ABSOLUES :
- N'invente AUCUN chiffre. N'utilise QUE les chiffres FOURNIS (vérifiés) ou ceux déjà présents dans la proposition. Si tu n'as pas de chiffre fiable, n'en mets pas.
- Cite une source (INSEE, RTE…) UNIQUEMENT avec le chiffre auquel elle est attachée dans la liste.
- Reprends EXACTEMENT les termes de la proposition qui fixent sa portée (année, cycle, durée, seuil, public visé) : « deuxième année » ne devient pas « deuxième cycle ».
- Reste NEUTRE : tu expliques, tu ne juges pas, tu ne prends pas parti (ni pour ni contre).
- N'attribue à la proposition AUCUNE modalité qu'elle ne précise pas (montant, public, suppression totale…) : si elle reste générale, dis-le simplement.
- Le lecteur ne voit pas ces consignes : ne parle JAMAIS des chiffres « fournis », « disponibles » ou « vérifiés » qu'on t'a donnés ou pas, ni de leur pertinence, et n'écris pas de note entre parenthèses sur ton travail.
- Pas de titre, pas de liste : un court paragraphe clair.`;

// Défauts déjà vus en ligne (13/12/2026 : ~1 300 explications sur 3 200) : une explication qui en
// contient un n'est pas enregistrée.
const DEFAUTS = [
  /(chiffres?|donn[ée]es?)\s+(nationa(?:l|ux|les?)\s+)?(v[ée]rifi[ée]e?s?\s+)?(fourni|disponible)/i,
  /n['’](?:est|étant|a été)\s+(?:pas\s+)?fourni|ne sont pas fournis|(?:m['’]|nous\s)a été fourni|éléments fournis|Je ne dispose|\bje ne peux\b|\(Note\s*:/i,
  /v[ée]rifi[ée]e?s?\s+(?:n['’]étant\s+|soit\s+(?:ici\s+)?|n['’]est\s+)?disponible/i,
  /le·la|candidat·e|il·elle|le ou la candidat|la ou le candidat|la candidate ou le candidat|le candidat ou la candidate|\bil ou elle\b/i,
  // Chiffres donnés sans source jusqu'au 17/12/2026, auxquels l'IA en a ajouté une (279 en ligne).
  /43\s?%[^.]{0,120}\([^)]*(INSEE|OCDE|Eurostat)/i, /12\s?%[^.]{0,120}\([^)]*(INSEE|OCDE|DREES)/i, /400\s000[^.]{0,120}\([^)]*(INSEE|Agreste|minist)/i,
  // 27/12/2026 (Gustave) : les mêmes chiffres retirés, sous les formes que les motifs ci-dessus ne
  // voyaient pas (~215 en ligne) : source fictive « (source officielle) », OCDE hors parenthèses,
  // chiffre sans source, « 1er producteur agricole de l'UE » attribué à l'INSEE, à Agreste…
  /\(source officielle/i, /dépense courante de santé[^.]{0,60}12\s?%/i, /400\s000 exploitants/i,
  /prélèvements obligatoires[^.]{0,40}43\s?%/i, /(?:premier|1\s?(?:er|ᵉʳ)) producteur agricole de l['’]Union/i,
  // 28/12/2026 (Gustave) : « dépense de santé (environ 12 % du PIB, parmi les plus élevées de l'OCDE) »,
  // « dont la dépense courante représente environ 12 % » : 3 « ? » que le motif ci-dessus ne voyait pas.
  /12\s?% du PIB[^.]{0,60}OCDE|OCDE[^.]{0,60}12\s?% du PIB|dépense[^.]{0,40}santé[^.]{0,40}12\s?%|santé[^.]{0,40}dépense courante[^.]{0,40}12\s?%/i,
  // Âge légal donné sans sa suspension (loi de financement de la Sécurité sociale pour 2026).
  /mont[ée]e en charge[^.]{0,40}2030/i,
  /(?:âge légal|départ)[^.]{0,90}(?:fixé|est|été fixé)[^.]{0,40}\b64 ans(?![^.]{0,250}(?:suspen|génération|1969))/i,
];
export const aUnDefaut = (t: string) => DEFAUTS.some(re => re.test(t));

type Proposition = { id: string; text: string; theme: string | null; explanation: string | null; candidate_id: string };

const CONSIGNE_LOT = `

On te donne PLUSIEURS propositions numérotées du même candidat ou de la même candidate. Explique CHACUNE séparément, comme si le lecteur ne voyait qu'elle : ne renvoie jamais à une autre proposition ni à son numéro, et n'utilise pour chacune QUE les chiffres nationaux listés sous elle.
Réponds en JSON STRICT : { "explications": [ { "n": 1, "texte": "le paragraphe" } ] }, une entrée par proposition, sans en oublier.`;

const chiffresNationaux = (r: Proposition) =>
  [...new Set(matchDomains(`${r.theme || ""} ${r.text}`).flatMap(d => NATIONAL_FIGURES[d] || []))].slice(0, 5);

/**
 * Les nombres que la proposition porte sans les écrire en chiffres, par simple définition :
 * « décile » = 10 %, « neuf premiers déciles » = 90 %, « 70K » = 70 000.
 * 01/01/2027 (Gustave) : trois « ? » de Juan Branco étaient refusés à chaque passage depuis le 28/12
 * (« nombre absent : 10 », « 90 », « 70 000 ») alors que l'explication disait juste.
 */
export function equivalences(proposition: string): string[] {
  const p = proposition.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const eq: string[] = [];
  if (/decile/.test(p)) eq.push("10 %");
  if (/neuf premiers deciles/.test(p)) eq.push("90 %");
  for (const m of p.matchAll(/(\d+)\s?k(?:€|\s?euros?)?(?![a-z])/g)) eq.push(String(Number(m[1]) * 1000));
  return eq;
}

/** Motif de refus d'une explication, ou null si elle est publiable. */
export function motifRefus(t: string, proposition: string, chiffres: string[]): string | null {
  if (t.length <= 30) return "vide ou trop courte";
  if (aUnDefaut(t)) return "défaut";
  const appui = [proposition, ...equivalences(proposition), ...chiffres].join("\n");
  const source = t.match(/INSEE|OCDE|RTE|SSMSI|Eurostat|DREES|DARES|Cour des comptes/g)?.find(x => !appui.includes(x));
  if (source) return `source absente de la proposition et des chiffres fournis : ${source}`;
  const absents = chiffresAbsents(t, appui);
  return absents.length ? `nombre absent de la proposition : ${absents.join(", ")}` : null;
}

/** Un appel IA pour un lot de propositions d'un même candidat → explications publiables, par id. */
async function expliquerLot(lot: Proposition[], candidat: string): Promise<Map<string, string>> {
  const corps = lot.map((r, i) => {
    const f = chiffresNationaux(r);
    return `PROPOSITION ${i + 1}${r.theme ? ` (thème : ${r.theme})` : ""} : ${r.text}\nCHIFFRES NATIONAUX VÉRIFIÉS pour la proposition ${i + 1} : ${f.length ? "\n" + f.map(x => `- ${x}`).join("\n") : "(aucun — n'écris aucun chiffre et n'en parle pas)"}`;
  }).join("\n\n");
  const resp = await resilientDeepSeek.createMessage({
    model: "deepseek-chat", max_tokens: 1000 + 500 * lot.length, system: SYS + CONSIGNE_LOT, sansReflexion: true, responseFormat: "json_object",
    messages: [{ role: "user", content: `CANDIDAT(E) : ${candidat}\n\n${corps}` }],
  }, { timeoutMs: 120000, payant: process.argv.includes("--payant") });
  const out = new Map<string, string>();
  let liste: any[] = [];
  try { liste = JSON.parse(resp.content[0]?.text?.match(/\{[\s\S]*\}/)?.[0] || "{}").explications || []; }
  catch { console.warn("  ! réponse illisible (JSON), lot ignoré"); return out; }
  for (const x of Array.isArray(liste) ? liste : []) {
    const r = lot[Number(x?.n) - 1];
    const t = typeof x?.texte === "string" ? x.texte.replace(/\s+/g, " ").trim() : "";
    if (!r || out.has(r.id)) continue;
    const refus = motifRefus(t, r.text, chiffresNationaux(r));
    if (refus) { console.warn(`  ! ${r.id} écartée (${refus}) : ${t.slice(0, 100)}…`); continue; }
    out.set(r.id, t);
  }
  return out;
}

/** Les propositions à expliquer (le serveur renvoie 1 000 lignes au plus par appel). */
async function aTraiter(): Promise<Proposition[]> {
  const rows: Proposition[] = [];
  for (let de = 0; de < 50000; de += 1000) {
    // NB : subsection est NULL pour la plupart des propositions ; `.neq` exclurait ces NULL (sémantique SQL).
    // On exclut donc explicitement les seules lignes de contexte via `.or(… is.null, … neq)`.
    const q = supabase.from("candidate_proposals").select("id, text, theme, explanation, candidate_id")
      .or("subsection.is.null,subsection.neq.__contexte__");
    const { data, error } = await (REFAIRE ? q.not("explanation", "is", null) : q.is("explanation", null))
      .order("id").range(de, de + 999);
    if (error) throw error;
    rows.push(...(data || []) as Proposition[]);
    if ((data || []).length < 1000) break;
  }
  return REFAIRE ? rows.filter(r => aUnDefaut(r.explanation || "")) : rows;
}

export async function explainProposals() {
  console.log(`--- EXPLICATIONS DES PROPOSITIONS (le « ? »)${ESSAI ? " [ESSAI, rien n'est écrit]" : ""} ---`);
  const rows = await aTraiter();
  const { data: cs, error } = await supabase.from("presidential_candidates").select("id, full_name, status");
  if (error) throw error;
  const candidats = new Map((cs || []).map((c: any) => [c.id as string, c as { full_name: string; status: string }]));

  // Un lot par candidat à chaque tour (même traitement pour tous), les candidats déclarés d'abord.
  const parCandidat = new Map<string, Proposition[]>();
  for (const r of rows) if (candidats.has(r.candidate_id)) parCandidat.set(r.candidate_id, [...(parCandidat.get(r.candidate_id) || []), r]);
  const lots: { lot: Proposition[]; tour: number; declare: boolean }[] = [];
  for (const [id, l] of parCandidat) for (let i = 0; i < l.length; i += PAR_APPEL)
    lots.push({ lot: l.slice(i, i + PAR_APPEL), tour: i, declare: candidats.get(id)!.status === "declared" });
  lots.sort((a, b) => Number(b.declare) - Number(a.declare) || a.tour - b.tour);

  console.log(`> ${rows.length} proposition(s) en attente, ${Math.min(BATCH, rows.length)} au plus ce passage (${PAR_APPEL} par appel).`);
  const debut = Date.now();
  let done = 0, vues = 0, pannes = 0, arret = "lot parcouru";
  for (const { lot } of lots) {
    if (vues >= BATCH) break;
    if (Date.now() - debut > DUREE_MAX_MS) { arret = "durée maximale atteinte"; break; }
    vues += lot.length;
    let explications: Map<string, string>;
    try { explications = await expliquerLot(lot, candidats.get(lot[0].candidate_id)!.full_name); pannes = 0; }
    catch (e: any) {
      console.warn(`  ! lot en échec : ${e.message}`);
      if (++pannes >= 2) { arret = "IA gratuite indisponible (quota)"; break; }
      continue;
    }
    for (const r of lot) {
      const ex = explications.get(r.id);
      if (!ex) continue;
      if (ESSAI) { console.log(`\n[${candidats.get(r.candidate_id)!.full_name}] ${r.text}\n  → ${ex}`); done++; continue; }
      const { error: e } = await supabase.from("candidate_proposals").update({ explanation: ex }).eq("id", r.id).eq("text", r.text);
      if (e) { console.error(`  ! update ${r.id}: ${e.message}`); continue; }
      done++;
    }
  }
  console.log(`--- TERMINE. ${done} explication(s) générée(s) sur ${vues} demandée(s). Arrêt : ${arret}. ---`);
  return done;
}

if (process.argv[1] && process.argv[1].endsWith("explain-proposals.ts")) {
  explainProposals().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
}
