import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeTerrarium, sampleTerrainElevation, terrainTileRevision } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/terrain/terrain";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createImageryTileVertexData } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/tile-geometry";
import { parseSurveyGround, surveyGroundHeight } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/terrain/survey-ground";

test("Terrarium decoding preserves negative elevations and fractional meters", () => {
  assert.deepEqual([...decodeTerrarium(new Uint8ClampedArray([
    128, 0, 0, 255, 127, 255, 128, 255, 134, 194, 64, 255,
  ]))], [0, -0.5, 1730.25]);
});

test("terrain displaces geographic imagery vertices and seals its edges with skirts", () => {
  const frame = new TwinLocalFrame({ longitude: 0, latitude: 0, elevation: 1500 });
  const data = createImageryTileVertexData({ x: 16, y: 16, z: 5, key: "5/16/16" }, frame,
    (longitude, latitude) => 1700 + longitude * 10 + latitude * 5);
  const side = 33;
  assert.equal(data.positions!.length / 3, side * side + 4 * (side - 1));
  const surface = Array.from(data.positions!.slice(0, side * side * 3));
  assert.equal(surface[1], 200);
  assert.ok(surface.filter((_, i) => i % 3 === 1).some(y => y > 250));
  assert.ok(Array.from(data.normals!).every(Number.isFinite));
  assert.ok(data.normals![0] < 0 && data.normals![1] > 0.99 && data.normals![2] < 0);
  assert.deepEqual(data.normals!.slice(side * side * 3, side * side * 3 + 3), data.normals!.slice(0, 3));
  assert.ok(data.positions![side * side * 3 + 1] < surface[1], "skirt extends below terrain");
  const east = createImageryTileVertexData({ x: 17, y: 16, z: 5, key: "5/17/16" }, frame,
    (longitude, latitude) => 1700 + longitude * 10 + latitude * 5);
  for (let row = 0; row < side; row++) {
    assert.deepEqual(Array.from(data.positions!.slice((row * side + side - 1) * 3, (row * side + side) * 3)),
      Array.from(east.positions!.slice(row * side * 3, row * side * 3 + 3)));
  }
});

function tileCoordinate(x: number, y: number, z: number) {
  return {
    longitude: x / 2 ** z * 360 - 180,
    latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI,
  };
}

function sampleAt(tiles: Map<string, Float32Array>, x: number, y: number, z: number) {
  const point = tileCoordinate(x, y, z);
  return sampleTerrainElevation(tiles, point.longitude, point.latitude);
}

test("elevation arrivals invalidate only nearby imagery, including bilinear borders and date-line neighbors", () => {
  const tile = (x: number, y: number, z: number) => ({ x, y, z, key: `${z}/${x}/${y}` });
  const area = tile(12, 12, 5);
  const versions = [ { tile: tile(6, 6, 4), revision: 1 } ];
  assert.equal(terrainTileRevision(versions, area), "1");
  versions.push({ tile: tile(10, 10, 4), revision: 2 });
  assert.equal(terrainTileRevision(versions, area), "1", "distant arrivals must not rebuild this mesh");
  versions.push({ tile: tile(5, 6, 4), revision: 3 });
  assert.equal(terrainTileRevision(versions, area), "1,3", "west border interpolation uses its neighbor");
  versions.shift();
  assert.equal(terrainTileRevision(versions, area), "3", "evicting a covering DEM invalidates its mesh");
  assert.equal(terrainTileRevision([{ tile: tile(15, 6, 4), revision: 4 }], tile(0, 12, 5)), "4");
  assert.equal(terrainTileRevision([{ tile: tile(0, 6, 4), revision: 5 }], tile(31, 12, 5)), "5");
  assert.equal(terrainTileRevision([{ tile: tile(0, 0, 0), revision: 6 }], area), "6", "coarse covering terrain remains relevant");
});

test("terrain sampling is continuous across DEM edges and their four-tile corner", () => {
  const tiles = new Map<string, Float32Array>();
  // A globally linear pixel-center field makes the expected interpolation exact.
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const data = new Float32Array(256 * 256);
    for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
      data[row * 256 + column] = -100 + (x * 256 + column + 0.5) + 2 * (y * 256 + row + 0.5);
    }
    tiles.set(`1/${x}/${y}`, data);
  }
  for (const [x, y] of [[1, 0.75], [0.75, 1], [1, 1], [1 - 1e-7, 1 + 1e-7], [1 + 1e-7, 1 - 1e-7]]) {
    assert.ok(Math.abs(sampleAt(tiles, x, y, 1)! - (-100 + x * 256 + 2 * y * 256)) < 1e-6);
  }
});

test("terrain wraps DEM neighbors at the date line and clamps absent edge pixels", () => {
  const tiles = new Map([
    ["2/3/1", new Float32Array(256 * 256).fill(100)],
    ["2/0/1", new Float32Array(256 * 256).fill(200)],
  ]);
  assert.equal(sampleAt(tiles, 4, 1.5, 2), 150);
  assert.equal(sampleAt(tiles, 0, 1.5, 2), 150);
  tiles.delete("2/3/1");
  assert.equal(sampleAt(tiles, 0, 1.5, 2), 200);
  assert.equal(sampleAt(tiles, 0.5, 1, 2), 200);
  // All four edges/corners remain supported even when only one DEM is loaded.
  for (const x of [0, 0.5, 1]) for (const y of [1, 1.5, 2]) {
    assert.equal(sampleAt(tiles, x, y, 2), 200, `Missing loaded tile boundary at ${x},${y}`);
  }
  tiles.clear();
  tiles.set("2/3/1", new Float32Array(256 * 256).fill(100));
  assert.equal(sampleAt(tiles, 0, 1.5, 2), 100, "western neighbor wraps across the date line");
});

