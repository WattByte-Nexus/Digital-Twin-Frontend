import assert from "node:assert/strict";
import test from "node:test";
import { focusSceneOnIgnitions } from "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/run-scene-focus.ts";

function cameraRecorder() {
  const calls: unknown[] = [];
  return {
    calls,
    scene: {
      focusBounds: (...args: unknown[]) => { calls.push(["bounds", ...args]); },
      focusLocation: (...args: unknown[]) => { calls.push(["location", ...args]); },
    },
  };
}

test("a single ignition focuses its geographic position", () => {
  const { scene, calls } = cameraRecorder();
  assert.equal(focusSceneOnIgnitions(scene, [{ latitude: 40.02, longitude: -105.27 }]), true);
  assert.deepEqual(calls, [["location", { longitude: -105.27, latitude: 40.02 }]]);
});

test("multiple ignitions fit their full extent regardless of order", () => {
  const { scene, calls } = cameraRecorder();
  assert.equal(focusSceneOnIgnitions(scene, [
    { latitude: 40.08, longitude: -105.27 },
    { latitude: 40.04, longitude: -105.22 },
    { latitude: 40.02, longitude: -105.18 },
  ]), true);
  assert.deepEqual(calls, [["bounds", { west: -105.27, south: 40.02, east: -105.18, north: 40.08 }]]);
});

test("coincident ignitions focus a location instead of a zero-size extent", () => {
  const { scene, calls } = cameraRecorder();
  focusSceneOnIgnitions(scene, [{ latitude: 40, longitude: -105 }, { latitude: 40, longitude: -105 }]);
  assert.deepEqual(calls, [["location", { longitude: -105, latitude: 40 }]]);
});

test("a run without ignitions leaves the current camera unchanged", () => {
  const { scene, calls } = cameraRecorder();
  assert.equal(focusSceneOnIgnitions(scene, []), false);
  assert.deepEqual(calls, []);
});

test("playback fits the recorded perimeter and all sources in one stable view", () => {
  const { scene, calls } = cameraRecorder();
  focusSceneOnIgnitions(scene, [{ latitude: 39, longitude: -106 }], {
    type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: {
      type: "MultiPolygon", coordinates: [[[[-105, 40], [-104, 40], [-104, 41], [-105, 40]]]],
    } }],
  });
  assert.deepEqual(calls, [["bounds", { west: -106, south: 39, east: -104, north: 41 }]]);
});
