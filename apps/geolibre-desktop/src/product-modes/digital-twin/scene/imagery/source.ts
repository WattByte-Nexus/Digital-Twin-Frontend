import { getMapboxAccessToken, getMapboxSatelliteTileUrlTemplate } from "@geolibre/core";
import type { ImagerySource } from "./types";

export type TwinBasemap = "satellite" | "map" | "none";

/** Existing Golden-area default view; a navigation starting point, not a region record. */
export const DEFAULT_TWIN_VIEW_LOCATION = { longitude: -105.2211, latitude: 39.7555 };

/** Both basemaps use the existing public Mapbox configuration and Babylon tile pipeline. */
export function resolveTwinImagerySource(
  basemap: TwinBasemap,
  environment?: Record<string, string | undefined>,
): ImagerySource | null {
  if (basemap === "none") return null;
  const token = getMapboxAccessToken(environment);
  if (!token) return null;
  const satellite = basemap === "satellite";
  return {
    id: satellite ? "mapbox-satellite" : "mapbox-streets",
    urlTemplate: satellite
      ? getMapboxSatelliteTileUrlTemplate(environment)!
      : `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}?access_token=${encodeURIComponent(token)}`,
    tileSize: 256,
    minZoom: 0,
    maxZoom: 22,
    attribution: [
      { label: "© Mapbox", href: "https://www.mapbox.com/about/maps/" },
      { label: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" },
      ...(satellite ? [{ label: "© Maxar", href: "https://www.maxar.com/" }] : []),
      { label: "Improve this map", href: "https://apps.mapbox.com/feedback/" },
    ],
  };
}
