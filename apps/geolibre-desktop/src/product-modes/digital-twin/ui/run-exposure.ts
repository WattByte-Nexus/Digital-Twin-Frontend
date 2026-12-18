import booleanIntersects from "@turf/boolean-intersects";
import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from "geojson";

export function exposedAssets(
  result: FeatureCollection,
  assets: FeatureCollection,
): Array<Feature<Geometry, GeoJsonProperties>> {
  const footprints = result.features.filter(
    (feature): feature is Feature<Geometry, GeoJsonProperties> => feature.geometry !== null,
  );
  if (footprints.length === 0) return [];
  return assets.features.filter(
    (asset): asset is Feature<Geometry, GeoJsonProperties> =>
      asset.geometry !== null &&
      footprints.some((footprint) => booleanIntersects(footprint, asset)),
  );
}

/** Compare the last published footprint at or before the selected elapsed
 * time. Never project a shorter run beyond its last recorded sample. */
export function sampleAtElapsedTime<T extends { tick: number }>(samples: T[], hours: number, interval: number) {
  if (!(interval > 0) || !samples.length) return undefined;
  const tick = hours / interval;
  if (tick > samples[samples.length - 1].tick + 1e-8) return undefined;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i].tick <= tick + 1e-8) return samples[i];
  }
  return undefined;
}
