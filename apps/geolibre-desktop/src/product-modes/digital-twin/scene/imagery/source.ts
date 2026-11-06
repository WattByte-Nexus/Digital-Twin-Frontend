import { getMapboxSatelliteTileUrlTemplate } from "@geolibre/core";
import type { ImagerySource } from "./types";

/** Existing Golden-area default view; a navigation starting point, not a region record. */
export const DEFAULT_TWIN_VIEW_LOCATION = { longitude: -105.2211, latitude: 39.7555 };

/** Resolve the same public Mapbox configuration used elsewhere in the application. */
export function resolveTwinImagerySource(
  environment?: Record<string, string | undefined>,
): ImagerySource | null {
  const urlTemplate = getMapboxSatelliteTileUrlTemplate(environment);
  if (!urlTemplate) return null;
  return {
    id: "mapbox-satellite",
    urlTemplate,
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
