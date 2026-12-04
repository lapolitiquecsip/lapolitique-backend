import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont as chargerAnton } from "@remotion/google-fonts/Anton";
import { loadFont as chargerSpartan } from "@remotion/google-fonts/LeagueSpartan";
import { FPS, minutage, type DonneesReel, type Passage, type Palette } from "./types";

/**
 * « L'atelier animé » (04/12/2026, choix d'Hippolyte) : la charte des carrousels de son atelier — palettes
 * profondes, Anton pour les titres, League Spartan pour le texte, nom surligné en clair, portrait détouré en
 * noir et blanc, objets de la bibliothèque — mise en mouvement, avec sous-titres mot à mot.
 *   accroche (dite et écrite) → une scène par mesure → fin (site, lien en bio).
 * Zones sûres Instagram : rien d'important sous y = 1620 (barre d'actions) ni contre le bord droit.
 */
const { fontFamily: ANTON } = chargerAnton();
const { fontFamily: SPARTAN } = chargerSpartan("normal", { weights: ["500", "700", "800"], subsets: ["latin", "latin-ext"] });

const fichier = (p: string | null | undefined) => (p ? staticFile(p) : null);
const entree = (frame: number, debut: number, fps: number, delai = 0, raideur = 120) =>
  spring({ frame: frame - debut - delai, fps, config: { damping: 18, stiffness: raideur, mass: 0.8 } });
const tailleTitre = (t: string) => (t.length <= 20 ? 112 : t.length <= 32 ? 96 : t.length <= 46 ? 82 : t.length <= 62 ? 70 : 60);

/* ─────────────────────────── Décor ─────────────────────────── */

