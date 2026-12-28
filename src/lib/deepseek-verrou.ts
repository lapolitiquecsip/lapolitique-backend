/**
 * Verrou DeepSeek (16/12/2026, demande d'Hippolyte) : la clé DeepSeek ne sert QU'AUX tâches
 * conçues pour DeepSeek. Deux verrous indépendants :
 *  1. la clé n'est passée (env DEEPSEEK_API_KEY) qu'aux workflows de la liste ci-dessous ;
 *  2. ici, même si la clé arrive ailleurs par erreur, tout appel DeepSeek depuis un autre
 *     workflow GitHub est refusé (GITHUB_WORKFLOW = champ « name: » du workflow).
 * Ajouter une tâche = l'ajouter ici ET dans python/deepseek_verrou.py, avec l'accord d'Hippolyte.
 */
export const WORKFLOWS_DEEPSEEK = [
  "Legislative analyses",                                   // analyse approfondie des lois (payant depuis le 26/10)
  "Analyses approfondies (campagne DeepSeek)",              // campagne manuelle
  "Annonces du gouvernement (page Exécutif)",               // DeepSeek V4-Pro rédige
  "E-mails Pro à la carte (quotidien et hebdomadaire)",     // enrichissement Pro V4-Pro
  "Alertes membres et récap hebdomadaire",                  // alertes-textes + récap du samedi
  "Votes des élus (scrutins AN → front)",                   // e-mails des votes
  "Fil d'actualité des partis",                             // secours payant du fil des partis
  "Positions candidats (sources web · Crawl4AI)",           // positions des candidats
];

export function deepseekAutorise(): boolean {
  if (process.env.GITHUB_ACTIONS !== "true") return true; // lancement à la main sur le PC ou le serveur
  return WORKFLOWS_DEEPSEEK.includes(process.env.GITHUB_WORKFLOW || "");
}

export function verrouDeepSeek(): void {
  if (!deepseekAutorise()) throw new Error(`[Verrou DeepSeek] appel refusé : le workflow « ${process.env.GITHUB_WORKFLOW} » n'est pas une tâche DeepSeek.`);
}
