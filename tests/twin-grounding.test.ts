import assert from "node:assert/strict";
import { test } from "node:test";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { Scene } from "@babylonjs/core/scene";
import { createTwinCamera, TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createGroundShadows } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/ground-shadows";
import { DEFAULT_WEATHER_SETTINGS } from "../packages/ui/src/components/weather/types";
import { NETWORK_RENDERING_GROUP, setSurveyDepth, SURVEY_RENDERING_GROUP } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/rendering-groups";
import { createTwinSky } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/sky";
import { createBuildingGeometry, createBuildingTile } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/reference/buildings";
import { referenceTileFeatures, type ReferenceFeature } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/reference/vector-data";

test("contact shadows follow surveyed lean and slopes, respond to sunlight and respect visibility", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  const sun = new DirectionalLight("terrain-sun", new Vector3(0.8, -0.6, 0), scene);
  const source = CreateSphere("template", { diameter: 1 }, scene);
  const pole = source.createInstance("pole"), crown = source.createInstance("tree");
  pole.scaling.set(0.2, 10, 0.2);
  pole.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 6);
  crown.position.set(20, 10, 5);
  crown.scaling.setAll(6);
  const slope = (point: Vector3) => point.x * 0.1 + point.z * 0.2;
  let samples = 0, coverage = true;
  const shadows = createGroundShadows(scene, point => { samples++; return coverage ? slope(point) : undefined; });
  try {
    shadows.update([pole], [{ crown, grounded: true }]);
    const poles = scene.getMeshByName("pole-contact-shadows")!, trees = scene.getMeshByName("tree-contact-shadows")!;
    const vertices = () => poles.getVerticesData(VertexBuffer.PositionKind)!;
    assert.ok(poles.isEnabled() && trees.isEnabled());
    assert.equal(trees.isPickable, false);
    assert.equal(trees.getVerticesData(VertexBuffer.PositionKind)![0], 20);
    const positions = vertices();
    assert.ok(Math.abs(positions[0] - 2.5) < 1e-5);
    for (let i = 0; i < positions.length; i += 3) {
      const point = Vector3.FromArray(positions, i);
      assert.ok(Math.abs(point.y - slope(point) - 0.035) < 1e-5);
    }
    assert.equal(poles.getVerticesData(VertexBuffer.ColorKind)![7], 0);
    const before = samples;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    assert.equal(samples, before, "camera frames must not resample terrain");
    sun.direction.x = -0.8;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    assert.ok(vertices()[3] < positions[3]);
    shadows.setVisibility({ trees: false, poles: true });
    assert.ok(trees.isDisposed() && poles.isEnabled());
    shadows.setVisible(false);
    assert.ok(poles.isDisposed());
    coverage = false;
    shadows.setVisible(true);
    assert.equal(scene.getMeshByName("pole-contact-shadows"), null);
    coverage = true;
    shadows.update([pole], []);
    assert.ok(scene.getMeshByName("pole-contact-shadows"));
    shadows.dispose();
    assert.equal(scene.getMeshByName("pole-contact-shadows"), null);
  } finally { scene.dispose(); engine.dispose(); }
});

test("engineering and risk keep poles and spans visible through the canopy", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  try {
    for (const mode of ["engineering", "risk", "realistic"] as const) {
      setSurveyDepth(scene, mode, true);
      assert.ok(NETWORK_RENDERING_GROUP > SURVEY_RENDERING_GROUP);
      assert.equal(scene.getAutoClearDepthStencilSetup(NETWORK_RENDERING_GROUP).autoClear, mode !== "realistic");
    }
  } finally { scene.dispose(); engine.dispose(); }
});

test("regional terrain cannot bury surveyed wires when the scan ground is unavailable", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  const clearsDepth = () => scene.getAutoClearDepthStencilSetup(SURVEY_RENDERING_GROUP).autoClear;
  try {
    setSurveyDepth(scene, "realistic", false);
    assert.equal(clearsDepth(), true);
    setSurveyDepth(scene, "realistic", true);
    assert.equal(clearsDepth(), false);
    for (const mode of ["engineering", "risk"] as const) {
      setSurveyDepth(scene, mode, true);
      assert.equal(clearsDepth(), false);
    }
    setSurveyDepth(scene, "realistic", false);
    assert.equal(clearsDepth(), true);
  } finally { scene.dispose(); engine.dispose(); }
});

