import assert from "node:assert/strict";
import { test } from "node:test";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { preparePointFootprints } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/point-footprint";
import { createPointSurface, setPointPresentation } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/point-surface";
import type { TwinPointCloudDataset } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/types";

test("footprints follow local density and canopy depth without changing measured positions or RGB", () => {
  const positions = new Float32Array([0, 5, 0, 0, 3, 0, 0.2, -1, 0, 3, 0, 0]);
  const colors = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1]);
  const rgb = () => colors.filter((_, i) => i % 4 !== 3);
  const original = { positions: positions.slice(), colors: rgb() };
  preparePointFootprints(positions, colors);
  assert.deepEqual({ positions, colors: rgb() }, original);
  const [top, middle, deep, isolated] = colors.filter((_, i) => i % 4 === 3);
  assert.equal(top, Math.floor(top));
  assert.equal(middle - top, 0.25);
  assert.equal(deep - top, 0.5);
  assert.ok(isolated > deep && isolated <= 1500);
  assert.equal(isolated, Math.floor(isolated));
});

test("empty, single-point and region-wide tiles have finite, bounded footprints", () => {
  for (const positions of [[], [0, 0, 0], [-1e6, -20, -1e6, 1e6, 40, 1e6]]) {
    const colors = new Float32Array(positions.length / 3 * 4);
    preparePointFootprints(new Float32Array(positions), colors);
    for (let a = 3; a < colors.length; a += 4) assert.equal(colors[a], 1500);
  }
});

test("the same material can switch among realistic, engineering, risk and raw presentations", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    for (const includeGroundScan of [false, true]) {
      const material = createPointSurface(scene, { includeGroundScan, minimumSpacingMeters: 0.5 } as TwinPointCloudDataset);
      function settings() {
        const { crownView, rawPoints, engineering, risk } = material.serialize().floats;
        assert.equal(crownView, includeGroundScan ? 0 : 1);
        return [rawPoints, engineering, risk];
      }
      assert.deepEqual(settings(), [0, 0, 0]);
      setPointPresentation(material, "engineering", false);
      assert.deepEqual(settings(), [0, 1, 0]);
      setPointPresentation(material, "risk", false);
      assert.deepEqual(settings(), [0, 0, 1]);
      setPointPresentation(material, "risk", true);
      assert.deepEqual(settings(), [1, 0, 1]);
      setPointPresentation(material, "realistic", false);
      assert.deepEqual(settings(), [0, 0, 0]);
      material.dispose();
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
