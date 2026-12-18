export const CODE_UNION_CENTRISTE = "UCI";

/** Aligne les anciens codes des fiches et des scrutins sur le code ODSEN. */
export function normaliserGroupeSenat(code: string): string {
  return /^(UC|UCI)$/i.test(code) ? CODE_UNION_CENTRISTE : code;
}

const groupes = new Set(["AUCUN", "NI", "NON INSCRIT", "NON-INSCRIT", "SER", "UC", "UCI",
  "GEST", "CRCE", "CRCE-K", "RDPI", "RDSE", "UNT", "LES INDÉPENDANTS"]);

// ODSEN atteste le groupe, pas l'adhésion. Préserver les partis, y compris LR, ambigu.
export function partiSenateur(party: string | null, groupe: string): string | null {
  if (!party) return party;
  const valeur = party.trim();
  if (/^(?:DVG$|DVD$|DVC$|DIV$|liste d['’]union(?:\s|$)|divers(?: gauche| droite| centre)?$)/i.test(valeur)) return null;
  if (!groupe || /^aucun/i.test(groupe)) return party;
  return groupes.has(valeur.toUpperCase()) ? normaliserGroupeSenat(groupe) : party;
}

const BIO_EN_ATTENTE = /\bSon groupe politique et sa commission seront indiqués dès leur constitution\.?/;
const LIBELLES_GROUPES: Record<string, string> = {
  UCI: "Union centriste",
  SER: "Socialiste, Écologiste et Républicain",
  "CRCE-K": "Communiste Républicain Citoyen et Écologiste – Kanaky",
  GEST: "Écologiste – Solidarité et Territoires",
  RDPI: "Rassemblement des démocrates, progressistes et indépendants",
  RDSE: "Rassemblement Démocratique et Social Européen",
};

export function actualiserBioDeSecours(bio: string, groupe: string, commission: string): string {
  if (!groupe || !commission || /^aucun/i.test(groupe) || /^aucun/i.test(commission)) return bio;
  const appartenance = groupe === "NI"
    ? "Cette personne siège sans appartenir à un groupe politique."
    : `Groupe politique au Sénat : ${LIBELLES_GROUPES[groupe] ?? groupe}.`;
  return bio.replace(BIO_EN_ATTENTE,
    () => `${appartenance} Commission permanente : ${commission.replace(/^c/i, "C").replace(/\.$/, "")}.`);
}
