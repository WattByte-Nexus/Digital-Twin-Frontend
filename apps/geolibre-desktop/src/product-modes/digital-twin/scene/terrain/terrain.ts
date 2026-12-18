import { pointToTileFraction } from "@mapbox/tilebelt";
import type { createTwinCamera } from "../camera";
import { selectImageryTiles } from "../imagery/tile-geometry";
import { createTileStreamer, ImageryLoadError } from "../imagery/tile-streamer";
import type { ImagerySource, ImageryStatus, ImageryTile } from "../imagery/types";
import type { SurveyGround } from "./survey-ground";

/** The same public Terrarium source used by the former MapLibre terrain control. */
export const TERRAIN_SOURCE: ImagerySource = {
  id: "aws-terrarium", tileSize: 256, minZoom: 0, maxZoom: 15,
  urlTemplate: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
  attribution: [{ label: "AWS Terrain Tiles", href: "https://registry.opendata.aws/terrain-tiles/" }],
};

export function decodeTerrarium(rgba: Uint8ClampedArray): Float32Array {
  const heights = new Float32Array(rgba.length / 4);
  for (let i = 0; i < heights.length; i++) heights[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
  return heights;
}

export interface TerrainSurface {
  sample(longitude: number, latitude: number): number | undefined;
  readonly revision: number;
  readonly elevationRange: readonly [number, number] | undefined;
  readonly meshRefinement?: Pick<SurveyGround, "bounds" | "coverageBounds" | "longitudeStep" | "latitudeStep">;
  revisionFor(tile: ImageryTile): string;
}

/** Only DEMs intersecting this imagery tile can change its surface. Include a
 * DEM pixel around each edge for bilinear sampling, including date-line wrap.
 */
export function terrainTileRevision(tiles: Iterable<{ tile: ImageryTile; revision: number }>, area: ImageryTile): string {
  const scale = 2 ** area.z;
  const west = area.x / scale, east = (area.x + 1) / scale;
  const north = area.y / scale, south = (area.y + 1) / scale;
  const revisions: number[] = [];
  for (const { tile, revision } of tiles) {
    const count = 2 ** tile.z;
    const padding = 1 / (256 * count);
    if ((tile.y + 1) / count + padding < north || tile.y / count - padding > south) continue;
    const left = tile.x / count - padding, right = (tile.x + 1) / count + padding;
    if ((left <= east && right >= west)
      || (left - 1 <= east && right - 1 >= west)
      || (left + 1 <= east && right + 1 >= west)) revisions.push(revision);
  }
  return revisions.join(",");
}

/** Sample pixel centers across tile boundaries using the finest resident elevation. */
export function sampleTerrainElevation(heights: ReadonlyMap<string, Float32Array>, longitude: number, latitude: number): number | undefined {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > 85.0511287798066) return undefined;
  for (let z = TERRAIN_SOURCE.maxZoom; z >= 0; z--) {
    const count = 2 ** z;
    const [rawX, rawY] = pointToTileFraction(longitude, latitude, z);
    // Mercator round trips can put an exact border just below its integer tile
    // coordinate. Use consistent east/south ownership so a missing neighbor
    // cannot turn a loaded tile's own boundary into an undefined height.
    const x = Math.abs(rawX - Math.round(rawX)) < 1e-9 ? Math.round(rawX) : rawX;
    const y = Math.abs(rawY - Math.round(rawY)) < 1e-9 ? Math.round(rawY) : rawY;
    let column = Math.floor(x);
    let row = Math.min(count - 1, Math.max(0, Math.floor(y)));
    const tileAt = (column: number, row: number) => heights.get(`${z}/${((column % count) + count) % count}/${row}`);
    let data = tileAt(column, row);
    if (!data) {
      // Either neighbor owns the same geographic edge. Keep its loaded height
      // when the east/south tile has not arrived (or is outside source coverage).
      const neighbors: [number, number][] = [];
      if (x === column) neighbors.push([column - 1, row]);
      if (y === row) neighbors.push([column, row - 1]);
      if (x === column && y === row) neighbors.push([column - 1, row - 1]);
      for (const [neighborX, neighborY] of neighbors) {
        const neighbor = tileAt(neighborX, neighborY);
        if (neighbor) { column = neighborX; row = neighborY; data = neighbor; break; }
      }
    }
    if (!data) continue;
    const tileX = ((column % count) + count) % count;
    const tileY = row;
    const px = (x - column) * 256 - 0.5;
    const py = (y - row) * 256 - 0.5;
    const ix = Math.floor(px), iy = Math.floor(py);
    const current = data;
    const pixel = (column: number, row: number) => {
      const neighborX = (tileX + Math.floor(column / 256) + count) % count;
      const neighborY = tileY + Math.floor(row / 256);
      const neighbor = heights.get(`${z}/${neighborX}/${neighborY}`);
      return neighbor
        ? neighbor[((row + 256) % 256) * 256 + (column + 256) % 256]
        : current[Math.max(0, Math.min(255, row)) * 256 + Math.max(0, Math.min(255, column))];
    };
    const top = pixel(ix, iy) * (1 - (px - ix)) + pixel(ix + 1, iy) * (px - ix);
    const bottom = pixel(ix, iy + 1) * (1 - (px - ix)) + pixel(ix + 1, iy + 1) * (px - ix);
    return top * (1 - (py - iy)) + bottom * (py - iy);
  }
  return undefined;
}

