import { pointToTileFraction, tileToBBOX } from "@mapbox/tilebelt";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TwinLocalFrame } from "../camera";
import type { TerrainSurface } from "../terrain/terrain";
import type { ImagerySource, ImageryTile } from "./types";

export const MERCATOR_LATITUDE_LIMIT = 85.0511287798066;
const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6_378_137;
const MAX_TILES = 64;
const clampLatitude = (latitude: number) => Math.max(-MERCATOR_LATITUDE_LIMIT, Math.min(MERCATOR_LATITUDE_LIMIT, latitude));
const wrapLongitude = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

/** Clip a finite ground patch against the real camera frustum. The horizon is
 * deliberately bounded: this regional flat map is not a globe projection.
 */
function groundFootprint(camera: ArcRotateCamera, planes: Plane[]): Vector3[] {
  const extent = Math.min(camera.radius * 8, EARTH_CIRCUMFERENCE / 5);
  const { x, y, z } = camera.target;
  let polygon = [new Vector3(x - extent, y, z - extent), new Vector3(x + extent, y, z - extent),
    new Vector3(x + extent, y, z + extent), new Vector3(x - extent, y, z + extent)];
  for (const plane of planes) {
    const clipped: Vector3[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const start = polygon[i];
      const end = polygon[(i + 1) % polygon.length];
      const startDistance = plane.dotCoordinate(start);
      const endDistance = plane.dotCoordinate(end);
      if (startDistance >= 0) clipped.push(start);
      if ((startDistance >= 0) !== (endDistance >= 0)) {
        clipped.push(Vector3.Lerp(start, end, startDistance / (startDistance - endDistance)));
      }
    }
    polygon = clipped;
  }
  return polygon;
}

