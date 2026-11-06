import assert from "node:assert/strict";
import { test } from "node:test";
import { pointToTile, pointToTileFraction } from "@mapbox/tilebelt";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createTwinCamera, TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createImageryTileVertexData, MERCATOR_LATITUDE_LIMIT, selectImageryTiles } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/tile-geometry";
import type { ImagerySource, ImageryTile } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/types";

const source: ImagerySource = { id: "test", urlTemplate: "https://example.test/{z}/{x}/{y}.png", tileSize: 256, minZoom: 0, maxZoom: 22, attribution: [] };
const tile = (x: number, y: number, z: number): ImageryTile => ({ x, y, z, key: `${z}/${x}/${y}` });

function fixture() {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 4 });
  const scene = new Scene(engine);
  const navigation = createTwinCamera(scene, { resize() {}, setActive() {} });
  navigation.controller.focusLocation({ longitude: -105.2211, latitude: 39.7555 });
  return { ...navigation, engine, scene, cleanup: () => { navigation.dispose(); scene.dispose(); engine.dispose(); } };
}

function assertNear(actual: number, expected: number, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

test("imagery vertices follow Mercator raster rows with north-up UVs and upward ground normals", () => {
  const frame = new TwinLocalFrame({ longitude: 0, latitude: 60, elevation: 100 });
  const data = createImageryTileVertexData(tile(2, 1, 2), frame);
  const stride = Math.sqrt(data.positions!.length / 3);
  for (let row = 0; row < stride; row++) for (let column = 0; column < stride; column++) {
    const index = row * stride + column;
    const coordinate = frame.toCoordinate(Vector3.FromArray(data.positions!, index * 3));
    const [x, y] = pointToTileFraction(coordinate.longitude, coordinate.latitude, 2);
    assertNear(x, 2 + column / (stride - 1));
    assertNear(y, 1 + row / (stride - 1));
    assertNear(data.uvs![index * 2], column / (stride - 1));
    assertNear(data.uvs![index * 2 + 1], 1 - row / (stride - 1));
    assert.equal(data.positions![index * 3 + 1], 0);
    assert.deepEqual(Array.from(data.normals!.slice(index * 3, index * 3 + 3)), [0, 1, 0]);
  }
});

test("neighbors share exact vertices at east/west, north/south and date-line edges", () => {
  const frame = new TwinLocalFrame({ longitude: 179.99, latitude: 40 });
  for (const [left, right] of [[tile(1022, 388, 10), tile(1023, 388, 10)], [tile(1023, 388, 10), tile(0, 388, 10)]]) {
    const a = createImageryTileVertexData(left, frame).positions!;
    const b = createImageryTileVertexData(right, frame).positions!;
    const stride = Math.sqrt(a.length / 3);
    for (let row = 0; row < stride; row++) {
      assert.deepEqual(Array.from(a.slice((row * stride + stride - 1) * 3, (row * stride + stride) * 3)), Array.from(b.slice(row * stride * 3, row * stride * 3 + 3)));
    }
  }
  const north = createImageryTileVertexData(tile(1023, 388, 10), frame).positions!;
  const south = createImageryTileVertexData(tile(1023, 389, 10), frame).positions!;
  const stride = Math.sqrt(north.length / 3);
  assert.deepEqual(Array.from(north.slice(-stride * 3)), Array.from(south.slice(0, stride * 3)));
});

test("low-zoom meshes never join across the projection antipode through the local map", () => {
  for (const origin of [{ longitude: 0, latitude: 0 }, { longitude: 67.01, latitude: 23.77 }, { longitude: 179.999, latitude: 0.7 }]) {
    const frame = new TwinLocalFrame(origin);
    let omitted = 0;
    for (const z of [0, 1, 2]) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) {
      const data = createImageryTileVertexData(tile(x, y, z), frame);
      assert.ok(Array.from(data.positions!).every(Number.isFinite));
      const subdivisions = Math.sqrt(data.positions!.length / 3) - 1;
      omitted += subdivisions ** 2 * 6 - data.indices!.length;
      for (let index = 0; index < data.indices!.length; index += 3) {
        const a = Vector3.FromArray(data.positions!, data.indices![index] * 3);
        const b = Vector3.FromArray(data.positions!, data.indices![index + 1] * 3);
        const c = Vector3.FromArray(data.positions!, data.indices![index + 2] * 3);
        assert.ok(Math.max(Vector3.Distance(a, b), Vector3.Distance(b, c), Vector3.Distance(c, a)) < Math.PI * 6_378_137);
      }
    }
    assert.ok(omitted > 0, "Undefined antipodal triangles must be omitted");
  }
});

