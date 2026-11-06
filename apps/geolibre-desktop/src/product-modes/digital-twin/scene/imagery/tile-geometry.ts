import { pointToTileFraction, tileToBBOX } from "@mapbox/tilebelt";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TwinLocalFrame } from "../camera";
import type { ImagerySource, ImageryTile } from "./types";

export const MERCATOR_LATITUDE_LIMIT = 85.0511287798066;
const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6_378_137;
const MAX_TILES = 64;
const clampLatitude = (latitude: number) => Math.max(-MERCATOR_LATITUDE_LIMIT, Math.min(MERCATOR_LATITUDE_LIMIT, latitude));
const wrapLongitude = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

/** Clip a finite ground patch against the real camera frustum. The horizon is
 * deliberately bounded: this regional flat map is not a globe projection.
 */
function groundFootprint(camera: ArcRotateCamera): Vector3[] {
  const extent = Math.min(camera.radius * 8, EARTH_CIRCUMFERENCE / 5);
  const { x, z } = camera.target;
  let polygon = [new Vector3(x - extent, 0, z - extent), new Vector3(x + extent, 0, z - extent),
    new Vector3(x + extent, 0, z + extent), new Vector3(x - extent, 0, z + extent)];
  const transform = camera.getViewMatrix().multiply(camera.getProjectionMatrix());
  for (const plane of Frustum.GetPlanes(transform)) {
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

export function selectImageryTiles(camera: ArcRotateCamera, frame: TwinLocalFrame, source: ImagerySource): ImageryTile[] {
  if (![camera.radius, camera.target.x, camera.target.z, source.tileSize, source.minZoom, source.maxZoom].every(Number.isFinite)
    || camera.radius <= 0 || source.tileSize <= 0 || source.minZoom < 0 || source.maxZoom > 24
    || !Number.isInteger(source.minZoom) || !Number.isInteger(source.maxZoom) || source.minZoom > source.maxZoom) return [];
  const center = frame.toCoordinate(camera.target);
  if (Math.abs(center.latitude) > MERCATOR_LATITUDE_LIMIT) return [];
  const footprint = groundFootprint(camera);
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
  while ((bounds.maxX - bounds.minX + 1) * (bounds.maxY - bounds.minY + 1) > MAX_TILES && zoom > source.minZoom) {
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
  return candidates.sort((a, b) => a.distance - b.distance || a.key.localeCompare(b.key)).slice(0, MAX_TILES)
    .map(({ x, y, z, key }) => ({ x, y, z, key }));
}

/** Raster rows are sampled uniformly in Mercator space, not latitude. North is
 * v=1, matching Babylon textures with invertY=true and its ground-mesh winding.
 */
export function createImageryTileVertexData(tile: ImageryTile, frame: TwinLocalFrame): VertexData {
  const { x, y, z } = tile;
  const count = 2 ** z;
  if (![x, y, z].every(Number.isInteger) || z < 0 || z > 24 || x < 0 || y < 0 || x >= count || y >= count) {
    throw new Error("Imagery requires a valid XYZ tile.");
  }
  const [west, , east] = tileToBBOX([x, y, z]);
  // More subdivision at continental scales keeps the regional projection curved.
  // Same zoom neighbors have identical edge samples, including the date line.
  const subdivisions = Math.max(4, Math.min(64, 2 ** Math.max(0, 7 - z)));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const spherePositions: Vector3[] = [];
  for (let row = 0; row <= subdivisions; row++) {
    const v = row / subdivisions;
    const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + v) / count))) * 180 / Math.PI;
    for (let column = 0; column <= subdivisions; column++) {
      const u = column / subdivisions;
      const longitude = west + (east - west) * u;
      const point = frame.toWorld({ longitude, latitude, elevation: frame.origin.elevation ?? 0 });
      positions.push(point.x, 0, point.z);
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
  const stride = subdivisions + 1;
  for (let row = 0; row < subdivisions; row++) for (let column = 0; column < subdivisions; column++) {
    const a = row * stride + column;
    triangle(a + stride + 1, a + 1, a);
    triangle(a + stride, a + stride + 1, a);
  }
  const data = new VertexData();
  data.positions = positions; data.normals = normals; data.uvs = uvs; data.indices = indices;
  return data;
}
