/**
 * Reel « kit v4 » piloté par un fichier de données (09/12/2026) — la DA obligatoire des reels depuis le 08/12
 * (« La DA du site, en mouvement », src/kit4/kit4.tsx fourni par Hippolyte ; ouvert le 10/12/2026 pour le RYTHME seulement — couleurs, polices, textes et briques inchangés).
 *
 * Le script (Edgar) décrit les plans en JSON ; oscar.ts --v4 ajoute la voix (une prise par plan, avec l'heure de chaque
 * mot) et la durée de chaque plan, puis rend cette composition. Rien d'autre que les briques du kit : une idée par plan,
 * une animation par idée, accroche sans sous-titres, question Pour / Contre, fin aux couleurs du site.
 * Logos : un groupe ou un parti nommé = son logo officiel PNG (public/illus/partis/groupes.json), sinon son sigle.
 */
import React from 'react';
import {AbsoluteFill, Audio, Easing, Freeze, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {
  ACCENTS, AvantApres, Barres, BlocTitre, Compteur, Flux, Frise, GrillePictos, Jauge, Pastille, PhotoCarte, Plan, PlanAccroche, PlanFin, POLICE_TEXTE, POLICE_TITRE, SITE,
  PlanIdee, PlanQuestion, PlanSommaire, Regle, Reel, ROTATION, Vote, type Accent, type Groupe, type PlanDuReel, type Segment,
} from './kit4/kit4';
import groupesLogos from '../public/illus/partis/groupes.json';

export type MotV4 = {mot: string; debut: number; fin: number};
export type Illustration =
  | {type: 'avant_apres'; avant: string; apres: string; titreAvant?: string; titreApres?: string; iconeAvant?: string; iconeApres?: string}
  | {type: 'regle'; min: number; max: number; aujourdhui: number; propose: number; pas?: number; labelAvant?: string; labelApres?: string}
  | {type: 'flux'; etapes: {icone: string; label: string; accent?: Accent}[]}
  | {type: 'frise'; etapes: {date: string; label: string; ton?: 'actif' | 'passe' | 'futur'}[]}
  | {type: 'pictos'; avant: number; apres: number; icone?: string; badge?: string; colonnes?: number}
  | {type: 'compteur'; a: number; de?: number; decimales?: number; unite?: string; legende?: string}
  | {type: 'barres'; items: {label: string; valeur: number; accent?: Accent}[]; unite?: string; decimales?: number}
  | {type: 'jauge'; pourcentage: number; legende: string}
  | {type: 'photo'; src: string; credit: string};

export type PlanV4 = {
  type: 'accroche' | 'sommaire' | 'idee' | 'vote' | 'question' | 'fin' | 'extrait' | 'image';
  // 10/12/2026 — « extrait » : un vrai extrait de discours d'une source officielle sous licence (Sénat, Parlement européen,
  // Wikimedia Commons), dans une carte au design du site, sans recadrage ; « image » : une vraie photo en plein écran.
  video?: string; orateur?: string; citation?: string; motsExtrait?: MotV4[] | null;
  voix?: string; audio?: string | null; mots?: MotV4[]; duree?: number;   // ajoutés par oscar.ts (duree en images)
  audioDe?: number; audioA?: number;                                        // morceau de la prise unique (secondes)
  ton?: string;                                                             // balise de jeu eleven_v3
  relance?: boolean;                                                        // plan de relance (milieu) : léger zoom
  accent?: Accent; pastille?: string; lignes?: string[]; motFantome?: string;
  photo?: string; credit?: string;                                          // accroche
  items?: {icone: string; accent: Accent; titre: string; sous: string}[];   // sommaire
  illustration?: Illustration; etape?: number; total?: number;              // idée
  chambre?: 'assemblee' | 'senat'; pour?: number; contre?: number; abstention?: number; issue?: string;
  groupes?: {sigle: string; nom?: string; pour: number; contre: number; abstention?: number}[];   // vote
  question?: string;                                                        // question
  phrase?: string;                                                          // fin
};
export type DonneesV4 = {plans: PlanV4[]; musique?: string | null; volumeMusique?: number; bruitages?: boolean};

const AUDIO_DECALAGE = 2;   // la voix démarre 2 images après le début du plan (10/12 : 4 avant, rythme resserré)
const src = (x: string) => (/^https?:\/\//.test(x) ? x : staticFile(x));

/** Sous-titres d'un plan à partir des mots dits : 3 à 9 mots, coupés sur une respiration, jamais un mot seul. */
// 10/12 (plan de rythme d'Iris) : 3 à 5 mots par sous-titre, contre 9 avant.
export function segmentsDe(brut: MotV4[] = [], duree: number, max = 5): Segment[] {
  // La ponctuation isolée (« censure : » donne le mot « : ») est rattachée au mot d'avant : jamais un sous-titre qui
  // commence par « : » (défaut vu sur le reel 49.3 du 09/12).
  const mots: MotV4[] = [];
  for (const m of brut) {
    const w = m.mot.trim();
    if (!w) continue;
    if (/^[.,;:!?…»”)\]–—-]+$/.test(w) && mots.length) {
      const p = mots[mots.length - 1];
      mots[mots.length - 1] = {...p, mot: `${p.mot}${/^[:;!?»]/.test(w) ? ' ' : ''}${w}`, fin: Math.max(p.fin, m.fin)};
    } else mots.push({...m, mot: w});
  }
  const groupes: MotV4[][] = [];
  let g: MotV4[] = [];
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
  const img = (sec: number) => Math.round(sec * 30) + AUDIO_DECALAGE;
  return groupes.map((gr, i) => {
    const de = img(gr[0].debut);
    const a = Math.min(duree - 6, groupes[i + 1] ? img(groupes[i + 1][0].debut) : img(gr[gr.length - 1].fin) + 12);
    return {de, a: Math.max(de + 6, a), texte: gr.map((m) => m.mot).join(' '), mots: gr.map((m) => img(m.debut))};
  });
}

