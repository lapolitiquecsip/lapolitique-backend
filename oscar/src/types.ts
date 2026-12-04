/**
 * Le fichier de données d'un reel d'Oscar (écrit par src/scripts/marketing/oscar.ts).
 * Les chemins (audio, portrait, objets, logo, musique) sont relatifs à oscar/public (staticFile).
 * Les temps des mots sont en secondes depuis le début de la piste audio de leur passage.
 */
export type Mot = { mot: string; debut: number; fin: number };
export type Passage = { audio: string; duree: number; mots: Mot[] };

/** Une palette de l'atelier : fond haut/bas, encre (texte), accent (surligneur) et texte sur l'accent. */
export type Palette = { nom: string; hi: string; lo: string; ink: string; accent: string; onAccent: string };

export type DonneesReel = {
  palette: Palette;
  candidat: { prenom: string; nom: string; parti?: string | null; portrait: string | null };
  theme: string;                                     // court, ex. « SANTÉ »
  accroche: Passage & { texte: string };             // dite et écrite
  mesures: (Passage & { titre: string; objet: string | null })[];
  fin: Passage & { texte: string };
  musique: string;
  logo: string | null;
};

export const FPS = 30;
const DEBUT = 0.35, ECART = 0.22, QUEUE = 1.8;

/** Le minutage : début et fin de chaque passage (accroche, mesures, fin), durée totale. */
export function minutage(d: DonneesReel) {
  const passages = [d.accroche, ...d.mesures, d.fin];
  let t = DEBUT;
  const plages = passages.map(p => { const debut = t; t += p.duree + ECART; return { debut, fin: debut + p.duree }; });
  return { plages, total: t - ECART + QUEUE };
}
