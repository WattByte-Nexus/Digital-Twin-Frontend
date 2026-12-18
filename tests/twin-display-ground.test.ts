import assert from "node:assert/strict";
import test from "node:test";
import type { DigitalTwinPowerPoleAsset, DigitalTwinTreeAsset } from "../apps/geolibre-desktop/src/lib/digital-twin-assets";
import { createDisplayGroundEstimator } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/terrain/display-ground";
import { createSurveyTerrain } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/terrain/survey-terrain";

const pole: DigitalTwinPowerPoleAsset = {
  assetId: "pole", regionId: "test", kind: "power_pole", sourceRef: "point-cloud:test:scan:pole:1",
  base: { lon: 0, lat: 0, elevationM: 100 }, top: { lon: 0, lat: 0, elevationM: 110 }, radiusM: 0.2,
};
const tree: DigitalTwinTreeAsset = {
  assetId: "tree", regionId: "test", kind: "tree", sourceRef: "point-cloud:test:scan:tree:1",
  location: { lon: 0.0004, lat: 0 }, heightM: 10, canopyRadiusM: 2, species: null,
  segmentation: { bounds: [0.00038, -0.00002, 102, 0.00042, 0.00002, 112], pointCount: 50 },
};

test("local drape preserves pole bases and low crowns even when the regional DEM buries the whole span", () => {
  const east = { ...pole, assetId: "east", base: { ...pole.base, lon: 0.0008, elevationM: 104 } };
  const high: DigitalTwinTreeAsset = { ...tree, assetId: "high",
    segmentation: { bounds: [0.00042, -0.00002, 120, 0.00046, 0.00002, 132], pointCount: 50 } };
  const catalog = [pole, east, tree, high];
  const original = structuredClone(catalog);
  const grid = createDisplayGroundEstimator()(catalog)!;
  const regional = { sample: () => 140, revision: 1, revisionFor: () => "1", elevationRange: [140, 140] as const };
  const surface = createSurveyTerrain(grid, regional, () => undefined);
  assert.equal(surface.meshRefinement, grid);
  assert.ok(Math.abs(surface.sample(0, 0)! - 100) < 0.01);
  assert.ok(Math.abs(surface.sample(east.base.lon, 0)! - 104) < 0.01);
  assert.ok(surface.sample(tree.location.lon, 0)! <= 102.001);
  const fringe = surface.sample(-0.0007, 0)!;
  assert.ok(fringe > 100 && fringe < 140);
  assert.equal(surface.sample(-0.001, 0), 140);
  assert.equal(regional.sample(), 140);
  assert.deepEqual(catalog, original);
});

test("catalog refreshes reuse the grid until measured control positions or heights change", () => {
  const estimate = createDisplayGroundEstimator();
  const grid = estimate([pole, tree]);
  assert.ok(grid);
  assert.equal(estimate([{ ...structuredClone(pole), radiusM: 0.18 }, { ...structuredClone(tree), heightM: 20 }]), grid);
  assert.notEqual(estimate([{ ...pole, base: { ...pole.base, elevationM: 99 } }, tree]), grid);
  assert.equal(estimate([]), undefined);
  assert.equal(estimate([{ ...pole, sourceRef: "manually-placed" }, { ...tree, segmentation: null }]), undefined);
});

test("a nearby high pole cannot lift the surface through a lower crown", () => {
  const elevated = { ...pole, base: { ...pole.base, elevationM: 108 } };
  const adjacent = { ...tree, segmentation: {
    bounds: [0.000015, -0.00001, 102, 0.000035, 0.00001, 112] as [number, number, number, number, number, number],
    pointCount: 50,
  } };
  const grid = createDisplayGroundEstimator()([elevated, adjacent])!;
  const surface = createSurveyTerrain(grid, null, () => 140);
  assert.ok(Math.abs(surface.sample(0, 0)! - 108) < 0.01);
  assert.ok(surface.sample(0.000025, 0)! <= 102.001);
});
