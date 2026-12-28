/**
 * Reel « DA V5 Affiche » (13/12/2026) — consignes V5 d'Hippolyte (plugin carrousel-lpcs, references/consignes-v5.md, § 3-4).
 *
 * Même DA que les carrousels, tailles × 1,4 : un fond + une encre (couleur attitrée du candidat ou de la rubrique,
 * public/couleurs-v5.json, la même que le carrousel), Anton + Outfit, images réelles N&B détourées avec contour blanc
 * (préparées par oscar.ts --v5 avec outils/image.py), 3 traits d'encre au-dessus des objets.
 * Le script (Edgar) remplit plans.json (oscar/SPEC-REEL-V5.md) ; oscar.ts ajoute la voix en une prise, l'heure de chaque
 * mot (sous-titres et entrées calées sur les mots) et la durée de chaque plan, puis rend cette composition.
 *
 * Zones interdites au texte (interface TikTok / Instagram) : 160 px en haut, 400 px en bas, 140 px à droite.
 * Les images peuvent y déborder, le texte jamais. Sous-titres centrés vers 1430 px, Outfit 700 46 px, blanc sur encre.
 * 5 animations seulement : Claque (0,3 s), Monte (0,5 s), Glisse (0,5 s), Traits (0,2 s), Rideau (0,7 s).
 * Zoom lent 100 → 106 % sur chaque image. La fin reprend l'image du hook à la même place : la vidéo tourne en boucle.
 */
