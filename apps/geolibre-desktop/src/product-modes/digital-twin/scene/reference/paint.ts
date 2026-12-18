import type { DigitalTwinReferenceSettings } from "@geolibre/ui";
import type { TwinVisualizationMode } from "../types";
import type { ReferenceFeature } from "./vector-data";

export interface ReferenceStyle { settings: DigitalTwinReferenceSettings; satellite: boolean; dark: boolean; visualizationMode?: TwinVisualizationMode }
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

export function satelliteRoadStyle(roadClass: string, zoom: number) {
  if (["motorway", "trunk", "primary"].includes(roadClass)) return { width: 1.6, opacity: 0.56 };
  if (zoom < 14 || (zoom < 16 && !["secondary", "tertiary"].includes(roadClass))) return;
  return { width: 0.85, opacity: zoom < 16 ? 0.36 : 0.22 };
}

/** Paint only on tile arrival or a display-setting change, never on camera frames. */
export function paintReferenceTile(ctx: CanvasRenderingContext2D, features: ReferenceFeature[], zoom: number, style: ReferenceStyle) {
  const size = 256;
  ctx.save(); ctx.scale(ctx.canvas.width / size, ctx.canvas.height / size);
  ctx.clearRect(0, 0, size, size);
  const { satellite, dark, settings } = style;
  const engineering = style.visualizationMode === "engineering";
  if (!satellite) { ctx.fillStyle = dark ? "#202832" : "#f3f0e8"; ctx.fillRect(0, 0, size, size); }
  const visible = features.filter(feature => referenceFeatureVisible(feature, settings, zoom));
  const order: Group[] = ["parks", "water", "buildings", "roads", "boundaries"];
  for (const group of order) for (const feature of visible) {
    if (referenceFeatureGroup(feature) !== group) continue;
    const road = satellite && !engineering && group === "roads" ? satelliteRoadStyle(String(feature.properties.class), zoom) : null;
    if (road === undefined) continue;
    ctx.beginPath();
    for (const path of feature.paths) {
      path.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x * size, p.y * size); else ctx.lineTo(p.x * size, p.y * size); });
      if (feature.type === 3) ctx.closePath();
    }
    ctx.globalAlpha = road?.opacity ?? (satellite && feature.type === 3 ? 0.16 : 1);
    if (feature.type === 3) {
      ctx.fillStyle = group === "water" ? (dark ? "#254c64" : "#a7d7e9") : group === "parks" ? (dark ? "#29483a" : "#c8deb5") : (dark ? "#48505a" : "#d6d0c7");
      ctx.fill("evenodd");
    } else {
      const major = ["motorway", "trunk", "primary"].includes(String(feature.properties.class));
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.setLineDash(group === "boundaries" ? [5, 4] : []);
      ctx.lineWidth = road?.width ?? (group === "roads" ? (major ? 3 : 1.3) : 1);
      ctx.strokeStyle = group === "water" ? "#6eb6d4" : group === "boundaries" ? (satellite ? "#e5c4f5" : "#9872ab") : major ? "#eac678" : (satellite || !dark ? "#ffffff" : "#697581");
      if (engineering && group === "roads") {
        // Retain street context on the matte terrain, even for minor streets.
        // These are cartographic strokes, not measurements of road widths.
        const minor = ["path", "track", "service"].includes(String(feature.properties.class));
        const scale = Math.min(12, Math.max(1, 2 ** (zoom - 16)));
        ctx.strokeStyle = dark ? "#617382" : "#eff3f5";
        ctx.lineWidth = scale * (major ? 5 : minor ? 0.9 : 2.8);
        ctx.globalAlpha = minor ? 0.4 : 0.85;
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}