test("the lit horizon fades distant ground while Plan and isolated surveys keep their original colors", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  const navigation = createTwinCamera(scene, { resize() {}, setActive() {} });
  let visible = true;
  const { camera } = navigation;
  camera.mode = Camera.PERSPECTIVE_CAMERA;
  const grade = { style: {} } as HTMLElement;
  const weather = { ...DEFAULT_WEATHER_SETTINGS, mode: "auto" as const };
  const sky = createTwinSky(scene, camera, () => visible, () => weather, navigation.controller.getCenter, grade);
  try {
    assert.ok(scene.getLightByName("sky-fill")!.intensity > 0);
    assert.equal(grade.style.opacity, "0");
    assert.ok(scene.getLightByName("terrain-sun")!.intensity > 0);
    assert.ok(scene.fogEnabled && scene.fogStart >= 4 * camera.radius && scene.fogStart >= 600 && scene.fogEnd > scene.fogStart);
    assert.equal(scene.getMeshByName("twin-sky")!.applyFog, false);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    assert.equal(scene.fogEnabled, false);
    camera.mode = Camera.PERSPECTIVE_CAMERA;
    visible = false;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    assert.equal(scene.fogEnabled, false);
    sky.dispose();
    assert.equal(scene.lights.length, 0);
  } finally { navigation.dispose(); scene.dispose(); engine.dispose(); }
});

const tile = { x: 32768, y: 32768, z: 16, key: "16/32768/32768" };
const frame = new TwinLocalFrame({ latitude: 0, longitude: 0, elevation: 1700 });
const settings = { buildings: true, roads: true, boundaries: true, parks: true, water: true,
  roadLabels: true, placeLabels: true, waterLabels: true, poiLabels: true };
const ring = (a: number, b: number) => [{ x: a, y: a }, { x: b, y: a }, { x: b, y: b }, { x: a, y: b }, { x: a, y: a }];
const building: ReferenceFeature = { layer: "building", type: 3,
  properties: { extrude: "true", height: 12, min_height: 3 }, paths: [ring(0.4, 0.6), ring(0.45, 0.55).reverse()] };

test("Streets height and min_height create terrain-relative walls and a roof with a courtyard", () => {
  const geometry = createBuildingGeometry([building], tile, frame, settings, { sample: () => 1704 })!;
  const vertices = geometry.positions!;
  const heights = new Set(Array.from(vertices).filter((_, i) => i % 3 === 1));
  assert.deepEqual(heights, new Set([7, 16]));
  assert.equal(geometry.indices!.length / 3, 16 + 8, "outer and courtyard walls plus eight roof triangles");
  assert.equal(geometry.normals!.at(-2), 1);
  const unsupported: ReferenceFeature["properties"][] = [
    { extrude: "false", height: 12 }, { extrude: "true" }, { extrude: "true", height: 2, min_height: 3 },
  ];
  for (const properties of unsupported) {
    assert.equal(createBuildingGeometry([{ ...building, properties }], tile, frame, settings), undefined);
  }
  assert.equal(createBuildingGeometry([building], tile, frame, { ...settings, buildings: false }), undefined);
});

test("buildings retain shaded footings and muted slate roofs through terrain loading and rebasing", () => {
  const house = { ...building, properties: { extrude: true, height: 8 }, paths: [ring(0.4, 0.6)] };
  let sample = 0;
  const data = createBuildingGeometry([house], tile, frame, settings, { sample: () => ++sample === 1 ? 1710 : undefined })!;
  const colors = data.colors!;
  assert.equal(colors.length / 4, data.positions!.length / 3);
  assert.equal(data.positions![1], 10, "missing edge samples use the building datum");
  assert.ok(colors[0] < colors[4], "the footing is darker than the eaves");
  const roof = colors.length - 4;
  assert.ok(colors[roof] < colors[roof + 2] && colors[roof + 2] < 0.55, "a subdued blue-gray roof");
  const shifted = new TwinLocalFrame({ ...frame.origin, longitude: 0.01 });
  assert.deepEqual(createBuildingGeometry([house], tile, shifted, settings)!.colors, colors);
  const other = createBuildingGeometry([{ ...house, paths: [ring(0.1, 0.2)] }], tile, frame, settings)!;
  assert.notEqual(other.colors![roof], colors[roof]);
});

test("overzoom children clip shared buildings without interior walls and dispose them on hide", () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  const material = new StandardMaterial("test", scene);
  try {
    const child = { x: 65536, y: 65536, z: 17, key: "17/65536/65536" };
    const features = referenceTileFeatures([{ ...building, paths: [ring(0.4, 0.6)] }], tile, child);
    const resource = createBuildingTile(scene, child, features, material);
    resource.update(true, frame, settings);
    const mesh = scene.meshes[0];
    assert.equal(mesh.isPickable, false);
    assert.equal(mesh.getTotalIndices() / 3, 6, "two walls and a quarter roof");
    const original = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    assert.equal(mesh.renderingGroupId, 0, "a ridge must occlude buildings beyond it");
    resource.update(true, frame, settings);
    assert.equal(mesh.getVerticesData(VertexBuffer.PositionKind), original);
    resource.update(true, new TwinLocalFrame({ ...frame.origin, elevation: 1500, longitude: 0.01 }), settings);
    assert.notEqual(mesh.getVerticesData(VertexBuffer.PositionKind)![0], original[0]);
    resource.update(false, frame, settings);
    assert.equal(scene.meshes.length, 0);
    resource.update(true, frame, settings);
    resource.dispose();
    assert.equal(scene.geometries.length, 0);
  } finally { scene.dispose(); engine.dispose(); }
});