import React from 'react';
import {AbsoluteFill, Audio, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {loadFont} from '@remotion/fonts';
import couleurs from '../public/couleurs-v5.json';

loadFont({family: 'Anton', url: staticFile('fonts/Anton-Regular.ttf')});
loadFont({family: 'Outfit', url: staticFile('fonts/Outfit-var.woff2'), weight: '100 900'});

/* ───────────────────────── types (plans.json après oscar.ts) ───────────────────────── */
export type MotV5 = {mot: string; debut: number; fin: number};
export type ImageV5 = {type: 'portrait' | 'objet' | 'logo' | 'batiment'; fichier: string; entree?: 'monte' | 'glisse' | 'claque'; credit?: string};
export type GabaritV5 = 'hook' | 'mesure' | 'rideau' | 'chiffre' | 'avant_apres' | 'comparaison' | 'vote' | 'frise' | 'fin';
export type PlanV5 = {
  gabarit: GabaritV5;
  voix?: string; mots?: MotV5[]; duree?: number;            // duree en images (ajoutée par oscar.ts)
  audio?: string | null; audioDe?: number; audioA?: number; // morceau de la prise unique (secondes)
  kicker?: string; source?: string;
  texte?: string; bloc?: string;                            // hook, rideau
  theme?: string; numero?: number; titre?: string; phrase?: string;   // mesure
  image?: ImageV5 | null; image_relais?: ImageV5 | null;
  chiffre?: string; legende?: string;                       // chiffre
  avant?: string; apres?: string; titreAvant?: string; titreApres?: string;   // avant_apres
  lignes?: {nom: string; phrase: string; image?: ImageV5 | null}[];         // comparaison
  pour?: number; contre?: number; abstention?: number; issue?: string;      // vote
  groupes?: {sigle: string; pour: number; contre: number; abstention?: number; logo?: string | null}[];
  etapes?: {date: string; label: string}[];                 // frise
  question?: string; options?: string[];                    // fin
};
export type DonneesV5 = {
  couleur: string; entete?: string; kicker?: string; blocFin?: string;
  plans: PlanV5[]; musique?: string | null; volumeMusique?: number; bruitages?: boolean;
};

/* ───────────────────────── grille (carrousel × 1,4, zones TikTok libres) ───────────────────────── */
const X0 = 76;                 // marge gauche
const LARGEUR = 1080 - X0 - 140;   // 864 : le texte s'arrête avant les 140 px de droite
const HAUT_TETE = 180;         // en-tête juste sous les 160 px interdits
const HAUT_KICKER = 330;
const HAUT_ZONE = 380;
const HAUT_PIED = 1240;
const HAUT_SOUS_TITRES = 1430;
const AUDIO_DECALAGE = 2;
const src = (x: string) => (/^https?:\/\//.test(x) ? x : staticFile(x));

type Pal = {fond: string; encre: string; bouton: string; blanc: string};
const lum = (h: string) => {
  const n = parseInt(h.replace('#', ''), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export function paletteV5(nom: string): Pal {
  const t = couleurs as unknown as {sujets: Record<string, any>; rubriques: Record<string, any>};
  const s = t.sujets[nom] ?? t.rubriques[nom] ?? t.rubriques.lois;
  return {fond: s.fond, encre: s.encre, bouton: s.bouton ?? s.encre, blanc: lum(s.encre) > 0.4 ? s.fond : '#FFFFFF'};
}

/* Largeurs des caractères d'Anton (pour 1000 px, mesurées sur Anton-Regular.ttf) : ajuster un mot géant sans le couper. */
const LARG: Record<string, number> = {"A":485,"B":479,"C":474,"D":493,"E":412,"F":399,"G":485,"H":499,"I":227,"J":466,"K":472,"L":397,"M":746,"N":498,"O":486,"P":472,"Q":494,"R":477,"S":461,"T":396,"U":474,"V":469,"W":712,"X":484,"Y":446,"Z":410,"À":485,"Â":485,"Ä":485,"Ç":474,"É":412,"È":412,"Ê":412,"Ë":412,"Î":227,"Ï":227,"Ô":486,"Ö":486,"Ù":474,"Û":474,"Ü":474,"Ÿ":446,"Œ":649,"Æ":640,"0":494,"1":331,"2":494,"3":494,"4":494,"5":494,"6":494,"7":494,"8":494,"9":494," ":234,".":229,",":236,";":245,":":242,"!":229,"?":492,"'":214,"’":232,"«":578,"»":578,"-":311,"–":311,"—":563,"→":682,"%":1057,"€":525,"$":462,"&":520,"(":291,")":291,"/":405,"+":355,"=":311,"°":389,"\"":429,"#":546,"@":864};
export const largeurAnton = (t: string, taille: number) => {
  let s = 0;
  for (const c of t.toUpperCase()) s += LARG[c] ?? 480;
  return (s * taille) / 1000;
};
const tailleLigne = (t: string, max: number, min: number, L = LARGEUR) =>
  Math.max(min, Math.min(max, Math.floor((L * 0.96 * 1000) / Math.max(1, largeurAnton(t, 1000)))));
function couper(t: string, taille: number, L: number): string[] {
  const lignes: string[] = [];
  let cur = '';
  for (const m of t.split(/\s+/).filter(Boolean)) {
    const essai = cur ? `${cur} ${m}` : m;
    if (cur && largeurAnton(essai, taille) > L * 0.96) { lignes.push(cur); cur = m; } else cur = essai;
  }
  if (cur) lignes.push(cur);
  return lignes;
}
/** Le texte en Anton le plus grand possible entre max et min, en maxLignes lignes au plus (« \n » = coupe imposée). */
export function ajusterAnton(t: string, max: number, min: number, maxLignes: number, L = LARGEUR): {taille: number; lignes: string[]} {
  if (t.includes('\n')) {
    const lignes = t.split('\n').map((l) => l.trim()).filter(Boolean);
    return {taille: Math.min(...lignes.map((l) => tailleLigne(l, max, min, L))), lignes};
  }
  for (let s = max; s >= min; s -= 2) {
    const lignes = couper(t, s, L);
    if (lignes.length <= maxLignes && lignes.every((l) => largeurAnton(l, s) <= L * 0.96)) return {taille: s, lignes};
  }
  return {taille: min, lignes: couper(t, min, L)};
}

/* ───────────────────────── les 5 animations ───────────────────────── */
const CL = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
/** Claque : de 160 % à 100 % avec un léger rebond, 0,3 s. Visible dès sa 1re image (le hook n'a jamais d'écran vide). */
const claque = (f: number, debut = 0, origine = 'left center'): React.CSSProperties => {
  const t = f - debut;
  if (t < 0) return {opacity: 0};
  return {transform: `scale(${interpolate(t, [0, 6, 9], [1.6, 0.96, 1], {...CL, easing: Easing.out(Easing.quad)})})`, transformOrigin: origine};
};
/** Monte : entre par le bas, 0,5 s. */
const monte = (f: number, debut = 0, depart = 700): React.CSSProperties => {
  const t = f - debut;
  if (t < 0) return {opacity: 0};
  return {transform: `translateY(${interpolate(t, [0, 15], [depart, 0], {...CL, easing: Easing.out(Easing.cubic)})}px)`};
};
/** Glisse : entre par la droite, légèrement penché, 0,5 s. */
const glisse = (f: number, debut = 0): React.CSSProperties => {
  const t = f - debut;
  if (t < 0) return {opacity: 0};
  const k = interpolate(t, [0, 15], [1, 0], {...CL, easing: Easing.out(Easing.cubic)});
  return {transform: `translateX(${700 * k}px) rotate(${9 * k}deg)`};
};
/** Traits : les 3 traits d'encre apparaissent d'un coup, 0,2 s, quand l'objet a fini d'entrer. */
const traits = (f: number, debut: number): React.CSSProperties => {
  const t = f - debut;
  if (t < 0) return {opacity: 0};
  return {transform: `scale(${interpolate(t, [0, 6], [0.7, 1], CL)})`, opacity: 1};
};

/* ───────────────────────── briques ───────────────────────── */
const GRAIN = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1.4 0'/></filter><rect width='300' height='300' filter='url(%23n)'/></svg>\")";

const Fond: React.FC<{pal: Pal; children: React.ReactNode}> = ({pal, children}) => (
  <AbsoluteFill style={{background: pal.fond, color: pal.encre, fontFamily: 'Outfit, sans-serif', overflow: 'hidden'}}>
    {children}
    <AbsoluteFill style={{backgroundImage: GRAIN, opacity: lum(pal.fond) > 0.4 ? 0.13 : 0.1, mixBlendMode: lum(pal.fond) > 0.4 ? 'multiply' : 'overlay', pointerEvents: 'none', zIndex: 60}} />
  </AbsoluteFill>
);

const Picto: React.FC<{c: string}> = ({c}) => (
  <svg width={78} height={78} viewBox="0 0 100 100" fill="none" stroke={c} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 34L50 14l36 20z" fill={c} /><path d="M26 44v26M42 44v26M58 44v26M74 44v26" /><path d="M14 80h56" /><path d="M66 72l10 8-10 8" />
  </svg>
);

const Entete: React.FC<{pal: Pal; texte: string}> = ({pal, texte}) => (
  <div style={{position: 'absolute', left: X0, top: HAUT_TETE, display: 'flex', alignItems: 'center', gap: 36, zIndex: 8}}>
    <div style={{width: 115, height: 115, borderRadius: 28, background: pal.encre, display: 'flex', alignItems: 'center', justifyContent: 'center'}}><Picto c={pal.fond} /></div>
    <div style={{fontFamily: 'Anton', fontSize: 59, lineHeight: 1, textTransform: 'uppercase', paddingTop: 8, whiteSpace: 'nowrap'}}>{texte}</div>
  </div>
);

const Kicker: React.FC<{texte?: string}> = ({texte}) => (texte ? (
  <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_KICKER, fontWeight: 500, fontSize: 29, letterSpacing: 0.8, textTransform: 'uppercase', lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', zIndex: 6}}>{texte}</div>
) : null);

const Trait: React.FC<{pal: Pal; marge?: number}> = ({pal, marge = 42}) => <div style={{width: 190, height: 22, background: pal.encre, margin: `${marge}px 0`}} />;

const Pied: React.FC<{pal: Pal; source?: string}> = ({pal, source}) => (
  <div style={{position: 'absolute', left: X0, top: HAUT_PIED, width: 480, zIndex: 7}}>
    <div style={{width: 480, height: 3, background: pal.encre}} />
    <div style={{fontWeight: 700, fontSize: 35, marginTop: 18}}>lapolitiquecestsimple.fr</div>
    {source ? <div style={{fontWeight: 500, fontSize: 22, letterSpacing: 1, textTransform: 'uppercase', marginTop: 8, lineHeight: 1.25, width: 640}}>{/^source/i.test(source) ? source : `Source : ${source}`}</div> : null}
  </div>
);

const Bloc: React.FC<{pal: Pal; children: React.ReactNode; style?: React.CSSProperties}> = ({pal, children, style}) => (
  <span style={{display: 'inline-block', background: pal.encre, color: pal.blanc, padding: '.04em .14em 0', ...style}}>{children}</span>
);

/** Une image N&B détourée : entrée (Monte / Glisse / Claque), zoom lent 100 → 106 %, 3 traits d'encre au-dessus d'un objet. */
type Pose = {right: number; bottom: number; maxW: number; maxH: number};
const POSES: Record<string, Pose> = {
  objet: {right: -10, bottom: 360, maxW: 540, maxH: 520},
  batiment: {right: -20, bottom: 380, maxW: 660, maxH: 380},
  portrait: {right: -30, bottom: -20, maxW: 560, maxH: 760},
  logo: {right: 60, bottom: 430, maxW: 330, maxH: 330},
};
const ImageV5Bloc: React.FC<{im: ImageV5; d: number; debut?: number; pose?: Partial<Pose>; depart?: number}> = ({im, d, debut = 0, pose, depart}) => {
  const f = useCurrentFrame();
  const p = {...POSES[im.type], ...pose};
  const entree = im.entree ?? (im.type === 'portrait' ? 'monte' : im.type === 'logo' ? 'claque' : 'glisse');
  const anim = entree === 'monte' ? monte(f, debut, depart) : entree === 'claque' ? claque(f, debut, 'center') : glisse(f, debut);
  const zoom = interpolate(f, [debut, d], [1, 1.06], CL);
  const avecTraits = im.type === 'objet' || im.type === 'batiment';
  const contenu = im.type === 'logo'
    ? <div style={{background: '#fff', borderRadius: 40, padding: 36, width: p.maxW, height: p.maxH, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 18px 40px rgba(0,0,0,.16)'}}>
        <Img src={src(im.fichier)} style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain'}} />
      </div>
    : <Img src={src(im.fichier)} style={{display: 'block', maxWidth: p.maxW, maxHeight: p.maxH, filter: 'drop-shadow(0 24px 34px rgba(0,0,0,.18))'}} />;
  return (
    <div style={{position: 'absolute', right: p.right, bottom: p.bottom, zIndex: 4, ...anim}}>
      <div style={{position: 'relative', transform: `scale(${zoom})`, transformOrigin: '50% 100%'}}>
        {avecTraits ? (
          <svg viewBox="0 0 92 66" width={129} height={92} fill="none" strokeWidth={6} strokeLinecap="round"
            style={{position: 'absolute', left: '50%', top: -100, marginLeft: -64, stroke: 'currentColor', ...traits(f, debut + 15)}}>
            <path d="M10 22L25 46" /><path d="M46 6V40" /><path d="M82 22L67 46" />
          </svg>
        ) : null}
        {contenu}
      </div>
    </div>
  );
};

/* ───────────────────────── sous-titres (calés sur les mots de la voix) ───────────────────────── */
type Segment = {de: number; a: number; texte: string};
export function segmentsV5(brut: MotV5[] = [], duree: number, max = 5): Segment[] {
  const mots: MotV5[] = [];
  for (const m of brut) {
    const w = m.mot.trim();
    if (!w) continue;
    if (/^[.,;:!?…»”)\]–—-]+$/.test(w) && mots.length) {
      const p = mots[mots.length - 1];
      mots[mots.length - 1] = {...p, mot: `${p.mot}${/^[:;!?»]/.test(w) ? ' ' : ''}${w}`, fin: Math.max(p.fin, m.fin)};
    } else mots.push({...m, mot: w});
  }
  const groupes: MotV5[][] = [];
  let g: MotV5[] = [];
  mots.forEach((m, i) => {
    g.push(m);
    const suivant = mots[i + 1];
    const silence = suivant ? suivant.debut - m.fin : 1;
    if (/[.!?…]$/.test(m.mot) || g.length >= max || (g.length >= 3 && (/[,;:]$/.test(m.mot) || silence > 0.28)) || !suivant) { groupes.push(g); g = []; }
  });
  for (let i = 0; i < groupes.length; i++) {
    if (groupes[i].length >= 3 || groupes.length === 1) continue;
    if (i > 0 && groupes[i - 1].length + groupes[i].length <= max + 1) { groupes[i - 1].push(...groupes[i]); groupes.splice(i, 1); i--; }
    else if (i + 1 < groupes.length) { groupes[i + 1].unshift(...groupes[i]); groupes.splice(i, 1); i--; }
  }
  const img = (s: number) => Math.round(s * 30) + AUDIO_DECALAGE;
  return groupes.map((gr, i) => {
    const de = img(gr[0].debut);
    const a = Math.min(duree - 2, groupes[i + 1] ? img(groupes[i + 1][0].debut) : img(gr[gr.length - 1].fin) + 12);
    return {de, a: Math.max(de + 6, a), texte: gr.map((m) => m.mot).join(' ')};
  });
}
const SousTitres: React.FC<{pal: Pal; segs: Segment[]}> = ({pal, segs}) => {
  const f = useCurrentFrame();
  const s = segs.find((x) => f >= x.de && f < x.a);
  if (!s) return null;
  return (
    <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_SOUS_TITRES, transform: 'translateY(-50%)', display: 'flex', justifyContent: 'center', zIndex: 40}}>
      <span style={{background: pal.encre, color: pal.blanc, fontWeight: 700, fontSize: 46, lineHeight: 1.25, padding: '12px 28px', textAlign: 'center', maxWidth: LARGEUR}}>{s.texte}</span>
    </div>
  );
};

/** Moment où la voix prononce un mot de `texte` (image du plan), sinon `defaut`. */
function quandDit(mots: MotV5[] = [], texte: string, defaut: number): number {
  const plat = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cles = texte.split(/\s+/).map(plat).filter((w) => w.length > 3 || /^\d+$/.test(w));
  const m = mots.find((x) => cles.some((c) => plat(x.mot).startsWith(c.slice(0, 6))));
  return m ? Math.round(m.debut * 30) + AUDIO_DECALAGE : defaut;
}

/* ───────────────────────── les gabarits ───────────────────────── */
type Ctx = {pal: Pal; entete: string; kicker?: string; blocFin: string; imageHook?: ImageV5 | null};

const Theme: React.FC<{texte: string; max?: number; debut?: number; uneLigne?: boolean}> = ({texte, max = 238, debut = 0, uneLigne = false}) => {
  const f = useCurrentFrame();
  // Gabarits chargés (avant/après, comparaison, frise) : le thème tient sur UNE ligne, quitte à descendre à 110 px.
  const {taille, lignes} = uneLigne ? ajusterAnton(texte.replace(/\n/g, ' '), max, 110, 1) : ajusterAnton(texte, max, 150, 2);
  const t = lignes.length > 1 ? Math.min(taille, 170) : taille;
  return (
    <div style={{fontFamily: 'Anton', fontSize: t, lineHeight: 0.98, paddingTop: '.17em', textTransform: 'uppercase', letterSpacing: -0.5, ...claque(f, debut)}}>
      {lignes.map((l, i) => <div key={i} style={{whiteSpace: 'nowrap'}}>{l}</div>)}
    </div>
  );
};

const PlanHook: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const texte = p.texte ?? '';
  const bloc = p.bloc ?? '';
  // Le plus grand corps tel que le texte tienne en 2 lignes, le bloc en 1, le tout au-dessus de l'image (560 px).
  let s = 140, lignes: string[] = [texte];
  for (let k = 260; k >= 140; k -= 4) {
    const ls = texte ? couper(texte, k, LARGEUR) : [];
    const okBloc = !bloc || largeurAnton(bloc, k) <= (LARGEUR - 0.28 * k) * 0.96;
    const n = ls.length + (bloc ? 1 : 0);
    if (ls.length <= 2 && ls.every((l) => largeurAnton(l, k) <= LARGEUR * 0.96) && okBloc && n * k * 1.06 <= 560) { s = k; lignes = ls; break; }
  }
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, top: HAUT_ZONE + 10, zIndex: 6, fontFamily: 'Anton', fontSize: s, lineHeight: 1.06, textTransform: 'uppercase', letterSpacing: -0.5, ...claque(f, 0)}}>
        {lignes.map((l, i) => <div key={i} style={{whiteSpace: 'nowrap'}}>{l}</div>)}
        {bloc ? <Bloc pal={c.pal} style={{marginTop: 8, whiteSpace: 'nowrap'}}>{bloc}</Bloc> : null}
        {p.source ? <div style={{fontFamily: 'Outfit', fontWeight: 600, fontSize: 26, letterSpacing: 1, lineHeight: 1.3, marginTop: 18, maxWidth: 600}}>{/^source/i.test(p.source) ? p.source : `SOURCE : ${p.source}`}</div> : null}
      </div>
      {p.image ? <ImageV5Bloc im={p.image} d={d} depart={450} pose={p.image.type === 'portrait' ? {right: -60, bottom: -40, maxW: 900, maxH: 1000} : p.image.type === 'logo' ? {} : {maxW: 640, maxH: 600}} /> : null}
    </Fond>
  );
};

