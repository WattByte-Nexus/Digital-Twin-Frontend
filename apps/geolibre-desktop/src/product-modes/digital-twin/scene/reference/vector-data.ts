import { classifyRings, VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { ImageryLoadError } from "../imagery/tile-streamer";
import type { ImageryTile } from "../imagery/types";

export interface ReferenceFeature {
  layer: string;
  type: number;
  properties: Record<string, string | number | boolean>;
  paths: { x: number; y: number }[][];
}
const layers = new Set(["water", "waterway", "landuse", "landuse_overlay", "building", "road", "admin", "place_label", "poi_label", "airport_label", "transit_stop_label", "natural_label"]);

/** Decode with Mapbox's maintained MVT parser. Coordinates remain tile fractions. */
export function decodeReferenceTile(buffer: ArrayBuffer): ReferenceFeature[] {
  const tile = new VectorTile(new PbfReader(buffer));
  const result: ReferenceFeature[] = [];
  for (const [name, layer] of Object.entries(tile.layers)) {
    if (!layers.has(name)) continue;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      const geometry = feature.loadGeometry();
      // A building can be a multipolygon. Keep each exterior with its own courtyards.
      const parts = name === "building" && feature.type === 3 ? classifyRings(geometry) : [geometry];
      for (const part of parts) {
        result.push({ layer: name, type: feature.type, properties: feature.properties,
          paths: part.map(path => path.map(point => ({ x: point.x / feature.extent, y: point.y / feature.extent }))) });
      }
    }
  }
  return result;
}

/** Streets v8 ends at z16. Overzoom uses the actual parent geometry, never invented data. */
export function referenceDataTile(tile: ImageryTile): ImageryTile {
  const z = Math.min(16, tile.z), scale = 2 ** (tile.z - z);
  const x = Math.floor(tile.x / scale), y = Math.floor(tile.y / scale);
  return { x, y, z, key: `${z}/${x}/${y}` };
}

export function referenceTileFeatures(features: ReferenceFeature[], parent: ImageryTile, tile: ImageryTile): ReferenceFeature[] {
  const scale = 2 ** (tile.z - parent.z), dx = tile.x - parent.x * scale, dy = tile.y - parent.y * scale;
  return features.flatMap(feature => {
    const paths = feature.paths.map(path => path.map(p => ({ x: p.x * scale - dx, y: p.y * scale - dy })));
    let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity;
    for (const path of paths) for (const p of path) { west = Math.min(west, p.x); east = Math.max(east, p.x); north = Math.min(north, p.y); south = Math.max(south, p.y); }
    return east < 0 || west > 1 || south < 0 || north > 1 ? [] : [{ ...feature, paths }];
  });
}

/** Shared parent fetches survive one child's cancellation, but stop when nobody needs them. */
export function createReferenceDataCache(urlTemplate: string) {
  type Entry = { controller: AbortController; users: number; ready: boolean; promise: Promise<ReferenceFeature[]> };
  const entries = new Map<string, Entry>();
  function prune() {
    for (const [key, entry] of entries) {
      if (entries.size <= 64) break;
      if (entry.ready && !entry.users) entries.delete(key);
    }
  }
  return {
    async load(tile: ImageryTile, signal: AbortSignal) {
      signal.throwIfAborted();
      const parent = referenceDataTile(tile);
      let entry = entries.get(parent.key);
      if (!entry || entry.controller.signal.aborted) {
        const controller = new AbortController();
        const url = urlTemplate.replaceAll("{z}", String(parent.z)).replaceAll("{x}", String(parent.x)).replaceAll("{y}", String(parent.y));
        const created: Entry = { controller, users: 0, ready: false, promise: Promise.resolve([]) };
        created.promise = (async () => {
          const response = await fetch(url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]), credentials: "omit" });
          if (!response.ok) throw new ImageryLoadError([401, 403, 429].includes(response.status), response.status === 404);
          const data = decodeReferenceTile(await response.arrayBuffer());
          created.ready = true;
          return data;
        })().catch(error => { if (entries.get(parent.key) === created) entries.delete(parent.key); throw error; });
        entry = created;
      }
      entries.delete(parent.key); entries.set(parent.key, entry);
      entry.users++;
      let abort = () => {};
      try {
        const data = await Promise.race([entry.promise, new Promise<never>((_, reject) => {
          abort = () => reject(new ImageryLoadError());
          signal.addEventListener("abort", abort, { once: true });
        })]);
        signal.throwIfAborted();
        return referenceTileFeatures(data, parent, tile);
      } finally {
        signal.removeEventListener("abort", abort);
        entry.users--;
        if (!entry.users && !entry.ready) entry.controller.abort();
        prune();
      }
    },
    dispose() { for (const entry of entries.values()) entry.controller.abort(); entries.clear(); },
  };
}
