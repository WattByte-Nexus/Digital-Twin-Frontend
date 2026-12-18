import assert from "node:assert/strict";
import { test } from "node:test";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createTwinCamera, TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createReferenceGrid } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/reference-grid";

function fixture() {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
  const scene = new Scene(engine);
  let resized = 0;
  let active = true;
  const navigation = createTwinCamera(scene, { resize: () => { resized++; }, setActive: (value) => { active = value; } });
  return { engine, scene, ...navigation, resized: () => resized, active: () => active, cleanup: () => { navigation.dispose(); scene.dispose(); engine.dispose(); } };
}

test("local east/north coordinates round-trip elevation and cross the date line locally", () => {
  const frame = new TwinLocalFrame({ longitude: 179.99, latitude: 40, elevation: 1000 });
  const location = { longitude: -179.99, latitude: 40.01, elevation: 1012 };
  const position = frame.toWorld(location);
  assert.ok(position.x > 1_000 && position.x < 2_000);
  assert.ok(position.z > 1_000 && position.z < 1_200);
  assert.equal(position.y, 12);
  const restored = frame.toCoordinate(position);
  assert.ok(Math.abs(restored.longitude - location.longitude) < 1e-9);
  assert.ok(Math.abs(restored.latitude - location.latitude) < 1e-9);
  assert.equal(restored.elevation, location.elevation);
});

test("focus rebases around geographic coordinates and pan changes the returned location", () => {
  const f = fixture();
  try {
    f.controller.focusLocation({ longitude: -105.2, latitude: 40, elevation: 1700 });
    assert.equal(f.camera.target.length(), 0);
    f.camera.setTarget(new Vector3(100, 0, 100));
    const center = f.controller.getCenter();
    assert.ok(center.longitude > -105.2);
    assert.ok(center.latitude > 40);
    assert.equal(center.elevation, 1700);
    f.camera.movement.panAccumulatedPixels.setAll(100);
    f.controller.focusLocation({ longitude: -104, latitude: 39 });
    assert.equal(f.camera.movement.panAccumulatedPixels.length(), 0);
    assert.deepEqual(f.controller.getCenter(), { longitude: -104, latitude: 39, elevation: 0 });
  } finally { f.cleanup(); }
});

test("reset view restores location, scale and north while preserving the selected view mode", () => {
  const f = fixture();
  try {
    const home = { longitude: -105.2211, latitude: 39.7555 };
    for (const mode of ["3d", "plan"] as const) {
      f.controller.setViewMode(mode);
      f.controller.focusLocation({ longitude: 130, latitude: -30 });
      f.controller.zoomBy(4);
      f.camera.alpha = 1;
      f.camera.inertialRadiusOffset = 10;
      f.camera.movement.panAccumulatedPixels.setAll(100);
      f.controller.resetView(home);
      assert.ok(Math.abs(f.controller.getCenter().longitude - home.longitude) < 1e-9);
      assert.equal(f.controller.getCenter().latitude, home.latitude);
      assert.equal(f.camera.radius, 1000);
      assert.equal(f.camera.alpha, -Math.PI / 2);
      assert.equal(f.camera.beta, mode === "plan" ? 0.01 : Math.PI / 3);
      assert.equal(f.camera.mode, mode === "plan" ? Camera.ORTHOGRAPHIC_CAMERA : Camera.PERSPECTIVE_CAMERA);
      assert.equal(f.camera.inertialRadiusOffset, 0);
      assert.equal(f.camera.movement.panAccumulatedPixels.length(), 0);
    }
    f.controller.setViewMode("3d");
    assert.equal(f.camera.beta, Math.PI / 3);
  } finally { f.cleanup(); }
});

