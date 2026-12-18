import assert from "node:assert/strict";
import { test } from "node:test";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Ray } from "@babylonjs/core/Culling/ray";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import fixtures from "./fixtures/twin-network-assets.json";
import goldenSurvey from "./fixtures/golden-survey-network.json";
import { fetchDigitalTwinAssets, type DigitalTwinTreeAsset } from "../apps/geolibre-desktop/src/lib/digital-twin-assets";
import { createTwinCamera, TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { conductorPaths, networkPoint, previewConductorFrame, previewConductorPaths, selectTwinNetworkAssets, surveyNeighborhood, usesMeasuredPath } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/network-geometry";
import { reviewCrownGaps } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/risk-review";
import { NETWORK_RENDERING_GROUP } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/rendering-groups";
import { createNetworkLayer } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/network-layer";
import { assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, setSceneOffset } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/object-position";

async function fixture(records: readonly unknown[] = fixtures) {
  const assets = selectTwinNetworkAssets(await fetchDigitalTwinAssets("http://engine.test", "golden-co", {
    fetchImpl: async () => Response.json(records),
  }), "golden-co");
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const navigation = createTwinCamera(scene, { resize() {}, setActive() {} });
  navigation.controller.focusLocation({ longitude: -105.25, latitude: 39.75, elevation: 1700 });
  const baseline = { meshes: scene.meshes.length, materials: scene.materials.length, geometries: scene.geometries.length };
  const layer = createNetworkLayer(scene, navigation);
  return { assets, engine, scene, navigation, baseline, layer,
    dispose() { layer.dispose(); navigation.dispose(); scene.dispose(); engine.dispose(); } };
}

test("API poles and conductor paths retain surveyed elevations, dimensions, lean and alignment", async () => {
  const f = await fixture();
  try {
    f.layer.setAssets(f.assets);
    const poles = f.assets.filter(asset => asset.kind === "power_pole");
    for (const asset of poles) {
      const mesh = f.scene.getMeshByName(`network-pole:${asset.assetId}`)!;
      assert.equal(mesh.renderingGroupId, NETWORK_RENDERING_GROUP);
      assert.equal(f.scene.getMeshByName(`network-pole-head:${asset.assetId}`)!.renderingGroupId, NETWORK_RENDERING_GROUP);
      const matrix = mesh.computeWorldMatrix(true);
      assert.ok(Vector3.Distance(Vector3.TransformCoordinates(new Vector3(0, -0.5, 0), matrix), networkPoint(f.navigation.getFrame(), asset.base)) < 1e-5);
      assert.ok(Vector3.Distance(Vector3.TransformCoordinates(new Vector3(0, 0.5, 0), matrix), networkPoint(f.navigation.getFrame(), asset.top)) < 1e-5);
      assert.equal(mesh.scaling.x, asset.radiusM);
      assert.equal(mesh.scaling.z, asset.radiusM);
    }
    const lines = f.scene.getMeshByName("network-conductors")!;
    const positions = lines.getVerticesData(VertexBuffer.PositionKind)!;
    assert.equal(positions.length, (17 + 3) * 3, "curved span and the complete three-point measured fragment");
    assert.equal(positions[1], 12);
    assert.equal(positions[16 * 3 + 1], 14);
    const width = Math.abs(positions[16 * 3] - positions[0]);
    assert.ok(Math.abs(positions[8 * 3 + 1] - (13 - 0.02 * width)) < 0.001);
    assert.equal(positions[18 * 3 + 1], 8, "the measured fragment retains its actual midpoint");
    // Ordinary camera movement and streaming terrain do not alter absolute survey elevations.
    f.navigation.setSurfaceHeight(() => 1705);
    f.navigation.handleKey({ key: "ArrowRight", preventDefault() {} } as KeyboardEvent);
    f.layer.update();
    assert.equal(f.scene.getMeshByName("network-conductors"), lines);
    assert.deepEqual(lines.getVerticesData(VertexBuffer.PositionKind), positions);
  } finally { f.dispose(); }
});

test("Golden displays 28 pickable spans at 31 pole heads without dangling wire traces", async () => {
  const f = await fixture(goldenSurvey);
  try {
    // Inspect at street scale so pole markers don't cover the shortest spans.
    f.navigation.camera.radius = 50;
    f.layer.setAssets(f.assets);
    const lines = f.assets.filter(asset => asset.kind === "power_line");
    const poles = f.assets.filter(asset => asset.kind === "power_pole");
    const connected = new Set<string>();
    const strokes = f.scene.getMeshByName("network-conductor-strokes")!;
    assert.ok(strokes.isVisible && strokes.isEnabled());
    assert.equal(strokes.renderingGroupId, NETWORK_RENDERING_GROUP);
    const positions = strokes.getVerticesData(VertexBuffer.PositionKind)!;
    const frame = f.navigation.getFrame();
    assert.equal(lines.length, 28);
    const tops = new Map(poles.map(pole => [pole.assetId, pole.top]));
    let vertex = 0;
    for (const line of lines) {
      assert.ok(line.supportIds);
      const [path] = previewConductorPaths(frame, line, EMPTY_SCENE_OFFSETS);
      const [start, end] = line.supportIds.map(id => networkPoint(frame, tops.get(id)!));
      const rendered = (index: number) => Vector3.FromArray(positions, (vertex + index) * 6);
      assert.ok(Vector3.Distance(rendered(0), start) < 0.001, line.assetId);
      assert.ok(Vector3.Distance(rendered(path.length - 1), end) < 0.001, line.assetId);
      for (const id of line.supportIds) connected.add(id);
      const edge = Math.floor(path.length / 2);
      const midpoint = Vector3.Center(rendered(edge - 1), rendered(edge));
      const ray = new Ray(midpoint.add(Vector3.Up()), Vector3.Down(), 2);
      assert.equal(f.layer.pick(ray, 0.01)?.id, assetSceneId(line.assetId));
      vertex += path.length;
    }
    assert.equal(positions.length, vertex * 6);
    assert.equal(poles.length, 31);
    assert.deepEqual(connected, new Set(poles.map(pole => pole.assetId)));
  } finally { f.dispose(); }
});

test("only resolved computed connections replace raw traces from their own capture", async () => {
  const catalog = await fetchDigitalTwinAssets("http://engine.test", "golden-co", {
    fetchImpl: async () => Response.json(goldenSurvey),
  });
  const traces = catalog.filter(asset => asset.kind === "power_line" && asset.measuredPath);
  const span = catalog.find(asset => asset.kind === "power_line" && asset.supportIds)!;
  assert.ok(span.kind === "power_line" && span.supportIds);
  const other = { ...traces[0], assetId: "other", sourceRef: "point-cloud:golden-loop-route:other:wire:1" };
  const original = structuredClone(catalog);
  const scene = selectTwinNetworkAssets([other, ...catalog].reverse(), "golden-co");
  assert.ok(scene.includes(other));
  assert.equal(traces.length, 11);
  assert.ok(traces.every(trace => !scene.includes(trace)));
  assert.deepEqual(catalog, original);
  const displayed = scene.find(asset => asset.assetId === span.assetId)!;
  assert.ok(displayed.kind === "power_line" && displayed.poleTops);
  assert.deepEqual(displayed.coordinates, span.coordinates);
  assert.notDeepEqual(displayed.poleTops, span.coordinates);
  const unresolved = [span, ...traces];
  assert.deepEqual(selectTwinNetworkAssets(unresolved, "golden-co"), unresolved);
});

test("cable tension and explicit static sag control midspan drop without moving attachments", async () => {
  const f = await fixture();
  try {
    const span = f.assets.find(asset => asset.kind === "power_line" && asset.supportIds);
    assert.ok(span?.kind === "power_line" && span.supportIds);
    const poles = f.assets.filter(asset => asset.kind === "power_pole");
    const conductor = {
      massPerMeterKgM: 1, spanLengthM: 80, conductorDiameterM: 0.028, horizontalTensionN: 9810,
      airDensityKgM3: 1.225, dragCoefficient: 1, staticSagM: null, elasticModulusPa: null, crossSectionalAreaM2: null,
    };
    const frame = f.navigation.getFrame();
    const [start, end] = span.coordinates.map(point => networkPoint(frame, point));
    for (const [staticSagM, drop] of [[null, 0.8], [1.75, 1.75]] as const) {
      f.layer.setAssets([...poles, { ...span, conductor: { ...conductor, staticSagM } }]);
      const positions = f.scene.getMeshByName("network-conductors")!.getVerticesData(VertexBuffer.PositionKind)!;
      const last = positions.length - 3;
      assert.ok(Vector3.Distance(Vector3.FromArray(positions), start) < 1e-5);
      assert.ok(Vector3.Distance(Vector3.FromArray(positions, last), end) < 1e-5);
      assert.ok(Math.abs((start.y + end.y) / 2 - positions[last / 2 + 1] - drop) < 1e-5);
    }
    const head = f.scene.getMeshByName(`network-pole-head:${span.supportIds[0]}`)!;
    const offsets = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId(span.supportIds[0]), { east: 0, north: 12, up: 3 });
    f.layer.setOffsets(offsets);
    const run = end.subtract(head.position);
    assert.ok(Math.abs(run.x * Math.cos(head.rotation.y) - run.z * Math.sin(head.rotation.y)) < 1e-6);
    assert.deepEqual(head.position, start.add(new Vector3(0, 3, 12)));
    const [curve] = previewConductorPaths(frame, span, offsets);
    assert.ok(Math.abs((head.position.y + end.y) / 2 - curve[8].y - Math.hypot(run.x, run.z) * 0.02) < 1e-6);
    assert.deepEqual(curve[0], head.position);
    const distant = setSceneOffset(offsets, assetSceneId(span.supportIds[1]), { east: 150, north: 0, up: 0 });
    const [longSpan] = previewConductorPaths(frame, span, distant);
    assert.equal((longSpan[0].y + longSpan[16].y) / 2 - longSpan[8].y, 2, "visual sag is capped on long spans");
  } finally { f.dispose(); }
});