/* ───────────── Sous-étapes calées sur les mots (10/12, plan de rythme d'Iris : un nouvel élément ~toutes les 1,2 s) ─────────────
 * Le kit fait apparaître les éléments d'une animation (étapes d'un flux, dates d'une frise, barres, colonnes avant/après)
 * l'un après l'autre en 1 à 2 s, puis plus rien ne bouge. Sans toucher au kit, on REMAPPE le temps de l'animation : elle
 * joue normalement jusqu'au début de l'élément k, s'y fige, et reprend quand la voix prononce le mot de cet élément (ou,
 * faute de mot reconnu, ~1,2 s plus tard). Même dessin, mêmes couleurs, mêmes textes : seul le moment change.
 */
const DEBUT_KIT = 15;   // « debut » par défaut des briques du kit
/** Image (dans l'animation) où commence chaque élément, d'après les formules du kit. */
function departsKit(il: Illustration): number[] {
  const n = (x: unknown[]) => Math.max(2, x.length);
  switch (il.type) {
    case 'flux': return il.etapes.map((_, k) => DEBUT_KIT + 6 + (k * 48) / (n(il.etapes) - 1));
    case 'frise': return il.etapes.map((_, k) => DEBUT_KIT + 12 + (k * 60) / (n(il.etapes) - 1));
    case 'barres': return il.items.map((_, k) => DEBUT_KIT + 8 + k * 6);
    case 'avant_apres': return [DEBUT_KIT, DEBUT_KIT + 12];
    default: return [];
  }
}
const sansAccent = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Le texte de chaque élément, pour le retrouver dans ce que dit la voix. */
function textesElements(il: Illustration): string[] {
  switch (il.type) {
    case 'flux': return il.etapes.map((e) => e.label);
    case 'frise': return il.etapes.map((e) => `${e.date} ${e.label}`);
    case 'barres': return il.items.map((e) => `${e.label} ${e.valeur}`);
    case 'avant_apres': return [`${il.titreAvant ?? ''} ${il.avant}`, `${il.titreApres ?? ''} ${il.apres}`];
    default: return [];
  }
}
/** Image du plan où chaque élément doit apparaître : le premier mot de l'élément prononcé, sinon ~1,2 s après le précédent. */
function ciblesElements(il: Illustration, mots: MotV4[] = [], duree: number): number[] {
  const departs = departsKit(il);
  if (departs.length < 2) return departs;
  const dits = mots.map((m) => ({ ...m, n: sansAccent(m.mot).replace(/[^a-z0-9]/g, '') }));
  const img = (s: number) => Math.round(s * 30) + AUDIO_DECALAGE;
  const cibles: number[] = [departs[0]];
  let apres = 0;
  textesElements(il).slice(1).forEach((t, i) => {
    const k = i + 1;
    const cles = sansAccent(t).split(/[^a-z0-9]+/).filter((w) => w.length > 3 || /^\d+$/.test(w));
    const trouve = dits.findIndex((m, j) => j >= apres && cles.some((c) => m.n.startsWith(c.slice(0, 6))));
    const ecart = departs[k] - departs[k - 1];
    let c = trouve >= 0 ? img(dits[trouve].debut) : cibles[k - 1] + 36;
    if (trouve >= 0) apres = trouve + 1;
    c = Math.max(c, cibles[k - 1] + ecart);              // jamais plus vite que le kit
    c = Math.min(c, duree - 30 - (departs[departs.length - 1] - departs[k]));   // tout est visible 1 s avant la fin
    cibles.push(Math.max(c, cibles[k - 1] + ecart));
  });
  return cibles;
}
/** Remappe le temps : joue de départ en départ, se fige jusqu'à la cible suivante. */
const SousEtapes: React.FC<{departs: number[]; cibles: number[]; children: React.ReactNode}> = ({departs, cibles, children}) => {
  const f = useCurrentFrame();
  let g = f;
  for (let k = 1; k < departs.length; k++) {
    const decalage = cibles[k] - departs[k];
    const finJeuPrec = cibles[k - 1] + (departs[k] - departs[k - 1]);
    if (f < cibles[k]) { g = Math.min(f - (cibles[k - 1] - departs[k - 1]), departs[k]); if (f >= finJeuPrec) g = departs[k]; break; }
    g = f - decalage;
  }
  return <Freeze frame={Math.max(0, g)}>{children}</Freeze>;
};

