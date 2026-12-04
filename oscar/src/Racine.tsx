import { Composition } from "remotion";
import { ReelAtelier } from "./ReelAtelier";
import { FPS, minutage, type DonneesReel } from "./types";
import exemple from "./exemple.json";

export const Racine: React.FC = () => (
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
);
