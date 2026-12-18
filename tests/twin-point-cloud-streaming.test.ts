import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";
import { IMPORTED_POSITION } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/object-position";
import { TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { ecefCoordinate, parsePointHierarchy, projectPoints, type PointTile } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/geometry";
import { coveringTiles, selectPointTiles } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/selection";
import { decodePointTile } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/decode";

export function pntsFixture(offsets = [0, 0, 0, 0, 1, 0], rgb = [255, 0, 128, 0, 255, 0]) {
  const count = offsets.length / 3;
  let json = JSON.stringify({ POINTS_LENGTH: count, POSITION: { byteOffset: 0 }, RGB: { byteOffset: offsets.length * 4 }, RTC_CENTER: [6378137, 0, 0] });
  while ((28 + json.length) % 8) json += " ";
  const bytes = new ArrayBuffer(28 + json.length + offsets.length * 4 + rgb.length);
  const view = new DataView(bytes);
  new Uint8Array(bytes,0,4).set(new TextEncoder().encode("pnts"));
  [1, bytes.byteLength, json.length, offsets.length*4+rgb.length, 0, 0].forEach((n,i) => view.setUint32(4+i*4,n,true));
  new Uint8Array(bytes,28,json.length).set(new TextEncoder().encode(json));
  new Float32Array(bytes,28+json.length,offsets.length).set(offsets);
  new Uint8Array(bytes,28+json.length+offsets.length*4,rgb.length).set(rgb);
  return bytes;
}
function tile(id: number, points = 10, children: PointTile[] = []): PointTile {
  const node: PointTile = { id, points, error: 10, box: [6378137,0,0,1,0,0,0,1,0,0,0,1], url: `https://tiles.test/${id}.pnts`, children };
  children.forEach(child => { child.parent = node; });
  return node;
}

test("ECEF ellipsoid conversion preserves altitude, poles and date line", () => {
  assert.deepEqual(ecefCoordinate(6378137,0,0), { longitude: 0, latitude: 0, elevation: 0 });
  assert.equal(ecefCoordinate(-6378137,0,0).longitude,180);
  assert.ok(Math.abs(ecefCoordinate(0,0,6356752.314245).elevation) < 1e-5);
  assert.ok(Math.abs(ecefCoordinate(6378237,0,0).elevation-100) < 1e-5);
});
test("projection convergence preserves submillimeter elevation across latitudes", () => {
  const flattening = 1 / 298.257223563;
  const eccentricitySquared = flattening * (2 - flattening);
  for (const latitude of [-89.999, -60, -15, 0, 39.752, 88]) {
    const phi = latitude * Math.PI / 180;
    const normal = 6378137 / Math.sqrt(1 - eccentricitySquared * Math.sin(phi) ** 2);
    for (const height of [-400, 1750, 9000]) {
      const point = ecefCoordinate(0, (normal + height) * Math.cos(phi),
        (normal * (1 - eccentricitySquared) + height) * Math.sin(phi));
      assert.ok(Math.abs(point.latitude - latitude) < 1e-9);
      assert.ok(Math.abs(point.elevation - height) < 1e-4);
    }
  }
});

test("PNTS parser preserves RGB and RTC; frame rebase preserves geographic placement", async () => {
  const decoded = await decodePointTile(pntsFixture(),2);
  assert.deepEqual([...decoded.colors], [1,0,128/255,1,0,1,0,1].map(Math.fround));
  const frame = new TwinLocalFrame({ longitude: 0, latitude: 0 });
  const projected = projectPoints(decoded.offsets,decoded.rtc,frame);
  assert.ok(Math.abs(projected.positions[3]-1) < 1e-5);
  assert.ok(Math.abs(projected.positions[4]) < 1e-5);
  const next = new TwinLocalFrame({ longitude: 0.01, latitude: 0.01, elevation: 50 });
  const rebased = projectPoints(decoded.offsets,decoded.rtc,next);
  const coordinate = next.toCoordinate(rebased.origin.add(new Vector3(rebased.positions[3], rebased.positions[4], rebased.positions[5])));
  assert.ok(Math.abs(coordinate.longitude-180/Math.PI/6378137) < 1e-8);
  await assert.rejects(decodePointTile(pntsFixture(),3), /profile/);
});
test("frontier is camera driven, point and tile bounded", () => {
  const left = tile(2, 40), right = tile(3, 40), root = tile(1,10,[left,right]);
  assert.deepEqual(selectPointTiles(root,()=>true,()=>1),[root]);
  assert.deepEqual(selectPointTiles(root,node=>node!==right,()=>10),[left]);
  assert.deepEqual(selectPointTiles(root,()=>true,()=>10,70),[root]);
  assert.deepEqual(selectPointTiles(root,()=>true,()=>10,100,1),[root]);
});
test("partial children never remove covering parent", () => {
  const left = tile(2), right = tile(3), root = tile(1,10,[left,right]);
  const frontier = new Set([left,right]);
  assert.deepEqual(coveringTiles(root,frontier,node=>node!==right),[root]);
  assert.deepEqual(coveringTiles(root,frontier,()=>true),[left,right]);
  assert.deepEqual(coveringTiles(root,new Set([left]),node=>node===left),[left]);
});
test("strict Engine manifest handles empty crowns and rejects transforms", () => {
  const empty = { boundingVolume: { box: [6378137,0,0,1,0,0,0,1,0,0,0,1] }, geometricError: 0, refine: "REPLACE" };
  assert.equal(parsePointHierarchy({root:empty},"https://tiles.test/tileset.json").children.length,0);
  assert.throws(()=>parsePointHierarchy({root:{...empty, transform:[]}},"https://tiles.test/tileset.json"), /profile/);
  assert.throws(()=>parsePointHierarchy({root:{...empty,content:{uri:"a.pnts"}}},"https://tiles.test/tileset.json"), /point count/);
});

import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createTwinCamera } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createPointCloudLayer, type PointCloudStatus } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/point-cloud-layer";
import type { TwinPointCloudDataset } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/types";
import { createPointProcessor, type PointProcessor } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/point-cloud/processor";
function testProcessor(): PointProcessor {
  const sources = new Map<number,Awaited<ReturnType<typeof decodePointTile>>>();
  let disposed = false;
  function project(id: number, origin: ConstructorParameters<typeof TwinLocalFrame>[0]) {
    const data = sources.get(id); if (!data || disposed) throw new Error("Released point source");
    const projected = projectPoints(data.offsets,data.rtc,new TwinLocalFrame(origin));
    return { positions: projected.positions, origin: projected.origin.asArray(), points: data.points, bytes: data.bytes };
  }
  return {
    async load(id,buffer,points,origin) { const data = await decodePointTile(buffer,points); if(disposed) throw new Error("disposed"); sources.set(id,data); return {...project(id,origin),colors:data.colors}; },
    async project(id,origin) { return project(id,origin); },
    cancel() {},
    remove(id) {sources.delete(id);},
    dispose() {disposed=true;sources.clear();},
  };
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve,0)); };