function illustrer(il: Illustration, accent: Accent): React.ReactNode {
  switch (il.type) {
    case 'avant_apres': return <AvantApres accent={accent} avant={il.avant} apres={il.apres} titreAvant={il.titreAvant} titreApres={il.titreApres} iconeAvant={il.iconeAvant} iconeApres={il.iconeApres} />;
    case 'regle': return <Regle accent={accent} min={il.min} max={il.max} aujourdhui={il.aujourdhui} propose={il.propose} pas={il.pas} labelAvant={il.labelAvant} labelApres={il.labelApres} />;
    case 'flux': return <Flux accent={accent} etapes={il.etapes} />;
    case 'frise': return <Frise accent={accent} etapes={il.etapes} />;
    case 'pictos': return <GrillePictos accent={accent} avant={il.avant} apres={il.apres} icone={il.icone} badge={il.badge} colonnes={il.colonnes} />;
    case 'compteur': return <Compteur accent={accent} a={il.a} de={il.de} decimales={il.decimales} unite={il.unite} legende={il.legende} />;
    case 'barres': return <Barres accent={accent} items={il.items} unite={il.unite} decimales={il.decimales} />;
    case 'jauge': return <Jauge accent={accent} pourcentage={il.pourcentage} legende={il.legende} />;
    case 'photo': return <PhotoCarte src={src(il.src)} credit={il.credit} accent={accent} />;
  }
}

function logoDe(chambre: 'assemblee' | 'senat' = 'assemblee', sigle: string): string | undefined {
  const table = (groupesLogos as any)[chambre] ?? {};
  const cle = Object.keys(table).find((k) => k.toLowerCase() === sigle.toLowerCase());
  const f = cle ? table[cle]?.fichier : null;
  return f ? staticFile(f) : undefined;
}

/**
 * « Punch » (10/12, plan de rythme d'Iris) : zoom de 4 % en 0,2 s, deux fois par reel au plus (photo de l'accroche,
 * plan de relance). Enveloppe le plan du kit sans le modifier : couleurs, polices et textes restent ceux de la DA.
 */