const PlanMesure: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const deuxLignes = ajusterAnton(p.theme ?? '', 238, 150, 2).lignes.length > 1;
  const tTitre = tailleLigne(p.titre ?? '', 87, 58, LARGEUR - 81 - 34);
  const relais = p.image_relais ? Math.round(d / 2) : null;
  const pose = deuxLignes ? {maxH: 420} : {};
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE, zIndex: 6}}>
        {p.theme ? <Theme texte={p.theme} /> : null}
        <Trait pal={c.pal} />
        <div style={{display: 'grid', gridTemplateColumns: '81px 1fr', columnGap: 34, ...claque(f, 4)}}>
          <div style={{width: 81, height: 62, background: c.pal.encre, color: c.pal.blanc, fontWeight: 700, fontSize: 31, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 12}}>{String(p.numero ?? 1).padStart(2, '0')}</div>
          <div>
            <div style={{fontFamily: 'Anton', fontSize: tTitre, lineHeight: 1, textTransform: 'uppercase', whiteSpace: 'nowrap'}}>{p.titre}</div>
            <div style={{fontWeight: 500, fontSize: 42, lineHeight: 1.32, marginTop: 11}}>{p.phrase}</div>
          </div>
        </div>
      </div>
      {p.image && (relais === null || f < relais) ? <ImageV5Bloc im={p.image} d={d} pose={pose} /> : null}
      {p.image_relais && relais !== null && f >= relais ? <ImageV5Bloc im={p.image_relais} d={d} debut={relais} pose={pose} /> : null}
      <Pied pal={c.pal} source={p.source} />
      <SousTitres pal={c.pal} segs={segmentsV5(p.mots, d)} />
    </Fond>
  );
};