test("zooming through a loaded crown keeps its refined points visible on every frame", async () => {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
  const scene = new Scene(engine);
  const navigation = createTwinCamera(scene, { resize() {}, setActive() {} });
  navigation.camera.radius = 100;
  const originalFetch = globalThis.fetch;
  const leaf = {
    boundingVolume: { box: [6378137,0,0,2,0,0,0,2,0,0,0,2] }, geometricError: 0,
    refine: "REPLACE", content: { uri: "crown.pnts" }, extras: { pointCount: 2 },
  };
  const root = { ...leaf, geometricError: 0.5, content: { uri: "parent.pnts" }, children: [leaf] };
  let requests = 0;
  globalThis.fetch = async input => {
    requests++;
    return String(input).endsWith("tileset.json") ? Response.json({ root }) : new Response(pntsFixture());
  };
  const dataset = { tilesetUrl: "https://tiles.test/tileset.json" } as TwinPointCloudDataset;
  const layer = createPointCloudLayer(scene, navigation, dataset, () => {}, testProcessor());
  try {
    layer.update(); await settle(); layer.update(); await settle(); layer.update();
    const points = scene.meshes.filter(mesh => mesh.name.startsWith("survey-points:"));
    assert.equal(points.length, 2);
    const visible = () => points.filter(mesh => mesh.isEnabled()).map(mesh => mesh.name);
    const refined = visible();
    assert.deepEqual(refined, ["survey-points:2"]);
    for (const radius of [95, 90, 85, 80, 75, 70, 65, 60, 55, 50]) {
      navigation.camera.radius = radius;
      layer.update();
      assert.deepEqual(visible(), refined, `density changed at radius ${radius}`);
    }
    assert.equal(requests, 3);
  } finally { layer.dispose(); globalThis.fetch = originalFetch; navigation.dispose(); scene.dispose(); engine.dispose(); }
});