const Punch: React.FC<{a: number; children: React.ReactNode}> = ({a, children}) => {
  const f = useCurrentFrame();
  const s = interpolate(f, [a, a + 6], [1, 1.04], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});
  return <AbsoluteFill style={{transform: `scale(${s})`}}>{children}</AbsoluteFill>;
};

/**
 * Un vrai extrait (10/12/2026, Hippolyte : « ces comptes mettent de vrais extraits de discours, on a l'impression d'un vrai
 * montage ») : la vidéo officielle, ENTIÈRE dans le cadre (aucun recadrage ni retouche : conditions du Sénat), dans une carte
 * au liseré du site ; l'orateur en bandeau, la citation exacte en sous-titres, la source toujours à l'écran.
 */
const PlanExtrait: React.FC<{p: PlanV4; d: number; accent: Accent}> = ({p, d, accent}) => {
  const f = useCurrentFrame();
  const entree = interpolate(f, [0, 7], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});
  const mots = String(p.citation ?? '').split(/\s+/).filter(Boolean);
  const paquets: string[] = [];
  for (let i = 0; i < mots.length; i += 4) paquets.push(mots.slice(i, i + 4).join(' '));
  const pas = Math.max(6, Math.floor((d - 10) / Math.max(1, paquets.length)));
  // Mots datés (sous-titres de la vidéo, 12/12) : la citation suit la voix de l'orateur au mot près ; sinon, répartie.
  const sousTitres: Segment[] = p.motsExtrait?.length ? segmentsDe(p.motsExtrait.map((m) => ({...m, debut: m.debut - AUDIO_DECALAGE / 30, fin: m.fin - AUDIO_DECALAGE / 30})), d)
    : paquets.map((t, i) => ({de: 4 + i * pas, a: Math.min(d - 6, 4 + (i + 1) * pas), texte: t}));
  return (
    <Plan accent={accent} duree={d} motFantome={p.motFantome ?? 'EXTRAIT'} sousTitres={sousTitres}>
      <div style={{position: 'absolute', left: 64, top: 250}}><Pastille accent={accent === 'or' || accent === 'vert' || accent === 'bleu' ? accent : 'rose'}>{p.pastille ?? '● Extrait officiel'}</Pastille></div>
      <div style={{position: 'absolute', left: 40, right: 40, top: 360, height: 560, borderRadius: 40, padding: 8,
        background: `linear-gradient(135deg, ${ACCENTS[accent].a}, ${ACCENTS[accent].b})`, transform: `scale(${0.9 + 0.1 * entree})`, opacity: entree}}>
        <div style={{width: '100%', height: '100%', borderRadius: 34, overflow: 'hidden', background: '#000'}}>
          {p.video ? <OffthreadVideo src={src(p.video)} style={{width: '100%', height: '100%', objectFit: 'contain'}} /> : null}
        </div>
      </div>
      <div style={{position: 'absolute', left: 64, right: 64, top: 950, display: 'flex', flexDirection: 'column', gap: 10, opacity: entree}}>
        <div style={{font: `400 64px/1 ${POLICE_TITRE}`, textTransform: 'uppercase', color: SITE.texte, letterSpacing: -1}}>{p.orateur ?? ''}</div>
        <div style={{font: `600 26px/1.3 ${POLICE_TEXTE}`, color: SITE.gris}}>{p.credit ?? ''}</div>
      </div>
    </Plan>
  );
};

