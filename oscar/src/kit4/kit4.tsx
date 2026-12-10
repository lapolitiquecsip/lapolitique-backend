/**
 * KIT REELS v4 — « La DA du site, en mouvement »
 * La Politique c'est Simple · 1080 × 1920 · 30 i/s
 *
 * Remplace la DA « Nuit & lumière » (kit.tsx v3). Les reels reprennent les couleurs, la typo et les
 * composants de lapolitiquecestsimple.fr, et CHAQUE idée est montrée par une animation.
 * Règles : DA-REELS-v4.md. Démo : src/da/Demo4.tsx.
 *
 * Toutes les props `debut` / `de` / `a` / `duree` sont en IMAGES, relatives au début du plan (30 = 1 s).
 */
// 10/12/2026 : kit ouvert par Hippolyte pour le RYTHME (apparitions 8 images, sous-titres au mot près avec « pop »,
// entrée des plans en glissé). Couleurs, polices, textes et briques : ceux de la DA, inchangés.
import React from 'react';
import {
  AbsoluteFill, Easing, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig,
} from 'remotion';
import {loadFont} from '@remotion/fonts';
import {icons} from 'lucide';

/* ───────────────────────────── 1. Polices (fichiers locaux dans public/fonts) ───────────────────────────── */
export const POLICE_TITRE = 'Staatliches';
export const POLICE_TEXTE = 'DM Sans';
const latin = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+2212';
loadFont({family: POLICE_TITRE, url: staticFile('fonts/staatliches-latin-400-normal.woff2'), unicodeRange: latin});
loadFont({family: POLICE_TITRE, url: staticFile('fonts/staatliches-latin-ext-400-normal.woff2'), unicodeRange: 'U+0100-02AF,U+1E00-1E9F,U+2020,U+20A0-20C0'});
loadFont({family: POLICE_TEXTE, url: staticFile('fonts/dmsans.ttf'), weight: '100 1000'});

/* ───────────────────────────── 2. Couleurs du site ───────────────────────────── */
export const SITE = {
  fond: '#0D0F16', carte: '#151723', lisere: '#222639', texte: '#F8FAFC', doux: '#CBD5E1', gris: '#94A3B8',
  simple: '#0BB274', jaune: '#FDE047', encre: '#0F172A',
};
export type Accent = 'bleu' | 'rose' | 'rouge' | 'or' | 'vert' | 'violet';
/** Les accents des tuiles du site. a → b = dégradé, lueur = halo de fond, mot = mot coloré du titre. */
export const ACCENTS: Record<Accent, {a: string; b: string; lueur: string; mot: string}> = {
  bleu: {a: '#3B82F6', b: '#6D28D9', lueur: '#3B82F6', mot: '#60A5FA'},
  rose: {a: '#F43F5E', b: '#C026D3', lueur: '#C026D3', mot: '#E879F9'},
  rouge: {a: '#F43F5E', b: '#DC2626', lueur: '#F43F5E', mot: '#FB7185'},
  or: {a: '#FBBF24', b: '#B45309', lueur: '#F59E0B', mot: '#FBBF24'},
  vert: {a: '#34D399', b: '#059669', lueur: '#10B981', mot: '#34D399'},
  violet: {a: '#C026D3', b: '#7C3AED', lueur: '#7C3AED', mot: '#C4B5FD'},
};
export const degrade = (acc: Accent, angle = 135) => `linear-gradient(${angle}deg, ${ACCENTS[acc].a}, ${ACCENTS[acc].b})`;
/** Rotation conseillée : un accent par plan, jamais deux plans de suite avec le même. */
export const ROTATION: Accent[] = ['bleu', 'rouge', 'or', 'vert', 'rose', 'violet'];
const CYCLE = ['#60A5FA', '#34D399', '#FB7185', '#FBBF24'];

/* ───────────────────────────── 3. Mouvement ───────────────────────────── */
const sortie = Easing.bezier(0.16, 1, 0.3, 1);
const cl = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
/** 0 → 1 entre debut et debut + duree. */
export const prog = (f: number, debut: number, duree: number, ease = sortie) =>
  interpolate(f, [debut, debut + duree], [0, 1], {...cl, easing: ease});
/** Monter : 56 px vers le haut + fondu, 8 images (10/12/2026 : 12 images avant — apparitions plus vives, plan de rythme). */
export const monte = (f: number, debut = 0, duree = 8): React.CSSProperties => {
  const p = prog(f, debut, duree);
  return {opacity: p, transform: `translateY(${(1 - p) * 56}px)`};
};
/** Pop : de 55 % à 100 % avec rebond (ressort). */
export const usePop = (debut = 0): React.CSSProperties => {
  const f = useCurrentFrame();
  const {fps} = useVideoConfig();
  const s = spring({frame: f - debut, fps, config: {damping: 11, stiffness: 140, mass: 0.7}});
  return {opacity: Math.min(1, s * 2), transform: `scale(${0.55 + 0.45 * s})`};
};

/* ───────────────────────────── 4. Icônes Lucide (tracées) ───────────────────────────── */
type NoeudIcone = [string, Record<string, string | number>][];
const versPascal = (n: string) => n.split(/[-_ ]/).map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join('');
/**
 * Toute icône de lucide.dev, par son nom (« scale », « gavel », « siren »…). `debut` : le trait se dessine
 * en `duree` images. Le nom n'existe pas → un cercle, et un avertissement dans la console.
 */
export const Icone: React.FC<{nom: string; taille?: number; couleur?: string; epaisseur?: number; debut?: number; duree?: number; trace?: boolean}> = ({
  nom, taille = 64, couleur = '#fff', epaisseur = 2, debut = 0, duree = 18, trace = true,
}) => {
  const f = useCurrentFrame();
  const noeuds = (icons as unknown as Record<string, NoeudIcone>)[versPascal(nom)];
  if (!noeuds) console.warn(`Icône Lucide inconnue : ${nom}`);
  const p = trace ? prog(f, debut, duree, Easing.out(Easing.cubic)) : 1;
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke={couleur} strokeWidth={epaisseur} strokeLinecap="round" strokeLinejoin="round">
      {(noeuds ?? [['circle', {cx: 12, cy: 12, r: 9}]]).map(([tag, attrs], i) =>
        React.createElement(tag, {key: i, ...attrs, pathLength: 1, strokeDasharray: 1, strokeDashoffset: 1 - p}),
      )}
    </svg>
  );
};