test("conductor bundle offsets are metric and measured fragments are not duplicated", async () => {
  const f = await fixture();
  try {
    const asset = f.assets.find(asset => asset.kind === "power_line")!;
    const bundle = { ...asset, supportIds: null, conductorOffsetsM: [{ lateral: -2, vertical: 1 }, { lateral: 2, vertical: 3 }] };
    const [a, b] = conductorPaths(f.navigation.getFrame(), bundle);
    assert.ok(Math.abs(Math.hypot(b[0].x - a[0].x, b[0].z - a[0].z) - 4) < 1e-8);
    assert.equal(b[0].y - a[0].y, 2);
    assert.equal(conductorPaths(f.navigation.getFrame(), { ...bundle, measuredPath: asset.coordinates }).length, 1);
  } finally { f.dispose(); }
});

test("attached conductors keep interior curve points when the path reaches both supports", async () => {
  const f = await fixture();
  try {
    const span = f.assets.find(asset => asset.kind === "power_line" && asset.supportIds)!;
    const [west, east] = span.coordinates;
    const middle = { lon: (west.lon + east.lon) / 2, lat: west.lat, elevationM: 1708 };
    const measured = { ...span, measuredPath: [west, middle, east] };
    assert.equal(usesMeasuredPath(measured), true);
    assert.equal(usesMeasuredPath({ ...span, measuredPath: [west, middle, middle] }), false);
    const [curved] = previewConductorPaths(f.navigation.getFrame(), measured, EMPTY_SCENE_OFFSETS);
    assert.equal(curved.length, 3);
    assert.equal(curved[1].y, 8);
    const [reversed] = conductorPaths(f.navigation.getFrame(), { ...span, measuredPath: [east, middle, west] });
    assert.deepEqual(reversed, curved.slice().reverse());
    const [unanchored] = conductorPaths(f.navigation.getFrame(), { ...span, measuredPath: [west, middle] });
    assert.deepEqual(unanchored, [curved[0], curved[2]]);
  } finally { f.dispose(); }
});

