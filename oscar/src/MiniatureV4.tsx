/**
 * Miniature (couverture) d'un reel kit v4 (09/12/2026, demande d'Hippolyte : « une vraie miniature, travaillée,
 * totalement dans le design de la vidéo »). Image fixe 1080 × 1920 rendue avec les briques du kit (src/kit4, intact) :
 * fond du site + lueur + mot fantôme, photo en carte, titre Staatliches avec surligné, date-choc, deux chiffres clés, marque.
 * Tout l'essentiel tient dans la zone visible de la grille Instagram / TikTok (3:4 centré : y 240 → 1680).
 *   npx remotion still src/index.ts MiniatureV4 sortie.png --props=miniature.json --frame=100
 */
import React from 'react';
import {AbsoluteFill, staticFile} from 'remotion';
import {ACCENTS, Fond, Icone, Logo, MotLogo, Pastille, PhotoCarte, POLICE_TEXTE, POLICE_TITRE, SITE, Titre, type Accent} from './kit4/kit4';

export type DonneesMiniature = {
  photo: string; credit: string; accent?: Accent; motFantome?: string;
  pastille?: string;                 // en haut : la catégorie (« Motion de censure »)
  choc?: string;                     // l'étiquette jaune inclinée (« Vendredi 11 déc. »)
  lignes: string[];                  // le titre (« **mot** » couleur, « [[mot]] » surligné)
  chiffres?: {valeur: string; legende: string; icone: string}[];   // 1 ou 2 chiffres clés sous le titre
};
const src = (x: string) => (/^https?:\/\//.test(x) ? x : staticFile(x));

export const MiniatureV4: React.FC<DonneesMiniature> = ({photo, credit, accent = 'rouge', motFantome, pastille, choc, lignes, chiffres = []}) => (
  <AbsoluteFill style={{fontFamily: POLICE_TEXTE, color: SITE.texte}}>
    <Fond accent={accent} motFantome={motFantome} />
    {/* Marque, au-dessus de la zone visible de la grille */}
    <div style={{position: 'absolute', left: 64, right: 64, top: 96, display: 'flex', alignItems: 'center', gap: 20}}>
      <Logo taille={84} />
      <MotLogo taille={30} />
    </div>
    {/* Photo en carte, grande, à droite */}
    <PhotoCarte src={src(photo)} credit={credit} accent={accent} x={392} y={282} l={600} h={760} rotation={4} debut={-60} />
    {/* Pastille + date-choc à gauche, sur la photo */}
    <div style={{position: 'absolute', left: 64, top: 300}}>
      {pastille && <Pastille accent="rose" debut={-30}>{pastille}</Pastille>}
    </div>
    {choc && (
      <div style={{position: 'absolute', left: 52, top: 560, rotate: '-5deg', background: SITE.jaune, color: SITE.encre, borderRadius: 26,
        padding: '22px 34px 14px', font: `400 104px/0.95 ${POLICE_TITRE}`, textTransform: 'uppercase', letterSpacing: -2,
        boxShadow: '0 24px 60px rgba(0,0,0,.55), 0 0 0 6px rgba(13,15,22,.9)'}}>
        {choc}
      </div>
    )}
    {/* Titre */}
    <div style={{position: 'absolute', left: 64, right: 40, top: 1080}}>
      <div style={{filter: 'drop-shadow(0 12px 40px rgba(0,0,0,.6))'}}><Titre lignes={lignes} accent={accent} debut={-30} /></div>
    </div>
    {/* Chiffres clés */}
    {chiffres.length > 0 && (
      <div style={{position: 'absolute', left: 64, right: 64, top: 1478, display: 'flex', gap: 22}}>
        {chiffres.slice(0, 2).map((c, k) => (
          <div key={k} style={{flex: 1, display: 'flex', alignItems: 'center', gap: 20, padding: '20px 26px', borderRadius: 30,
            background: SITE.carte, border: `2px solid ${SITE.lisere}`, boxShadow: `0 18px 50px rgba(0,0,0,.45), inset 0 0 0 1px ${ACCENTS[accent].lueur}22`}}>
            <div style={{width: 84, height: 84, borderRadius: 24, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: `linear-gradient(135deg, ${ACCENTS[k ? 'or' : accent].a}, ${ACCENTS[k ? 'or' : accent].b})`}}>
              <Icone nom={c.icone} taille={48} trace={false} />
            </div>
            <div>
              {/* Chiffres en DM Sans très gras : en Staatliches, « 18 » se lit « I8 » (10/12/2026). */}
              <div style={{font: `900 64px/0.95 ${POLICE_TEXTE}`, color: ACCENTS[k ? 'or' : accent].mot, letterSpacing: -2, textTransform: 'uppercase'}}>{c.valeur}</div>
              <div style={{font: `700 26px/1.15 ${POLICE_TEXTE}`, color: SITE.doux, marginTop: 6}}>{c.legende}</div>
            </div>
          </div>
        ))}
      </div>
    )}
    {/* Pied, sous la zone de la grille */}
    <div style={{position: 'absolute', left: 0, right: 0, top: 1745, textAlign: 'center', font: `700 30px ${POLICE_TEXTE}`, color: SITE.gris, letterSpacing: 1}}>
      lapolitiquecestsimple.fr
    </div>
  </AbsoluteFill>
);