const PlanRideau: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  // Rideau : un aplat d'encre traverse l'écran (entre par la gauche, sort par la droite) en 0,7 s, le thème suivant écrit dessus.
  const x = interpolate(f, [0, 8, Math.max(9, d - 8), d], [-1080, 0, 0, 1080], {...CL, easing: Easing.inOut(Easing.cubic)});
  const {taille, lignes} = ajusterAnton(p.texte ?? '', 300, 150, 2);
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <AbsoluteFill style={{background: c.pal.encre, transform: `translateX(${x}px)`, zIndex: 50, display: 'flex', flexDirection: 'column', justifyContent: 'center', paddingLeft: X0}}>
        {lignes.map((l, i) => <div key={i} style={{fontFamily: 'Anton', fontSize: taille, lineHeight: 1, textTransform: 'uppercase', color: c.pal.blanc === '#FFFFFF' ? c.pal.fond : c.pal.blanc, whiteSpace: 'nowrap'}}>{l}</div>)}
      </AbsoluteFill>
    </Fond>
  );
};

const PlanChiffre: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const t = tailleLigne(p.chiffre ?? '', 380, 180);
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE, zIndex: 6}}>
        <div style={{fontFamily: 'Anton', fontSize: t, lineHeight: 0.98, paddingTop: '.12em', textTransform: 'uppercase', whiteSpace: 'nowrap', ...claque(f, 0)}}>{p.chiffre}</div>
        <Trait pal={c.pal} />
        <div style={{fontWeight: 600, fontSize: 48, lineHeight: 1.25, maxWidth: LARGEUR}}>{p.legende}</div>
      </div>
      {p.image ? <ImageV5Bloc im={p.image} d={d} pose={{maxH: 420}} /> : null}
      <Pied pal={c.pal} source={p.source} />
      <SousTitres pal={c.pal} segs={segmentsV5(p.mots, d)} />
    </Fond>
  );
};

