import assert from "node:assert/strict";
import { test } from "node:test";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type {
  DigitalTwinPowerLineAsset,
  DigitalTwinPowerPoleAsset,
} from "../apps/geolibre-desktop/src/lib/digital-twin-assets";
import {
  deriveTwinAssetRelationships,
  type TwinAssetDistance,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/asset-relationships";
import { connectedSpans, conductorProfile, type TwinSegmentedTreeAsset } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/network-geometry";
import { reviewCrownGaps } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/risk-review";
import { TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import {
  assetSceneId,
  EMPTY_SCENE_OFFSETS,
  setSceneOffset,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/object-position";

const frame = new TwinLocalFrame({ longitude: -105.22, latitude: 39.75, elevation: 1700 });
type XYZ = [number, number, number];

function coordinate(x: number, y: number, z: number) {
  const point = frame.toCoordinate(new Vector3(x, y, z));
  return { lon: point.longitude, lat: point.latitude, elevationM: point.elevation! };
}

function tree(assetId: string, low: XYZ, high: XYZ): TwinSegmentedTreeAsset {
  const west = coordinate(...low);
  const east = coordinate(...high);
  return {
    kind: "tree", assetId, regionId: "golden", location: coordinate((low[0] + high[0]) / 2, 0, (low[2] + high[2]) / 2),
    heightM: 999, canopyRadiusM: 999, sourceRef: null, species: null,
    segmentation: { bounds: [west.lon, west.lat, west.elevationM, east.lon, east.lat, east.elevationM], pointCount: 42 },
  };
}

function pole(assetId: string, base: XYZ, top: XYZ, radiusM = 1): DigitalTwinPowerPoleAsset {
  return { kind: "power_pole", assetId, regionId: "golden", base: coordinate(...base), top: coordinate(...top), radiusM, sourceRef: "fixture" };
}

function line(assetId: string, points: XYZ[], supportIds?: [string, string]): DigitalTwinPowerLineAsset {
  const path = points.map(point => coordinate(...point));
  return {
    kind: "power_line", assetId, regionId: "golden", coordinates: [path[0], path[path.length - 1]],
    name: null, conductorOffsetsM: [{ lateral: 0, vertical: 0 }], bounds: null,
    conductor: null, latestPhysics: null, measuredPath: path, supportIds,
  };
}

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-5, `expected ${expected}, received ${actual}`);
}

function verifyWitness(estimate: TwinAssetDistance, expected: number) {
  close(estimate.distanceM, expected);
  close(Vector3.Distance(frame.toWorld(estimate.from), frame.toWorld(estimate.to)), expected);
}

test("nearest crown estimates use pole shaft radius, interior conductor sag and same imported targets", () => {
  const crown = tree("tree", [-1, 3, -1], [1, 6, 1]);
  const shaft = pole("shaft", [4, 0, 0], [4, 10, 0]);
  const farther = pole("farther", [8, 0, 0], [8, 10, 0]);
  const span = line("span", [[-5, 12, 0], [0, 8, 0], [5, 12, 0]]);
  const offsets = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId(crown.assetId), { east: 1, north: 0, up: 1 });
  const { topology, nearest } = deriveTwinAssetRelationships([crown, farther, span, shaft], crown, offsets, undefined, frame);
  assert.deepEqual(topology, []);
  assert.deepEqual(nearest.map(({ asset, estimate }) => [asset.assetId, estimate]), [
    ["shaft", "crown-bounds"], ["span", "crown-bounds"],
  ]);
  verifyWitness(nearest[0].imported, 2);
  verifyWitness(nearest[0].current, 1);
  close(frame.toWorld(nearest[0].imported.from).x, 1);
  close(frame.toWorld(nearest[0].imported.to).x, 3);
  verifyWitness(nearest[1].imported, 2);
  verifyWitness(nearest[1].current, 1);
  close(frame.toWorld(nearest[1].imported.to).y, 8);
});

test("shaft caps retain axial clearance and overlapping shape estimates stop at zero", () => {
  const crown = tree("tree", [-1, 3, -1], [1, 6, 1]);
  const shaft = pole("shaft", [0, 0, 0], [0, 2, 0]);
  const offset = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId(shaft.assetId), { east: 0, north: 0, up: 2 });
  const { nearest } = deriveTwinAssetRelationships([shaft, crown], shaft, offset, undefined, frame);
  verifyWitness(nearest[0].imported, 1);
  verifyWitness(nearest[0].current, 0);
  close(frame.toWorld(nearest[0].imported.from).y, 2);
  close(frame.toWorld(nearest[0].imported.to).y, 3);
});