test("selection covers visible ground pixels in plan, rotated and tilted views", () => {
  const f = fixture();
  try {
    for (const mode of ["plan", "3d"] as const) for (const bearing of [-Math.PI / 2, 0.4]) {
      f.controller.setViewMode(mode);
      f.camera.alpha = bearing;
      f.scene.render();
      const tiles = selectImageryTiles(f.camera, f.getFrame(), source);
      assert.ok(tiles.length > 0 && tiles.length <= 64);
      const keys = new Set(tiles.map((value) => value.key));
      for (const screenX of [8, 200, 400, 600, 792]) for (const screenY of [6, 150, 300, 450, 594]) {
        const near = Vector3.Unproject(new Vector3(screenX, screenY, 0), 800, 600, Matrix.Identity(), f.camera.getViewMatrix(), f.camera.getProjectionMatrix());
        const far = Vector3.Unproject(new Vector3(screenX, screenY, 1), 800, 600, Matrix.Identity(), f.camera.getViewMatrix(), f.camera.getProjectionMatrix());
        const direction = far.subtract(near);
        const world = near.add(direction.scale(-near.y / direction.y));
        const coordinate = f.getFrame().toCoordinate(world);
        assert.ok(tiles.some(tile => {
          const [x, y, z] = pointToTile(coordinate.longitude, coordinate.latitude, tile.z);
          return keys.has(`${z}/${x}/${y}`);
        }), `Missing ground at ${screenX},${screenY} in ${mode}`);
      }
    }
  } finally { f.cleanup(); }
});

test("selection respects resize, zoom, source bounds and a hard tile-count cap near the horizon", () => {
  const f = fixture();
  try {
    f.controller.setViewMode("plan");
    f.scene.render();
    const initial = selectImageryTiles(f.camera, f.getFrame(), source);
    f.engine.getRenderWidth = () => 1600;
    f.controller.resize();
    f.scene.render();
    const wide = selectImageryTiles(f.camera, f.getFrame(), source);
    assert.notDeepEqual(wide, initial);
    f.controller.zoomBy(8);
    f.scene.render();
    assert.ok(selectImageryTiles(f.camera, f.getFrame(), source)[0].z > initial[0].z);
    assert.ok(selectImageryTiles(f.camera, f.getFrame(), { ...source, maxZoom: 5 }).every((value) => value.z <= 5));
    f.controller.setViewMode("3d");
    f.camera.beta = Math.PI / 2 - 0.02;
    f.camera.radius = 20_000_000;
    f.scene.render();
    for (const constrained of [source, { ...source, minZoom: 18 }]) {
      const selected = selectImageryTiles(f.camera, f.getFrame(), constrained);
      assert.ok(selected.length > 0 && selected.length <= 64);
      assert.ok(selected.every((value) => value.z >= constrained.minZoom && value.z <= constrained.maxZoom));
      assert.equal(new Set(selected.map((value) => value.key)).size, selected.length);
    }
  } finally { f.cleanup(); }
});

test("selection covers elevated and depressed terrain with a margin beyond the viewport", () => {
  const f = fixture();
  try {
    // A nonzero origin also checks that elevations are converted into the local frame.
    f.controller.focusLocation({ longitude: -105.2211, latitude: 39.7555, elevation: 1700 });
    for (const bearing of [-Math.PI / 2, -0.8, 0.4]) for (const pitch of [Math.PI / 3, Math.PI / 2 - 0.2]) {
      f.camera.alpha = bearing;
      f.camera.beta = pitch;
      f.scene.render();
      const tiles = selectImageryTiles(f.camera, f.getFrame(), source, [1300, 1900]);
      assert.ok(tiles.length > 0 && tiles.length <= 64);
      for (const elevation of [1300, 1700, 1900]) {
        const groundY = elevation - (f.getFrame().origin.elevation ?? 0);
        for (const screenX of [-16, 8, 400, 792, 816]) for (const screenY of [150, 300, 450, 594, 612]) {
          const near = Vector3.Unproject(new Vector3(screenX, screenY, 0), 800, 600, Matrix.Identity(), f.camera.getViewMatrix(), f.camera.getProjectionMatrix());
          const far = Vector3.Unproject(new Vector3(screenX, screenY, 1), 800, 600, Matrix.Identity(), f.camera.getViewMatrix(), f.camera.getProjectionMatrix());
          const direction = far.subtract(near);
          const distance = (groundY - near.y) / direction.y;
          if (distance < 0) continue; // Sky rays do not intersect this surface in front of the camera.
          const world = near.add(direction.scale(distance));
          if (Math.max(Math.abs(world.x - f.camera.target.x), Math.abs(world.z - f.camera.target.z)) > f.camera.radius * 7) continue;
          const coordinate = f.getFrame().toCoordinate(world);
          assert.ok(tiles.some(tile => {
            const [x, y] = pointToTile(coordinate.longitude, coordinate.latitude, tile.z);
            return tile.x === x && tile.y === y;
          }), `Missing terrain at ${screenX},${screenY}, elevation ${elevation}, bearing ${bearing}, pitch ${pitch}`);
        }
      }
    }
  } finally { f.cleanup(); }
});