test("shared span preview moves its support endpoints and blends their offsets along the imported arc", async () => {
  const f = await fixture();
  try {
    const asset = f.assets.find(asset => asset.kind === "power_line" && asset.supportIds)!;
    const [west, east] = asset.coordinates;
    const midpoint = { lon: west.lon * 0.75 + east.lon * 0.25, lat: west.lat, elevationM: 1704 };
    const span = { ...asset, measuredPath: [west, midpoint, east] };
    const frame = f.navigation.getFrame();
    const [imported] = conductorPaths(frame, span);
    const westOffset = new Vector3(2, 8, 3);
    const eastOffset = new Vector3(-1, 2, 6);
    const spanOffset = new Vector3(0.5, -1, 1.25);
    const offsets = new Map([
      [assetSceneId(asset.supportIds![0]), { east: westOffset.x, up: westOffset.y, north: westOffset.z }],
      [assetSceneId(asset.supportIds![1]), { east: eastOffset.x, up: eastOffset.y, north: eastOffset.z }],
      [assetSceneId(asset.assetId), { east: spanOffset.x, up: spanOffset.y, north: spanOffset.z }],
    ]);
    const [preview] = previewConductorPaths(frame, span, offsets);
    const firstLength = Vector3.Distance(imported[0], imported[1]);
    const length = firstLength + Vector3.Distance(imported[1], imported[2]);
    const expected = [
      imported[0].add(westOffset).add(spanOffset),
      imported[1].add(Vector3.Lerp(westOffset, eastOffset, firstLength / length)).add(spanOffset),
      imported[2].add(eastOffset).add(spanOffset),
    ];
    for (let i = 0; i < expected.length; i++) assert.ok(Vector3.Distance(preview[i], expected[i]) < 1e-8);
    const [reversed] = previewConductorPaths(frame, { ...span, measuredPath: [...span.measuredPath].reverse() }, offsets);
    for (let i = 0; i < expected.length; i++) assert.ok(Vector3.Distance(reversed[i], expected[expected.length - i - 1]) < 1e-8);
    const [independent] = previewConductorPaths(frame, { ...span, supportIds: null }, offsets);
    for (let i = 0; i < expected.length; i++) assert.ok(Vector3.Distance(independent[i], imported[i].add(spanOffset)) < 1e-8);
    assert.deepEqual(previewConductorPaths(frame, span, EMPTY_SCENE_OFFSETS), [imported]);
  } finally { f.dispose(); }
});