test("both poles support focus, geographic bounds and finite local navigation", () => {
  const f = fixture();
  try {
    for (const latitude of [-90, 90]) {
      const origin = { longitude: 45, latitude, elevation: 20 };
      f.controller.focusLocation(origin);
      assert.deepEqual(f.controller.getCenter(), origin);
      const frame = new TwinLocalFrame(origin);
      const nearby = { longitude: 60, latitude: latitude > 0 ? 89.999 : -89.999, elevation: 30 };
      const world = frame.toWorld(nearby);
      assert.ok(world.length() > 100 && world.length() < 120);
      const restored = frame.toCoordinate(world);
      assert.ok(Math.abs(restored.longitude - nearby.longitude) < 1e-6);
      assert.ok(Math.abs(restored.latitude - nearby.latitude) < 1e-6);
      assert.equal(restored.elevation, 30);
      f.camera.setTarget(new Vector3(100, 0, 100));
      const panned = f.controller.getCenter();
      assert.ok(Number.isFinite(panned.longitude) && Number.isFinite(panned.latitude));
      assert.ok(Math.abs(panned.latitude) < 90 && Math.abs(panned.latitude) > 89.99);
      f.controller.focusBounds({ west: 40, east: 50, south: Math.min(latitude, nearby.latitude), north: Math.max(latitude, nearby.latitude) });
      assert.ok(Number.isFinite(f.camera.radius));
      assert.ok(Math.abs(f.controller.getCenter().latitude) > 89.99);
    }
  } finally { f.cleanup(); }
});

test("distant pan rebases before rendering while preserving geographic center and camera pose", () => {
  const f = fixture();
  try {
    f.controller.focusLocation({ longitude: -105.2211, latitude: 39.7555 });
    const originalFrame = f.getFrame();
    f.camera.setTarget(new Vector3(25_000, 0, 10_000), false, false, true);
    f.scene.render();
    assert.equal(f.getFrame(), originalFrame, "ordinary regional pan keeps a stable frame");
    for (const mode of ["3d", "plan"] as const) {
      f.controller.setViewMode(mode);
      f.camera.alpha = 0.75;
      f.camera.radius = 1_000;
      f.camera.setTarget(new Vector3(25_000_000, 0, 1_000), false, false, true);
      const center = f.controller.getCenter();
      const frame = f.getFrame();
      const { alpha, beta, radius } = f.camera;
      f.scene.render();
      assert.notEqual(f.getFrame(), frame);
      assert.equal(f.camera.target.length(), 0);
      assert.deepEqual(f.controller.getCenter(), center);
      assert.equal(f.camera.alpha, alpha);
      assert.equal(f.camera.beta, beta);
      assert.equal(f.camera.radius, radius);
      assert.equal(f.camera.mode, mode === "plan" ? Camera.ORTHOGRAPHIC_CAMERA : Camera.PERSPECTIVE_CAMERA);
    }
    f.camera.setTarget(new Vector3(100_001, 0, 0), false, false, true);
    f.camera.inertialPanningX = 5;
    f.camera.inertialAlphaOffset = 0.5;
    f.camera.movement.panAccumulatedPixels.setAll(100);
    f.controller.resize();
    assert.equal(f.camera.inertialPanningX, 0);
    assert.equal(f.camera.inertialAlphaOffset, 0);
    assert.equal(f.camera.movement.panAccumulatedPixels.length(), 0);
    assert.equal(f.camera.target.length(), 0);
  } finally { f.cleanup(); }
});

test("keyboard pan preserves radius and heading while geographic focus preserves the camera pose", () => {
  const f = fixture();
  try {
    f.camera.alpha = 0.25;
    f.camera.beta = 0.8;
    const { alpha, beta, radius } = f.camera;
    f.handleKey({ key: "ArrowRight", preventDefault() {} } as KeyboardEvent);
    assert.ok(f.camera.target.length() > 0);
    assert.equal(f.camera.alpha, alpha);
    assert.equal(f.camera.beta, beta);
    assert.equal(f.camera.radius, radius);
    f.controller.focusLocation({ longitude: 130, latitude: -30 });
    assert.equal(f.camera.alpha, alpha);
    assert.equal(f.camera.beta, beta);
    assert.equal(f.camera.radius, radius);
  } finally { f.cleanup(); }
});

