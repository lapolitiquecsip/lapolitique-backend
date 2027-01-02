export function dateLoi(titre: string) {
  return /\bdu\s+((?:1er|[1-9]|[12]\d|3[01])\s+(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+\d{4})\b/i.exec(titre)?.[1];
}
export const tarifInterne = (titre: string) =>
  /émoluments|\btarifs?\b|tarification/i.test(titre) && /greffiers?|notaires?|commissaires de justice|administrateurs judiciaires|mandataires judiciaires/i.test(titre);

export function referenceSmic(periode: string, valeur: number, annee: string) {
  return /^\d{4}-S[12]$/.test(periode) && periode.startsWith(annee) && annee.length === 4 && Number.isFinite(valeur) && valeur > 0
    ? `SMIC brut mensuel arrondi en euros, Eurostat, ${periode} uniquement : ${valeur} €.` : "";
}
export function sujetMesures(titre: string, secteur: string | null, mesures: string[]) {
  return secteur === "btp_logement" && /\b(loi|ordonnance)\b/i.test(titre) &&
    mesures.some(m => /\b(logements?|urbanisme|rénovation énergétique|travaux de (construction|rénovation)|permis de construire)\b/i.test(m)) ? "BTP et logement" : null;
}