test("terrain samples the finest loaded DEM and releases its influence after eviction", () => {
  const tiles = new Map([
    ["0/0/0", new Float32Array(256 * 256).fill(-12.5)],
    ["2/2/1", new Float32Array(256 * 256).fill(1730.25)],
  ]);
  assert.equal(sampleAt(tiles, 2.5, 1.5, 2), 1730.25);
  assert.equal(sampleAt(tiles, 1.5, 1.5, 2), -12.5);
  tiles.delete("2/2/1");
  assert.equal(sampleAt(tiles, 2.5, 1.5, 2), -12.5);
  tiles.clear();
  assert.equal(sampleAt(tiles, 2.5, 1.5, 2), undefined);
  for (const [longitude, latitude] of [[Infinity, 0], [0, NaN], [0, 86], [0, -86]]) {
    assert.equal(sampleTerrainElevation(tiles, longitude, latitude), undefined);
  }
});

test("coarse and fine terrain neighbors agree at shared vertices over uneven elevations", () => {
  const frame = new TwinLocalFrame({ longitude: -105.22, latitude: 39.75, elevation: 1700 });
  const elevation = (longitude: number, latitude: number) => 1700 + 100 * Math.sin(longitude * 100) * Math.cos(latitude * 80);
  const coarseTile = { x: 6806, y: 12434, z: 15, key: "15/6806/12434" };
  const coarse = createImageryTileVertexData(coarseTile, frame, elevation);
  // Both children of the adjacent eastern tile meet the coarse eastern edge.
  for (let half = 0; half < 2; half++) {
    const fine = createImageryTileVertexData({ x: (coarseTile.x + 1) * 2, y: coarseTile.y * 2 + half, z: 16, key: "fine" }, frame, elevation);
    for (let row = 0; row <= 16; row++) {
      const coarseIndex = ((half * 16 + row) * 33 + 32) * 3;
      const fineIndex = row * 2 * 33 * 3;
      assert.deepEqual(Array.from(coarse.positions!.slice(coarseIndex, coarseIndex + 3)),
        Array.from(fine.positions!.slice(fineIndex, fineIndex + 3)));
    }
    const surfaceCount = 33 * 33;
    for (let vertex = surfaceCount; vertex < fine.positions!.length / 3; vertex++) {
      const point = frame.toCoordinate(Vector3.FromArray(fine.positions!, vertex * 3));
      assert.ok(point.elevation! < elevation(point.longitude, point.latitude), "skirts must stay beneath their terrain edge");
    }
  }
});

test("survey terrain adds accurate local samples and retains exact shared tile edges", () => {
  const westTile = { x: 6806, y: 12434, z: 15, key: "15/6806/12434" };
  const eastTile = { ...westTile, x: westTile.x + 1, key: "15/6807/12434" };
  const farTile = { ...westTile, x: westTile.x + 10, key: "15/6816/12434" };
  const { longitude, latitude } = tileCoordinate(eastTile.x, eastTile.y + 0.53, eastTile.z);
  const frame = new TwinLocalFrame({ longitude, latitude, elevation: 1700 });
  const ground = parseSurveyGround({
    bounds: [longitude - 0.00026, latitude - 0.00021, longitude + 0.00026, latitude + 0.00021],
    columns: 5,
    rows: 5,
    elevationsMeters: Array.from({ length: 25 }, (_, i) => 1720 + (i % 5) * (1 + Math.floor(i / 5))),
  });
  assert.ok(ground);
  const sample = (lon: number, lat: number) => surveyGroundHeight(ground, lon, lat, 1700) ?? 1700;
  const standard = createImageryTileVertexData(westTile, frame, sample, false);
  const west = createImageryTileVertexData(westTile, frame, sample, false, ground);
  const east = createImageryTileVertexData(eastTile, frame, sample, false, ground);
  assert.ok(west.positions!.length > standard.positions!.length);
  const far = createImageryTileVertexData(farTile, frame, sample, false, ground);
  const standardFar = createImageryTileVertexData(farTile, frame, sample, false);
  assert.deepEqual(far.positions, standardFar.positions);
  assert.deepEqual(far.indices, standardFar.indices);
  assert.deepEqual(far.uvs, standardFar.uvs);
  const point = {
    longitude: ground.bounds[0] + ground.longitudeStep * 1.5,
    latitude: ground.bounds[1] + ground.latitudeStep * 2.5,
  };
  const expected = frame.toWorld({ ...point, elevation: sample(point.longitude, point.latitude) });
  function hasVertex(vertices: ArrayLike<number>) {
    for (let index = 0; index < vertices.length; index += 3) {
      if (Vector3.Distance(Vector3.FromArray(vertices, index), expected) < 1e-5) return true;
    }
    return false;
  }
  assert.equal(hasVertex(standard.positions!), false);
  assert.equal(hasVertex(west.positions!), true, "the survey midpoint receives its exact elevation");
  function edge(data: typeof west, u: number) {
    const points: number[][] = [];
    for (let i = 0; i < data.uvs!.length / 2; i++) {
      if (data.uvs![2 * i] === u) points.push(Array.from(data.positions!.slice(i * 3, i * 3 + 3)));
    }
    return points;
  }
  assert.deepEqual(edge(west, 1), edge(east, 0));

  const oversized = createImageryTileVertexData(westTile, frame, sample, false, {
    ...ground,
    longitudeStep: ground.longitudeStep / 200,
    latitudeStep: ground.latitudeStep / 200,
  });
  assert.ok(oversized.positions!.length / 3 <= 32_768, "refinement remains within the terrain vertex budget");
});