test("span framing brackets the displayed midpoint after support and direct span moves", async () => {
  const f = await fixture();
  try {
    const asset = f.assets.find(asset => asset.kind === "power_line" && asset.supportIds)!;
    const [west, east] = asset.coordinates;
    const span = { ...asset, measuredPath: [west, { lon: west.lon + (east.lon - west.lon) / 4, lat: west.lat, elevationM: 1704 }, east] };
    const spanOffset = { east: 2, up: 1, north: 3 };
    const offsets = new Map([
      [assetSceneId(asset.supportIds![0]), { east: 0, up: 7, north: 15 }],
      [assetSceneId(asset.assetId), spanOffset],
    ]);
    const framing = previewConductorFrame(span, offsets);
    assert.ok(framing);
    const local = new TwinLocalFrame({ longitude: west.lon, latitude: west.lat, elevation: west.elevationM });
    const [[start, middle, end]] = previewConductorPaths(local, span, offsets);
    const firstLength = Vector3.Distance(start, middle);
    const secondLength = Vector3.Distance(middle, end);
    const expected = Vector3.Lerp(middle, end, (secondLength - firstLength) / (secondLength * 2));
    const shown = local.toWorld(framing.importedPoint).addInPlaceFromFloats(spanOffset.east, spanOffset.up, spanOffset.north);
    assert.ok(Vector3.Distance(shown, expected) < 1e-6);
    assert.ok(Math.abs(framing.elevation - local.toCoordinate(expected).elevation) < 1e-6);
    for (const point of [start, middle, end].map(point => local.toCoordinate(point))) {
      assert.ok(framing.bounds.west < point.longitude && point.longitude < framing.bounds.east);
      assert.ok(framing.bounds.south < point.latitude && point.latitude < framing.bounds.north);
    }
  } finally { f.dispose(); }
});

test("preview span bounds wrap the date line and clamp at the geographic poles", async () => {
  const f = await fixture();
  try {
    const asset = f.assets.find(asset => asset.kind === "power_line" && asset.supportIds)!;
    const bounds = previewConductorFrame({
      ...asset,
      coordinates: [{ lon: 179.999, lat: 89.99997, elevationM: 500 }, { lon: -179.999, lat: 89.99997, elevationM: 505 }],
      measuredPath: null,
    }, EMPTY_SCENE_OFFSETS)?.bounds;
    assert.ok(bounds);
    assert.equal(bounds.north, 90);
    assert.ok(bounds.west > 179.9 && bounds.east < -179.9);
    f.navigation.controller.focusBounds(bounds);
    assert.ok(f.navigation.camera.radius < 100);
  } finally { f.dispose(); }
});

test("the survey opening frames its supported spans and uses imported pole elevations", async () => {
  const f = await fixture();
  try {
    const center = { longitude: -105.25, latitude: 39.75, elevation: 1730 };
    assert.equal(surveyNeighborhood(f.assets, "golden-lidar", center), undefined);
    const associated = f.assets.map(asset => ({ ...asset, sourceRef: "point-cloud:golden-lidar:version:asset" }));
    const poles = associated.filter(asset => asset.kind === "power_pole");
    const remote = { ...poles[0], assetId: "outlier", base: { ...poles[0].base, lon: -105 } };
    const neighborhood = surveyNeighborhood([...poles, remote], "golden-lidar", center);
    assert.ok(neighborhood);
    assert.ok(neighborhood.bounds.east - neighborhood.bounds.west < 0.005);
    assert.ok(neighborhood.bounds.east < -105.24);
    const frame = surveyNeighborhood(associated, "golden-lidar", center);
    assert.ok(frame);
    assert.equal(frame.elevation, 1700);
    for (const pole of f.assets.filter(asset => asset.kind === "power_pole")) {
      assert.ok(frame.bounds.west < pole.base.lon && pole.base.lon < frame.bounds.east);
      assert.ok(frame.bounds.south < pole.base.lat && pole.base.lat < frame.bounds.north);
    }
  } finally { f.dispose(); }
});

