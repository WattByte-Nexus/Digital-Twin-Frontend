import type { DigitalTwinReferenceSettings } from "@geolibre/ui";
import type { ReferenceFeature } from "./vector-data";

export interface ReferenceStyle { settings: DigitalTwinReferenceSettings; satellite: boolean; dark: boolean }
type Group = keyof DigitalTwinReferenceSettings;

export function referenceFeatureGroup(feature: ReferenceFeature, labels = false): Group | undefined {
  switch (feature.layer) {
    case "place_label": return "placeLabels";
    case "poi_label": case "airport_label": case "transit_stop_label": return "poiLabels";
    case "natural_label": return ["water", "lake", "river", "ocean", "sea", "bay", "reservoir"].includes(String(feature.properties.class)) ? "waterLabels" : "placeLabels";
    case "water": case "waterway": return "water";
    case "building": return "buildings";
    case "road": return labels ? "roadLabels" : "roads";
    case "admin": return "boundaries";
    case "landuse": case "landuse_overlay": return ["park", "grass", "wood", "scrub", "national_park", "pitch", "cemetery", "golf_course", "recreation_ground"].includes(String(feature.properties.class)) ? "parks" : undefined;
  }
}

export function referenceFeatureVisible(feature: ReferenceFeature, settings: DigitalTwinReferenceSettings, zoom: number, labels = false) {
  const group = referenceFeatureGroup(feature, labels);
  if (!group || !settings[group]) return false;
  const minZoom = Number(feature.properties.minzoom ?? feature.properties.min_zoom ?? 0);
  if (Number.isFinite(minZoom) && zoom < minZoom) return false;
  if ((group === "buildings" || group === "poiLabels") && zoom < 14) return false;
  if (group === "roadLabels" && zoom < 12) return false;
  return true;
}

/** Paint only on tile arrival or a display-setting change, never on camera frames. */
export function paintReferenceTile(ctx: CanvasRenderingContext2D, features: ReferenceFeature[], zoom: number, style: ReferenceStyle) {
  const size = 256;
  ctx.save(); ctx.scale(ctx.canvas.width / size, ctx.canvas.height / size);
  ctx.clearRect(0, 0, size, size);
  const { satellite, dark, settings } = style;
  if (!satellite) { ctx.fillStyle = dark ? "#202832" : "#f3f0e8"; ctx.fillRect(0, 0, size, size); }
  const visible = features.filter(feature => referenceFeatureVisible(feature, settings, zoom));
  const order: Group[] = ["parks", "water", "buildings", "roads", "boundaries"];
  for (const group of order) for (const feature of visible) {
    if (referenceFeatureGroup(feature) !== group) continue;
    ctx.beginPath();
    for (const path of feature.paths) {
      path.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x * size, p.y * size); else ctx.lineTo(p.x * size, p.y * size); });
      if (feature.type === 3) ctx.closePath();
    }
    ctx.globalAlpha = satellite && feature.type === 3 ? 0.25 : 1;
    if (feature.type === 3) {
      ctx.fillStyle = group === "water" ? (dark ? "#254c64" : "#a7d7e9") : group === "parks" ? (dark ? "#29483a" : "#c8deb5") : (dark ? "#48505a" : "#d6d0c7");
      ctx.fill("evenodd");
    } else {
      const major = ["motorway", "trunk", "primary"].includes(String(feature.properties.class));
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.setLineDash(group === "boundaries" ? [5, 4] : []);
      ctx.lineWidth = group === "roads" ? (major ? 3 : 1.3) : 1;
      ctx.strokeStyle = group === "water" ? "#6eb6d4" : group === "boundaries" ? (satellite ? "#e5c4f5" : "#9872ab") : major ? "#eac678" : (satellite || !dark ? "#ffffff" : "#697581");
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1; ctx.setLineDash([]);
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const occupied: { left: number; top: number; right: number; bottom: number }[] = [];
  const names = new Set<string>();
  const labels = features.filter(feature => referenceFeatureGroup(feature, true)?.endsWith("Labels") && referenceFeatureVisible(feature, settings, zoom, true))
    .sort((a, b) => Number(a.properties.symbolrank ?? a.properties.filterrank ?? 20) - Number(b.properties.symbolrank ?? b.properties.filterrank ?? 20));
  for (const feature of labels) {
    const group = referenceFeatureGroup(feature, true);
    const rawName = feature.properties.name_en || feature.properties.name || (group === "roadLabels" ? feature.properties.ref : "");
    if (typeof rawName !== "string" || !rawName.trim() || names.has(rawName)) continue;
    const route = group === "roadLabels" ? feature.properties.ref : undefined;
    const name = route && route !== rawName ? `${rawName.trim()} · ${route}` : rawName.trim();
    if (name.length > 80) continue;
    const fontSize = group === "placeLabels" ? 17 : 13;
    ctx.font = `${group === "placeLabels" ? 600 : 500} ${fontSize}px Arial, sans-serif`;
    const width = ctx.measureText(name).width + 8, height = fontSize + 8;
    let anchor: { x: number; y: number; angle: number; length: number } | undefined;
    for (const path of feature.paths) {
      if (feature.type === 1 && path[0]) { anchor = { x: path[0].x * size, y: path[0].y * size, angle: 0, length: Infinity }; break; }
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const x = (a.x + b.x) * size / 2, y = (a.y + b.y) * size / 2;
        const length = Math.hypot(a.x - b.x, a.y - b.y) * size;
        if (x < width / 2 || x > size - width / 2 || y < height || y > size - height || length < width) continue;
        if (!anchor || length > anchor.length) {
          let angle = Math.atan2(b.y - a.y, b.x - a.x);
          if (angle > Math.PI / 2) angle -= Math.PI;
          if (angle < -Math.PI / 2) angle += Math.PI;
          anchor = { x, y, angle: group === "roadLabels" ? angle : 0, length };
        }
      }
    }
    if (!anchor) continue;
    const w = Math.abs(Math.cos(anchor.angle)) * width + Math.abs(Math.sin(anchor.angle)) * height;
    const h = Math.abs(Math.sin(anchor.angle)) * width + Math.abs(Math.cos(anchor.angle)) * height;
    const box = { left: anchor.x - w / 2, right: anchor.x + w / 2, top: anchor.y - h / 2, bottom: anchor.y + h / 2 };
    // Keep complete names within their owning tile and avoid duplicate/colliding labels.
    if (box.left < 2 || box.top < 2 || box.right > size - 2 || box.bottom > size - 2
      || occupied.some(b => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top)) continue;
    occupied.push(box); names.add(name);
    ctx.save(); ctx.translate(anchor.x, anchor.y); ctx.rotate(anchor.angle);
    ctx.strokeStyle = satellite || dark ? "#17222d" : "#ffffff";
    ctx.fillStyle = satellite || dark ? "#ffffff" : group === "waterLabels" ? "#286383" : "#34414e";
    ctx.lineWidth = 3; ctx.strokeText(name, 0, 0); ctx.fillText(name, 0, 0); ctx.restore();
    if (occupied.length >= 80) break;
  }
  ctx.restore();
}