const PlanAvantApres: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const quand = Math.min(d - 30, Math.max(12, quandDit(p.mots, p.apres ?? '', Math.round(d * 0.45))));
  const av = ajusterAnton(p.avant ?? '', 84, 58, 2);
  const ap = ajusterAnton(p.apres ?? '', 84, 58, 2, LARGEUR - 40);
  const etiquette: React.CSSProperties = {fontWeight: 700, fontSize: 34, letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 10};
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE, zIndex: 6}}>
        {p.theme ? <Theme texte={p.theme} max={200} uneLigne /> : null}
        <Trait pal={c.pal} />
        <div style={claque(f, 3)}>
          <div style={etiquette}>{p.titreAvant ?? "Aujourd'hui"}</div>
          <div style={{fontFamily: 'Anton', fontSize: av.taille, lineHeight: 1.04, textTransform: 'uppercase'}}>{av.lignes.map((l, i) => <div key={i}>{l}</div>)}</div>
        </div>
        <div style={{fontFamily: 'Anton', fontSize: 70, lineHeight: 1, margin: '18px 0', opacity: f >= quand ? 1 : 0}}>↓</div>
        <div style={claque(f, quand)}>
          <div style={etiquette}>{p.titreApres ?? 'Il propose'}</div>
          <div style={{fontFamily: 'Anton', fontSize: ap.taille, lineHeight: 1.06, textTransform: 'uppercase'}}>{ap.lignes.map((l, i) => <div key={i}><Bloc pal={c.pal}>{l}</Bloc></div>)}</div>
        </div>
      </div>
      <Pied pal={c.pal} source={p.source} />
      <SousTitres pal={c.pal} segs={segmentsV5(p.mots, d)} />
    </Fond>
  );
};