test("picking selects a specific conductor and position edits move and restore its own geometry", async () => {
  const f = await fixture();
  try {
    f.layer.setAssets(f.assets);
    const spanId = assetSceneId("survey-span");
    const fragmentId = assetSceneId("survey-fragment");
    const poleId = assetSceneId("survey-pole-west");
    const lines = f.scene.getMeshByName("network-conductors")!;
    const point = (x: number, y: number, z: number) => new Vector3(x, y, z);
    const pick = (x: number, y: number) => f.layer.pick(new Ray(point(x, y, -20), point(0, 0, 1), 40), 0.15)?.id;
    const midpoint = Vector3.FromArray(lines.getVerticesData(VertexBuffer.PositionKind)!, 8 * 3);
    assert.equal(pick(midpoint.x, midpoint.y), spanId);
    assert.equal(pick(0, 8), fragmentId);
    f.layer.setSelected(fragmentId);
    const outline = f.scene.getMeshByName("selected-conductor-outline")!;
    assert.equal(outline.isPickable, false);
    assert.equal(outline.isEnabled(), true);
    f.layer.setSelected(poleId);
    assert.ok(outline.isDisposed());
    assert.equal(f.scene.getMeshByName("selected-conductor-outline"), null);

    const offsets = setSceneOffset(EMPTY_SCENE_OFFSETS, fragmentId, { east: 2, north: 0, up: 10 });
    const withPole = setSceneOffset(offsets, poleId, { east: 0, north: 3, up: 2 });
    f.layer.setOffsets(withPole);
    assert.equal(pick(midpoint.x, midpoint.y), undefined);
    assert.equal(pick(midpoint.x, midpoint.y + 1), spanId);
    assert.equal(pick(2, 18), fragmentId);
    assert.equal(pick(0, 8), undefined);
    const moved = f.scene.getMeshByName("network-pole:survey-pole-west")!;
    assert.equal(moved.position.y, 8);
    assert.equal(moved.position.z > 2.9, true);
    assert.equal(f.scene.getMeshByName("network-conductors"), lines);
    const stroke = f.scene.getMeshByName("network-conductor-strokes")!;
    const strokePositions = stroke.getVerticesData(VertexBuffer.PositionKind)!;
    const pickingPositions = lines.getVerticesData(VertexBuffer.PositionKind)!;
    for (let index = 0; index < pickingPositions.length / 3; index++) {
      assert.ok(Vector3.Distance(Vector3.FromArray(strokePositions, index * 6), Vector3.FromArray(pickingPositions, index * 3)) < 1e-5);
    }
    const restored = setSceneOffset(withPole, fragmentId, IMPORTED_POSITION);
    f.layer.setOffsets(restored);
    assert.equal(pick(0, 8), fragmentId);
    assert.equal(restored.has(fragmentId), false);
    assert.equal(moved.position.y, 8);
    f.layer.setOffsets(EMPTY_SCENE_OFFSETS);
    assert.equal(moved.position.y, 6);
    assert.equal(pick(midpoint.x, midpoint.y), spanId);

    f.layer.setOffsets(withPole);
    f.navigation.controller.focusLocation({ longitude: -105.2501, latitude: 39.75, elevation: 1695 });
    f.layer.update();
    const rebasedPositions = f.scene.getMeshByName("network-conductors")!.getVerticesData(VertexBuffer.PositionKind)!;
    const movedTop = f.scene.getMeshByName("network-pole-head:survey-pole-west")!.position;
    assert.ok(Vector3.Distance(Vector3.FromArray(rebasedPositions), movedTop) < 1e-5);
    assert.equal(movedTop.y, 19);
    f.layer.setVisibility({ trees: true, treeBounds: false, poles: true, lines: false });
    assert.equal(pick(0, 8), undefined);
  } finally { f.dispose(); }
});

test("3D measurement marks endpoints, rebases and clears with selection or layer visibility", async () => {
  const f = await fixture();
  try {
    f.layer.setAssets(f.assets);
    const start = { longitude: -105.25, latitude: 39.75, elevation: 1703 };
    const end = { longitude: -105.24997, latitude: 39.7501, elevation: 1710 };
    const color = new Color3(0.1, 0.2, 0.3);
    f.layer.setMeasurementColor(color);
    f.layer.setMeasurement({ start, end, assetIds: [assetSceneId("survey-pole-west"), assetSceneId("survey-span")] });
    const mesh = f.scene.getMeshByName("network-measurement")!;
    assert.equal(mesh.isEnabled(), true);
    assert.equal(mesh.isPickable, false);
    assert.deepEqual("color" in mesh && mesh.color, color);
    function assertEndpoints() {
      const points = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      assert.equal(points.length, 42, "one segment and three endpoint strokes at each end");
      const frame = f.navigation.getFrame();
      assert.ok(Vector3.Distance(Vector3.FromArray(points), frame.toWorld(start)) < 1e-5);
      assert.ok(Vector3.Distance(Vector3.FromArray(points, 3), frame.toWorld(end)) < 1e-5);
    }
    assertEndpoints();
    f.navigation.controller.focusLocation({ longitude: -105.2501, latitude: 39.75, elevation: 1697 });
    f.layer.update();
    assertEndpoints();
    f.layer.setVisibility({ trees: true, treeBounds: false, poles: true, lines: false });
    assert.equal(mesh.isEnabled(), false);
    f.layer.setVisibility({ trees: true, treeBounds: false, poles: true, lines: true });
    assert.equal(mesh.isEnabled(), true);
    f.layer.setMeasurement(null);
    assert.equal(mesh.isEnabled(), false);
    f.layer.dispose();
    assert.equal(f.scene.getMeshByName("network-measurement"), null);
  } finally { f.dispose(); }
});