export function selectImageryTiles(camera: ArcRotateCamera, frame: TwinLocalFrame, source: Pick<ImagerySource, "tileSize" | "minZoom" | "maxZoom">, elevationRange?: readonly [number, number]): ImageryTile[] {
  if (![camera.radius, camera.target.x, camera.target.z, source.tileSize, source.minZoom, source.maxZoom].every(Number.isFinite)
    || camera.radius <= 0 || source.tileSize <= 0 || source.minZoom < 0 || source.maxZoom > 24
    || !Number.isInteger(source.minZoom) || !Number.isInteger(source.maxZoom) || source.minZoom > source.maxZoom) return [];
  const center = frame.toCoordinate(camera.target);
  if (Math.abs(center.latitude) > MERCATOR_LATITUDE_LIMIT) return [];
  // Project the entire elevation interval into the selection plane. Culling at
  // target height alone discards visible slopes and exposes the outer skirts.
  // Use the same conservative planes for the footprint AND child refinement.
  const planes = Frustum.GetPlanes(camera.getViewMatrix().multiply(camera.getProjectionMatrix()));
  const originHeight = frame.origin.elevation ?? 0;
  const low = Math.min(camera.target.y, elevationRange ? elevationRange[0] - originHeight : camera.target.y);
  const high = Math.max(camera.target.y, elevationRange ? elevationRange[1] - originHeight : camera.target.y);
  const margin = camera.radius * 0.25;
  for (const plane of planes) {
    plane.d += Math.max(plane.normal.y * (low - camera.target.y), plane.normal.y * (high - camera.target.y))
      + margin * Math.hypot(plane.normal.x, plane.normal.z);
  }
  const footprint = groundFootprint(camera, planes);
  if (!footprint.length) return [];

  let west = center.longitude;
  let east = center.longitude;
  let south = center.latitude;
  let north = center.latitude;
  // Inverse projection is curved; corners alone miss the edges' geographic extrema.
  for (let edge = 0; edge < footprint.length; edge++) {
    for (let step = 0; step <= 16; step++) {
      const location = frame.toCoordinate(Vector3.Lerp(footprint[edge], footprint[(edge + 1) % footprint.length], step / 16));
      const longitude = center.longitude + wrapLongitude(location.longitude - center.longitude);
      west = Math.min(west, longitude); east = Math.max(east, longitude);
      south = Math.min(south, location.latitude); north = Math.max(north, location.latitude);
    }
  }
  const engine = camera.getEngine();
  const width = Math.max(1, engine.getRenderWidth() * camera.viewport.width);
  const height = Math.max(1, engine.getRenderHeight() * camera.viewport.height);
  const resolution = camera.mode === Camera.ORTHOGRAPHIC_CAMERA
    ? Math.max(1e-6, ((camera.orthoRight ?? 1) - (camera.orthoLeft ?? -1)) / width)
    : 2 * camera.radius * Math.tan(camera.fov / 2) / (camera.fovMode === Camera.FOVMODE_HORIZONTAL_FIXED ? width : height);
  let zoom = Math.max(source.minZoom, Math.min(source.maxZoom,
    Math.ceil(Math.log2(EARTH_CIRCUMFERENCE * Math.cos(center.latitude * Math.PI / 180) / (source.tileSize * resolution)))));

  function range(z: number) {
    const count = 2 ** z;
    const centerX = pointToTileFraction(center.longitude, center.latitude, z)[0];
    return {
      minX: Math.floor(centerX + (west - center.longitude) / 360 * count),
      maxX: Math.floor(centerX + (east - center.longitude) / 360 * count),
      minY: Math.max(0, Math.min(count - 1, Math.floor(pointToTileFraction(0, clampLatitude(north), z)[1]))),
      maxY: Math.max(0, Math.min(count - 1, Math.floor(pointToTileFraction(0, clampLatitude(south), z)[1]))),
    };
  }
  let bounds = range(zoom);
  while ((bounds.maxX - bounds.minX + 1) * (bounds.maxY - bounds.minY + 1) > (camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? MAX_TILES : 16) && zoom > source.minZoom) {
    bounds = range(--zoom);
  }
  const count = 2 ** zoom;
  const [centerX, centerY] = pointToTileFraction(center.longitude, center.latitude, zoom);
  // A source can impose a minimum zoom too fine to cover this view. Still keep
  // work bounded and prioritize its visible center rather than enumerating it all.
  const searchRadius = MAX_TILES / 2;
  bounds.minX = Math.max(bounds.minX, Math.floor(centerX) - searchRadius);
  bounds.maxX = Math.min(bounds.maxX, Math.floor(centerX) + searchRadius);
  bounds.minY = Math.max(bounds.minY, Math.floor(centerY) - searchRadius);
  bounds.maxY = Math.min(bounds.maxY, Math.floor(centerY) + searchRadius);
  const candidates: (ImageryTile & { distance: number })[] = [];
  const seen = new Set<string>();
  for (let x = bounds.minX; x <= bounds.maxX; x++) for (let y = bounds.minY; y <= bounds.maxY; y++) {
    const wrappedX = ((x % count) + count) % count;
    const key = `${zoom}/${wrappedX}/${y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ x: wrappedX, y, z: zoom, key, distance: Math.hypot(x + 0.5 - centerX, y + 0.5 - centerY) });
  }
  const selected = candidates.sort((a, b) => a.distance - b.distance || a.key.localeCompare(b.key)).slice(0, MAX_TILES)
    .map(({ x, y, z, key }) => ({ x, y, z, key }));
  if (camera.mode === Camera.ORTHOGRAPHIC_CAMERA) return selected;
  function tilePoints(tile: ImageryTile) {
    const [w, s, e, n] = tileToBBOX([tile.x, tile.y, tile.z]);
    return [[w, s], [e, s], [e, n], [w, n]].map(([longitude, latitude]) => {
      const point = frame.toWorld({ longitude, latitude });
      point.y = camera.target.y;
      return point;
    });
  }
  function detailScore(tile: ImageryTile) {
    const points = tilePoints(tile);
    const middle = points.reduce((sum, point) => sum.add(point), Vector3.Zero()).scale(0.25);
    const distance = Math.max(camera.radius * 0.1, Vector3.Distance(camera.position, middle));
    const size = Math.max(Vector3.Distance(points[0], points[1]), Vector3.Distance(points[1], points[2]));
    return size * height / (2 * Math.tan(camera.fov / 2) * distance * source.tileSize);
  }
  // Refine nearby ground independently of the distant horizon. A single zoom
  // for the whole footprint spent the tile budget on the horizon and blurred
  // the foreground whenever the camera tilted.
  while (selected.length <= MAX_TILES - 3) {
    const ranked = selected.filter(tile => tile.z < source.maxZoom)
      .map(tile => ({ tile, score: detailScore(tile) })).sort((a, b) => b.score - a.score);
    const best = ranked[0];
    if (!best || best.score <= 1.25) break;
    const children: ImageryTile[] = [];
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const tile = { x: best.tile.x * 2 + dx, y: best.tile.y * 2 + dy, z: best.tile.z + 1, key: "" };
      tile.key = `${tile.z}/${tile.x}/${tile.y}`;
      const points = tilePoints(tile);
      if (!planes.some(plane => points.every(point => plane.dotCoordinate(point) < 0))) children.push(tile);
    }
    selected.splice(selected.indexOf(best.tile), 1, ...children);
  }
  return selected.sort((a, b) => {
    const centerDistance = (tile: ImageryTile) => {
      const [x, y] = pointToTileFraction(center.longitude, center.latitude, tile.z);
      return Math.hypot(tile.x + 0.5 - x, tile.y + 0.5 - y) / 2 ** tile.z;
    };
    return centerDistance(a) - centerDistance(b);
  });
}

const MAX_REFINED_SURFACE_VERTICES = 32_768;

/** Add survey nodes and their midpoints where a tile crosses the patch. The
 * regular Mercator coordinates remain present for terrain joins and UVs.
 */
function tileMeshSamples(
  tile: ImageryTile,
  [west, south, east, north]: readonly [number, number, number, number],
  subdivisions: number,
  refinement: TerrainSurface["meshRefinement"],
) {
  const regular = Array.from({ length: subdivisions + 1 }, (_, i) => i / subdivisions);
  if (!refinement || tile.z < 14) return { columns: regular, rows: regular };
  const [surveyWest, surveySouth, surveyEast, surveyNorth] = refinement.coverageBounds;
  const left = Math.max(west, surveyWest), right = Math.min(east, surveyEast);
  const bottom = Math.max(south, surveySouth), top = Math.min(north, surveyNorth);
  if (left > right || bottom > top) return { columns: regular, rows: regular };
  let longitudeStep = refinement.longitudeStep / 2;
  let latitudeStep = refinement.latitudeStep / 2;
  if (!(longitudeStep > 0 && latitudeStep > 0)) return { columns: regular, rows: regular };
  while ((regular.length + Math.ceil((right - left) / longitudeStep) + 1)
    * (regular.length + Math.ceil((top - bottom) / latitudeStep) + 1) > MAX_REFINED_SURFACE_VERTICES) {
    longitudeStep *= 2;
    latitudeStep *= 2;
  }
  function addAligned(minimum: number, maximum: number, origin: number, step: number, project: (coordinate: number) => number) {
    const result = regular.slice();
    const first = Math.ceil((minimum - origin) / step);
    const last = Math.floor((maximum - origin) / step);
    for (let index = first; index <= last; index++) {
      const fraction = project(origin + index * step);
      if (fraction > 1e-10 && fraction < 1 - 1e-10) result.push(fraction);
    }
    result.sort((a, b) => a - b);
    return result.filter((fraction, i) => i === 0 || fraction - result[i - 1] > 1e-10);
  }
  return {
    columns: addAligned(left, right, refinement.bounds[0], longitudeStep, longitude => (longitude - west) / (east - west)),
    rows: addAligned(bottom, top, refinement.bounds[1], latitudeStep, latitude => pointToTileFraction(0, latitude, tile.z)[1] - tile.y),
  };
}

/** Raster UVs use Mercator coordinates. North is v=1, matching Babylon
 * textures with invertY=true and its ground-mesh winding.
 */
export function createImageryTileVertexData(
  tile: ImageryTile,
  frame: TwinLocalFrame,
  elevation?: (longitude: number, latitude: number) => number | undefined,
  skirts = true,
  refinement?: TerrainSurface["meshRefinement"],
): VertexData {
  const { x, y, z } = tile;
  const count = 2 ** z;
  if (![x, y, z].every(Number.isInteger) || z < 0 || z > 24 || x < 0 || y < 0 || x >= count || y >= count) {
    throw new Error("Imagery requires a valid XYZ tile.");
  }
  const [west, south, east, north] = tileToBBOX([x, y, z]);
  // More subdivision at continental scales keeps the regional projection curved.
  // Same zoom neighbors have identical edge samples, including the date line.
  const subdivisions = Math.max(elevation ? 32 : 4, Math.min(64, 2 ** Math.max(0, 7 - z)));
  const { columns, rows } = tileMeshSamples(tile, [west, south, east, north], subdivisions, elevation ? refinement : undefined);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const spherePositions: Vector3[] = [];
  for (const v of rows) {
    const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + v) / count))) * 180 / Math.PI;
    for (const u of columns) {
      const longitude = west + (east - west) * u;
      const height = elevation?.(longitude, latitude) ?? frame.origin.elevation ?? 0;
      const point = frame.toWorld({ longitude, latitude, elevation: height });
      positions.push(point.x, point.y, point.z);
      const latitudeRadians = latitude * Math.PI / 180;
      const longitudeRadians = longitude * Math.PI / 180;
      spherePositions.push(new Vector3(Math.cos(latitudeRadians) * Math.cos(longitudeRadians),
        Math.sin(latitudeRadians), Math.cos(latitudeRadians) * Math.sin(longitudeRadians)));
      normals.push(0, 1, 0);
      uvs.push(u, 1 - v);
    }
  }
  function continuousEdge(a: number, b: number) {
    const surfaceChord = Vector3.Distance(spherePositions[a], spherePositions[b]) * 6_378_137;
    const projectedLength = Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 2] - positions[b * 3 + 2]);
    // Azimuthal frames have no unique position at their antipode. Low-zoom tiles
    // may include that point even for a regional view. Never connect across its
    // discontinuity: such triangles can otherwise cover the entire local map.
    return projectedLength <= Math.max(1e-6, surfaceChord * 16);
  }
  function triangle(a: number, b: number, c: number) {
    if (continuousEdge(a, b) && continuousEdge(b, c) && continuousEdge(c, a)) indices.push(a, b, c);
  }
  const stride = columns.length;
  const lastColumn = stride - 1;
  const lastRow = rows.length - 1;
  for (let row = 0; row < lastRow; row++) for (let column = 0; column < lastColumn; column++) {
    const a = row * stride + column;
    triangle(a + stride + 1, a + 1, a);
    triangle(a + stride, a + stride + 1, a);
  }
  if (elevation && skirts) {
    // Vertical tile seals must never tilt the normals of the lit ground.
    VertexData.ComputeNormals(positions, indices, normals);
    // Vertical skirts seal T-junctions between different levels of terrain detail.
    const boundary: number[] = [];
    for (let column = 0; column < lastColumn; column++) boundary.push(column);
    for (let row = 0; row < lastRow; row++) boundary.push(row * stride + lastColumn);
    for (let column = lastColumn; column > 0; column--) boundary.push(lastRow * stride + column);
    for (let row = lastRow; row > 0; row--) boundary.push(row * stride);
    const skirtDepth = Math.max(10, EARTH_CIRCUMFERENCE / count / subdivisions * 0.1);
    const start = positions.length / 3;
    for (const index of boundary) {
      positions.push(positions[index * 3], positions[index * 3 + 1] - skirtDepth, positions[index * 3 + 2]);
      normals.push(normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]);
      uvs.push(uvs[index * 2], uvs[index * 2 + 1]);
    }
    for (let i = 0; i < boundary.length; i++) {
      const next = (i + 1) % boundary.length;
      if (continuousEdge(boundary[i], boundary[next])) indices.push(boundary[i], start + i, boundary[next], boundary[next], start + i, start + next);
    }
  }
  const data = new VertexData();
  data.positions = positions; data.normals = normals; data.uvs = uvs; data.indices = indices;
  return data;
}