test("canonical topology links resolve listed supports and follow connected preview path", () => {
  const crown = tree("tree", [-1, 0, -1], [1, 4, 1]);
  const west = pole("west", [-10, 0, 0], [-10, 10, 0]);
  const east = pole("east", [10, 0, 0], [10, 10, 0]);
  const span = line("span", [[-10, 10, 0], [0, 5, 0], [10, 10, 0]], ["west", "east"]);
  const nearbyFragment = line("fragment", [[-10, 10, 0], [-9, 10, 0]]);
  const catalog = [east, crown, nearbyFragment, span, west];
  let offsets = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId(west.assetId), { east: 0, north: 0, up: 4 });
  offsets = setSceneOffset(offsets, assetSceneId(span.assetId), { east: 0, north: 0, up: 2 });
  const { topology, nearest } = deriveTwinAssetRelationships(catalog, span, offsets, undefined, frame);
  assert.deepEqual(topology.map(({ kind, asset }) => [kind, asset.assetId]), [
    ["support", "west"], ["support", "east"],
  ]);
  verifyWitness(nearest[0].imported, 1);
  verifyWitness(nearest[0].current, 5);
  close(frame.toWorld(nearest[0].current.from).y, 9);
  close(frame.toWorld(nearest[0].current.to).y, 4);
  assert.deepEqual(deriveTwinAssetRelationships(catalog, west, offsets).topology.map(link => link.asset.assetId), ["span"]);
  assert.deepEqual(deriveTwinAssetRelationships([span, east], span, offsets).topology.map(link => link.asset.assetId), ["east"]);
});

test("a moved target remains available outside the three nearest candidates", () => {
  const shaft = pole("shaft", [0, 0, 0], [0, 10, 0]);
  const crowns = [4, 8, 12, 16].map((x, index) => tree(`tree-${index}`, [x, 3, -1], [x + 1, 8, 1]));
  const offsets = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId(crowns[0].assetId), { east: 30, north: 0, up: 0 });
  const catalog = [shaft, ...crowns.slice().reverse()];
  const { nearest } = deriveTwinAssetRelationships(catalog, shaft, offsets, "tree-0", frame);
  assert.deepEqual(nearest.map(row => row.asset.assetId), ["tree-1", "tree-2", "tree-3", "tree-0"]);
  verifyWitness(nearest[3].imported, 3);
  verifyWitness(nearest[3].current, 33);
  assert.deepEqual(deriveTwinAssetRelationships(catalog, shaft, offsets).nearest.map(row => row.asset.assetId), ["tree-1", "tree-2", "tree-3"]);
  assert.deepEqual(deriveTwinAssetRelationships([shaft], shaft, offsets).nearest, []);
});

test("review filters on curved 3D gaps and ranks each span once using its closest surveyed crown", () => {
  const wire = { ...line("a", [[-50, 10, 0], [50, 10, 0]], ["west", "east"]), measuredPath: null };
  const second = line("b", [[-50, 9, 0], [50, 9, 0]]);
  const near = tree("near", [-1, 3, -1], [1, 7, 1]);
  const far = tree("far", [-1, 1, -1], [1, 2, 1]);
  const lower = tree("lower", [-1, 1, -1], [1, 6, 1]);
  const assets = [second, near, far, lower, wire, { ...near, assetId: "inventory", segmentation: null }];
  const review = reviewCrownGaps(assets, EMPTY_SCENE_OFFSETS, 2.5);
  assert.equal(review.crownCount, 3);
  assert.equal(review.spanCount, 2);
  assert.deepEqual(review.spans.map(hit => [hit.span.assetId, hit.tree.assetId]), [["a", "near"], ["b", "near"]]);
  close(review.spans[0].distanceM, 1);
  close(review.spans[1].distanceM, 2);
  assert.deepEqual(review.treeIds, new Set(["asset:lower", "asset:near"]));
  assert.equal(reviewCrownGaps(assets, EMPTY_SCENE_OFFSETS, 0.5).spanIds.size, 0);
  const moved = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId("west"), { east: 0, up: 10, north: 0 });
  assert.deepEqual(reviewCrownGaps(assets, moved, 2.5).spanIds, new Set(["asset:b"]));
  assert.equal(reviewCrownGaps([wire], moved, 10).crownCount, 0);
});

test("wire profile follows sag and pole edits, and branching follows only recorded same-region links", () => {
  const main = line("main", [[0, 10, 0], [100, 10, 0]], ["a", "b"]);
  const next = line("next", [[100, 10, 0], [105, 10, 10]], ["b", "c"]);
  const branch = line("branch", [[100, 10, 0], [120, 10, 0]], ["d", "b"]);
  const paths = connectedSpans(main, [main, next, branch, { ...next, regionId: "other" }, { ...next, supportIds: undefined }]);
  assert.deepEqual(paths, [next, branch]);
  const samples = conductorProfile(main, EMPTY_SCENE_OFFSETS);
  close(samples[0].elevation, 1710);
  close(samples[32].elevation, 1708);
  close(samples[64].elevation, 1710);
  close(samples[32].distance * 2, samples[64].distance);
  const moved = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId("b"), { east: 0, up: 3, north: 0 });
  close(conductorProfile(main, moved)[64].elevation, 1713);
});
