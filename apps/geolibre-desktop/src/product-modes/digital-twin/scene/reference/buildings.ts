import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";
import earcut from "earcut";
import { intersection } from "martinez-polygon-clipping";
import type { TwinLocalFrame } from "../camera";
import type { ImageryTile } from "../imagery/types";
import type { TerrainSurface } from "../terrain/terrain";
import { referenceFeatureVisible, type ReferenceStyle } from "./paint";
import { SURVEY_RENDERING_GROUP } from "../rendering-groups";
import type { TwinVisualizationMode } from "../types";
import type { ReferenceFeature } from "./vector-data";

const extent = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]];
const upperWall = [0.73, 0.71, 0.68, 1];
const footing = [0.48, 0.47, 0.45, 1];

function coordinate(tile: ImageryTile, x: number, y: number) {
  const count = 2 ** tile.z;
  return {
    longitude: ((tile.x + x) / count * 360 % 360 + 360) % 360 - 180,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * (tile.y + y) / count))) * 180 / Math.PI,
  };
}

/** MVT polygons are closed. Clip only buffered edges and overzoom straddlers,
 * so neighboring tiles share one roof without drawing overlapping fragments.
 */
function parts(paths: ReferenceFeature["paths"]) {
  const rings = paths.map(path => path.map(p => [p.x, p.y]));
  if (paths[0].every(p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return [rings];
  return (intersection(rings, extent) ?? []) as number[][][][];
}

/** One lit mesh per visible tile. The map footprint remains available in Plan
 * and wherever Streets lacks usable heights or marks a whole-building outline.
 */
export function createBuildingGeometry(features: ReferenceFeature[], tile: ImageryTile, frame: TwinLocalFrame,
  settings: ReferenceStyle["settings"], terrain?: Pick<TerrainSurface, "sample">) {
  const positions: number[] = [], indices: number[] = [], normals: number[] = [], colors: number[] = [];
  for (const feature of features) {
    if (feature.layer !== "building" || feature.type !== 3 || !referenceFeatureVisible(feature, settings, tile.z)) continue;
    const { height, min_height: base = 0, extrude } = feature.properties;
    if ((extrude !== "true" && extrude !== true) || typeof height !== "number" || typeof base !== "number"
      || !Number.isFinite(height) || !Number.isFinite(base) || base < 0 || height <= base || !feature.paths[0]?.length) continue;
    // The same original footprint supplies the datum for every overzoomed piece.
    const center = feature.paths[0].slice(0, -1);
    if (center.length < 3) continue;
    const anchor = coordinate(tile, center.reduce((sum, p) => sum + p.x, 0) / center.length,
      center.reduce((sum, p) => sum + p.y, 0) / center.length);
    const origin = frame.origin.elevation ?? 0;
    const ground = terrain?.sample(anchor.longitude, anchor.latitude);
    const roof = (ground ?? origin) - origin + height;
    // Use a geographic seed so pieces of one slate roof retain the same
    // quiet tonal variation across overzoomed tiles and camera rebases.
    const seed = Math.round(anchor.longitude * 100_000) * 31 + Math.round(anchor.latitude * 100_000);
    const slate = 0.46 + (Math.abs(seed) % 9 - 4) * 0.011;
    const lowerWall = base > 0 ? upperWall : footing;
    for (const part of parts(feature.paths)) {
      const positionStart = positions.length, indexStart = indices.length;
      const outline: number[] = [], holes: number[] = [];
      for (const ring of part) {
        if (ring.length < 4) continue;
        if (outline.length) holes.push(outline.length / 2);
        const corners = ring.slice(0, -1).map(([x, y]) => {
          const location = coordinate(tile, x, y);
          // A partially loaded DEM must not join absolute elevations to the
          // flat frame origin across the same wall.
          const elevation = ground === undefined ? origin + base : base > 0 ? ground + base
            : terrain?.sample(location.longitude, location.latitude) ?? ground;
          const point = frame.toWorld({ ...location, elevation });
          outline.push(point.x, point.z);
          return point;
        });
        for (let i = 0; i < corners.length; i++) {
          const [x, y] = ring[i], [nextX, nextY] = ring[i + 1];
          // A cut across a building is not a wall.
          if ((x === nextX && (x === 0 || x === 1)) || (y === nextY && (y === 0 || y === 1))) continue;
          const a = corners[i], b = corners[(i + 1) % corners.length];
          const start = positions.length / 3;
          positions.push(a.x, a.y, a.z, a.x, roof, a.z, b.x, roof, b.z, b.x, b.y, b.z);
          colors.push(...lowerWall, ...upperWall, ...upperWall, ...lowerWall);
          indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
        }
      }
      if (outline.length < 6) continue;
      const offset = positions.length / 3;
      const triangles = earcut(outline, holes);
      if (!triangles.length) {
        positions.length = positionStart;
        colors.length = positionStart / 3 * 4;
        indices.length = indexStart;
        continue;
      }
      for (let i = 0; i < outline.length; i += 2) {
        positions.push(outline[i], roof, outline[i + 1]);
        colors.push(slate - 0.035, slate, slate + 0.025, 1);
      }
      for (const index of triangles) indices.push(offset + index);
    }
  }
  if (!indices.length) return;
  VertexData.ComputeNormals(positions, indices, normals);
  const geometry = new VertexData();
  geometry.positions = positions;
  geometry.colors = colors;
  geometry.normals = normals;
  geometry.indices = indices;
  return geometry;
}

export function createBuildingTile(scene: Scene, tile: ImageryTile, features: ReferenceFeature[], material: StandardMaterial,
  terrain?: TerrainSurface) {
  const buildings = features.filter(feature => feature.layer === "building");
  let mesh: Mesh | undefined;
  let lastFrame: TwinLocalFrame | undefined, lastRevision: string | undefined;
  function dispose() {
    mesh?.dispose();
    mesh = undefined;
    lastFrame = undefined;
  }
  return {
    update(visible: boolean, frame: TwinLocalFrame, settings: ReferenceStyle["settings"], mode: TwinVisualizationMode = "realistic") {
      if (!visible || !settings.buildings || !buildings.length || tile.z < 15) { dispose(); return; }
      // In Realistic, a roof must occlude a tree behind it. Keep the survey
      // legible above contextual buildings in the two analytical modes.
      const group = mode === "realistic" ? SURVEY_RENDERING_GROUP : 0;
      if (mesh) mesh.renderingGroupId = group;
      const revision = terrain?.revisionFor(tile);
      if (frame === lastFrame && revision === lastRevision) return;
      const geometry = createBuildingGeometry(buildings, tile, frame, settings, terrain);
      if (geometry) {
        mesh ??= new Mesh(`reference-buildings-${tile.key}`, scene);
        mesh.renderingGroupId = group;
        mesh.material = material;
        mesh.isPickable = false;
        geometry.applyToMesh(mesh);
      } else dispose();
      lastFrame = frame;
      lastRevision = revision;
    },
    dispose,
  };
}