test("native renderer retries only explicitly, hides, caches, rebases and releases all resources", async () => {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
  const scene = new Scene(engine);
  const navigation = createTwinCamera(scene,{ resize() {}, setActive() {} });
  const originalFetch = globalThis.fetch;
  let calls = 0, fail = true;
  const root = { boundingVolume: { box: [6378137,0,0,2,0,0,0,2,0,0,0,2] }, geometricError: 0, refine: "REPLACE", content: { uri: "root.pnts" }, extras: { pointCount: 2 } };
  globalThis.fetch = async input => {
    calls++;
    if (String(input).endsWith("tileset.json")) return new Response(JSON.stringify({root}));
    return fail ? new Response(null,{status:500}) : new Response(pntsFixture());
  };
  let status: PointCloudStatus | undefined;
  const dataset = { tilesetUrl: "https://tiles.test/tileset.json" } as TwinPointCloudDataset;
  const layer = createPointCloudLayer(scene,navigation,dataset,next=>{status=next;},testProcessor());
  try {
    layer.update(); await settle(); layer.update(); await settle(); layer.update();
    assert.equal(status?.failed,1);
    const failedCalls = calls;
    layer.update(); await settle(); assert.equal(calls,failedCalls);
    fail = false; layer.retry(); await settle(); layer.update();
    assert.equal(status?.loaded,1); assert.equal(status?.residentPoints,2);
    assert.equal(status?.residentBytes,136);
    const mesh = scene.meshes.find(mesh=>mesh.name.startsWith("survey-points:"));
    assert.ok(mesh?.isEnabled());
    const rayAt = (point: Vector3) => new Ray(point.add(new Vector3(0, 5, 0)), new Vector3(0, -1, 0), 10);
    const importedRay = rayAt(Vector3.Zero());
    assert.deepEqual(layer.pick(importedRay, 0.01, 0, 10)?.asArray(), [0, 0, 0]);
    const offset = { east: 4, north: -2, up: 3 };
    layer.setOffset(offset);
    const placed = new Vector3(4, 3, -2);
    const translatedRay = rayAt(placed);
    assert.deepEqual(layer.pick(translatedRay, 0.01, 0, 10)?.asArray(), placed.asArray());
    assert.equal(layer.pick(importedRay, 0.01, 0, 10), undefined);
    layer.setVisible(false); assert.equal(mesh?.isEnabled(),false);
    assert.equal(layer.pick(translatedRay, 0.01, 0, 10), undefined);
    layer.setVisible(true); assert.equal(mesh?.isEnabled(),true);
    const loadedCalls = calls;
    navigation.controller.focusLocation({ longitude:0.001,latitude:0 }); layer.update(); await settle(); layer.update();
    assert.equal(calls,loadedCalls);
    assert.ok(Math.abs(mesh!.position.x) > 100);
    const shifted = mesh!.position.clone();
    layer.setOffset(IMPORTED_POSITION);
    assert.deepEqual(shifted.subtract(mesh!.position).asArray(), placed.asArray());
    layer.dispose(); layer.dispose();
    assert.equal(scene.meshes.filter(mesh=>mesh.name.startsWith("survey-points:")).length,0);
    assert.equal(scene.materials.filter(material=>material.name === "survey-point-material").length,0);
  } finally { layer.dispose(); globalThis.fetch = originalFetch; navigation.dispose(); scene.dispose(); engine.dispose(); }
});

test("parked or disposed layers abort obsolete manifest responses", async () => {
  const engine = new NullEngine(); const scene = new Scene(engine);
  const navigation = createTwinCamera(scene,{resize(){},setActive(){}});
  const originalFetch = globalThis.fetch;
  let signal: AbortSignal | null | undefined;
  let resolveFetch: ((response: Response)=>void) | undefined;
  globalThis.fetch = async (_input,init) => { signal=init?.signal; return new Promise(resolve=>{resolveFetch=resolve;}); };
  let publishes = 0;
  const layer = createPointCloudLayer(scene,navigation,{tilesetUrl:"https://tiles.test/tileset.json"} as TwinPointCloudDataset,()=>{publishes++;},testProcessor());
  try {
    layer.update(); layer.setActive(false); assert.equal(signal?.aborted,true);
    layer.dispose(); const before = publishes;
    resolveFetch?.(new Response("invalid")); await settle();
    assert.equal(publishes,before); assert.equal(scene.meshes.length,0);
  } finally { globalThis.fetch=originalFetch; layer.dispose(); navigation.dispose(); scene.dispose(); engine.dispose(); }
});