test("unchanged polls reuse resources; origin rebase preserves geography; replacements and disposal release everything", async () => {
  const f = await fixture();
  try {
    f.layer.setAssets(f.assets);
    const original = f.scene.getMeshByName("network-conductors");
    const activeMeshes = f.scene.meshes.length;
    const activeGeometries = f.scene.geometries.length;
    f.layer.setAssets(structuredClone(f.assets));
    assert.equal(f.scene.getMeshByName("network-conductors"), original);
    for (let i = 0; i < 10; i++) {
      f.navigation.controller.focusLocation({ longitude: -105.25 + i * 0.001, latitude: 39.75, elevation: 1700 + i });
      f.layer.update();
      const pole = f.assets.find(asset => asset.kind === "power_pole")!;
      const mesh = f.scene.getMeshByName(`network-pole:${pole.assetId}`)!;
      const base = Vector3.TransformCoordinates(new Vector3(0, -0.5, 0), mesh.computeWorldMatrix(true));
      const coordinate = f.navigation.getFrame().toCoordinate(base);
      assert.ok(Math.abs(coordinate.longitude - pole.base.lon) < 1e-8);
      assert.ok(Math.abs(coordinate.elevation! - pole.base.elevationM) < 1e-5);
      assert.equal(f.scene.meshes.length, activeMeshes);
      assert.equal(f.scene.geometries.length, activeGeometries);
      f.layer.setAssets([]);
      assert.deepEqual(f.scene.meshes.map(mesh => mesh.name).sort(),
        [
          "network-pole-head-template", "network-pole-template", "network-tree-bounds-template",
          "network-tree-envelope-template", "network-tree-trunk-template",
        ]);
      f.layer.setAssets(f.assets);
    }
    f.layer.dispose();
    assert.equal(f.scene.meshes.length, f.baseline.meshes);
    assert.equal(f.scene.materials.length, f.baseline.materials);
    assert.equal(f.scene.geometries.length, f.baseline.geometries);
  } finally { f.dispose(); }
});

test("review highlights only matching trees, follows visibility, and releases overlays when closed", async () => {
  const f = await fixture();
  try {
    const tree: DigitalTwinTreeAsset = {
      kind: "tree", regionId: "golden-co", assetId: "review", location: { lon: -105.25, lat: 39.75 },
      species: null, heightM: 8, canopyRadiusM: 1, sourceRef: null,
      segmentation: { bounds: [-105.25001, 39.74999, 1706, -105.24999, 39.75001, 1711], pointCount: 100 },
    };
    const assets = [...f.assets, tree];
    f.layer.setAssets(assets);
    f.layer.setVisibility({ lines: true, poles: true, trees: true, treeBounds: true });
    const baseline = f.scene.meshes.length;
    const regular = f.scene.getMeshByName("network-tree-bounds:review")!;
    const review = reviewCrownGaps(assets, EMPTY_SCENE_OFFSETS, 3);
    const color = Color3.Red();
    for (let i = 0; i < 3; i++) {
      f.layer.setReview(review, color);
      const stroke = f.scene.getMeshByName("review-conductors")!;
      const marked = f.scene.getMeshByName("review-crown:asset:review")!;
      assert.ok(!stroke.isPickable && !marked.isPickable && !regular.isEnabled());
      f.layer.setVisibility({ lines: false, poles: true, trees: false, treeBounds: true });
      assert.ok(!stroke.isEnabled() && !marked.isEnabled());
      f.layer.setVisibility({ lines: true, poles: true, trees: true, treeBounds: true });
      assert.ok(stroke.isEnabled() && marked.isEnabled());
      f.layer.setReview(undefined, color);
      assert.equal(f.scene.meshes.length, baseline);
      assert.ok(regular.isEnabled());
    }
  } finally { f.dispose(); }
});

test("regional rendering rejects mixed ownership and duplicate asset identities", async () => {
  const f = await fixture();
  try {
    assert.throws(() => selectTwinNetworkAssets(f.assets, "another-region"), /another region/);
    assert.throws(() => selectTwinNetworkAssets([...f.assets, f.assets[0]], "golden-co"), /duplicate/);
  } finally { f.dispose(); }
});