test("bounds focus handles the date line and fits region corners in the tilted camera", () => {
  const f = fixture();
  try {
    f.controller.focusBounds({ west: 179.99, east: -179.99, south: 39.99, north: 40.01 });
    assert.equal(f.controller.getCenter().longitude, -180);
    assert.equal(f.controller.getCenter().latitude, 40);
    assert.ok(f.camera.radius > 1_000 && f.camera.radius < 10_000);
    f.scene.render();
    const frame = new TwinLocalFrame(f.controller.getCenter());
    const viewport = f.camera.viewport.toGlobal(800, 600);
    for (const longitude of [179.99, -179.99]) for (const latitude of [39.99, 40.01]) {
      const projected = Vector3.Project(frame.toWorld({ longitude, latitude }), Matrix.Identity(), f.scene.getTransformMatrix(), viewport);
      assert.ok(projected.x >= 0 && projected.x <= 800);
      assert.ok(projected.y >= 0 && projected.y <= 600);
    }
  } finally { f.cleanup(); }
});

test("plan mode preserves target and zoom; 3D restores tilt; north reset stops rotation", () => {
  const f = fixture();
  try {
    f.camera.beta = 0.9;
    f.camera.alpha = 0.3;
    f.controller.setViewMode("plan");
    assert.equal(f.camera.mode, Camera.ORTHOGRAPHIC_CAMERA);
    assert.equal(f.camera.lowerBetaLimit, f.camera.upperBetaLimit);
    const originalWidth = f.camera.orthoRight! - f.camera.orthoLeft!;
    f.controller.zoomBy(2);
    assert.equal(f.camera.orthoRight! - f.camera.orthoLeft!, originalWidth / 2);
    f.controller.setViewMode("3d");
    assert.equal(f.camera.mode, Camera.PERSPECTIVE_CAMERA);
    assert.equal(f.camera.beta, 0.9);
    f.camera.inertialAlphaOffset = 0.3;
    f.controller.resetNorth();
    assert.equal(f.camera.alpha, -Math.PI / 2);
    assert.equal(f.camera.inertialAlphaOffset, 0);
    f.controller.zoomBy(0);
    assert.ok(Number.isFinite(f.camera.radius));
    f.controller.zoomBy(1e20);
    assert.equal(f.camera.radius, f.camera.lowerRadiusLimit);
  } finally { f.cleanup(); }
});

test("invalid focus leaves camera state intact and lifecycle forwards explicit actions", () => {
  const f = fixture();
  try {
    const initialCenter = f.controller.getCenter();
    assert.throws(() => f.controller.focusLocation({ longitude: NaN, latitude: 40 }));
    assert.throws(() => f.controller.focusBounds({ west: -105, east: -104, south: 40, north: 39 }));
    assert.throws(() => f.controller.focusBounds({ west: 181, east: 182, south: 39, north: 40 }));
    assert.throws(() => f.controller.focusBounds({ west: -181, east: -179, south: 39, north: 40 }));
    assert.throws(() => f.controller.focusLocation({ longitude: 0, latitude: 91 }));
    assert.deepEqual(f.controller.getCenter(), initialCenter);
    f.controller.resize();
    assert.equal(f.resized(), 1);
    f.controller.setActive(false);
    assert.equal(f.active(), false);
    f.controller.setActive(true);
    assert.equal(f.active(), true);
  } finally { f.cleanup(); }
});

