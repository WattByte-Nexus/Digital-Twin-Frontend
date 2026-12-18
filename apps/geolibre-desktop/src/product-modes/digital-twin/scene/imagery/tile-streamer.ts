import { getParent } from "@mapbox/tilebelt";
import type { ImageryTile, ImageryStatus } from "./types";

export const IMAGERY_CONCURRENCY = 6;
// 128 RGBA 256px textures plus mipmaps use about 43 MiB, excluding driver overhead.
export const IMAGERY_RESIDENT_LIMIT = 128;

export interface ImageryResource {
  setVisible(visible: boolean): void;
  dispose(): void;
}

export class ImageryLoadError extends Error {
  constructor(readonly sourceWide = false, readonly missingTile = false) {
    super("Map tiles could not be loaded. Check the imagery configuration or connection and retry.");
  }
}

interface Entry<Resource> {
  tile: ImageryTile;
  resource?: Resource;
  request?: AbortController;
  failed: boolean;
  used: number;
}

function parentTile(tile: ImageryTile): ImageryTile {
  const [x, y, z] = getParent([tile.x, tile.y, tile.z]);
  return { x, y, z, key: `${z}/${x}/${y}` };
}

function covers(ancestor: ImageryTile, tile: ImageryTile) {
  const scale = 2 ** (tile.z - ancestor.z);
  return tile.z >= ancestor.z && Math.floor(tile.x / scale) === ancestor.x && Math.floor(tile.y / scale) === ancestor.y;
}

