export function ratification(titre: string) {
  return /(?:ratification|approbation|ratifier|approuver).{0,100}(?:accord|convention|trait[ée]|protocole)/i.test(titre);
}

export function retard(d: any, now = Date.now()) {
  return d?.source === "scrutin_final" && now - Date.parse(d.date_vote) > 86400000 * 2;
}

export function bilan(textes: any[]) {
  const noms: Record<string, string> = { scrutin_final: "vote", decret: "décret", loi: "loi", analyse: "analyse" };
  const compte = new Map<string, number>();
  for (const t of textes) {
    const nom = noms[t.donnees?.source] || "texte";
    compte.set(nom, (compte.get(nom) || 0) + 1);
  }
  return [...compte].map(([nom, n]) => n + " " + nom + (n > 1 ? "s" : "")).join(", ");
}

// Les analyses approfondies actuelles sont issues des PDF de l'Assemblée.
export function compatible(d: any, a: any) {
  return d?.navette_verifiee === true && d.chambre === "AN" && d.resultat?.adopte === true &&
    Date.parse(a?.generated_at) >= Date.parse(d.date_vote) &&
    /^texte adopte(?: seance)? \(l[0-9]+t/i.test(a?.sources?.[0]?.titre || "");
}

export function etapeVote(etapes: any[], chambre: string, date: string) {
  return etapes.find(e => e.chamber === chambre && e.occurred_at?.slice(0, 10) === date?.slice(0, 10)
    && /adopt|rejet|discussion|séance|lecture/i.test(e.step_label || ""));
}

// Conserver les phrases entières qui portent la mesure, sans réécrire les chiffres.
export function mesureJO(texte: string) {
  const phrases = (texte || "").trim().split(/(?<=[.!?])\s+(?=[A-ZÀ-Ü])/)
    .filter(p => !/^(?:ce (?:texte|décret)|la (?:présente )?loi) (?:a été |est )?publié[e]? au Journal officiel/i.test(p));
  const utiles = phrases.filter(p => /\d|mensuel|annuel|trimestr|hebdomadaire|entr[eé]e? en vigueur|publics concernés/i.test(p));
  return (utiles.length ? [...new Set([phrases[0], ...utiles])] : phrases).slice(0, 4).join(" ");
}