test("reference grid stays near a panned camera and scene disposal releases meshes", () => {
  const f = fixture();
  try {
    const grid = createReferenceGrid(f.scene, f.camera);
    f.camera.setTarget(new Vector3(10_000, 0, -20_000));
    f.scene.render();
    const reference = f.scene.getMeshByName("navigation-grid")!;
    const ground = f.scene.getMeshByName("reference-ground")!;
    assert.ok(Math.abs(reference.position.x - f.camera.target.x) <= reference.scaling.x / 2);
    assert.ok(Math.abs(reference.position.z - f.camera.target.z) <= reference.scaling.z / 2);
    assert.equal(ground.position.x, f.camera.target.x);
    assert.equal(ground.position.z, f.camera.target.z);
    grid.setImageryVisible(true);
    assert.equal(reference.isEnabled(), false);
    assert.equal(ground.isEnabled(), false, "reference ground must not compete with satellite imagery in the depth buffer");
    grid.setImageryVisible(false);
    assert.equal(reference.isEnabled(), true);
    assert.equal(ground.isEnabled(), true);
    assert.equal(f.scene.textures.length, 0);
    grid.dispose();
    f.scene.dispose();
    assert.equal(reference.isDisposed(), true);
    assert.equal(ground.isDisposed(), true);
  } finally { f.cleanup(); }
});


test("terrain tracking preserves zoom and geographic identity through height changes and rebasing", () => {
  const f = fixture();
  try {
    f.controller.focusLocation({ longitude: -105, latitude: 40 });
    const radius = f.camera.radius;
    f.setSurfaceHeight(() => 1730);
    f.scene.render();
    assert.equal(f.controller.getCenter().elevation, 1730);
    assert.equal(f.camera.radius, radius);
    f.controller.focusLocation(f.controller.getCenter());
    f.scene.render();
    assert.equal(f.camera.target.y, 0);
    assert.equal(f.controller.getCenter().elevation, 1730);
    f.setSurfaceHeight(undefined);
    assert.equal(f.camera.target.y, 0);
  } finally { f.cleanup(); }
});

test("zooming against the distance limit preserves terrain-safe tilt", () => {
  const f = fixture();
  try {
    f.setSurfaceHeight(() => 1730);
    f.camera.radius = f.camera.lowerRadiusLimit!;
    f.camera.beta = Math.acos(2 / f.camera.radius);
    f.scene.render();
    const { beta, radius } = f.camera;
    f.controller.zoomBy(1.2);
    assert.equal(f.camera.radius, radius);
    assert.equal(f.camera.beta, beta, "a blocked zoom must not tilt the view");
    f.controller.zoomBy(Number.MAX_VALUE);
    assert.equal(f.camera.radius, radius);
    assert.equal(f.camera.beta, beta);
  } finally { f.cleanup(); }
});

test("native camera bindings restore pan, right-drag rotate and Ctrl-drag rotate", () => {
  const f = fixture();
  try {
    const input = f.camera.movement.input;
    assert.equal(input.resolveInteraction("pointer", { button: 0 })?.interaction, "pan");
    assert.equal(input.resolveInteraction("pointer", { button: 2 })?.interaction, "rotate");
    assert.equal(input.resolveInteraction("pointer", { button: 0, modifiers: { ctrl: true } })?.interaction, "rotate");
    assert.equal(input.resolveInteraction("touch", { touchCount: 1 })?.interaction, "pan");
  } finally { f.cleanup(); }
});

test("following nearby spans keeps the local projection and saved views restore orbit and projection", () => {
  const f = fixture();
  try {
    f.controller.focusLocation({ longitude: -105, latitude: 40, elevation: 1600 });
    const frame = f.getFrame();
    f.controller.focusBounds({ west: -105, south: 40, east: -104.999, north: 40.001 }, 1610);
    assert.equal(f.getFrame(), frame);
    assert.ok(Math.abs(f.controller.getCenter().longitude + 104.9995) < 1e-8);
    f.camera.alpha = -0.85;
    f.camera.beta = 1.3;
    const pose = f.pose();
    f.controller.setViewMode("plan");
    f.controller.zoomBy(4);
    f.controller.resetNorth();
    f.restorePose(pose);
    assert.equal(f.camera.mode, Camera.PERSPECTIVE_CAMERA);
    assert.equal(f.camera.alpha, pose.alpha);
    assert.equal(f.camera.beta, pose.beta);
    assert.equal(f.camera.radius, pose.radius);
    assert.ok(Math.abs(f.controller.getCenter().longitude - pose.center.longitude) < 1e-8);
  } finally { f.cleanup(); }
});
