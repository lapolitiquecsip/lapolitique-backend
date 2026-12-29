import { trouve } from "./veille-correspondance.js";
import { INTEREST_DOMAINS } from "./interest-domains.js";

/**
 * « Pour vous » : ce qui, dans les nouveautés communes à tous, touche les sujets d'UN membre Pro (29/12/2026).
 * Sans IA. Les mots des domaines sont cherchés en mot entier (« travail » ne trouve pas « travaux ») et
 * seulement dans l'intitulé : un mot perdu dans un résumé ne fait pas un sujet.
 */

// Trop larges pour désigner un sujet dans un intitulé parlementaire ou du Journal officiel.
const TROP_LARGES = new Set(["assemblée", "assemblee", "sénat", "senat", "réforme", "reforme", "institution", "commune", "social", "territoire", "international", "ferme", "école", "ecole", "élève", "eleve", "travail", "soins", "données", "donnees", "étranger", "etranger", "famille"]);
// Et ce qu'il faut leur ajouter pour ne pas rater les formes courantes.
const EN_PLUS: Record<string, string[]> = {
  emploi: ["droit du travail", "temps de travail", "santé au travail", "conditions de travail", "chômeur", "apprentissage", "formation professionnelle", "salarié"],
  sante: ["hospitalier", "hospitalière", "médical", "médicale", "infirmier", "pharmacie", "déserts médicaux", "assurance maladie", "santé publique", "soins palliatifs", "accès aux soins"],
  education: ["scolaire", "enseignement", "étudiant", "éducation nationale"],
  ecologie: ["électricité", "gaz", "éolien", "photovoltaïque", "eau", "déchets", "climatique", "hydrogène"],
  agriculture: ["exploitation agricole", "viticole", "vétérinaire", "forêt", "phytosanitaire"],
  securite: ["pénal", "pénale", "pénitentiaire", "magistrat", "sécurité intérieure", "narcotrafic", "sécurité civile"],
  immigration: ["étrangers", "titre de séjour", "droit d'asile"],
  social: ["protection sociale", "action sociale", "aide sociale à l'enfance", "personnes handicapées", "allocations familiales", "familles", "économie sociale"],
  logement: ["logements", "HLM", "habitat", "bailleur", "copropriété", "collectivités territoriales", "communes"],
  institutions: ["loi organique", "scrutin", "électoral", "électorale", "Conseil constitutionnel"],
  numerique: ["plateforme", "plateformes", "données personnelles", "cybersécurité", "télécommunications", "communications électroniques"],
  europe: ["directive", "règlement européen", "accord international", "convention internationale", "traité"],
  economie: ["loi de finances", "entreprise", "entreprises", "fiscale", "TVA", "douane", "commerce", "industrie", "financement"],
};
const DOMAINES = INTEREST_DOMAINS.map(d => ({ code: d.code, label: d.label, mots: [...new Set([...d.keywords.filter(k => !TROP_LARGES.has(k)), ...(EN_PLUS[d.code] || [])])] }));

/** Secteur d'activité du profil → domaines qui le règlent. */
const SECTEUR: Record<string, string[]> = {
  sante: ["sante"], education: ["education"], agriculture: ["agriculture"], btp_logement: ["logement"], commerce_artisanat: ["economie"], industrie: ["economie", "ecologie"],
  numerique: ["numerique"], securite_defense: ["securite"], justice: ["securite"], social: ["social"], energie_environnement: ["ecologie"], finance_assurance: ["economie"], fonction_publique: ["institutions"],
};

/** Domaine suivi par le membre qui correspond à cet intitulé (le premier trouvé), sinon null. */
export function sujetDe(intitule: string, prefs: { interests?: string[] | null; secteur?: string | null }): string | null {
  const codes = new Set([...(prefs.interests || []), ...(SECTEUR[prefs.secteur || ""] || [])]);
  if (!codes.size) return null;
  for (const d of DOMAINES) if (codes.has(d.code) && trouve(intitule, d.mots)) return d.label;
  return null;
}