const PlanComparaison: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const lignes = (p.lignes ?? []).slice(0, 3);
  const pas = Math.max(10, Math.floor((d - 30) / Math.max(1, lignes.length)));
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE, zIndex: 6}}>
        {p.theme ? <Theme texte={p.theme} max={170} uneLigne /> : null}
        <Trait pal={c.pal} marge={30} />
        {lignes.map((l, i) => {
          const debut = Math.max(2, Math.min(quandDit(p.mots, l.nom, 4 + i * pas), 4 + i * pas + 30));
          const logo = l.image?.type === 'logo';
          return (
            <div key={i} style={{display: 'grid', gridTemplateColumns: '140px 1fr', columnGap: 30, alignItems: 'center', padding: '18px 0', borderBottom: i < lignes.length - 1 ? `3px solid ${c.pal.encre}` : 'none', ...monte(f, debut, 120)}}>
              <div style={{width: 140, height: 140, borderRadius: logo ? 26 : '50%', overflow: 'hidden', background: '#fff', border: '7px solid #fff', boxShadow: '0 8px 20px rgba(0,0,0,.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: logo ? 12 : 0}}>
                {l.image ? <Img src={src(l.image.fichier)} style={{width: '100%', height: '100%', objectFit: logo ? 'contain' : 'cover', objectPosition: logo ? 'center' : '50% 18%'}} /> : null}
              </div>
              <div>
                <div style={{fontFamily: 'Anton', fontSize: tailleLigne(l.nom, 64, 46, LARGEUR - 170), lineHeight: 1, textTransform: 'uppercase', whiteSpace: 'nowrap'}}>{l.nom}</div>
                <div style={{fontWeight: 500, fontSize: 38, lineHeight: 1.25, marginTop: 6}}>{l.phrase}</div>
              </div>
            </div>
          );
        })}
      </div>
      <Pied pal={c.pal} source={p.source} />
      <SousTitres pal={c.pal} segs={segmentsV5(p.mots, d)} />
    </Fond>
  );
};

