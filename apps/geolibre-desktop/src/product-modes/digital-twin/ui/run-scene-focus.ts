import type { TwinSceneController } from "../scene/types";

interface IgnitionCoordinate {
  latitude: number;
  longitude: number;
}

/** Focus the camera without creating or changing scene objects. */
export function focusSceneOnIgnitions(
  scene: Pick<TwinSceneController, "focusBounds" | "focusLocation">,
  points: readonly IgnitionCoordinate[],
): boolean {
  const first = points[0];
  if (!first) return false;
  const bounds = points.reduce((extent, point) => ({
    west: Math.min(extent.west, point.longitude),
    south: Math.min(extent.south, point.latitude),
    east: Math.max(extent.east, point.longitude),
    north: Math.max(extent.north, point.latitude),
  }), { west: first.longitude, south: first.latitude, east: first.longitude, north: first.latitude });
  if (bounds.west === bounds.east && bounds.south === bounds.north) {
    scene.focusLocation({ longitude: bounds.west, latitude: bounds.south });
  } else {
    scene.focusBounds(bounds);
  }
  return true;
}
