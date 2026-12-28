import type { Preuve } from "./iris-sujets.js";

/**
 * Iris 5 (26/12/2026, demande d'Hippolyte) : « s'inspirer des posts qui marchent le plus dans la niche, puis se réapproprier
 * ce post dans la DA de notre compte ». Un sujet ne suffit pas : ce qui se répète chez ceux qui percent, c'est une RECETTE
 * (la même construction, refaite sur plusieurs personnalités). Chacune a été regardée image par image le 26/12.
 * Les résultats sont recalculés à chaque analyse sur les posts récents (`motif`), échecs compris : jamais écrits ici.
 *
 * On reprend la construction, jamais les images, la musique, les phrases ni la signature d'un créateur ; et les faits
 * viennent toujours du site. `type` = le premier mot du sujet que la chaîne vidéo attend ; `style` = la fiche de styles/.
 */
export type Recette = {
  id: string; nom: string; format: "video" | "carrousel"; type?: "programme" | "portrait" | "duel" | "le vote"; motif: RegExp;
  accroche: string; deroule: string; visuel: string; pourquoi: string; chez_nous: string; a_eviter: string;
};
export const RECETTES: Recette[] = [
  {
    id: "carte", nom: "Si X est élu, sur la carte", format: "video", type: "programme",
    motif: / (sur la carte|si .{3,40} (gagne|est elue?|etait elue?|president|presidente)( en 2027)?|qu est ce qui changerait pour toi) /,
    accroche: "« Si X est élu… » dit et écrit dès la première seconde, la personne debout à côté de la carte de France.",
    deroule: "8 à 10 mesures, une phrase courte chacune, un compteur 1/8, 2/8 en haut à droite ; la dernière image revient à la première et demande un avis.",
    visuel: "UN SEUL décor du début à la fin : la carte de France. À chaque mesure, un objet tombe dessus au mot exact ou se multiplie sur tout le territoire.",
    pourquoi: "On comprend le principe en une seconde, le compteur donne envie d'aller au bout, et la recette se refait pour chaque candidat.",
    chez_nous: "La carte des régions de notre site, nos couleurs, la vraie photo détourée (pas une caricature), des mesures sourcées au conditionnel.",
    a_eviter: "La caricature, le ton d'annonce certaine (« voilà ce qui change »), une mesure sans source.",
  },
  {
    id: "compteur", nom: "Tu comptes voter X ?", format: "video", type: "programme",
    motif: / (tu comptes (vraiment )?voter|il fait quoi pour|elle fait quoi pour) /,
    accroche: "Une question directe à celui qui regarde, le visage plein cadre, puis des objets de SA vie (école, loyer, retraite) qui tombent dessus.",
    deroule: "Mesures numérotées, chacune ramenée à toi (« ta pension », « ton loyer »), une question sans réponse au milieu, un bilan à la fin.",
    visuel: "Un objet concret par mesure (bon à découper, relevé, immeuble), un nombre géant, une barre de progression.",
    pourquoi: "Le lecteur est le sujet : les gens répondent à la question en commentaire.",
    chez_nous: "La même question, posée de la même façon à tous les candidats ; les mesures telles qu'elles sont écrites dans le programme, celles qui plaisent et celles qui inquiètent.",
    a_eviter: "Le ton à charge (« personne ne te le dit »), le bilan orienté, des effets que le programme n'annonce pas.",
  },
  {
    id: "rounds", nom: "Le duel en rounds", format: "video", type: "duel",
    motif: / (qui gagne|second tour|round|contre .{3,30} (qui|on compare)|versus| vs ) /,
    accroche: "19 h 59, les deux visages face à face, « Qui gagne ? » : un suspense, puis « avant de répondre, compare ».",
    deroule: "4 ou 5 rounds numérotés (salaire, santé, retraite…) : une mesure chacun, même durée, jamais de vainqueur ; la question du début revient à la fin.",
    visuel: "Un volet de couleur avec le numéro géant entre deux rounds ; les deux camps toujours au même endroit.",
    pourquoi: "Le numéro du round promet la suite, et chacun défend son camp en commentaire.",
    chez_nous: "Égalité stricte : même nombre de mots, de mesures et de secondes ; pas de faux résultat du vote, pas de sondage inventé.",
    a_eviter: "Un commentaire qui favorise un camp, un écran qui ressemble à un vrai résultat électoral.",
  },
  {
    id: "bascule", nom: "Voté, et pourtant…", format: "video", type: "le vote",
    motif: / (et pourtant|vote[e]? par le senat|supprimee?|disparu|rejete[e]?|adopte[e]?|vient d etre vote[e]?) /,
    accroche: "Le résultat du vote en énorme, puis un « et pourtant… » : la suite contredit ce qu'on croyait.",
    deroule: "Le vote, ce que ça change en euros ou en jours, le retournement (qui s'abstient, ce qui a été modifié), l'étape exacte aujourd'hui.",
    visuel: "Images de l'hémicycle en haut, les chiffres en dessous, un tampon sur le moment clé.",
    pourquoi: "Un fait daté, un chiffre d'argent et une surprise : on reste pour l'explication.",
    chez_nous: "Seulement si le retournement est vrai et dans nos faits ; sinon on garde le chiffre et on explique ce qui reste à voter.",
    a_eviter: "Un faux suspense, une loi présentée comme définitive avant la fin de la navette.",
  },
  {
    id: "phrase", nom: "Une phrase, puis l'histoire", format: "video", type: "portrait",
    motif: / (se fait connaitre|son histoire|son parcours|qui est|d ou vient|avant la politique|rien n est joue) /,
    accroche: "Le fait le plus inattendu du parcours, dit sans le contexte ; la personne à l'image, un seul mot fort à côté d'elle.",
    deroule: "On remonte au départ, puis 5 ou 6 dates qui avancent vite ; à la fin, la question que le parcours pose vraiment.",
    visuel: "Un lieu ou un objet par date, un mot géant par plan, des plans courts.",
    pourquoi: "On veut comprendre comment on arrive de l'un à l'autre. Chez nous aussi, les portraits bâtis sur un tournant marchent le mieux.",
    chez_nous: "Style album de papier découpé, parcours public seulement, dates vérifiées.",
    a_eviter: "La moquerie, la vie privée, les affaires judiciaires, une phrase citée sans source.",
  },
  {
    id: "affiche", nom: "Le programme en affiche", format: "carrousel",
    motif: / (programme de|programme d|propose|proposent|ce que veut|mesures) /,
    accroche: "Couverture d'une couleur vive, un grand portrait noir et blanc, 4 à 6 mots géants qui touchent le lecteur.",
    deroule: "La raison de rester en 2, une mesure par slide, la plus discutée avant la fin, une question qui oblige à choisir en dernier.",
    visuel: "Un nombre ou un objet énorme par slide, 25 mots au plus, la même grille du début à la fin.",
    pourquoi: "Notre format le plus fort (Villepin, Branco) : il se lit, se compare et s'enregistre.",
    chez_nous: "C'est la nôtre : on change la couleur, l'objet et la question à chaque fois, pas la structure.",
    a_eviter: "Une couverture qui annonce une rubrique (« Programme de X ») au lieu d'une tension.",
  },
];