/* ───────────────────────────── 5. Fond vivant ───────────────────────────── */
/**
 * Fond du site : nuit #0D0F16 + lueur de l'accent qui dérive + grille de points + mot fantôme géant qui glisse.
 * `photo` (optionnel) : une photo du lieu ou du sujet, en noir et blanc très sombre sous la lueur, comme le haut
 * de la page Assemblée du site. Crédit obligatoire dans `credit`.
 */
export const Fond: React.FC<{accent: Accent; motFantome?: string; photo?: string; credit?: string}> = ({accent, motFantome, photo, credit}) => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{background: SITE.fond, overflow: 'hidden'}}>
      {photo && (
        <AbsoluteFill>
          <Img src={photo} style={{width: '100%', height: '100%', objectFit: 'cover', filter: 'grayscale(1) brightness(.45) contrast(1.1)', transform: `scale(${1.08 - f * 0.0004})`}} />
          <AbsoluteFill style={{background: `linear-gradient(180deg, ${SITE.fond}cc 0%, ${SITE.fond}66 35%, ${SITE.fond} 78%)`}} />
        </AbsoluteFill>
      )}
      <div style={{position: 'absolute', width: 1300, height: 1300, borderRadius: '50%', filter: 'blur(160px)', opacity: photo ? 0.3 : 0.38,
        background: ACCENTS[accent].lueur, left: -110 + Math.sin(f / 37) * 80, top: 180 + Math.cos(f / 50) * 60}} />
      <AbsoluteFill style={{backgroundImage: 'radial-gradient(rgba(255,255,255,.07) 2px, transparent 2px)', backgroundSize: '54px 54px',
        WebkitMaskImage: 'linear-gradient(#000, transparent 85%)', maskImage: 'linear-gradient(#000, transparent 85%)'}} />
      {motFantome && (
        <div style={{position: 'absolute', top: 640, left: 40 - f, font: `400 560px/1 ${POLICE_TITRE}`, color: 'transparent',
          WebkitTextStroke: '3px rgba(255,255,255,.07)', whiteSpace: 'nowrap', letterSpacing: -10}}>{motFantome}</div>
      )}
      {photo && credit && <div style={{position: 'absolute', right: 40, top: 1560, font: `500 18px ${POLICE_TEXTE}`, color: SITE.gris}}>{credit}</div>}
    </AbsoluteFill>
  );
};

/* ───────────────────────────── 6. Marque ───────────────────────────── */
/** Tuile logo du site (dégradé rose → fuchsia, icône « landmark »). `trace` : le logo se dessine. */
export const Logo: React.FC<{taille?: number; debut?: number; trace?: boolean}> = ({taille = 96, debut = 0, trace = false}) => (
  <div style={{width: taille, height: taille, borderRadius: taille * 0.27, background: degrade('rose'), display: 'flex', alignItems: 'center',
    justifyContent: 'center', boxShadow: '0 14px 40px rgba(192,38,211,.4)', flex: 'none'}}>
    <Icone nom="landmark" taille={taille * 0.57} debut={debut} trace={trace} />
  </div>
);
export const MotLogo: React.FC<{taille?: number}> = ({taille = 34}) => (
  <div style={{font: `900 ${taille}px/1 ${POLICE_TEXTE}`, textTransform: 'uppercase', letterSpacing: -0.5, color: SITE.texte}}>
    La politique,
    <div style={{display: 'flex', gap: taille * 0.3, alignItems: 'center', fontSize: taille * 0.88, marginTop: 4}}>
      c'est <span style={{background: SITE.simple, borderRadius: 8, padding: `${taille * 0.12}px ${taille * 0.3}px ${taille * 0.08}px`, fontSize: taille * 0.76}}>Simple.</span>
    </div>
  </div>
);
/** En-tête du site + barre de progression (etape / total). Sur tous les plans sauf l'accroche et la fin. */
export const EnTete: React.FC<{accent: Accent; etape?: number; total?: number}> = ({accent, etape = 0, total = 4}) => (
  <div style={{position: 'absolute', left: 64, right: 64, top: 92, display: 'flex', alignItems: 'center', gap: 20}}>
    <Logo />
    <MotLogo />
    <div style={{marginLeft: 'auto', display: 'flex', gap: 10}}>
      {Array.from({length: total}, (_, k) => (
        <div key={k} style={{width: 54, height: 10, borderRadius: 9, background: k < etape ? ACCENTS[accent].lueur : 'rgba(255,255,255,.15)'}} />
      ))}
    </div>
  </div>
);

/* ───────────────────────────── 7. Briques de texte ───────────────────────────── */
/** Pastille de catégorie du site : « Mesure 1/4 · Justice des mineurs ». */
export const Pastille: React.FC<{accent?: Accent; debut?: number; children: React.ReactNode}> = ({accent = 'rose', debut = 0, children}) => {
  const f = useCurrentFrame();
  return (
    <div style={{display: 'inline-flex', alignItems: 'center', gap: 14, borderRadius: 999, padding: '14px 28px', background: degrade(accent, 90),
      font: `800 30px/1 ${POLICE_TEXTE}`, letterSpacing: 2, textTransform: 'uppercase', color: '#fff', ...monte(f, debut)}}>{children}</div>
  );
};
/** Largeur utile 952 px. Staatliches ≈ 0,43 em par caractère : taille max pour que la plus longue ligne tienne. */
export const tailleTitre = (lignes: string[], max = 128, largeur = 952) => {
  const n = Math.max(...lignes.map((l) => l.replace(/\*\*|\[\[|\]\]/g, '').length));
  return Math.floor(Math.min(max, largeur / (n * 0.43)));
};
const morceaux = (ligne: string, mot: string, f: number) =>
  ligne.split(/(\*\*.+?\*\*|\[\[.+?\]\])/).map((m, i) => {
    if (m.startsWith('**')) return <span key={i} style={{color: mot}}>{m.slice(2, -2)}</span>;
    if (m.startsWith('[[')) return <span key={i} style={{display: 'inline-block', color: SITE.encre, borderRadius: 18, padding: '4px 22px 0', background: CYCLE[Math.floor(f / 21) % 4]}}>{m.slice(2, -2)}</span>;
    return <React.Fragment key={i}>{m}</React.Fragment>;
  });
/**
 * Titre Staatliches, une ligne par entrée, qui monte ligne à ligne. `**mot**` = mot dans la couleur de l'accent ;
 * `[[mot]]` = surligné du site dont la couleur change (accroche, question). Taille auto si `taille` absent.
 */
