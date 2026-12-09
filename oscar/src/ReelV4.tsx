/**
 * Reel « kit v4 » piloté par un fichier de données (09/12/2026) — la DA obligatoire des reels depuis le 08/12
 * (« La DA du site, en mouvement », src/kit4/kit4.tsx fourni par Hippolyte, À NE PAS MODIFIER).
 *
 * Le script (Edgar) décrit les plans en JSON ; oscar.ts --v4 ajoute la voix (une prise par plan, avec l'heure de chaque
 * mot) et la durée de chaque plan, puis rend cette composition. Rien d'autre que les briques du kit : une idée par plan,
 * une animation par idée, accroche sans sous-titres, question Pour / Contre, fin aux couleurs du site.
 * Logos : un groupe ou un parti nommé = son logo officiel PNG (public/illus/partis/groupes.json), sinon son sigle.
 */
import React from 'react';
import {AbsoluteFill, Audio, Sequence, staticFile} from 'remotion';
import {
  AvantApres, Barres, BlocTitre, Compteur, Flux, Frise, GrillePictos, Jauge, PhotoCarte, Plan, PlanAccroche, PlanFin,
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
  type: 'accroche' | 'sommaire' | 'idee' | 'vote' | 'question' | 'fin';
  voix?: string; audio?: string | null; mots?: MotV4[]; duree?: number;   // ajoutés par oscar.ts (duree en images)
  audioDe?: number; audioA?: number;                                        // morceau de la prise unique (secondes)
  ton?: string;                                                             // balise de jeu eleven_v3
  accent?: Accent; pastille?: string; lignes?: string[]; motFantome?: string;
  photo?: string; credit?: string;                                          // accroche
  items?: {icone: string; accent: Accent; titre: string; sous: string}[];   // sommaire
  illustration?: Illustration; etape?: number; total?: number;              // idée
  chambre?: 'assemblee' | 'senat'; pour?: number; contre?: number; abstention?: number; issue?: string;
  groupes?: {sigle: string; nom?: string; pour: number; contre: number; abstention?: number}[];   // vote
  question?: string;                                                        // question
  phrase?: string;                                                          // fin
};
export type DonneesV4 = {plans: PlanV4[]; musique?: string | null; volumeMusique?: number};

const AUDIO_DECALAGE = 4;   // la voix démarre 4 images après le début du plan (le plan s'installe)
const src = (x: string) => (/^https?:\/\//.test(x) ? x : staticFile(x));

/** Sous-titres d'un plan à partir des mots dits : 3 à 9 mots, coupés sur une respiration, jamais un mot seul. */
export function segmentsDe(brut: MotV4[] = [], duree: number, max = 9): Segment[] {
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
    if (i > 0 && groupes[i - 1].length + groupes[i].length <= max + 2) { groupes[i - 1].push(...groupes[i]); groupes.splice(i, 1); i--; }
    else if (i + 1 < groupes.length) { groupes[i + 1].unshift(...groupes[i]); groupes.splice(i, 1); i--; }
  }
  const img = (sec: number) => Math.round(sec * 30) + AUDIO_DECALAGE;
  return groupes.map((gr, i) => {
    const de = img(gr[0].debut);
    const a = Math.min(duree - 6, groupes[i + 1] ? img(groupes[i + 1][0].debut) : img(gr[gr.length - 1].fin) + 12);
    return {de, a: Math.max(de + 6, a), texte: gr.map((m) => m.mot).join(' ')};
  });
}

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

function rendre(p: PlanV4, k: number, nIdees: number): PlanDuReel {
  const duree = p.duree ?? 150;
  const accent: Accent = p.accent ?? ROTATION[k % ROTATION.length];
  const sousTitres = p.type === 'accroche' || p.type === 'fin' ? undefined : segmentsDe(p.mots, duree);
  const lignes = p.lignes ?? [];
  switch (p.type) {
    case 'accroche':
      return {duree, rendu: (d) => <PlanAccroche duree={d} photo={src(p.photo ?? '')} credit={p.credit ?? ''} lignes={lignes} pastille={p.pastille} accent={p.accent ?? 'rose'} motFantome={p.motFantome} />};
    case 'sommaire':
      return {duree, rendu: (d) => <PlanSommaire duree={d} lignes={lignes} pastille={p.pastille} items={p.items ?? []} accent={p.accent ?? 'bleu'} motFantome={p.motFantome} sousTitres={sousTitres} />};
    case 'idee':
      return {duree, rendu: (d) => (
        <PlanIdee duree={d} accent={accent} pastille={p.pastille} lignes={lignes} motFantome={p.motFantome} etape={p.etape} total={p.total ?? nIdees}
          illustration={p.illustration ? illustrer(p.illustration, accent) : null} sousTitres={sousTitres} />
      )};
    case 'vote': {
      const groupes: Groupe[] = (p.groupes ?? []).slice(0, 6).map((g) => ({nom: g.nom ?? g.sigle, sigle: g.sigle, logo: logoDe(p.chambre, g.sigle), pour: g.pour, contre: g.contre, abstention: g.abstention}));
      return {duree, rendu: (d) => (
        <Plan accent={accent} duree={d} motFantome={p.motFantome ?? 'VOTE'} sousTitres={sousTitres}>
          <BlocTitre pastille={p.pastille} lignes={lignes} accent={accent} taille={110} />
          <Vote pour={p.pour ?? 0} contre={p.contre ?? 0} abstention={p.abstention} issue={p.issue ?? ''} groupes={groupes} />
        </Plan>
      )};
    }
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