const PlanVote: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const groupes = (p.groupes ?? []).slice(0, 6);
  const ligne = (n: number | undefined, mot: string, debut: number, grand: boolean) => (
    <div style={{display: 'flex', alignItems: 'baseline', gap: 26, ...claque(f, debut)}}>
      <span style={{fontFamily: 'Anton', fontSize: grand ? 180 : 120, lineHeight: 1}}>{n ?? 0}</span>
      <span style={{fontWeight: 700, fontSize: 44, textTransform: 'uppercase', letterSpacing: 1}}>{mot}</span>
    </div>
  );
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE + 20, zIndex: 6}}>
        <div style={{fontFamily: 'Anton', fontSize: tailleLigne(p.issue ?? '', 150, 90, LARGEUR - 60), lineHeight: 1.06, textTransform: 'uppercase', ...claque(f, 0)}}><Bloc pal={c.pal}>{p.issue}</Bloc></div>
        <div style={{height: 30}} />
        {ligne(p.pour, 'pour', 6, true)}
        {ligne(p.contre, 'contre', 14, true)}
        {typeof p.abstention === 'number' ? <div style={{fontWeight: 600, fontSize: 40, marginTop: 4, ...claque(f, 20)}}>{p.abstention} abstentions</div> : null}
        <div style={{display: 'flex', gap: 30, marginTop: 30}}>
          {groupes.map((g, i) => (
            <div key={i} style={{width: 112, textAlign: 'center', ...claque(f, 26 + i * 8, 'center')}}>
              <div style={{width: 112, height: 112, borderRadius: 24, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12, boxShadow: '0 8px 18px rgba(0,0,0,.16)'}}>
                {g.logo ? <Img src={src(g.logo)} style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain'}} /> : <span style={{fontFamily: 'Anton', fontSize: 34, color: '#111'}}>{g.sigle}</span>}
              </div>
              <div style={{fontWeight: 600, fontSize: 24, marginTop: 8, whiteSpace: 'nowrap'}}>{g.pour} · {g.contre}</div>
            </div>
          ))}
        </div>
      </div>
      <Pied pal={c.pal} source={p.source} />
      <SousTitres pal={c.pal} segs={segmentsV5(p.mots, d)} />
    </Fond>
  );
};

const PlanFrise: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const etapes = (p.etapes ?? []).slice(0, 4);
  const pas = Math.max(10, Math.floor((d - 30) / Math.max(1, etapes.length)));
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? c.kicker} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE, zIndex: 6}}>
        {p.theme ? <Theme texte={p.theme} max={170} uneLigne /> : null}
        <Trait pal={c.pal} marge={30} />
        {etapes.map((e, i) => {
          const debut = Math.max(2, Math.min(quandDit(p.mots, `${e.date} ${e.label}`, 4 + i * pas), 4 + i * pas + 30));
          return (
            <div key={i} style={{display: 'flex', alignItems: 'center', gap: 28, marginBottom: 22, ...claque(f, debut)}}>
              <div style={{background: c.pal.encre, color: c.pal.blanc, fontFamily: 'Anton', fontSize: 52, lineHeight: 1, padding: '14px 20px 10px', textTransform: 'uppercase', whiteSpace: 'nowrap'}}>{e.date}</div>
              <div style={{fontWeight: 500, fontSize: 40, lineHeight: 1.22}}>{e.label}</div>
            </div>
          );
        })}
      </div>
      <Pied pal={c.pal} source={p.source} />
      <SousTitres pal={c.pal} segs={segmentsV5(p.mots, d)} />
    </Fond>
  );
};

