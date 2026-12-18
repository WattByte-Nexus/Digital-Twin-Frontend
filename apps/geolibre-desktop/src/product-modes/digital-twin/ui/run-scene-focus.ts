import type { FeatureCollection } from "geojson";
import type { TwinSceneController } from "../scene/types";

interface IgnitionCoordinate {
  latitude: number;
  longitude: number;
}

/** Focus the camera without creating or changing scene objects. */
export function focusSceneOnIgnitions(
  scene: Pick<TwinSceneController, "focusBounds" | "focusLocation">,
  points: readonly IgnitionCoordinate[],
  footprint?: FeatureCollection,
): boolean {
  const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  function extend(longitude: number, latitude: number) {
    if (!Number.isFinite(longitude) || Math.abs(longitude) > 180 || !Number.isFinite(latitude) || Math.abs(latitude) > 90) return;
    bounds.west = Math.min(bounds.west, longitude);
    bounds.south = Math.min(bounds.south, latitude);
    bounds.east = Math.max(bounds.east, longitude);
    bounds.north = Math.max(bounds.north, latitude);
  }
  for (const point of points) extend(point.longitude, point.latitude);
  for (const { geometry } of footprint?.features ?? []) {
    const polygons = geometry?.type === "MultiPolygon" ? geometry.coordinates
      : geometry?.type === "Polygon" ? [geometry.coordinates] : [];
    for (const [outer] of polygons) {
      for (const [longitude, latitude] of outer ?? []) extend(longitude, latitude);
    }
  }
  if (!Number.isFinite(bounds.west)) return false;
  if (bounds.west === bounds.east && bounds.south === bounds.north) {
    scene.focusLocation({ longitude: bounds.west, latitude: bounds.south });
  } else {
    scene.focusBounds(bounds);
  }
  return true;
}
