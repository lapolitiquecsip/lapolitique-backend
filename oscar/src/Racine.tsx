import { Composition } from "remotion";
import { ReelAtelier } from "./ReelAtelier";
import { FPS, minutage, type DonneesReel } from "./types";
import exemple from "./exemple.json";
import { ReelV4, dureeV4, type DonneesV4 } from "./ReelV4";
import exempleV4 from "./exemple-v4.json";
import { MiniatureV4 } from "./MiniatureV4";
import { ReelV5, dureeV5, type DonneesV5 } from "./ReelV5";
import exempleV5 from "./exemple-v5.json";

export const Racine: React.FC = () => (
  <>
  {/* DA V5 « Affiche » (13/12/2026) : la DA obligatoire des reels, même gabarit que les carrousels (plans.json, oscar.ts --v5). */}
  <Composition
    id="ReelV5"
    component={ReelV5 as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={30 * FPS}
    defaultProps={exempleV5 as unknown as Record<string, unknown>}
    calculateMetadata={({ props }) => ({ durationInFrames: dureeV5(props as unknown as DonneesV5) })}
  />
  {/* Kit v4 (09/12/2026) : la DA obligatoire des reels ; plans décrits en JSON (oscar.ts --v4). */}
  <Composition
    id="ReelV4"
    component={ReelV4 as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={30 * FPS}
    defaultProps={exempleV4 as unknown as Record<string, unknown>}
    calculateMetadata={({ props }) => ({ durationInFrames: dureeV4(props as unknown as DonneesV4) })}
  />
  {/* Miniature d'un reel v4 (09/12/2026) : image fixe, rendre l'image 100. */}
  <Composition
    id="MiniatureV4"
    component={MiniatureV4 as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={120}
    defaultProps={{ photo: "", credit: "", lignes: ["Titre"] } as Record<string, unknown>}
  />
  <Composition
    id="ReelAtelier"
    component={ReelAtelier as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={60 * FPS}
    defaultProps={exemple as unknown as Record<string, unknown>}
    calculateMetadata={({ props }) => ({ durationInFrames: Math.ceil(minutage(props as unknown as DonneesReel).total * FPS) })}
  />
  </>
);
