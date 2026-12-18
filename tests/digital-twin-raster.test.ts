import assert from "node:assert/strict";
import { test } from "node:test";
import { pointToTile } from "@mapbox/tilebelt";
import { fromArrayBuffer, writeArrayBuffer } from "geotiff";
import { colorizeDigitalTwinRaster, openRaster } from "../apps/geolibre-desktop/src/product-modes/digital-twin/digital-twin-raster";

test("native COG display preserves nodata/mask and Engine scaling for float samples", () => {
  const palette = Array.from({length:256}, (_, value) => ({ r:value, g:value, b:value }));
  const pixels = colorizeDigitalTwinRaster([-10, 0.5, 1, NaN, -9999, 0.3],
    { colormap: "gray", rescaleMin: 0, rescaleMax: 1 }, -9999, new Uint8Array([1, 1, 1, 1, 1, 0]), palette);
  assert.deepEqual([...pixels.slice(0, 4)], [0, 0, 0, 255]);
  assert.equal(pixels[4], 128);
  assert.deepEqual([...pixels.slice(8, 12)], [255, 255, 255, 255]);
  assert.deepEqual([...pixels.slice(12)], new Array(12).fill(0));
  assert.throws(() => colorizeDigitalTwinRaster([1], {}, null, null, palette), /range/);
});

test("WGS84 raster tiles preserve north-up values and skip tiles outside the layer", async () => {
  const buffer = writeArrayBuffer(Uint8Array.from({ length: 128 * 128 }, (_, i) => Math.floor(i / 128) * 2), {
    width: 128, height: 128, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.025 / 128, 0.025 / 128, 0], ModelTiepoint: [0, 0, 0, -105.23, 39.764, 0],
  });
  const read = await openRaster(await fromArrayBuffer(buffer));
  const [x, y, z] = pointToTile(-105.2175, 39.7515, 16);
  const signal = new AbortController().signal;
  const tile = await read({ x, y, z, key: "center" }, signal);
  assert.ok(tile);
  assert.ok(tile.values[0] < tile.values[255 * 256]);
  assert.equal(tile.values[0], tile.values[255]);
  assert.equal(await read({ x: 0, y, z, key: "outside" }, signal), null);
});
