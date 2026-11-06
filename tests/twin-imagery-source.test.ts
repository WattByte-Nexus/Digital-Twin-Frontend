import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_TWIN_VIEW_LOCATION,
  resolveTwinImagerySource,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/source";

test("missing or whitespace Mapbox configuration leaves the scene available without imagery", () => {
  assert.equal(resolveTwinImagerySource("satellite", {}), null);
  assert.equal(resolveTwinImagerySource("satellite", { VITE_MAPBOX_ACCESS_TOKEN: "   " }), null);
});

test("public runtime credentials use the existing HTTPS satellite pyramid and safe source identity", () => {
  const source = resolveTwinImagerySource("satellite", { VITE_MAPBOX_ACCESS_TOKEN: " pk.example&value " });
  assert.ok(source);
  const url = new URL(source.urlTemplate);
  assert.equal(url.protocol, "https:");
  assert.equal(url.hostname, "api.mapbox.com");
  assert.equal(url.searchParams.get("access_token"), "pk.example&value");
  assert.match(url.pathname, /^\/v4\/mapbox\.satellite\//);
  assert.equal(source.id, "mapbox-satellite");
  assert.equal(source.tileSize, 256);
  assert.equal(source.minZoom, 0);
  assert.equal(source.maxZoom, 22);
});

test("changing runtime credentials rebuilds the source template without changing its public identity", () => {
  const first = resolveTwinImagerySource("satellite", { MAPBOX_ACCESS_TOKEN: "pk.first" });
  const second = resolveTwinImagerySource("satellite", { VITE_MAPBOX_ACCESS_TOKEN: "pk.second" });
  assert.ok(first && second);
  assert.equal(first.id, second.id);
  assert.notEqual(first.urlTemplate, second.urlTemplate);
  assert.equal(resolveTwinImagerySource("satellite", { VITE_MAPBOX_ACCESS_TOKEN: "" }), null);
});

test("required provider attribution uses working HTTPS destinations without credentials", () => {
  const source = resolveTwinImagerySource("satellite", { VITE_MAPBOX_ACCESS_TOKEN: "pk.example" });
  assert.ok(source);
  assert.deepEqual(source.attribution.map((credit) => credit.label), [
    "© Mapbox", "© OpenStreetMap", "© Maxar", "Improve this map",
  ]);
  for (const credit of source.attribution) {
    const url = new URL(credit.href);
    assert.equal(url.protocol, "https:");
    assert.equal(url.searchParams.has("access_token"), false);
  }
});

test("the default navigation view preserves the existing Golden-area location", () => {
  assert.deepEqual(DEFAULT_TWIN_VIEW_LOCATION, { longitude: -105.2211, latitude: 39.7555 });
});

test("regular map uses the Streets raster style through the same bounded tile pipeline", () => {
  const source = resolveTwinImagerySource("map", { VITE_MAPBOX_ACCESS_TOKEN: "pk.example&value" });
  assert.ok(source);
  const url = new URL(source.urlTemplate);
  assert.match(url.pathname, /^\/styles\/v1\/mapbox\/streets-v12\/tiles\/256\//);
  assert.equal(url.searchParams.get("access_token"), "pk.example&value");
  assert.equal(source.id, "mapbox-streets");
  assert.equal(source.tileSize, 256);
  assert.equal(source.attribution.some(credit => credit.label === "© Maxar"), false);
  assert.equal(resolveTwinImagerySource("map", {}), null);
  assert.equal(resolveTwinImagerySource("none", { MAPBOX_ACCESS_TOKEN: "pk.example" }), null);
});