test("segmented trees use only measured WGS84/elevation envelopes and shared geometry", async () => {
  const f = await fixture();
  try {
    const tree = { kind: "tree" as const, assetId: "measured-tree", regionId: "golden-co",
      location: { lon: -105.25, lat: 39.75 }, heightM: 999, canopyRadiusM: 999, species: null,
      sourceRef: "point-cloud:golden:v1:tree:1", segmentation: { bounds: [-105.2501, 39.7499, 1703, -105.2499, 39.7501, 1718] as [number, number, number, number, number, number], pointCount: 812 } };
    const unsegmented = { ...tree, assetId: "inventory-only", heightM: 10, canopyRadiusM: 3, segmentation: null };
    const parsed = await fetchDigitalTwinAssets("http://engine.test", "golden-co", {
      fetchImpl: async () => Response.json([tree, { ...tree, assetId: "second-tree" }, unsegmented].map(asset => ({
        kind: asset.kind, asset_id: asset.assetId, region_id: asset.regionId, location: asset.location,
        species: asset.species, height_m: asset.heightM, canopy_radius_m: asset.canopyRadiusM, source_ref: asset.sourceRef,
        segmentation: asset.segmentation && { bounds: asset.segmentation.bounds, point_count: asset.segmentation.pointCount },
      }))),
    });
    const assets = selectTwinNetworkAssets([...f.assets, ...parsed], "golden-co");
    assert.equal(assets.length, f.assets.length + 3);
    f.layer.setAssets(assets);
    const model = f.scene.getMeshByName("network-tree:inventory-only")!;
    assert.equal(model.metadata.representation, "inventory-model");
    assert.equal(f.scene.getMeshByName("network-tree-bounds:inventory-only"), null);
    assert.deepEqual(model.scaling.asArray(), [6, 6, 6]);
    f.layer.setSurfaceHeight({ revision: 1, sample: () => 1700 });
    assert.equal(f.navigation.getFrame().toCoordinate(model.position).elevation, 1707);
    const mesh = f.scene.getMeshByName("network-tree:measured-tree")!;
    const second = f.scene.getMeshByName("network-tree:second-tree")!;
    f.layer.setCapturedSurvey({ datasetId: "golden", version: "v2" });
    assert.equal(mesh.isVisible, true);
    f.layer.setCapturedSurvey({ datasetId: "golden", version: "v1" });
    assert.equal(mesh.isVisible, false);
    assert.equal(mesh.isEnabled(), true);
    assert.equal(model.isVisible, true);
    f.layer.setOffsets(setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId(tree.assetId), { east: 1, up: 0, north: 0 }));
    assert.equal(mesh.isVisible, true);
    assert.equal(second.isVisible, false);
    f.layer.setOffsets(EMPTY_SCENE_OFFSETS);
    assert.equal(mesh.isVisible, false);
    f.layer.setCapturedSurvey(null);
    assert.equal(mesh.isVisible, true);
    assert.equal(mesh.geometry, second.geometry, "instances must share native envelope geometry");
    assert.equal(mesh.material, second.material);
    assert.equal(mesh.material?.wireframe, false);
    assert.deepEqual(mesh.metadata, { assetId: tree.assetId, regionId: tree.regionId, kind: "tree", sourceRef: tree.sourceRef,
      representation: "measured-envelope", segmentation: tree.segmentation });
    const assertBounds = () => {
      const matrix = f.scene.getMeshByName("network-tree:measured-tree")!.computeWorldMatrix(true);
      const corners = [new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5)]
        .map(corner => f.navigation.getFrame().toCoordinate(Vector3.TransformCoordinates(corner, matrix)));
      assert.ok(Math.abs(corners[0].longitude - tree.segmentation.bounds[0]) < 1e-8);
      assert.ok(Math.abs(corners[0].latitude - tree.segmentation.bounds[1]) < 1e-8);
      assert.ok(Math.abs(corners[0].elevation! - 1703) < 1e-5);
      assert.ok(Math.abs(corners[1].longitude - tree.segmentation.bounds[3]) < 1e-8);
      assert.ok(Math.abs(corners[1].latitude - tree.segmentation.bounds[4]) < 1e-8);
      assert.ok(Math.abs(corners[1].elevation! - 1718) < 1e-5);
    };
    assertBounds();
    f.layer.setAssets(structuredClone(assets));
    assert.equal(f.scene.getMeshByName("network-tree:measured-tree"), mesh);
    f.layer.setVisibility({ trees: false, treeBounds: false, poles: true, lines: false });
    assert.equal(mesh.isEnabled(), false);
    assert.equal(f.scene.getMeshByName("network-pole:survey-pole-west")!.isEnabled(), true);
    assert.equal(f.scene.getMeshByName("network-conductors")!.isEnabled(), false);
    f.navigation.controller.focusLocation({ longitude: -105.24, latitude: 39.76, elevation: 1690 });
    f.layer.update();
    assertBounds();
    assert.equal(f.scene.getMeshByName("network-tree:measured-tree")!.isEnabled(), false);
    f.layer.setVisibility({ trees: true, treeBounds: false, poles: false, lines: true });
    assert.equal(f.scene.getMeshByName("network-tree:measured-tree")!.isEnabled(), true);
    assert.equal(f.scene.getMeshByName("network-pole:survey-pole-west")!.isEnabled(), false);
    assert.equal(f.scene.getMeshByName("network-conductors")!.isEnabled(), true);
    f.layer.dispose();
    assert.equal(f.scene.meshes.length, f.baseline.meshes);
    assert.equal(f.scene.materials.length, f.baseline.materials);
    assert.equal(f.scene.geometries.length, f.baseline.geometries);
  } finally { f.dispose(); }
});