test("frontier accounts for protected ancestors so refinement cannot deadlock residency", () => {
  let root = tile(25,100000);
  for (let i=24;i>=1;i--) root = tile(i,100000,[root]);
  const frontier = selectPointTiles(root,()=>true,()=>100);
  assert.equal(frontier.length,1);
  let points = 0, depth = 0;
  for (let node: PointTile | undefined = frontier[0]; node; node=node.parent) { points += node.points; depth++; }
  assert.equal(points,2000000); assert.equal(depth,20);
});

test("worker client bounds processing to one active job, cancels queued work and restarts after crash", async () => {
  const originalWorker = globalThis.Worker;
  class FakeWorker {
    static instances: FakeWorker[] = [];
    onmessage?: (event: MessageEvent) => void;
    onerror?: () => void;
    messages: { command: string; request: number; id: number }[] = [];
    terminated = false;
    constructor() { FakeWorker.instances.push(this); }
    postMessage(message: { command: string; request: number; id: number }) { this.messages.push(message); }
    terminate() { this.terminated = true; }
    complete(request: number) { this.onmessage?.({data:{request,result:{positions:new Float32Array(3),origin:[0,0,0],points:1,bytes:68}}} as MessageEvent); }
  }
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  const processor = createPointProcessor();
  try {
    const first = processor.load(1,new ArrayBuffer(8),1,{longitude:0,latitude:0});
    const second = processor.load(2,new ArrayBuffer(8),1,{longitude:0,latitude:0});
    const rejected = assert.rejects(second,/cancelled/);
    const worker = FakeWorker.instances[0];
    assert.equal(worker.messages.filter(m=>m.command === "load").length,1);
    processor.cancel(2); await rejected;
    worker.complete(worker.messages[0].request); await first;
    assert.equal(worker.messages.filter(m=>m.command === "load").length,1);
    const crashed = processor.project(1,{longitude:0,latitude:0});
    const crashedRejection = assert.rejects(crashed,/stopped/);
    worker.onerror?.(); await crashedRejection; assert.equal(worker.terminated,true);
    const retry = processor.load(3,new ArrayBuffer(8),1,{longitude:0,latitude:0});
    assert.equal(FakeWorker.instances.length,2);
    const restarted = FakeWorker.instances[1]; restarted.complete(restarted.messages[0].request); await retry;
    const unfinished = processor.project(3,{longitude:0,latitude:0});
    const disposedRejection = assert.rejects(unfinished,/stopped/);
    processor.dispose(); await disposedRejection; assert.equal(restarted.terminated,true);
  } finally { processor.dispose(); globalThis.Worker = originalWorker; }
});

test("network concurrency is bounded and hiding aborts every obsolete request", async () => {
  const engine = new NullEngine(); const scene = new Scene(engine);
  const navigation = createTwinCamera(scene,{resize(){},setActive(){}});
  const originalFetch = globalThis.fetch;
  const signals: AbortSignal[] = [];
  const complete: ((response: Response)=>void)[] = [];
  const make = (id: number) => ({ boundingVolume: { box: [6378137,0,0,2,0,0,0,2,0,0,0,2] }, geometricError: 0, refine: "REPLACE", content:{uri:`${id}.pnts`},extras:{pointCount:2} });
  const root = { ...make(0), geometricError:10000, children:Array.from({length:8},(_,i)=>make(i+1)) };
  globalThis.fetch = async (input,init) => {
    if (String(input).endsWith("tileset.json")) return new Response(JSON.stringify({root}));
    signals.push(init!.signal!);
    return new Promise(resolve=>{complete.push(resolve);});
  };
  let status: PointCloudStatus | undefined;
  const layer = createPointCloudLayer(scene,navigation,{tilesetUrl:"https://tiles.test/tileset.json"} as TwinPointCloudDataset,next=>{status=next;},testProcessor());
  try {
    layer.update(); await settle(); layer.update();
    assert.equal(signals.length,6); assert.equal(status?.pending,6);
    layer.update(); assert.equal(signals.length,6);
    layer.setVisible(false); assert.ok(signals.every(signal=>signal.aborted));
    for (const resolve of complete) resolve(new Response(pntsFixture()));
    await settle(); assert.equal(status?.loaded,0); assert.equal(status?.failed,0);
  } finally { globalThis.fetch=originalFetch; layer.dispose(); navigation.dispose(); scene.dispose(); engine.dispose(); }
});
