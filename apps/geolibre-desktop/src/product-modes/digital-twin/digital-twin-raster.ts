import { tileToBBOX } from "@mapbox/tilebelt";
import type { GeoTIFF } from "geotiff";
import type { ImageryTile } from "./scene/imagery/types";

import type { DigitalTwinEarthEngineLayer } from "../../lib/digital-twin-earth-engine";

/** Convert scalar samples using the Engine's declared display range and nodata. */
export function colorizeDigitalTwinRaster(
  values: ArrayLike<number>,
  style: DigitalTwinEarthEngineLayer["style"],
  nodata: number | null,
  mask: Uint8Array | null | undefined,
  palette: readonly { r: number; g: number; b: number }[],
): Uint8Array {
  const { rescaleMin: min, rescaleMax: max } = style;
  if (min === undefined || max === undefined || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    throw new Error("Raster display range is missing or invalid.");
  }
  if (palette.length !== 256) throw new Error("Expected a 256-color raster palette.");
  const rgba = new Uint8Array(values.length * 4);
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!Number.isFinite(value) || value === nodata || mask?.[index] === 0) continue;
    const color = palette[Math.round(Math.max(0, Math.min(1, (value - min) / (max - min))) * 255)];
    const offset = index * 4;
    rgba[offset] = color.r;
    rgba[offset + 1] = color.g;
    rgba[offset + 2] = color.b;
    rgba[offset + 3] = 255;
  }
  return rgba;
}

async function rasterPalette(style: DigitalTwinEarthEngineLayer["style"]) {
  const { getColormap, getColorAtPosition, hexToRgb, isValidColormap } = await import("maplibre-gl-components");
  const colormap = style.colormap || "gray";
  if (!isValidColormap(colormap)) throw new Error(`Unsupported raster colormap: ${colormap}`);
  const stops = getColormap(colormap);
  return Array.from({ length: 256 }, (_, index) => {
    const color = hexToRgb(getColorAtPosition(stops, index / 255));
    if (!color) throw new Error("Raster colormap contains an invalid color.");
    return color;
  });
}

const SIZE = 256;

/** The Engine publishes north-up WGS84 COGs. Sample XYZ pixel centers in that
 * grid, reading only the intersecting window at the closest usable overview. */
export async function openRaster(tiff: GeoTIFF) {
  const base = await tiff.getImage();
  if (base.getGeoKeys()?.GeographicTypeGeoKey !== 4326 || base.getGeoKeys()?.ProjectedCSTypeGeoKey
    || base.getSamplesPerPixel() !== 1 || base.getResolution()[1] >= 0) {
    throw new Error("Expected a north-up WGS84 single-band raster.");
  }
  const [west, south, east, north] = base.getBoundingBox();
  const levels = await Promise.all(Array.from({ length: await tiff.getImageCount() }, (_, i) => tiff.getImage(i)));
  const masks = levels.filter(level => (level.fileDirectory.getValue("NewSubfileType") ?? 0) & 4);
  const images = levels.filter(level => !masks.includes(level)).sort((a, b) => a.getWidth() - b.getWidth());
  return async ({ x, y, z }: ImageryTile, signal: AbortSignal) => {
    const [left, bottom, right, top] = tileToBBOX([x, y, z]);
    if (right <= west || left >= east || bottom >= north || top <= south) return null;
    const image = images.find(level => (east - west) / level.getWidth() <= (right - left) / SIZE
      && (north - south) / level.getHeight() <= (top - bottom) / SIZE) ?? base;
    const mask = masks.find(level => level.getWidth() === image.getWidth() && level.getHeight() === image.getHeight());
    const col = (lon: number) => Math.floor((lon - west) / (east - west) * image.getWidth());
    const row = (lat: number) => Math.floor((north - lat) / (north - south) * image.getHeight());
    const window = [Math.max(0, col(left)), Math.max(0, row(top)),
      Math.min(image.getWidth(), col(right) + 1), Math.min(image.getHeight(), row(bottom) + 1)];
    if ((window[2] - window[0]) * (window[3] - window[1]) > 4096 ** 2) throw new Error("Raster overview missing.");
    const options = { window, signal, interleave: true as const };
    const [data, coverage] = await Promise.all([image.readRasters(options), mask?.readRasters(options)]);
    const values = new Float64Array(SIZE * SIZE).fill(NaN);
    const columns = Array.from({ length: SIZE }, (_, i) => col(left + (i + 0.5) / SIZE * (right - left)) - window[0]);
    for (let j = 0; j < SIZE; j++) {
      const v = (y + (j + 0.5) / SIZE) / 2 ** z;
      const sourceY = row(Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180 / Math.PI) - window[1];
      if (sourceY < 0 || sourceY >= data.height) continue;
      for (let i = 0; i < SIZE; i++) {
        const sourceX = columns[i];
        if (sourceX < 0 || sourceX >= data.width) continue;
        const index = sourceY * data.width + sourceX;
        if (!coverage || coverage[index]) values[j * SIZE + i] = data[index];
      }
    }
    return { values, nodata: base.getGDALNoData() };
  };
}

export async function loadRaster(layer: DigitalTwinEarthEngineLayer, signal: AbortSignal) {
  const { fromUrl } = await import("geotiff");
  const [read, palette] = await Promise.all([
    fromUrl(layer.url, {}, signal).then(openRaster),
    rasterPalette(layer.style),
  ]);
  return {
    gradient: `linear-gradient(to right, ${palette.map(({ r, g, b }) => `rgb(${r} ${g} ${b})`).join(",")})`,
    async read(tile: ImageryTile, cancellation: AbortSignal) {
      const data = await read(tile, cancellation);
      return data && colorizeDigitalTwinRaster(data.values, layer.style, data.nodata, null, palette);
    },
  };
}