/** Combien de fois chaque recette a été essayée ces 21 jours, et combien de fois elle a percé (échecs compris). */
export function bilanRecettes(tous: Preuve[], perce: (p: Preuve) => boolean, norme: (t: unknown) => string, cle: (c: string) => string) {
  // Un post ne compte que pour UNE recette : la première qui correspond (de la plus précise à la plus large).
  const dela = (p: Preuve) => RECETTES.find(r => r.format === p.famille && r.motif.test(norme(p.accroche)))?.id;
  return RECETTES.map(({ motif: _m, ...r }) => {
    const essais = tous.filter(p => dela(p) === r.id), ok = essais.filter(perce);
    return { ...r, posts: essais.length, percees: ok.length, comptes_qui_percent: new Set(ok.map(p => cle(p.compte))).size, meilleures: ok.sort((a, b) => b.valeur - a.valeur).slice(0, 4).map(p => p.ref) };
  });
}

/** Les chaînes et journaux percent avec des extraits d'émissions : ce succès tient aux images d'archives, pas à une recette qu'on peut refaire. */
export const EXTRAITS = /^@(lefigaro|lcp_an|lcp|publicsenat|franceinfo|tf1info|lemondefr|ouestfrance|bfmtv|cnews|brutofficiel|leparisien|liberation|mediapart|rtlfrance|europe1|legend.*|autableau.*|20minutes.*)$/i;
/** Les vidéos à ouvrir image par image : les meilleures de chaque recette, puis les plus fortes percées refaisables. 8 au plus, 2 par compte. */
export function aRegarder(vivier: { percees: Preuve[]; recettes?: { meilleures: string[] }[] }): Preuve[] {
  const parRef = new Map(vivier.percees.map(p => [p.ref, p])), pris: Preuve[] = [], parCompte = new Map<string, number>();
  const file = [...[0, 1].flatMap(i => (vivier.recettes ?? []).map(r => parRef.get(r.meilleures[i]))), ...vivier.percees];
  for (const p of file) {
    if (pris.length >= 8) break;
    if (!p || p.origine === "nous" || p.famille !== "video" || !p.url || EXTRAITS.test(p.compte) || pris.includes(p) || (parCompte.get(p.compte) ?? 0) >= 2) continue;
    parCompte.set(p.compte, (parCompte.get(p.compte) ?? 0) + 1); pris.push(p);
  }
  return pris;
}