/** CPU elevation ownership is independent of basemap textures and style changes. */
export function createTerrain(navigation: ReturnType<typeof createTwinCamera>, onStatus: (status: ImageryStatus) => void) {
  const heights = new Map<string, Float32Array>();
  const versions = new Map<string, { tile: ImageryTile; revision: number }>();
  const ranges = new Map<string, readonly [number, number]>();
  let elevationRange: readonly [number, number] | undefined;
  function updateRange() {
    let low = Infinity, high = -Infinity;
    for (const range of ranges.values()) { low = Math.min(low, range[0]); high = Math.max(high, range[1]); }
    elevationRange = ranges.size ? [low, high] : undefined;
  }
  let revision = 0;
  let lastView = "";
  let lastFrame = navigation.getFrame();
  const streamer = createTileStreamer(0, async (tile, cancellation) => {
    const signal = AbortSignal.any([cancellation, AbortSignal.timeout(20_000)]);
    const url = TERRAIN_SOURCE.urlTemplate.replace("{z}", String(tile.z)).replace("{x}", String(tile.x)).replace("{y}", String(tile.y));
    const response = await fetch(url, { signal, credentials: "omit" });
    if (!response.ok) throw new ImageryLoadError(false, response.status === 404);
    const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    let data: Float32Array;
    try {
      signal.throwIfAborted();
      if (bitmap.width !== 256 || bitmap.height !== 256) throw new ImageryLoadError();
      const canvas = new OffscreenCanvas(256, 256);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new ImageryLoadError();
      context.drawImage(bitmap, 0, 0);
      data = decodeTerrarium(context.getImageData(0, 0, 256, 256).data);
    } finally { bitmap.close(); }
    heights.set(tile.key, data);
    // Scan once on decode, never during camera movement or mesh rebuilding.
    let low = Infinity, high = -Infinity;
    for (const height of data) { low = Math.min(low, height); high = Math.max(high, height); }
    ranges.set(tile.key, [low, high]);
    updateRange();
    revision++;
    versions.set(tile.key, { tile, revision });
    return {
      setVisible() {},
      dispose() {
        if (heights.get(tile.key) === data) {
          heights.delete(tile.key); versions.delete(tile.key); ranges.delete(tile.key); updateRange(); revision++;
        }
      },
    };
  }, onStatus);

  return {
    sample: (longitude: number, latitude: number) => sampleTerrainElevation(heights, longitude, latitude),
    get revision() { return revision; },
    get elevationRange() { return elevationRange; },
    revisionFor: (tile: ImageryTile) => terrainTileRevision(versions.values(), tile),
    update() {
      const { camera } = navigation;
      const frame = navigation.getFrame();
      const engine = camera.getEngine();
      const view = [camera.alpha, camera.beta, camera.radius, camera.target.x, camera.target.y, camera.target.z,
        camera.mode, engine.getRenderWidth(), engine.getRenderHeight(), elevationRange?.[0], elevationRange?.[1]].join(",");
      if (view === lastView && frame === lastFrame) return;
      lastView = view; lastFrame = frame;
      streamer.setSelection(selectImageryTiles(camera, frame, TERRAIN_SOURCE, elevationRange));
    },
    setActive: streamer.setActive,
    retry: streamer.retry,
    dispose: streamer.dispose,
  };
}
