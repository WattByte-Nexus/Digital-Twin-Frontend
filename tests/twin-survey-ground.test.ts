import assert from "node:assert/strict";
import test from "node:test";
import {
  parseSurveyGround,
  surveyGroundHeight,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/terrain/survey-ground";

test("survey ground uses inclusive WGS84 nodes, west-to-east columns and south-to-north rows", () => {
  const grid = parseSurveyGround({
    bounds: [-105.22, 39.75, -105.21, 39.76],
    columns: 2,
    rows: 2,
    elevationsMeters: [1740, 1744, 1750, 1756],
  });
  assert.ok(grid);
  assert.deepEqual(grid.elevationRange, [1740, 1756]);
  assert.equal(surveyGroundHeight(grid, -105.22, 39.75, 1700), 1740);
  assert.equal(surveyGroundHeight(grid, -105.21, 39.75, 1700), 1744);
  assert.equal(surveyGroundHeight(grid, -105.22, 39.76, 1700), 1750);
  assert.equal(surveyGroundHeight(grid, -105.21, 39.76, 1700), 1756);
  assert.ok(Math.abs(surveyGroundHeight(grid, -105.215, 39.755, 1700)! - 1747.5) < 1e-8);
});

test("survey ground blends to the background across outer edges without far extrapolation", () => {
  const grid = parseSurveyGround({
    bounds: [0, 0, 1, 1],
    columns: 2,
    rows: 2,
    elevationsMeters: [100, 100, 100, 100],
  });
  assert.ok(grid);
  const edge = surveyGroundHeight(grid, 1, 0.5, 60)!;
  const near = surveyGroundHeight(grid, 2, 0.5, 60)!;
  const far = surveyGroundHeight(grid, 3, 0.5, 60)!;
  const end = surveyGroundHeight(grid, 3.99, 0.5, 60)!;
  assert.equal(edge, 100);
  assert.ok(edge > near && near > far && far > end && end > 60);
  assert.ok(end - 60 < 0.2);
  assert.equal(surveyGroundHeight(grid, 4, 0.5, 60), undefined);
  assert.equal(surveyGroundHeight(grid, 8, 0.5, 60), undefined);
  assert.ok(Math.abs(surveyGroundHeight(grid, 3, 0.5)! - 100) < 1e-5);
});

test("survey ground smooths small gaps and preserves the background in unsupported holes", () => {
  const elevationsMeters = Array.from({ length: 81 }, (_, i) => {
    const x = i % 9;
    const y = Math.floor(i / 9);
    return x === 0 || x === 8 || y === 0 || y === 8 ? 100 : null;
  });
  const grid = parseSurveyGround({ bounds: [0, 0, 8, 8], columns: 9, rows: 9, elevationsMeters });
  assert.ok(grid);
  const adjacent = surveyGroundHeight(grid, 1, 4, 60)!;
  assert.ok(adjacent > 60 && adjacent < 100);
  assert.equal(surveyGroundHeight(grid, 4, 4, 60), undefined);
  assert.equal(surveyGroundHeight(grid, 4, 4), undefined);
});

test("survey ground rejects malformed bounds, dimensions, invalid nodes and empty support", () => {
  const valid = { bounds: [0, 0, 1, 1], columns: 2, rows: 2, elevationsMeters: [100, 101, 102, 103] };
  assert.equal(parseSurveyGround(undefined), undefined);
  assert.equal(parseSurveyGround({ ...valid, bounds: [1, 0, 0, 1] }), undefined);
  assert.equal(parseSurveyGround({ ...valid, bounds: [0, 89, 1, 91] }), undefined);
  assert.equal(parseSurveyGround({ ...valid, columns: 1 }), undefined);
  assert.equal(parseSurveyGround({ ...valid, elevationsMeters: [100, 101] }), undefined);
  assert.equal(parseSurveyGround({ ...valid, elevationsMeters: [100, 101, 102, Infinity] }), undefined);
  assert.equal(parseSurveyGround({ ...valid, elevationsMeters: [100, 101, 102, "103"] }), undefined);
  assert.equal(parseSurveyGround({ ...valid, elevationsMeters: [null, null, null, null] }), undefined);
});