test("date-line selection wraps locally and rebase preserves geographic identity", () => {
  const f = fixture();
  try {
    f.controller.focusLocation({ longitude: 179.999, latitude: 0 });
    f.controller.setViewMode("plan");
    f.scene.render();
    const selected = selectImageryTiles(f.camera, f.getFrame(), source);
    assert.ok(selected.some((value) => value.x === 0));
    assert.ok(selected.some((value) => value.x === 2 ** value.z - 1));
    const before = f.getFrame();
    const data = createImageryTileVertexData(selected[0], before);
    const coordinate = before.toCoordinate(Vector3.FromArray(data.positions!));
    f.controller.focusLocation({ longitude: -179.99, latitude: 0.01 });
    assert.notEqual(f.getFrame(), before);
    const rebased = createImageryTileVertexData(selected[0], f.getFrame());
    const restored = f.getFrame().toCoordinate(Vector3.FromArray(rebased.positions!));
    assertNear(restored.longitude, coordinate.longitude);
    assertNear(restored.latitude, coordinate.latitude);
    assert.notDeepEqual(data.positions, rebased.positions);
  } finally { f.cleanup(); }
});

test("extreme pan followed by zoom keeps selected imagery beneath the camera", () => {
  const f = fixture();
  try {
    f.controller.setViewMode("plan");
    f.camera.setTarget(new Vector3(25_000_000, 0, 0), false, false, true);
    const center = f.controller.getCenter();
    f.scene.render();
    f.controller.zoomBy(10);
    f.scene.render();
    assert.deepEqual(f.controller.getCenter(), center);
    assert.equal(f.camera.target.length(), 0);
    const selected = selectImageryTiles(f.camera, f.getFrame(), source);
    assert.ok(selected.length > 0);
    const [x, y, z] = pointToTile(center.longitude, center.latitude, selected[0].z);
    const centered = selected.find((entry) => entry.key === `${z}/${x}/${y}`);
    assert.ok(centered);
    const positions = createImageryTileVertexData(centered, f.getFrame()).positions!;
    assert.ok(Array.from(positions).every((value) => Math.abs(value) < 1_000), "selected center tile is local, not a world circumference away");
  } finally { f.cleanup(); }
});

test("polar navigation is valid but imagery does not stretch beyond Mercator coverage", () => {
  const f = fixture();
  try {
    for (const latitude of [-90, -86, 86, 90]) {
      f.controller.focusLocation({ longitude: 0, latitude });
      f.scene.render();
      assert.deepEqual(selectImageryTiles(f.camera, f.getFrame(), source), []);
    }
    f.controller.focusLocation({ longitude: 0, latitude: MERCATOR_LATITUDE_LIMIT - 0.0001 });
    f.scene.render();
    const selected = selectImageryTiles(f.camera, f.getFrame(), source);
    assert.ok(selected.length > 0);
    assert.ok(selected.every((value) => value.y >= 0 && value.y < 2 ** value.z));
  } finally { f.cleanup(); }
});

test("invalid tile/source/camera coordinates are rejected without unbounded loops", () => {
  const f = fixture();
  try {
    for (const invalid of [tile(-1, 0, 2), tile(4, 0, 2), tile(0, 4, 2), tile(0, 0, -1), tile(NaN, 0, 2), tile(0, 0, 25)]) {
      assert.throws(() => createImageryTileVertexData(invalid, f.getFrame()), /valid XYZ/);
    }
    for (const invalid of [{ ...source, minZoom: -1 }, { ...source, maxZoom: Infinity }, { ...source, tileSize: 0 }, { ...source, minZoom: 12, maxZoom: 10 }]) {
      assert.deepEqual(selectImageryTiles(f.camera, f.getFrame(), invalid), []);
    }
    f.camera.radius = NaN;
    assert.deepEqual(selectImageryTiles(f.camera, f.getFrame(), source), []);
  } finally { f.cleanup(); }
});


test("tilted views retain multiple levels of detail without overlapping selected tiles", () => {
  const f = fixture();
  try {
    f.camera.beta = 1.35;
    f.scene.render();
    const tiles = selectImageryTiles(f.camera, f.getFrame(), source);
    assert.ok(new Set(tiles.map(tile => tile.z)).size > 1);
    assert.ok(tiles.length <= 64);
    for (const tile of tiles) for (const other of tiles) {
      if (tile === other || tile.z > other.z) continue;
      const scale = 2 ** (other.z - tile.z);
      assert.ok(Math.floor(other.x / scale) !== tile.x || Math.floor(other.y / scale) !== tile.y,
        "foreground refinement must replace its parent, not overlap it");
    }
  } finally { f.cleanup(); }
});
