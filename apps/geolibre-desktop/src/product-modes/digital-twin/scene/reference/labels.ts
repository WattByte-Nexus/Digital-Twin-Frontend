import type { GroundOverlay } from "../ground-overlay";
import type { ImageryTile } from "../imagery/types";
import { referenceFeatureGroup, type ReferenceStyle } from "./paint";
import type { ReferenceFeature } from "./vector-data";

interface Label {
  group: keyof ReferenceStyle["settings"];
  name: string;
  key: string;
  prominent: boolean;
  rank: number;
  longitude: number;
  latitude: number;
}

/** Clip line segments to the tile so a long road can still label an overzoomed child. */
function anchorFor(feature: ReferenceFeature) {
  let best: { x: number; y: number } | undefined;
  let longest = 0;
  for (const path of feature.paths) {
    if (feature.type === 1) return path[0];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      let start = 0, end = 1;
      for (const axis of ["x", "y"] as const) {
        const delta = b[axis] - a[axis];
        if (delta === 0) {
          if (a[axis] < 0 || a[axis] > 1) end = -1;
          continue;
        }
        const t0 = -a[axis] / delta, t1 = (1 - a[axis]) / delta;
        start = Math.max(start, Math.min(t0, t1));
        end = Math.min(end, Math.max(t0, t1));
      }
      const length = (end - start) * Math.hypot(b.x - a.x, b.y - a.y);
      if (length <= longest) continue;
      longest = length;
      const mid = (start + end) / 2;
      best = { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid };
    }
  }
  return best;
}

export function tileLabels(features: ReferenceFeature[], tile: ImageryTile) {
  const labels: Label[] = [];
  const names = new Set<string>();
  const count = 2 ** tile.z;
  for (const feature of features) {
    const group = referenceFeatureGroup(feature, true);
    if (!group?.endsWith("Labels") || (group === "roadLabels" && tile.z < 12)
      || (group === "poiLabels" && tile.z < 15)) continue;
    const props = feature.properties;
    if (tile.z < Number(props.minzoom ?? props.min_zoom ?? 0)) continue;
    const route = group === "roadLabels" ? props.ref : undefined;
    const raw = props.name_en || props.name || route;
    if (typeof raw !== "string" || !raw.trim() || raw.length > 80) continue;
    const name = route && route !== raw ? raw.trim() + " · " + route : raw.trim();
    const key = name.toLowerCase();
    if (names.has(key)) continue;
    const anchor = anchorFor(feature);
    if (!anchor || anchor.x < 0 || anchor.x >= 1 || anchor.y < 0 || anchor.y >= 1) continue;
    names.add(key);
    const prominent = feature.layer === "place_label";
    const priority = prominent ? 0 : group === "roadLabels" ? 2 : group === "poiLabels" ? 3 : 1;
    labels.push({ group, name, key, prominent, rank: priority * 100 + Number(props.symbolrank ?? props.filterrank ?? 20),
      longitude: (tile.x + anchor.x) / count * 360 - 180,
      latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * (tile.y + anchor.y) / count))) * 180 / Math.PI });
  }
  return labels.sort((a, b) => a.rank - b.rank).slice(0, 24);
}

/** One screen-space collision pass across visible tiles, above the night grade. */
export function createReferenceLabels(canvas: HTMLCanvasElement, overlay: GroundOverlay, style: () => ReferenceStyle) {
  const ctx = canvas.getContext("2d")!;
  const tiles = new Map<string, Label[]>();
  let revision = 0;
  let ordered: Label[] | undefined;
  const unsubscribe = overlay.subscribe((project, width, height) => {
    const ratio = Math.min(2, window.devicePixelRatio);
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const { dark, satellite, settings } = style();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = satellite || dark ? "#17222d" : "#ffffff";
    ctx.fillStyle = satellite || dark ? "#ffffff" : "#34414e";
    const names = new Set<string>();
    const boxes: { x: number; y: number; half: number }[] = [];
    const budget = Math.max(2, Math.floor(width * height / (satellite ? 36_000 : 18_000)));
    ordered ??= Array.from(tiles.values()).flat().sort((a, b) => a.rank - b.rank);
    for (const label of ordered) {
      if (!settings[label.group] || names.has(label.key)) continue;
      const { x, y, z } = project(label);
      if (z < 0 || z > 1 || y < 20 || y > height - 20 || x < 0 || x > width) continue;
      ctx.font = label.prominent ? "600 16px system-ui" : "500 12px system-ui";
      const half = ctx.measureText(label.name).width / 2 + 12;
      // Keep the zoom stack, weather launcher and scene key clear.
      if ((x - half < 68 && y < 185) || (x + half > width - 68 && y < 124) || y > height - 65) continue;
      if (x < half || x > width - half || boxes.some(b => Math.abs(x - b.x) < b.half + half && Math.abs(y - b.y) < 36)) continue;
      ctx.strokeText(label.name, x, y);
      ctx.fillText(label.name, x, y);
      boxes.push({ x, y, half });
      names.add(label.key);
      if (boxes.length >= budget) break;
    }
  }, () => revision);
  return {
    invalidate() { revision++; },
    setTile(key: string, labels?: Label[]) {
      if (labels) tiles.set(key, labels);
      else tiles.delete(key);
      ordered = undefined;
      revision++;
    },
    dispose() { unsubscribe(); tiles.clear(); canvas.width = canvas.height = 1; },
  };
}