const PlanFin: React.FC<{p: PlanV5; d: number; c: Ctx}> = ({p, d, c}) => {
  const f = useCurrentFrame();
  const q = ajusterAnton(p.question ?? '', 170, 96, 2);
  const options = p.options?.length ? p.options : ['Oui', 'Non', 'Je ne sais pas'];
  const im = c.imageHook;
  return (
    <Fond pal={c.pal}>
      <Entete pal={c.pal} texte={c.entete} />
      <Kicker texte={p.kicker ?? 'Ton avis en commentaire'} />
      <div style={{position: 'absolute', left: X0, width: LARGEUR, top: HAUT_ZONE, zIndex: 6}}>
        <div style={{fontFamily: 'Anton', fontSize: q.taille, lineHeight: 1, paddingTop: '.12em', textTransform: 'uppercase', ...claque(f, 0)}}>{q.lignes.map((l, i) => <div key={i} style={{whiteSpace: 'nowrap'}}>{l}</div>)}</div>
        <div style={{display: 'flex', gap: 22, marginTop: 34}}>
          {options.map((o, i) => <div key={i} style={{border: `6px solid ${c.pal.encre}`, fontFamily: 'Anton', fontSize: 58, lineHeight: 1, textTransform: 'uppercase', padding: '16px 28px 12px', ...claque(f, 6 + i * 3)}}>{o}</div>)}
        </div>
        <div style={{background: c.pal.encre, color: c.pal.blanc, fontWeight: 700, fontSize: 40, lineHeight: 1.25, padding: '28px 34px', marginTop: 36, maxWidth: 640}}>{c.blocFin}</div>
        <div style={{fontFamily: 'Anton', fontSize: 52, textTransform: 'uppercase', marginTop: 30, whiteSpace: 'nowrap'}}>Enregistre · Partage · Abonne-toi</div>
      </div>
      {/* La boucle : l'image du hook revient à la même place (la dernière image ressemble à la première). */}
      {im ? <ImageV5Bloc im={im} d={d} depart={450} pose={im.type === 'portrait' ? {right: -60, bottom: -40, maxW: 600, maxH: 760} : im.type === 'logo' ? {} : {maxW: 480, maxH: 420}} /> : null}
    </Fond>
  );
};

const GABARITS: Record<GabaritV5, React.FC<{p: PlanV5; d: number; c: Ctx}>> = {
  hook: PlanHook, mesure: PlanMesure, rideau: PlanRideau, chiffre: PlanChiffre, avant_apres: PlanAvantApres,
  comparaison: PlanComparaison, vote: PlanVote, frise: PlanFrise, fin: PlanFin,
};

export const dureeV5 = (d: DonneesV5) => d.plans.reduce((t, p) => t + (p.duree ?? 75), 0);

export const ReelV5: React.FC<DonneesV5> = (d) => {
  const c: Ctx = {
    pal: paletteV5(d.couleur), entete: d.entete ?? 'Présidentielle 2027', kicker: d.kicker,
    blocFin: d.blocFin ?? 'Tous les candidats et leurs programmes sur lapolitiquecestsimple.fr',
    imageHook: d.plans.find((p) => p.gabarit === 'hook')?.image ?? null,
  };
  let t = 0;
  const places = d.plans.map((p) => { const from = t; t += p.duree ?? 75; return {from, p}; });
  return (
    <AbsoluteFill style={{background: c.pal.fond}}>
      {places.map(({from, p}, k) => {
        const G = GABARITS[p.gabarit];
        const duree = p.duree ?? 75;
        return <Sequence key={k} from={from} durationInFrames={duree}>{G ? <G p={p} d={duree} c={c} /> : null}</Sequence>;
      })}
      {d.musique ? <Audio src={src(d.musique)} loop volume={d.volumeMusique ?? 0.1} /> : null}
      {places.map(({from, p}, k) => (p.gabarit === 'rideau' && d.bruitages !== false
        ? <Sequence key={`sfx-${k}`} from={Math.max(0, from)} durationInFrames={12}><Audio src={staticFile('sfx/whoosh.mp3')} volume={0.12} /></Sequence> : null))}
      {places.map(({from, p}, k) => (p.audio ? (
        <Sequence key={`voix-${k}`} from={from + AUDIO_DECALAGE}>
          {typeof p.audioDe === 'number' && typeof p.audioA === 'number'
            ? <Audio src={src(p.audio)} trimBefore={Math.round(p.audioDe * 30)} trimAfter={Math.round(p.audioA * 30)} />
            : <Audio src={src(p.audio)} />}
        </Sequence>
      ) : null))}
    </AbsoluteFill>
  );
};