function rendre(p: PlanV4, k: number, nIdees: number): PlanDuReel {
  const duree = p.duree ?? 150;
  const accent: Accent = p.accent ?? ROTATION[k % ROTATION.length];
  const sousTitres = p.type === 'accroche' || p.type === 'fin' ? undefined : segmentsDe(p.mots, duree);
  const lignes = p.lignes ?? [];
  switch (p.type) {
    case 'accroche':
      return {duree, rendu: (d) => <Punch a={Math.min(40, Math.max(12, d - 14))}><PlanAccroche duree={d} photo={src(p.photo ?? '')} credit={p.credit ?? ''} lignes={lignes} pastille={p.pastille} accent={p.accent ?? 'rose'} motFantome={p.motFantome} /></Punch>};
    case 'sommaire':
      return {duree, rendu: (d) => <PlanSommaire duree={d} lignes={lignes} pastille={p.pastille} items={p.items ?? []} accent={p.accent ?? 'bleu'} motFantome={p.motFantome} sousTitres={sousTitres} />};
    case 'idee':
      return {duree, rendu: (d) => {
        const il = p.illustration;
        const departs = il ? departsKit(il) : [];
        const dessin = il ? illustrer(il, accent) : null;
        const plan = (
          <PlanIdee duree={d} accent={accent} pastille={p.pastille} lignes={lignes} motFantome={p.motFantome} etape={p.etape} total={p.total ?? nIdees}
            illustration={il && departs.length > 1 ? <SousEtapes departs={departs} cibles={ciblesElements(il, p.mots, d)}>{dessin}</SousEtapes> : dessin} sousTitres={sousTitres} />
        );
        return p.relance ? <Punch a={4}>{plan}</Punch> : plan;
      }};
    case 'vote': {
      const groupes: Groupe[] = (p.groupes ?? []).slice(0, 6).map((g) => ({nom: g.nom ?? g.sigle, sigle: g.sigle, logo: logoDe(p.chambre, g.sigle), pour: g.pour, contre: g.contre, abstention: g.abstention}));
      return {duree, rendu: (d) => (
        <Plan accent={accent} duree={d} motFantome={p.motFantome ?? 'VOTE'} sousTitres={sousTitres}>
          <BlocTitre pastille={p.pastille} lignes={lignes} accent={accent} taille={110} />
          <Vote pour={p.pour ?? 0} contre={p.contre ?? 0} abstention={p.abstention} issue={p.issue ?? ''} groupes={groupes} />
        </Plan>
      )};
    }
    case 'extrait':
      return {duree, rendu: (d) => <PlanExtrait p={p} d={d} accent={accent} />};
    case 'image':
      return {duree, rendu: (d) => (
        <Plan accent={accent} duree={d} motFantome={p.motFantome} sousTitres={sousTitres} photoFond={src(p.photo ?? '')} creditFond={p.credit}>
          <Punch a={6}><AbsoluteFill /></Punch>
          <BlocTitre pastille={p.pastille} lignes={lignes} accent={accent} taille={120} />
        </Plan>
      )};
    case 'question':
      return {duree, rendu: (d) => <PlanQuestion duree={d} question={p.question ?? ''} accent={p.accent ?? 'rose'} motFantome={p.motFantome} />};
    case 'fin':
      return {duree, rendu: (d) => <PlanFin duree={d} phrase={p.phrase} />};
  }
}

export const dureeV4 = (d: DonneesV4) => d.plans.reduce((t, p) => t + (p.duree ?? 150), 0);

export const ReelV4: React.FC<DonneesV4> = (d) => {
  const nIdees = d.plans.filter((p) => p.type === 'idee').length;
  const plans = d.plans.map((p, k) => rendre(p, k, nIdees));
  let t = 0;
  const voix = d.plans.map((p) => { const from = t; t += p.duree ?? 150; return {from, audio: p.audio, de: p.audioDe, a: p.audioA}; });
  return (
    <AbsoluteFill>
      <Reel plans={plans} />
      {d.musique ? <Audio src={src(d.musique)} loop volume={d.volumeMusique ?? 0.12} /> : null}
      {voix.map((v, k) => (k === 1 || (d.plans[k]?.relance && k > 1)) && d.bruitages !== false
        ? <Sequence key={`sfx-${k}`} from={Math.max(0, v.from - 3)} durationInFrames={10}><Audio src={staticFile('sfx/whoosh.mp3')} volume={0.13} /></Sequence> : null)}
      {voix.map((v, k) => (v.audio ? (
        <Sequence key={k} from={v.from + AUDIO_DECALAGE}>
          {typeof v.de === 'number' && typeof v.a === 'number'
            ? <Audio src={src(v.audio)} trimBefore={Math.round(v.de * 30)} trimAfter={Math.round(v.a * 30)} />
            : <Audio src={src(v.audio)} />}
        </Sequence>
      ) : null))}
    </AbsoluteFill>
  );
};