const Fond: React.FC<{ p: Palette }> = ({ p }) => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: `linear-gradient(180deg, ${p.hi} 0%, ${p.lo} 100%)` }}>
      {/* lueur qui dérive lentement */}
      <AbsoluteFill style={{ background: `radial-gradient(circle at ${50 + 18 * Math.sin(f / 90)}% ${30 + 10 * Math.cos(f / 120)}%, ${p.accent}22 0%, transparent 55%)` }} />
      {/* grain de papier, comme l'atelier */}
      <AbsoluteFill style={{ opacity: 0.09, mixBlendMode: "overlay" }}>
        <svg width="1080" height="1920">
          <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={Math.floor(f / 3) % 7} /></filter>
          <rect width="1080" height="1920" filter="url(#grain)" />
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const EnTete: React.FC<{ d: DonneesReel; total: number }> = ({ d, total }) => {
  const f = useCurrentFrame();
  const p = d.palette;
  return (
    <div style={{ position: "absolute", left: 70, right: 70, top: 78 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        {d.logo && <Img src={fichier(d.logo)!} style={{ height: 58 }} />}
        <div style={{ fontFamily: SPARTAN, fontWeight: 800, fontSize: 27, letterSpacing: 3, color: p.ink, opacity: 0.85, textTransform: "uppercase" }}>
          Son programme · {d.theme}
        </div>
      </div>
      <div style={{ marginTop: 22, height: 7, borderRadius: 7, background: `${p.ink}26`, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.min(100, (f / (total * FPS)) * 100)}%`, background: p.accent, borderRadius: 7 }} />
      </div>
    </div>
  );
};

/** Le nom du candidat sur un surligneur clair (la marque des carrousels). */
const NomSurligne: React.FC<{ d: DonneesReel; debut: number; taille: number }> = ({ d, debut, taille }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = entree(f, debut, fps, 4);
  return (
    <div style={{ position: "relative", display: "inline-block", padding: `${taille * 0.04}px ${taille * 0.14}px 0` }}>
      <div style={{ position: "absolute", inset: `${taille * 0.08}px 0 ${taille * 0.02}px`, background: d.palette.accent, transform: `scaleX(${s})`, transformOrigin: "left", borderRadius: 6 }} />
      <span style={{ position: "relative", fontFamily: ANTON, fontSize: taille, lineHeight: 1.02, color: d.palette.onAccent, textTransform: "uppercase" }}>
        {d.candidat.prenom} {d.candidat.nom}
      </span>
    </div>
  );
};

/** Le portrait détouré, en noir et blanc, qui monte du bas. */
const Portrait: React.FC<{ src: string | null; debut: number; hauteur: number; style: React.CSSProperties }> = ({ src, debut, hauteur, style }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!src) return null;
  const s = entree(f, debut, fps, 2, 90);
  return (
    <Img src={fichier(src)!} style={{
      position: "absolute", height: hauteur, filter: "grayscale(1) contrast(1.08)", opacity: s,
      transform: `translateY(${(1 - s) * 140 + Math.sin(f / 50) * 4}px)`, ...style,
    }} />
  );
};

/** Sous-titres mot à mot : la phrase en cours par groupes de 5 mots au plus, le mot dit surligné. */
const SousTitres: React.FC<{ passage: Passage; debut: number; p: Palette; y: number }> = ({ passage, debut, p, y }) => {
  const f = useCurrentFrame();
  const t = f / FPS - debut;
  if (t < -0.05 || t > passage.duree + 0.25 || !passage.mots.length) return null;
  const groupes: { mots: typeof passage.mots }[] = [];
  for (const m of passage.mots) {
    const g = groupes[groupes.length - 1];
    const precedent = g?.mots[g.mots.length - 1];
    if (!g || g.mots.length >= 5 || (precedent && m.debut - precedent.fin > 0.45) || /[.!?;:]$/.test(precedent?.mot ?? "")) groupes.push({ mots: [m] });
    else g.mots.push(m);
  }
  const courant = [...groupes].reverse().find(g => g.mots[0].debut <= t + 0.05) ?? groupes[0];
  return (
    <div style={{ position: "absolute", left: 60, right: 140, top: y, display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "6px 14px" }}>
      {courant.mots.map((m, i) => {
        // Un seul mot surligné : le dernier commencé (tant qu'on n'est pas dans un long silence).
        const k = courant.mots.reduce((acc, x, j) => (x.debut - 0.03 <= t ? j : acc), -1);
        const dit = i === k && t < m.fin + 0.35;
        return (
          <span key={i} style={{
            fontFamily: SPARTAN, fontWeight: 800, fontSize: 58, lineHeight: 1.15, padding: "2px 12px", borderRadius: 10,
            color: dit ? p.onAccent : p.ink, background: dit ? p.accent : `${p.lo}99`,
            transform: `scale(${dit ? 1.06 : 1})`, textShadow: dit ? "none" : "0 3px 14px rgba(0,0,0,0.35)",
          }}>{m.mot}</span>
        );
      })}
    </div>
  );
};

/** Apparition et disparition douces d'une scène. */
const Scene: React.FC<{ duree: number; children: React.ReactNode }> = ({ duree, children }) => {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, 7, duree - 6, duree], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return <AbsoluteFill style={{ opacity: o, transform: `translateY(${interpolate(f, [0, 10], [24, 0], { extrapolateRight: "clamp" })}px)` }}>{children}</AbsoluteFill>;
};

/* ─────────────────────────── Scènes ─────────────────────────── */

const Accroche: React.FC<{ d: DonneesReel }> = ({ d }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = d.palette;
  const s = entree(f, 0, fps, 10);
  return (
    <AbsoluteFill>
      <Portrait src={d.candidat.portrait} debut={0} hauteur={900} style={{ left: "50%", marginLeft: -380, width: 760, objectFit: "contain", objectPosition: "bottom", bottom: 0 }} />
      <div style={{ position: "absolute", left: 70, right: 70, top: 250 }}>
        <div style={{ fontFamily: SPARTAN, fontWeight: 800, fontSize: 40, letterSpacing: 8, color: p.ink, opacity: s, textTransform: "uppercase" }}>Ce que propose</div>
        <div style={{ marginTop: 14 }}><NomSurligne d={d} debut={4} taille={d.candidat.prenom.length + d.candidat.nom.length > 18 ? 104 : 128} /></div>
        <div style={{ marginTop: 22, fontFamily: ANTON, fontSize: d.theme.length > 18 ? 92 : 124, lineHeight: 0.98, color: p.accent, textTransform: "uppercase", opacity: entree(f, 0, fps, 16), transform: `translateX(${(1 - entree(f, 0, fps, 16)) * -60}px)` }}>
          sur {d.theme}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const Mesure: React.FC<{ d: DonneesReel; i: number }> = ({ d, i }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = d.palette;
  const m = d.mesures[i];
  const n = d.mesures.length;
  const s = entree(f, 0, fps);
  const so = entree(f, 0, fps, 8, 70);
  const mots = m.titre.split(/\s+/);
  const taille = tailleTitre(m.titre);
  return (
    <AbsoluteFill>
      <Portrait src={d.candidat.portrait} debut={0} hauteur={640} style={{ left: -10, bottom: 0, width: 560, objectFit: "contain", objectPosition: "bottom left", opacity: 0.95 }} />
      <div style={{ position: "absolute", left: 70, top: 230, display: "flex", alignItems: "baseline", gap: 12, opacity: s }}>
        <span style={{ fontFamily: ANTON, fontSize: 230, lineHeight: 0.9, color: p.accent, transform: `translateY(${(1 - s) * 40}px)` }}>{String(i + 1).padStart(2, "0")}</span>
        <span style={{ fontFamily: SPARTAN, fontWeight: 700, fontSize: 52, color: p.ink, opacity: 0.55 }}>/{String(n).padStart(2, "0")}</span>
      </div>
      <div style={{ position: "absolute", left: 70, top: 500 }}>
        <NomSurligne d={d} debut={0} taille={40} />
      </div>
      <div style={{ position: "absolute", left: 70, right: 80, top: 590, display: "flex", flexWrap: "wrap", gap: `0 ${taille * 0.26}px` }}>
        {mots.map((w, k) => {
          const e = entree(f, 0, fps, 6 + k * 2.2, 160);
          return (
            <span key={k} style={{ overflow: "hidden", display: "inline-block" }}>
              <span style={{ display: "inline-block", fontFamily: ANTON, fontSize: taille, lineHeight: 1.04, color: p.ink, textTransform: "uppercase", transform: `translateY(${(1 - e) * 105}%)` }}>{w}</span>
            </span>
          );
        })}
      </div>
      {m.objet && (
        <Img src={fichier(m.objet)!} style={{
          position: "absolute", right: 150, top: 1170, width: 400, height: 400, objectFit: "contain",
          filter: `grayscale(1) contrast(1.05) drop-shadow(0 26px 30px ${p.lo})`,
          opacity: so, transform: `translateY(${(1 - so) * 120 + Math.sin(f / 22) * 8}px) rotate(${(1 - so) * -9 + Math.sin(f / 37) * 1.5}deg) scale(${0.86 + 0.14 * so})`,
        }} />
      )}
    </AbsoluteFill>
  );
};

const Fin: React.FC<{ d: DonneesReel }> = ({ d }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = d.palette;
  const a = entree(f, 0, fps), b = entree(f, 0, fps, 8), c = entree(f, 0, fps, 16);
  return (
    <AbsoluteFill>
      <Portrait src={d.candidat.portrait} debut={0} hauteur={760} style={{ right: -20, bottom: 0, width: 640, objectFit: "contain", objectPosition: "bottom right", opacity: 0.92 }} />
      <div style={{ position: "absolute", left: 70, right: 70, top: 300 }}>
        <div style={{ fontFamily: ANTON, fontSize: 120, lineHeight: 0.98, color: p.ink, textTransform: "uppercase", opacity: a, transform: `translateY(${(1 - a) * 40}px)` }}>Tout son programme,</div>
        <div style={{ marginTop: 8, display: "inline-block", background: p.accent, padding: "4px 18px 0", borderRadius: 8, transform: `scaleX(${b})`, transformOrigin: "left" }}>
          <span style={{ fontFamily: ANTON, fontSize: 104, lineHeight: 1.02, color: p.onAccent, textTransform: "uppercase" }}>mesure par mesure</span>
        </div>
        <div style={{ marginTop: 70, opacity: c, transform: `translateY(${(1 - c) * 30}px)` }}>
          <div style={{ fontFamily: SPARTAN, fontWeight: 800, fontSize: 56, color: p.ink }}>lapolitiquecestsimple.fr</div>
          <div style={{ marginTop: 14, fontFamily: SPARTAN, fontWeight: 700, fontSize: 36, letterSpacing: 4, color: p.accent, textTransform: "uppercase" }}>Lien en bio ↗</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

/* ─────────────────────────── Le reel ─────────────────────────── */

export const ReelAtelier: React.FC<DonneesReel> = (d) => {
  const { plages, total } = minutage(d);
  const passages = [d.accroche, ...d.mesures, d.fin];
  const img = (s: number) => Math.round(s * FPS);
  // Une scène dure de son passage jusqu'au début du suivant (la dernière jusqu'à la fin du reel).
  const scenes = plages.map((pl, k) => ({ de: img(k === 0 ? 0 : pl.debut - 0.1), a: img(k + 1 < plages.length ? plages[k + 1].debut + 0.1 : total) }));
  const fin = img(total);
  return (
    <AbsoluteFill style={{ backgroundColor: d.palette.lo }}>
      <Fond p={d.palette} />
      {/* Musique : plus forte seule, discrète sous la voix, fondu de sortie. */}
      <Audio src={staticFile(d.musique)} loop volume={(f) => {
        const t = f / FPS;
        const sousVoix = t > plages[0].debut - 0.2 && t < plages[plages.length - 1].fin + 0.2;
        return (sousVoix ? 0.12 : 0.3) * interpolate(f, [0, 10, fin - 40, fin], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
      }} />
      {passages.map((p, k) => (
        <Sequence key={`a${k}`} from={img(plages[k].debut)} durationInFrames={img(p.duree) + 6}>
          <Audio src={staticFile(p.audio)} />
        </Sequence>
      ))}
      {scenes.map((s, k) => (
        <Sequence key={`s${k}`} from={s.de} durationInFrames={Math.max(1, s.a - s.de)}>
          <Scene duree={s.a - s.de}>
            {k === 0 ? <Accroche d={d} /> : k === scenes.length - 1 ? <Fin d={d} /> : <Mesure d={d} i={k - 1} />}
          </Scene>
        </Sequence>
      ))}
      <EnTete d={d} total={total} />
      {passages.map((p, k) => (
        <SousTitres key={`t${k}`} passage={p} debut={plages[k].debut} p={d.palette} y={k === 0 ? 800 : 1010} />
      ))}
    </AbsoluteFill>
  );
};
