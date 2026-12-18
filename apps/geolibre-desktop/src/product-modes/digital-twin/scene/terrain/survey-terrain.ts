import { surveyGroundHeight, type SurveyGround } from "./survey-ground";
import type { TerrainSurface } from "./terrain";

/** Drape reference imagery in the scan's local vertical frame wherever the capture has ground samples. */
export function createSurveyTerrain(grid: SurveyGround, regional: TerrainSurface | null, flatElevation: () => number | undefined): TerrainSurface {
  return {
    meshRefinement: grid,
    sample(longitude, latitude) {
      const background = regional?.sample(longitude, latitude) ?? flatElevation();
      return surveyGroundHeight(grid, longitude, latitude, background) ?? background;
    },
    get revision() { return regional?.revision ?? 0; },
    revisionFor: tile => regional?.revisionFor(tile) ?? "",
    get elevationRange() {
      const range = regional?.elevationRange;
      return range ? [Math.min(grid.elevationRange[0], range[0]), Math.max(grid.elevationRange[1], range[1])] as const : grid.elevationRange;
    },
  };
}
