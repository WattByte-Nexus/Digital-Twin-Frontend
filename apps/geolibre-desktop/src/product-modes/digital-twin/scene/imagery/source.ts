import { getMapboxAccessToken, getMapboxSatelliteTileUrlTemplate } from "@geolibre/core";
import type { ImagerySource } from "./types";

export type TwinBasemap = "satellite" | "map" | "none";

/** Existing Golden-area default view; a navigation starting point, not a region record. */
export const DEFAULT_TWIN_VIEW_LOCATION = { longitude: -105.2211, latitude: 39.7555 };

export function resolveTwinReferenceSource(environment?: Record<string, string | undefined>): ImagerySource | null {
  const token = getMapboxAccessToken(environment);
  if (!token) return null;
  return {
    id: "mapbox-streets", tileSize: 256, minZoom: 0, maxZoom: 22,
    urlTemplate: `https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/{z}/{x}/{y}.vector.pbf?access_token=${encodeURIComponent(token)}`,
    attribution: [
      { label: "© Mapbox", href: "https://www.mapbox.com/about/maps/" },
      { label: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" },
      { label: "Improve this map", href: "https://apps.mapbox.com/feedback/" },
    ],
  };
}

/** Street-map content is vector paint so every reference category can be hidden. */
export function resolveTwinImagerySource(
  basemap: TwinBasemap,
  environment?: Record<string, string | undefined>,
): ImagerySource | null {
  if (basemap === "none") return null;
  if (basemap === "map") return resolveTwinReferenceSource(environment);
  const token = getMapboxAccessToken(environment);
  if (!token) return null;
  return {
    id: "mapbox-satellite",
    urlTemplate: getMapboxSatelliteTileUrlTemplate(environment)!,
    tileSize: 256,
    minZoom: 0,
    maxZoom: 22,
    attribution: [
      { label: "© Mapbox", href: "https://www.mapbox.com/about/maps/" },
      { label: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" },
      { label: "© Maxar", href: "https://www.maxar.com/" },
      { label: "Improve this map", href: "https://apps.mapbox.com/feedback/" },
    ],
  };
}