/** One source's bounded request and GPU-resource ownership. Failures require explicit retry. */
export function createTileStreamer<Resource extends ImageryResource>(
  minZoom: number,
  load: (tile: ImageryTile, signal: AbortSignal) => Promise<Resource>,
  onStatus: (status: ImageryStatus) => void,
) {
  const entries = new Map<string, Entry<Resource>>();
  let selected: ImageryTile[] = [];
  let requested = new Map<string, ImageryTile>();
  let active = true;
  let disposed = false;
  let running = 0;
  let clock = 0;
  let consecutiveFailures = 0;
  let sourceFailed = false;
  let lastStatus = "";

  function report() {
    if (disposed) return;
    const loaded = selected.filter((tile) => entries.get(tile.key)?.resource).length;
    const failed = selected.filter((tile) => entries.get(tile.key)?.failed).length;
    const status: ImageryStatus = {
      phase: selected.length === 0 ? "unsupported" : sourceFailed || failed > 0 ? "error" : loaded < selected.length ? "loading" : "ready",
      loaded,
      pending: sourceFailed ? 0 : selected.length - loaded - failed,
      failed,
      ...(sourceFailed || failed > 0 ? { message: "Some map tiles are unavailable. Check the imagery configuration or connection and retry." } : {}),
    };
    const signature = JSON.stringify(status);
    if (signature !== lastStatus) { lastStatus = signature; onStatus(status); }
  }

  function visibleKeys() {
    const visible = new Set<string>();
    const available = [...entries.values()].filter(entry => entry.resource).sort((a, b) => a.tile.z - b.tile.z);
    for (const tile of selected) {
      let candidate = tile;
      let covered = false;
      while (candidate.z >= minZoom) {
        if (entries.get(candidate.key)?.resource) { visible.add(candidate.key); covered = true; break; }
        if (candidate.z === 0) break;
        candidate = parentTile(candidate);
      }
      if (covered) continue;
      // Zooming out can skip beyond the cached parent. Keep loaded descendants
      // in their geographic positions until new coverage arrives. Prefer the
      // coarsest available patches so redundant child meshes do not overlap.
      const patches: ImageryTile[] = [];
      for (const { tile: cached } of available) {
        if (covers(tile, cached) && !patches.some(patch => covers(patch, cached))) {
          patches.push(cached);
          visible.add(cached.key);
        }
      }
    }
    // Swap a covered group together: parent and child terrain must never overlap.
    // Their differently tessellated surfaces cannot be ordered by a depth bias.
    for (const key of visible) {
      const tile = entries.get(key)!.tile;
      if ([...visible].some(other => other !== key && covers(entries.get(other)!.tile, tile))) visible.delete(key);
    }
    return visible;
  }

  function reconcile() {
    const visible = visibleKeys();
    for (const [key, entry] of entries) entry.resource?.setVisible(visible.has(key));
    // Retain covering parents until all selected children are ready, then let LRU reclaim them.
    const candidates = [...entries].filter(([key, entry]) => !requested.has(key) && !visible.has(key) && !entry.request)
      .sort((a, b) => a[1].used - b[1].used);
    while (entries.size > IMAGERY_RESIDENT_LIMIT && candidates.length) {
      const [key, entry] = candidates.shift()!;
      entry.resource?.dispose();
      entries.delete(key);
    }
    report();
  }

  function makeRoom() {
    if (entries.size < IMAGERY_RESIDENT_LIMIT) return true;
    const visible = visibleKeys();
    // Reclaim hidden cache entries first. If every remaining entry is retained
    // coverage, release its oldest patch so replacement requests can still
    // advance within the hard memory limit.
    const candidate = [...entries].filter(([key, entry]) => !requested.has(key) && !entry.request)
      .sort((a, b) => Number(visible.has(a[0])) - Number(visible.has(b[0])) || a[1].used - b[1].used)[0];
    if (!candidate) return false;
    candidate[1].resource?.dispose();
    entries.delete(candidate[0]);
    return true;
  }

  function pump() {
    if (!active || disposed || sourceFailed) return;
    for (const tile of requested.values()) {
      if (running >= IMAGERY_CONCURRENCY) break;
      let entry = entries.get(tile.key);
      if (entry?.resource || entry?.request || entry?.failed) continue;
      if (!entry) {
        if (!makeRoom()) break;
        entry = { tile, failed: false, used: ++clock };
        entries.set(tile.key, entry);
      }
      const current = entry;
      const request = new AbortController();
      current.request = request;
      running++;
      // Catch synchronous loader exceptions as well as asynchronous fetch/decode failures.
      void Promise.resolve().then(() => load(tile, request.signal)).then((resource) => {
        if (disposed || request.signal.aborted || !requested.has(tile.key) || entries.get(tile.key) !== current) {
          resource.dispose();
          return;
        }
        current.resource = resource;
        consecutiveFailures = 0;
      }).catch((error: unknown) => {
        if (disposed || request.signal.aborted) return;
        current.failed = true;
        // A provider can have legitimate coverage gaps. Missing tiles fail individually;
        // connection/decode failures trip the source circuit to avoid flooding an outage.
        consecutiveFailures = error instanceof ImageryLoadError && error.missingTile ? 0 : consecutiveFailures + 1;
        if ((error instanceof ImageryLoadError && error.sourceWide) || consecutiveFailures >= 3) {
          sourceFailed = true;
          for (const other of entries.values()) if (other !== current) other.request?.abort();
        }
      }).finally(() => {
        running--;
        if (current.request === request) current.request = undefined;
        if (request.signal.aborted && !current.resource && entries.get(tile.key) === current) entries.delete(tile.key);
        if (disposed) return;
        reconcile();
        pump();
      });
    }
  }

  return {
    setSelection(tiles: ImageryTile[]) {
      if (disposed) return;
      // Selection is capped upstream; the ownership boundary also enforces its own limit.
      selected = [...new Map(tiles.slice(0, 64).map((tile) => [tile.key, tile])).values()];
      requested = new Map();
      // Fetch one coarse level first, so initial and refined views fill progressively.
      for (const tile of selected) if (tile.z > minZoom) {
        const parent = parentTile(tile);
        requested.set(parent.key, parent);
      }
      for (const tile of selected) requested.set(tile.key, tile);
      for (const [key, entry] of entries) {
        if (requested.has(key)) entry.used = ++clock;
        else entry.request?.abort();
      }
      reconcile();
      pump();
    },
    forEachResource(callback: (resource: Resource) => void) {
      for (const entry of entries.values()) if (entry.resource) callback(entry.resource);
    },
    setActive(value: boolean) {
      if (disposed || active === value) return;
      active = value;
      if (!active) for (const entry of entries.values()) entry.request?.abort();
      else pump();
    },
    retry() {
      if (disposed) return;
      sourceFailed = false;
      consecutiveFailures = 0;
      for (const entry of entries.values()) entry.failed = false;
      report();
      pump();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries.values()) { entry.request?.abort(); entry.resource?.dispose(); }
      entries.clear();
      requested.clear();
      selected = [];
    },
  };
}