test("tree bounds follow the measured crown and trunks follow sampled ground", async () => {
  const f = await fixture();
  try {
    const tree = {
      kind: "tree", assetId: "modeled-tree", regionId: "golden-co",
      location: { lon: -105.25, lat: 39.75 }, heightM: 15, canopyRadiusM: 2, species: null,
      sourceRef: "native-survey", segmentation: { bounds: [-105.2501, 39.7499, 1703, -105.2499, 39.7501, 1718], pointCount: 82 },
    } as const;
    let elevation = 1696;
    const sampleGround = (longitude: number) => elevation + (longitude - tree.location.lon) * 10_000;
    const surface = { revision: 0, sample: sampleGround };
    f.layer.setSurfaceHeight(surface);
    f.layer.setAssets([...f.assets, { ...tree, segmentation: { ...tree.segmentation, bounds: [...tree.segmentation.bounds] } }]);

    const meshByRole = (role = "") => f.scene.getMeshByName(`network-tree${role}:modeled-tree`)!;
    const crown = meshByRole();
    const bounds = meshByRole("-bounds");
    const trunk = meshByRole("-trunk");
    const positions = trunk.getVerticesData(VertexBuffer.PositionKind)!;
    const colors = trunk.getVerticesData(VertexBuffer.ColorKind)!;
    assert.equal(colors.length / 4, positions.length / 3);
    assert.ok(new Set(colors).size > 8, "bark has tonal variation");
    let rootRadius = 0, midRadius = 0, branchReach = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const radius = Math.hypot(positions[i], positions[i + 2]);
      const y = positions[i + 1];
      assert.ok(y >= -0.5 && y <= 0.5, "all modeled geometry stays between the base and attachment");
      if (y === -0.5) rootRadius = Math.max(rootRadius, radius);
      if (y === 0) midRadius = Math.max(midRadius, radius);
      if (y > 0.25) branchReach = Math.max(branchReach, radius);
    }
    assert.ok(rootRadius > midRadius && midRadius > 0);
    assert.ok(branchReach > rootRadius);
    const coordinate = (mesh: typeof crown, x: number, y: number, z: number) =>
      f.navigation.getFrame().toCoordinate(Vector3.TransformCoordinates(new Vector3(x, y, z), mesh.computeWorldMatrix(true)));
    const assertRooted = () => {
      const ground = coordinate(meshByRole("-trunk"), 0, -0.5, 0);
      const crownCenter = coordinate(meshByRole(), 0, 0, 0);
      assert.ok(Math.abs(ground.longitude - crownCenter.longitude) < 1e-10);
      assert.ok(Math.abs(ground.latitude - crownCenter.latitude) < 1e-10);
      assert.ok(Math.abs(ground.elevation! - sampleGround(ground.longitude)) < 1e-5);
    };

    assert.equal(crown.isEnabled(), true);
    assert.equal(bounds.isEnabled(), false);
    assert.equal(bounds.isPickable, false);
    assert.equal(bounds.getTotalIndices(), 24);
    assert.equal(trunk.isEnabled(), true);
    assertRooted();
    assert.equal(coordinate(crown, 0, -0.5, 0).elevation, 1703);
    f.layer.setVisibility({ trees: true, treeBounds: true, poles: true, lines: true });
    assert.equal(bounds.isEnabled(), true);
    assert.deepEqual(coordinate(bounds, -0.5, -0.5, -0.5), coordinate(crown, -0.5, -0.5, -0.5));
    assert.deepEqual(coordinate(bounds, 0.5, 0.5, 0.5), coordinate(crown, 0.5, 0.5, 0.5));

    const treeId = assetSceneId(tree.assetId);
    const shifted = setSceneOffset(EMPTY_SCENE_OFFSETS, treeId, { east: 5, north: 3, up: 4 });
    f.layer.setOffsets(shifted);
    assert.equal(coordinate(bounds, 0, -0.5, 0).elevation, 1707);
    assertRooted();
    f.layer.setOffsets(EMPTY_SCENE_OFFSETS);
    assert.equal(coordinate(bounds, 0, -0.5, 0).elevation, 1703);
    assertRooted();

    elevation = 1720;
    f.layer.update();
    assert.equal(trunk.isEnabled(), true, "unmodified terrain revision keeps the last sample");
    surface.revision++;
    f.layer.update();
    assert.equal(trunk.isEnabled(), false, "higher terrain cannot produce an inverted model");
    assert.equal(bounds.isEnabled(), true);

    elevation = 1694;
    surface.revision++;
    f.navigation.controller.focusLocation({ longitude: -105.24, latitude: 39.76, elevation: 1690 });
    f.layer.update();
    assertRooted();
    assert.equal(meshByRole("-trunk").isEnabled(), true);
    assert.equal(meshByRole("-bounds").isEnabled(), true);
    f.layer.setVisibility({ trees: false, treeBounds: true, poles: true, lines: true });
    for (const role of ["", "-bounds", "-trunk"]) assert.equal(meshByRole(role).isEnabled(), false);
    f.layer.dispose();
    assert.equal(f.scene.meshes.length, f.baseline.meshes);
    assert.equal(f.scene.materials.length, f.baseline.materials);
    assert.equal(f.scene.geometries.length, f.baseline.geometries);
  } finally { f.dispose(); }
});