export const Titre: React.FC<{lignes: string[]; accent: Accent; taille?: number; debut?: number; ecart?: number; centre?: boolean}> = ({
  lignes, accent, taille, debut = 4, ecart = 4, centre = false,
}) => {
  const f = useCurrentFrame();
  const t = taille ?? tailleTitre(lignes);
  return (
    <div style={{textAlign: centre ? 'center' : 'left'}}>
      {lignes.map((l, k) => (
        <div key={k} style={{font: `400 ${t}px/0.98 ${POLICE_TITRE}`, textTransform: 'uppercase', letterSpacing: -3, whiteSpace: 'nowrap', color: SITE.texte, ...monte(f, debut + k * ecart)}}>
          {morceaux(l, ACCENTS[accent].mot, f)}
        </div>
      ))}
    </div>
  );
};
/** Bloc titre standard d'un plan : pastille puis titre, en haut (y = 250). */
export const BlocTitre: React.FC<{pastille?: string; lignes: string[]; accent: Accent; taille?: number}> = ({pastille, lignes, accent, taille}) => (
  <div style={{position: 'absolute', left: 64, right: 64, top: 250}}>
    {pastille && <Pastille accent={accent === 'or' || accent === 'vert' || accent === 'bleu' ? accent : 'rose'}>{pastille}</Pastille>}
    <div style={{marginTop: pastille ? 34 : 0}}><Titre lignes={lignes} accent={accent} taille={taille} /></div>
  </div>
);
export const Carte: React.FC<{style?: React.CSSProperties; children?: React.ReactNode}> = ({style, children}) => (
  <div style={{background: SITE.carte, border: `2px solid ${SITE.lisere}`, borderRadius: 40, ...style}}>{children}</div>
);
/** Tuile d'icône du site : carré arrondi en dégradé, l'icône se dessine. */
export const Tuile: React.FC<{icone: string; accent: Accent; taille?: number; debut?: number}> = ({icone, accent, taille = 120, debut = 0}) => {
  const pop = usePop(debut);
  return (
    <div style={{width: taille, height: taille, borderRadius: taille * 0.27, background: degrade(accent), display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', ...pop}}>
      <Icone nom={icone} taille={taille * 0.53} debut={debut + 4} />
    </div>
  );
};

/* ───────────────────────────── 8. Sous-titres ───────────────────────────── */
export type Segment = {de: number; a: number; texte: string; mots?: number[]};   // mots : image de début de chaque mot (facultatif)
/**
 * Sous-titres karaoké : DM Sans 800 sur pastille sombre, le mot en cours en jaune. `haut` = 1290 par défaut
 * (67 % : hors de la zone cachée par TikTok et Instagram). Jamais pendant l'accroche.
 * Un segment = 3 à 9 mots, coupé sur une respiration, jamais un mot seul.
 */
export const SousTitres: React.FC<{segments: Segment[]; haut?: number}> = ({segments, haut = 1290}) => {
  const f = useCurrentFrame();
  const s = segments.find((x) => f >= x.de && f < x.a);
  if (!s) return null;
  const mots = s.texte.split(' ');
  // 10/12/2026 (rythme) : le mot en cours suit l'heure réelle de chaque mot quand elle est connue (sinon estimée),
  // il « saute » (pop 4 images) à chaque mot, et chaque nouveau segment surgit (5 images).
  const tMots = s.mots && s.mots.length === mots.length ? s.mots : null;
  const k = tMots ? Math.max(0, tMots.filter((t) => f >= t).length - 1)
    : Math.min(mots.length - 1, Math.floor(((f - s.de) / ((s.a - s.de) * 0.85)) * mots.length));
  const depuisMot = tMots ? f - tMots[k] : 99;
  const entree = prog(f, s.de, 5);
  return (
    <div style={{position: 'absolute', left: 80, right: 80, top: haut, textAlign: 'center', opacity: entree, transform: `scale(${0.92 + 0.08 * entree})`}}>
      <span style={{background: 'rgba(13,15,22,.82)', WebkitBoxDecorationBreak: 'clone', boxDecorationBreak: 'clone', padding: '10px 20px', borderRadius: 18,
        font: `800 54px/1.6 ${POLICE_TEXTE}`, color: SITE.texte}}>
        {mots.map((m, i) => <React.Fragment key={i}>{i ? ' ' : ''}<span style={{color: i === k ? SITE.jaune : undefined, display: 'inline-block',
          transform: i === k && tMots ? `scale(${depuisMot < 4 ? 1 + 0.14 * (1 - depuisMot / 4) : 1})` : undefined}}>{m}</span></React.Fragment>)}
      </span>
    </div>
  );
};

/* ───────────────────────────── 9. Plan (cadre commun) ───────────────────────────── */
/**
 * Un plan : fond vivant + en-tête + contenu + sous-titres, et sa sortie (glisse de 120 px à gauche en 8 images).
 * `duree` en images : la sortie se cale dessus.
 */
export const Plan: React.FC<{
  accent: Accent; duree: number; motFantome?: string; photoFond?: string; creditFond?: string;
  enTete?: boolean; etape?: number; total?: number; sousTitres?: Segment[]; children?: React.ReactNode;
}> = ({accent, duree, motFantome, photoFond, creditFond, enTete = true, etape = 0, total = 4, sousTitres, children}) => {
  const f = useCurrentFrame();
  const out = prog(f, duree - 8, 8, Easing.in(Easing.cubic));
  const entre = prog(f, 0, 6);   // 10/12/2026 (rythme) : le plan arrive en glissé rapide depuis la droite
  return (
    <AbsoluteFill style={{opacity: Math.min(1 - out, 0.35 + 0.65 * entre), transform: `translateX(${-out * 120 + (1 - entre) * 90}px)`, fontFamily: POLICE_TEXTE, color: SITE.texte}}>
      <Fond accent={accent} motFantome={motFantome} photo={photoFond} credit={creditFond} />
      {enTete && <EnTete accent={accent} etape={etape} total={total} />}
      {children}
      {sousTitres && <SousTitres segments={sousTitres} />}
    </AbsoluteFill>
  );
};
/** Zone d'illustration standard : sous le titre, au-dessus des sous-titres (y 740 → 1200). */
export const Zone: React.FC<{haut?: number; hauteur?: number; children: React.ReactNode}> = ({haut = 740, hauteur = 460, children}) => (
  <div style={{position: 'absolute', left: 64, right: 64, top: haut, height: hauteur}}>{children}</div>
);

/* ───────────────────────────── 10. Illustrations animées ───────────────────────────── */

/** Photo d'une personne dans une carte à bord dégradé, zoom lent. Crédit obligatoire. */
export const PhotoCarte: React.FC<{src: string; credit: string; accent?: Accent; x?: number; y?: number; l?: number; h?: number; rotation?: number; debut?: number}> = ({
  src, credit, accent = 'rose', x = 330, y = 250, l = 640, h = 800, rotation = 3, debut = 0,
}) => {
  const f = useCurrentFrame();
  const pop = usePop(debut);
  return (
    <div style={{position: 'absolute', left: x, top: y, width: l, height: h, borderRadius: 48, padding: 8, background: degrade(accent), rotate: `${rotation}deg`, ...pop}}>
      <div style={{width: '100%', height: '100%', borderRadius: 42, overflow: 'hidden'}}>
        <Img src={src} style={{width: '100%', height: '100%', objectFit: 'cover', filter: 'grayscale(1) contrast(1.05)', transform: `scale(${1.12 - prog(f, debut, 90, Easing.linear) * 0.12})`}} />
      </div>
      <div style={{position: 'absolute', right: 30, bottom: 24, font: `500 18px ${POLICE_TEXTE}`, color: '#fff', opacity: 0.85, textShadow: '0 1px 4px #000'}}>{credit}</div>
    </div>
  );
};

/**
 * Règle : un seuil qui bouge (âge, durée, pourcentage). Le repère « aujourd'hui » apparaît, puis le curseur
 * « il propose » glisse jusqu'à la nouvelle valeur et la zone entre les deux se colore.
 */
export const Regle: React.FC<{min: number; max: number; aujourdhui: number; propose: number; accent: Accent; pas?: number; debut?: number; labelAvant?: string; labelApres?: string}> = ({
  min, max, aujourdhui, propose, accent, pas = 1, debut = 15, labelAvant = "AUJOURD'HUI", labelApres = 'IL PROPOSE',
}) => {
  const f = useCurrentFrame();
  const pos = (v: number) => ((v - min) / (max - min)) * 100;
  const p = prog(f, debut + 30, 36, Easing.inOut(Easing.cubic));
  const v = aujourdhui + (propose - aujourdhui) * p;
  const ticks = [];
  for (let x = min; x <= max + 1e-9; x += pas) ticks.push(x);
  return (
    <Carte style={{height: '100%', padding: '90px 60px', ...monte(f, debut)}}>
      <div style={{position: 'relative', height: 280}}>
        <div style={{position: 'absolute', left: 0, right: 0, top: 150, height: 16, borderRadius: 9, background: SITE.lisere}} />
        <div style={{position: 'absolute', top: 150, height: 16, borderRadius: 9, background: degrade(accent, 90),
          left: `${Math.min(pos(v), pos(aujourdhui))}%`, width: `${Math.abs(pos(v) - pos(aujourdhui))}%`}} />
        {ticks.map((t) => (
          <div key={t} style={{position: 'absolute', left: `${pos(t)}%`, top: 190, transform: 'translateX(-50%)', font: `400 54px/1 ${POLICE_TITRE}`, color: SITE.gris}}>{t}</div>
        ))}
        <div style={{position: 'absolute', left: `${pos(aujourdhui)}%`, top: 40, transform: 'translateX(-50%)', textAlign: 'center', opacity: prog(f, debut + 10, 10)}}>
          <div style={{font: `800 26px/1 ${POLICE_TEXTE}`, color: SITE.gris, letterSpacing: 2, whiteSpace: 'nowrap'}}>{labelAvant}</div>
          <div style={{width: 6, height: 70, background: SITE.gris, margin: '12px auto 0', borderRadius: 3}} />
        </div>
        <div style={{position: 'absolute', left: `${pos(v)}%`, top: 30, transform: 'translateX(-50%)', textAlign: 'center', opacity: p > 0 ? 1 : 0}}>
          <div style={{font: `800 26px/1 ${POLICE_TEXTE}`, color: ACCENTS[accent].mot, letterSpacing: 2, background: SITE.carte, padding: '6px 10px', whiteSpace: 'nowrap', opacity: interpolate(p, [0.25, 0.6], [0, 1], cl)}}>{labelApres}</div>
          <div style={{width: 44, height: 44, borderRadius: '50%', background: ACCENTS[accent].mot, margin: '28px auto 0', boxShadow: `0 0 0 12px ${ACCENTS[accent].mot}40`}} />
        </div>
      </div>
    </Carte>
  );
};

/** Flux : les étapes d'une procédure reliées par une ligne ; un point lumineux les parcourt. 2 à 4 étapes. */
export const Flux: React.FC<{etapes: {icone: string; label: string; accent?: Accent}[]; accent: Accent; debut?: number}> = ({etapes, accent, debut = 15}) => {
  const f = useCurrentFrame();
  const n = etapes.length;
  const xs = etapes.map((_, k) => 150 + (k * 652) / (n - 1));
  const p = prog(f, debut + 10, 48, Easing.inOut(Easing.cubic));
  return (
    <div style={{position: 'relative', height: '100%'}}>
      <svg width={952} height={360} style={{position: 'absolute', left: 0, top: 0}}>
        <path d="M150 150 H802" stroke={SITE.lisere} strokeWidth={10} strokeLinecap="round" />
        <path d="M150 150 H802" stroke={ACCENTS[accent].a} strokeWidth={10} strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
      </svg>
      {etapes.map((e, k) => <EtapeFlux key={k} x={xs[k]} e={e} accent={e.accent ?? accent} debut={debut + 6 + k * (48 / (n - 1))} />)}
      <div style={{position: 'absolute', left: 150 + 652 * p - 17, top: 133, width: 34, height: 34, borderRadius: '50%', background: '#fff',
        boxShadow: `0 0 30px 10px ${ACCENTS[accent].a}b3`, opacity: p > 0 && p < 1 ? 1 : 0}} />
    </div>
  );
};
const EtapeFlux: React.FC<{x: number; e: {icone: string; label: string}; accent: Accent; debut: number}> = ({x, e, accent, debut}) => {
  const f = useCurrentFrame();
  return (
    <div style={{position: 'absolute', left: x - 60, top: 90, width: 120, display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
      <Tuile icone={e.icone} accent={accent} debut={debut} />
      <div style={{font: `700 30px/1.2 ${POLICE_TEXTE}`, marginTop: 22, width: 280, textAlign: 'center', ...monte(f, debut + 4)}}>{e.label}</div>
    </div>
  );
};

/** Frise : la ligne du temps se trace, chaque date s'allume. 2 à 4 dates. `ton` : actif (accent), passe (gris), futur (accent + halo). */
export const Frise: React.FC<{etapes: {date: string; label: string; ton?: 'actif' | 'passe' | 'futur'}[]; accent: Accent; debut?: number}> = ({etapes, accent, debut = 15}) => {
  const f = useCurrentFrame();
  const n = etapes.length;
  const xs = etapes.map((_, k) => 110 + (k * 732) / (n - 1));
  const p = prog(f, debut + 10, 60, Easing.inOut(Easing.cubic));
  const c = ACCENTS[accent].mot;
  return (
    <Carte style={{position: 'relative', height: '100%', ...monte(f, debut)}}>
      <svg width={952} height={440} style={{position: 'absolute', left: 0, top: 0}}>
        <path d="M110 220 H842" stroke={SITE.lisere} strokeWidth={8} />
        <path d="M110 220 H842" stroke={c} strokeWidth={8} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
      </svg>
      {etapes.map((e, k) => {
        const d = debut + 12 + (k * 60) / (n - 1);
        const ton = e.ton ?? 'actif';
        const col = ton === 'passe' ? SITE.gris : c;
        const r = ton === 'futur' ? 28 : 20;
        return (
          <React.Fragment key={k}>
            <Point x={xs[k]} y={220} r={r} couleur={col} halo={ton === 'futur'} debut={d} />
            <div style={{position: 'absolute', left: xs[k] - 140, width: 280, top: 80, textAlign: 'center', font: `400 64px/1 ${POLICE_TITRE}`, color: ton === 'actif' ? SITE.texte : col, ...monte(f, d + 2)}}>{e.date}</div>
            <div style={{position: 'absolute', left: xs[k] - 150, width: 300, top: 276, textAlign: 'center', font: `${ton === 'futur' ? 700 : 600} 30px/1.25 ${POLICE_TEXTE}`, color: ton === 'passe' ? SITE.doux : SITE.texte, ...monte(f, d + 4)}}>{e.label}</div>
          </React.Fragment>
        );
      })}
    </Carte>
  );
};
const Point: React.FC<{x: number; y: number; r: number; couleur: string; halo?: boolean; debut: number}> = ({x, y, r, couleur, halo, debut}) => {
  const pop = usePop(debut);
  return <div style={{position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%', background: couleur, boxShadow: halo ? `0 0 0 14px ${couleur}40` : undefined, ...pop}} />;
};

/** Grille de pictos : `avant` pictos gris, puis `apres - avant` pictos colorés en plus, et un badge (« ×2 », « +3 000 »). */
export const GrillePictos: React.FC<{icone?: string; avant: number; apres: number; accent: Accent; badge?: string; colonnes?: number; debut?: number}> = ({
  icone = 'user-round', avant, apres, accent, badge, colonnes = 8, debut = 15,
}) => {
  const f = useCurrentFrame();
  return (
    <Carte style={{position: 'relative', height: '100%', padding: 50, ...monte(f, debut)}}>
      <div style={{display: 'grid', gridTemplateColumns: `repeat(${colonnes}, 1fr)`, gap: '18px 10px'}}>
        {Array.from({length: apres}, (_, k) => <Picto key={k} icone={icone} neuf={k >= avant} accent={accent} debut={k < avant ? debut + 6 + k * 2 : debut + 40 + (k - avant) * 2} />)}
      </div>
      {badge && <Badge texte={badge} accent={accent} debut={debut + 50} />}
    </Carte>
  );
};
const Picto: React.FC<{icone: string; neuf: boolean; accent: Accent; debut: number}> = ({icone, neuf, accent, debut}) => {
  const pop = usePop(debut);
  return (
    <div style={{display: 'flex', alignItems: 'center', justifyContent: 'center', height: 140, borderRadius: 24, background: neuf ? degrade(accent) : SITE.lisere, ...pop}}>
      <Icone nom={icone} taille={64} trace={false} />
    </div>
  );
};
const Badge: React.FC<{texte: string; accent: Accent; debut: number}> = ({texte, accent, debut}) => {
  const pop = usePop(debut);
  return <div style={{position: 'absolute', right: 46, top: -70, font: `400 150px/1 ${POLICE_TITRE}`, color: ACCENTS[accent].mot, textShadow: `0 10px 40px ${ACCENTS[accent].lueur}80`, ...pop}}>{texte}</div>;
};

/** Format français : 1 234,5 avec espaces fines insécables. */
export const nombreFr = (v: number, decimales = 0) =>
  v.toLocaleString('fr-FR', {minimumFractionDigits: decimales, maximumFractionDigits: decimales}).replace(/ | | /g, ' ');
/** Compteur : le chiffre défile jusqu'à sa valeur. Pour un MONTANT ou un effectif, jamais pour un âge ou une date. */
export const Compteur: React.FC<{a: number; de?: number; decimales?: number; unite?: string; legende?: string; accent: Accent; taille?: number; debut?: number; duree?: number}> = ({
  a, de = 0, decimales = 0, unite, legende, accent, taille = 300, debut = 15, duree = 36,
}) => {
  const f = useCurrentFrame();
  // 10/12/2026 : la valeur définitive tout de suite (avant : défilement de « de » à « a », valeur intermédiaire lisible).
  void duree; void de;
  const v = a;
  const pop = usePop(debut);
  return (
    <div style={{...monte(f, debut), ...pop, transformOrigin: 'left center'}}>
      <div style={{font: `400 ${taille}px/.92 ${POLICE_TITRE}`, color: ACCENTS[accent].mot, letterSpacing: -4, whiteSpace: 'nowrap', textShadow: `0 10px 60px ${ACCENTS[accent].lueur}66`}}>{nombreFr(v, decimales)}</div>
      {unite && <div style={{font: `400 92px/1 ${POLICE_TITRE}`, textTransform: 'uppercase', marginTop: 8}}>{unite}</div>}
      {legende && <div style={{font: `600 38px/1.3 ${POLICE_TEXTE}`, color: SITE.doux, marginTop: 20, maxWidth: 900}}>{legende}</div>}
    </div>
  );
};

/** Barres comparées (budgets, effectifs) : chaque barre pousse jusqu'à sa valeur, valeur affichée au bout. 2 à 5 barres. */
export const Barres: React.FC<{items: {label: string; valeur: number; accent?: Accent}[]; unite?: string; decimales?: number; accent: Accent; debut?: number}> = ({
  items, unite = '', decimales = 0, accent, debut = 15,
}) => {
  const f = useCurrentFrame();
  const max = Math.max(...items.map((i) => i.valeur));
  return (
    <Carte style={{height: '100%', padding: '44px 50px', display: 'flex', flexDirection: 'column', justifyContent: 'space-around', ...monte(f, debut)}}>
      {items.map((it, k) => {
        const p = prog(f, debut + 8 + k * 6, 30, Easing.out(Easing.cubic));
        return (
          <div key={k}>
            <div style={{display: 'flex', justifyContent: 'space-between', font: `700 30px/1.2 ${POLICE_TEXTE}`, marginBottom: 12}}>
              <span>{it.label}</span><span style={{font: `400 44px/1 ${POLICE_TITRE}`, color: ACCENTS[it.accent ?? accent].mot, opacity: Math.min(1, p * 4)}}>{nombreFr(it.valeur, decimales)} {unite}</span>
            </div>
            <div style={{height: 26, borderRadius: 14, background: SITE.lisere}}>
              <div style={{height: '100%', width: `${(it.valeur / max) * 100 * p}%`, borderRadius: 14, background: degrade(it.accent ?? accent, 90)}} />
            </div>
          </div>
        );
      })}
    </Carte>
  );
};

/** Jauge (anneau) : une part en %. */
export const Jauge: React.FC<{pourcentage: number; legende: string; accent: Accent; debut?: number}> = ({pourcentage, legende, accent, debut = 15}) => {
  const f = useCurrentFrame();
  const p = prog(f, debut + 6, 40, Easing.out(Easing.cubic));
  return (
    <Carte style={{height: '100%', display: 'flex', alignItems: 'center', gap: 50, padding: '0 60px', ...monte(f, debut)}}>
      <svg width={320} height={320} viewBox="0 0 100 100">
        <circle cx={50} cy={50} r={40} stroke={SITE.lisere} strokeWidth={12} fill="none" />
        <circle cx={50} cy={50} r={40} stroke={ACCENTS[accent].mot} strokeWidth={12} fill="none" strokeLinecap="round" pathLength={100}
          strokeDasharray={`${pourcentage * p} 100`} transform="rotate(-90 50 50)" />
        <text x={50} y={58} textAnchor="middle" style={{font: `400 26px ${POLICE_TITRE}`, fill: SITE.texte}}>{Math.round(pourcentage * p)} %</text>
      </svg>
      <div style={{font: `700 40px/1.3 ${POLICE_TEXTE}`, flex: 1}}>{legende}</div>
    </Carte>
  );
};

/** Avant / après : « Aujourd'hui » à gauche (gris), « Il propose » à droite (accent), une flèche entre les deux. Le format neutre par défaut. */
export const AvantApres: React.FC<{avant: string; apres: string; accent: Accent; titreAvant?: string; titreApres?: string; iconeAvant?: string; iconeApres?: string; debut?: number}> = ({
  avant, apres, accent, titreAvant = "Aujourd'hui", titreApres = 'Il propose', iconeAvant = 'history', iconeApres = 'sparkles', debut = 15,
}) => {
  const f = useCurrentFrame();
  const fl = prog(f, debut + 14, 12);
  const col = (titre: string, texte: string, icone: string, acc: Accent | null, d: number) => (
    <Carte style={{flex: 1, padding: '40px 36px', borderColor: acc ? ACCENTS[acc].a : SITE.lisere, ...monte(f, d)}}>
      <div style={{display: 'flex', alignItems: 'center', gap: 18}}>
        {acc ? <Tuile icone={icone} accent={acc} taille={84} debut={d + 2} /> : (
          <div style={{width: 84, height: 84, borderRadius: 22, background: SITE.lisere, display: 'flex', alignItems: 'center', justifyContent: 'center'}}><Icone nom={icone} taille={46} debut={d + 4} couleur={SITE.gris} /></div>
        )}
        <div style={{font: `400 46px/1 ${POLICE_TITRE}`, textTransform: 'uppercase', color: acc ? ACCENTS[acc].mot : SITE.gris}}>{titre}</div>
      </div>
      <div style={{font: `700 40px/1.3 ${POLICE_TEXTE}`, marginTop: 30, color: acc ? SITE.texte : SITE.doux}}>{texte}</div>
    </Carte>
  );
  return (
    <div style={{display: 'flex', gap: 22, alignItems: 'stretch', height: '100%', position: 'relative'}}>
      {col(titreAvant, avant, iconeAvant, null, debut)}
      {col(titreApres, apres, iconeApres, accent, debut + 12)}
      <div style={{position: 'absolute', left: '50%', top: '50%', width: 76, height: 76, marginLeft: -38, marginTop: -38, borderRadius: '50%', background: degrade(accent),
        display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: fl, transform: `scale(${0.6 + 0.4 * fl})`, boxShadow: '0 10px 30px rgba(0,0,0,.5)'}}>
        <Icone nom="arrow-right" taille={44} trace={false} />
      </div>
    </div>
  );
};

/* ───────────────────────────── 11. Vote ───────────────────────────── */
export type Groupe = {nom: string; logo?: string; sigle?: string; pour: number; contre: number; abstention?: number};
const VOTE = {pour: ACCENTS.vert.a, contre: ACCENTS.rose.a, abst: '#475569'};
/**
 * Vote : la barre pour / contre / abstention se remplit, l'issue tombe comme un tampon, puis chaque groupe
 * arrive avec SON logo officiel (fichier dans public/, jamais modifié) et sa mini-barre. 6 groupes max par plan,
 * du plus grand au plus petit. Pas d'année sur la pastille : la date complète va dans la source.
 */
export const Vote: React.FC<{pour: number; contre: number; abstention?: number; issue: string; groupes?: Groupe[]; debut?: number}> = ({
  pour, contre, abstention = 0, issue, groupes = [], debut = 10,
}) => {
  const f = useCurrentFrame();
  const tot = Math.max(1, pour + contre + abstention);
  const p = prog(f, debut + 4, 30, Easing.out(Easing.cubic));
  const tamp = usePop(debut + 30);
  const barre = (po: number, co: number, ab: number, h: number, q: number) => {
    const t = Math.max(1, po + co + ab);
    return (
      <div style={{display: 'flex', height: h, borderRadius: h / 2, overflow: 'hidden', background: 'rgba(255,255,255,.08)'}}>
        <div style={{width: `${(po / t) * 100 * q}%`, background: VOTE.pour}} />
        <div style={{width: `${(co / t) * 100 * q}%`, background: VOTE.contre}} />
        <div style={{width: `${(ab / t) * 100 * q}%`, background: VOTE.abst}} />
      </div>
    );
  };
  return (
    <div style={{position: 'absolute', left: 64, right: 64, top: 560}}>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', ...monte(f, debut)}}>
        <div style={{display: 'flex', gap: 40}}>
          {([['pour', pour, VOTE.pour], ['contre', contre, VOTE.contre], ['abstention', abstention, SITE.gris]] as const).map(([l, v, c]) => (
            <div key={l} style={{font: `700 24px/1 ${POLICE_TEXTE}`, letterSpacing: 1, textTransform: 'uppercase', color: SITE.doux}}>
              <div style={{font: `400 96px/1 ${POLICE_TITRE}`, color: c}}>{Math.round(v * p)}</div>{l}
            </div>
          ))}
        </div>
        <div style={{font: `400 76px/1 ${POLICE_TITRE}`, textTransform: 'uppercase', border: `6px solid ${SITE.texte}`, borderRadius: 18, padding: '12px 24px 6px', rotate: '-4deg', ...tamp}}>{issue}</div>
      </div>
      <div style={{margin: '28px 0 34px'}}>{barre(pour, contre, abstention, 34, p)}</div>
      {groupes.slice(0, 6).map((g, k) => {
        const d = debut + 40 + k * 7;
        const q = prog(f, d + 4, 20, Easing.out(Easing.cubic));
        return (
          <div key={k} style={{display: 'grid', gridTemplateColumns: '120px 1fr 230px', gap: 24, alignItems: 'center', padding: '16px 0', borderBottom: `2px solid ${SITE.lisere}`, ...monte(f, d)}}>
            <div style={{width: 120, height: 84, borderRadius: 16, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 10}}>
              {g.logo ? <Img src={g.logo} style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain'}} /> : <span style={{font: `800 26px ${POLICE_TEXTE}`, color: '#111'}}>{g.sigle ?? g.nom.slice(0, 4)}</span>}
            </div>
            <div><div style={{font: `700 28px/1.2 ${POLICE_TEXTE}`, marginBottom: 10}}>{g.nom}</div>{barre(g.pour, g.contre, g.abstention ?? 0, 16, q)}</div>
            <div style={{font: `500 28px ${POLICE_TEXTE}`, textAlign: 'right', color: SITE.doux}}><b style={{color: VOTE.pour}}>{g.pour}</b> · <b style={{color: VOTE.contre}}>{g.contre}</b> · {g.abstention ?? 0}</div>
          </div>
        );
      })}
      {groupes.length > 0 && <div style={{font: `600 22px ${POLICE_TEXTE}`, color: SITE.gris, marginTop: 16, ...monte(f, debut + 46)}}>Par groupe : pour · contre · abstention</div>}
    </div>
  );
};
/** Hauteur d'enchaînement des plans `vote` : 6 groupes = plan de 6 s minimum. */

/* ───────────────────────────── 12. Plans prêts à l'emploi ───────────────────────────── */

/** Accroche (0 → 2,5 s) : photo en carte + 2 ou 3 lignes géantes, la dernière en surligné. Pas de sous-titres, pas d'en-tête. */
export const PlanAccroche: React.FC<{duree: number; photo: string; credit: string; lignes: string[]; pastille?: string; accent?: Accent; motFantome?: string}> = ({
  duree, photo, credit, lignes, pastille = '● Présidentielle 2027', accent = 'rose', motFantome = '2027',
}) => (
  <Plan accent={accent} duree={duree} motFantome={motFantome} enTete={false}>
    <div style={{position: 'absolute', left: 64, top: 110}}><Pastille accent={accent}>{pastille}</Pastille></div>
    <PhotoCarte src={photo} credit={credit} accent={accent} debut={1} />
    <div style={{position: 'absolute', left: 64, top: 930}}><Titre lignes={lignes} accent={accent} taille={tailleTitre(lignes, 190)} debut={10} ecart={6} /></div>
  </Plan>
);

/** Sommaire : les mesures en tuiles du site (2 à 4). */
export const PlanSommaire: React.FC<{duree: number; lignes: string[]; pastille?: string; items: {icone: string; accent: Accent; titre: string; sous: string}[]; accent?: Accent; motFantome?: string; sousTitres?: Segment[]}> = ({
  duree, lignes, pastille, items, accent = 'bleu', motFantome, sousTitres,
}) => (
  <Plan accent={accent} duree={duree} motFantome={motFantome} sousTitres={sousTitres?.map((s) => s)}>
    <BlocTitre pastille={pastille} lignes={lignes} accent={accent} />
    <div style={{position: 'absolute', left: 64, right: 64, top: 640, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24}}>
      {items.map((it, k) => <TuileSommaire key={k} {...it} debut={18 + k * 6} />)}
    </div>
  </Plan>
);
const TuileSommaire: React.FC<{icone: string; accent: Accent; titre: string; sous: string; debut: number}> = ({icone, accent, titre, sous, debut}) => {
  const pop = usePop(debut);
  return (
    <Carte style={{padding: '30px 32px', ...pop}}>
      <Tuile icone={icone} accent={accent} debut={debut + 3} />
      <div style={{font: `400 56px/1 ${POLICE_TITRE}`, textTransform: 'uppercase', marginTop: 22}}>{titre}</div>
      <div style={{font: `500 32px ${POLICE_TEXTE}`, color: SITE.doux, marginTop: 8}}>{sous}</div>
    </Carte>
  );
};

/** Plan d'idée : pastille + titre + UNE illustration animée (Regle, Flux, Frise, GrillePictos, Barres, Jauge, AvantApres, Compteur…). */
export const PlanIdee: React.FC<{
  duree: number; accent: Accent; pastille?: string; lignes: string[]; taille?: number; illustration: React.ReactNode;
  zoneHaut?: number; zoneHauteur?: number; motFantome?: string; etape?: number; total?: number; sousTitres?: Segment[]; photoFond?: string; creditFond?: string;
}> = ({duree, accent, pastille, lignes, taille, illustration, zoneHaut, zoneHauteur, motFantome, etape, total, sousTitres, photoFond, creditFond}) => (
  <Plan accent={accent} duree={duree} motFantome={motFantome} etape={etape} total={total} sousTitres={sousTitres} photoFond={photoFond} creditFond={creditFond}>
    <BlocTitre pastille={pastille} lignes={lignes} accent={accent} taille={taille} />
    <Zone haut={zoneHaut ?? (lignes.length === 1 ? 560 : lignes.length === 2 ? 660 : 740)} hauteur={zoneHauteur ?? (lignes.length >= 3 ? 470 : 540)}>{illustration}</Zone>
  </Plan>
);

/** Question avant la fin : « Et toi ? » + la question + Pour / Contre + « Dis-le en commentaire ». */
export const PlanQuestion: React.FC<{duree: number; question: string; accent?: Accent; motFantome?: string}> = ({duree, question, accent = 'rose', motFantome = 'DÉBAT'}) => {
  const f = useCurrentFrame();
  const pop = usePop(0);
  return (
    <Plan accent={accent} duree={duree} motFantome={motFantome}>
      <div style={{position: 'absolute', left: 64, right: 64, top: 300, textAlign: 'center'}}>
        <div style={pop}><Titre lignes={['Et [[toi ?]]']} accent={accent} taille={230} debut={0} centre /></div>
        <div style={{font: `700 48px/1.3 ${POLICE_TEXTE}`, color: SITE.doux, marginTop: 30, ...monte(f, 8)}}>{question}</div>
      </div>
      <div style={{position: 'absolute', left: 64, right: 64, top: 780, display: 'flex', gap: 28, justifyContent: 'center'}}>
        <Bouton icone="thumbs-up" accent="vert" debut={16}>Pour</Bouton>
        <Bouton icone="thumbs-down" accent="rose" debut={22}>Contre</Bouton>
      </div>
      <div style={{position: 'absolute', left: 0, right: 0, top: 960, textAlign: 'center', opacity: prog(f, 30, 8), transform: `translateY(${Math.sin(f / 5) * 10}px)`}}>
        <Carte style={{display: 'inline-flex', alignItems: 'center', gap: 20, padding: '26px 40px', borderRadius: 999, font: `700 42px/1 ${POLICE_TEXTE}`}}>
          <Icone nom="message-circle" taille={54} debut={30} />Dis-le en commentaire
        </Carte>
      </div>
    </Plan>
  );
};
export const Bouton: React.FC<{icone: string; accent: Accent; debut?: number; children: React.ReactNode}> = ({icone, accent, debut = 0, children}) => {
  const pop = usePop(debut);
  return (
    <div style={{display: 'inline-flex', alignItems: 'center', gap: 16, borderRadius: 26, padding: '30px 44px', background: degrade(accent), font: `800 40px/1 ${POLICE_TEXTE}`, textTransform: 'uppercase', color: '#fff', ...pop}}>
      <Icone nom={icone} taille={54} debut={debut + 4} />{children}
    </div>
  );
};

/** Fin (4 à 5 s) : logo qui se dessine, « La politique, c'est Simple. », 3 cartes du site, Premium doré. */
export const PlanFin: React.FC<{duree: number; phrase?: string; cartes?: {icone: string; accent: Accent; titre: string}[]; premium?: string; sousPremium?: string}> = ({
  duree,
  phrase = 'Les votes de tes élus, les lois et le Parlement, expliqués à partir des sources officielles.',
  cartes = [{icone: 'users', accent: 'bleu', titre: 'Trouver mon député'}, {icone: 'file-text', accent: 'rouge', titre: 'Comprendre une loi'}, {icone: 'map-pin', accent: 'vert', titre: 'Mes élus locaux'}],
  premium = 'Essai gratuit Premium', sousPremium = '7 jours offerts, sans engagement',
}) => {
  const f = useCurrentFrame();
  const pop = usePop(0);
  return (
    <Plan accent="rose" duree={duree} motFantome="SIMPLE" enTete={false}>
      <div style={{position: 'absolute', left: 0, right: 0, top: 230, display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
        <div style={pop}><Logo taille={190} trace debut={6} /></div>
        <div style={{marginTop: 44, textAlign: 'center', ...monte(f, 12)}}><MotLogo taille={72} /></div>
        <div style={{font: `500 38px/1.35 ${POLICE_TEXTE}`, color: SITE.doux, textAlign: 'center', marginTop: 30, maxWidth: 820, ...monte(f, 28)}}>{phrase}</div>
      </div>
      <div style={{position: 'absolute', left: 64, right: 64, top: 930, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 20}}>
        {cartes.map((c, k) => (
          <Carte key={k} style={{padding: 26, borderRadius: 30, ...monte(f, 38 + k * 5)}}>
            <Tuile icone={c.icone} accent={c.accent} taille={84} debut={40 + k * 5} />
            <div style={{font: `800 30px/1.2 ${POLICE_TEXTE}`, marginTop: 18}}>{c.titre}</div>
          </Carte>
        ))}
      </div>
      <div style={{position: 'absolute', left: 64, right: 64, top: 1200, borderRadius: 36, padding: '34px 40px', background: 'linear-gradient(135deg,#7c4a12,#3b2208)',
        border: '3px solid #fbbf24', boxShadow: '0 0 60px rgba(251,191,36,.35)', display: 'flex', alignItems: 'center', gap: 30, ...monte(f, 58)}}>
        <Tuile icone="crown" accent="or" debut={60} />
        <div><div style={{font: `400 64px/1 ${POLICE_TITRE}`, textTransform: 'uppercase', color: '#fde68a'}}>{premium}</div><div style={{font: `600 32px/1.3 ${POLICE_TEXTE}`, marginTop: 6}}>{sousPremium}</div></div>
      </div>
    </Plan>
  );
};

/* ───────────────────────────── 13. Enchaîner les plans ───────────────────────────── */
export type PlanDuReel = {duree: number; rendu: (duree: number) => React.ReactNode};
/** Met les plans bout à bout. Durée totale = somme des `duree`. */
export const Reel: React.FC<{plans: PlanDuReel[]}> = ({plans}) => {
  let t = 0;
  return (
    <AbsoluteFill style={{background: SITE.fond}}>
      {plans.map((p, k) => {
        const from = t;
        t += p.duree;
        return <Sequence key={k} from={from} durationInFrames={p.duree}>{p.rendu(p.duree)}</Sequence>;
      })}
    </AbsoluteFill>
  );
};
export const dureeTotale = (plans: PlanDuReel[]) => plans.reduce((s, p) => s + p.duree, 0);
/** Secondes → images (30 i/s). */
export const s = (secondes: number) => Math.round(secondes * 30);

/* ───────────────────────────── 14. Formats ───────────────────────────── */
export const FORMATS = {
  biographie: {duree: 60, trame: 'accroche → frise (naissance, études) → frise (métiers, mandats) → compteur ou barres → question → fin'},
  programme: {duree: 60, trame: 'accroche → sommaire → une idée par mesure (avant/après, règle, flux, frise, grille, compteur) → question → fin'},
  theme: {duree: 45, trame: 'accroche → avant/après → 2 idées illustrées → question → fin'},
  loi: {duree: 45, trame: 'accroche → avant/après → flux (parcours du texte) → vote → question → fin'},
  vote: {duree: 30, trame: 'accroche → vote (résultat + groupes avec logos) → ce que dit le texte → fin'},
  budget: {duree: 50, trame: 'accroche → compteur (total) → barres (postes) → avant/après (année d’avant) → question → fin'},
  amendement: {duree: 30, trame: 'accroche → avant/après (texte avant / après) → vote → fin'},
} as const;
