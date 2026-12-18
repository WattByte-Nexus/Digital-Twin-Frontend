import assert from "node:assert/strict";
import { test } from "node:test";
import { createTileStreamer, ImageryLoadError, IMAGERY_CONCURRENCY, IMAGERY_RESIDENT_LIMIT } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/tile-streamer";
import type { ImageryStatus, ImageryTile } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/types";

const tile = (x: number, y = 0, z = 10): ImageryTile => ({ x, y, z, key: `${z}/${x}/${y}` });
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function fixture(minZoom = 10) {
  const statuses: ImageryStatus[] = [];
  const resources: { key: string; visible: boolean; disposed: number; setVisible(value: boolean): void; dispose(): void }[] = [];
  const requests: { tile: ImageryTile; signal: AbortSignal; finish(): void; fail(error?: Error): void }[] = [];
  const streamer = createTileStreamer(minZoom, (requestTile, signal) => new Promise<(typeof resources)[number]>((resolve, reject) => {
    requests.push({
      tile: requestTile, signal,
      finish() {
        const resource = {
          key: requestTile.key, visible: false, disposed: 0,
          setVisible(value: boolean) { this.visible = value; },
          dispose() { this.disposed++; this.visible = false; },
        };
        resources.push(resource);
        resolve(resource);
      },
      fail(error = new ImageryLoadError()) { reject(error); },
    });
  }), (status) => statuses.push(status));
  return { streamer, requests, resources, statuses };
}

test("requests never exceed six concurrent loads and unchanged selections reuse tiles", async () => {
  const f = fixture();
  const selection = Array.from({ length: 14 }, (_, x) => tile(x));
  f.streamer.setSelection(selection);
  await settle();
  assert.equal(f.requests.length, IMAGERY_CONCURRENCY);
  for (const request of f.requests.slice(0, 3)) request.finish();
  await settle();
  assert.equal(f.requests.length, 9);
  f.streamer.setSelection(selection);
  await settle();
  assert.equal(f.requests.length, 9);
  for (const request of f.requests.slice(3)) request.finish();
  await settle();
  for (const request of f.requests.slice(9)) request.finish();
  await settle();
  assert.equal(f.requests.length, 14);
  assert.equal(f.statuses.at(-1)?.phase, "ready");
  f.streamer.setSelection([selection[0]]);
  f.streamer.setSelection(selection);
  await settle();
  assert.equal(f.requests.length, 14);
  f.streamer.dispose();
  assert.ok(f.resources.every((resource) => resource.disposed === 1));
});

test("panning cancels obsolete work and releases late results before showing them", async () => {
  const f = fixture();
  f.streamer.setSelection([tile(1), tile(2)]);
  await settle();
  f.streamer.setSelection([tile(3)]);
  await settle();
  assert.equal(f.requests[0].signal.aborted, true);
  assert.equal(f.requests[1].signal.aborted, true);
  f.requests[0].finish();
  f.requests[1].finish();
  await settle();
  assert.ok(f.resources.every((resource) => resource.disposed === 1 && !resource.visible));
  f.requests[2].finish();
  await settle();
  assert.equal(f.resources[2].visible, true);
  f.streamer.dispose();
});

test("pause cancels loading, waits for aborted work to settle, and resumes selected tiles", async () => {
  const f = fixture();
  f.streamer.setActive(false);
  f.streamer.setSelection([tile(1)]);
  await settle();
  assert.equal(f.requests.length, 0);
  f.streamer.setActive(true);
  await settle();
  f.streamer.setActive(false);
  assert.equal(f.requests[0].signal.aborted, true);
  f.requests[0].fail();
  await settle();
  assert.equal(f.statuses.at(-1)?.failed, 0);
  f.streamer.setActive(true);
  await settle();
  assert.equal(f.requests.length, 2);
  f.requests[1].finish();
  await settle();
  assert.equal(f.statuses.at(-1)?.phase, "ready");
  f.streamer.dispose();
});

test("source disposal cancels pending work and never publishes late status or resources", async () => {
  const f = fixture();
  f.streamer.setSelection([tile(1), tile(2)]);
  await settle();
  f.requests[0].finish();
  await settle();
  f.streamer.dispose();
  const count = f.statuses.length;
  f.requests[1].finish();
  await settle();
  f.streamer.retry();
  f.streamer.setActive(true);
  f.streamer.setSelection([tile(3)]);
  assert.equal(f.statuses.length, count);
  assert.equal(f.requests.length, 2);
  assert.ok(f.requests.every((request) => request.signal.aborted || request === f.requests[0]));
  assert.ok(f.resources.every((resource) => resource.disposed === 1 && !resource.visible));
});

test("covering parents stay visible until their selected children are ready", async () => {
  const f = fixture(9);
  const children = [tile(2, 2), tile(3, 2), tile(2, 3), tile(3, 3)];
  f.streamer.setSelection(children);
  await settle();
  assert.equal(f.requests[0].tile.key, "9/1/1");
  f.requests[0].finish();
  await settle();
  assert.equal(f.resources[0].visible, true);
  for (const request of f.requests.slice(1, 4)) request.finish();
  await settle();
  assert.equal(f.resources[0].visible, true);
  f.requests[4].finish();
  await settle();
  assert.equal(f.resources[0].visible, false);
  assert.ok(f.resources.slice(1).every((resource) => resource.visible));
  f.streamer.dispose();
});

test("zooming out keeps cached descendants visible until replacement coverage loads", async () => {
  const f = fixture(7);
  const children = [tile(8, 8), tile(9, 8), tile(8, 9), tile(9, 9)];
  f.streamer.setSelection(children);
  await settle();
  for (const request of f.requests) request.finish();
  await settle();
  const oldCoverage = f.resources.find(resource => resource.key === "9/4/4")!;
  f.streamer.setSelection([tile(1, 1, 7)]);
  await settle();
  assert.equal(oldCoverage.visible, true, "loaded coverage survives a multi-level zoom-out");
  assert.ok(f.resources.filter(resource => children.some(child => child.key === resource.key)).every(resource => !resource.visible),
    "use the coarsest cached coverage without drawing redundant descendants");
  const replacement = f.requests.find(request => request.tile.key === "7/1/1")!;
  replacement.fail(new ImageryLoadError(false, true));
  await settle();
  assert.equal(oldCoverage.visible, true, "a failed replacement does not erase existing imagery");
  f.streamer.retry();
  await settle();
  f.requests.at(-1)!.finish();
  await settle();
  assert.equal(oldCoverage.visible, false);
  assert.equal(f.resources.at(-1)!.visible, true);
  f.streamer.setSelection([tile(3, 3, 7)]);
  assert.ok(f.resources.every(resource => !resource.visible), "unrelated old imagery is hidden after a pan");
  f.streamer.dispose();
});

test("the resident cache is hard capped and evicted GPU resources are released once", async () => {
  const f = fixture();
  let completed = 0;
  for (let group = 0; group < 5; group++) {
    f.streamer.setSelection(Array.from({ length: 64 }, (_, index) => tile(group * 64 + index)));
    await settle();
    while (completed < f.requests.length) {
      const pending = f.requests.slice(completed);
      completed = f.requests.length;
      for (const request of pending) request.finish();
      await settle();
      assert.ok(f.resources.filter((resource) => resource.disposed === 0).length <= IMAGERY_RESIDENT_LIMIT);
    }
  }
  assert.equal(f.resources.filter((resource) => resource.disposed === 0).length, IMAGERY_RESIDENT_LIMIT);
  assert.ok(f.resources.some((resource) => resource.disposed === 1));
  f.streamer.dispose();
  assert.ok(f.resources.every((resource) => resource.disposed === 1));
});

test("returning to a view before its canceled requests finish discards stale resources and reloads it", async () => {
  const f = fixture();
  const original = Array.from({ length: 12 }, (_, x) => tile(x));
  f.streamer.setSelection(original);
  await settle();
  const canceled = f.requests.slice();
  f.streamer.setSelection([tile(100)]);
  f.streamer.setSelection(original);
  await settle();
  assert.equal(f.requests.length, IMAGERY_CONCURRENCY, "canceled work still occupies its request slots until settled");
  assert.ok(canceled.every(request => request.signal.aborted));

  // Simulate a decoder that finishes after cancellation. Revisiting the same
  // keys must not allow those stale resources to replace the new requests.
  for (const request of canceled) request.finish();
  await settle();
  assert.ok(f.resources.every(resource => resource.disposed === 1 && !resource.visible));
  let completed = canceled.length;
  while (completed < f.requests.length) {
    const pending = f.requests.slice(completed);
    completed = f.requests.length;
    assert.ok(pending.length <= IMAGERY_CONCURRENCY);
    for (const request of pending) request.finish();
    await settle();
  }
  assert.equal(f.statuses.at(-1)?.phase, "ready");
  assert.deepEqual(f.resources.filter(resource => resource.visible).map(resource => resource.key).sort(), original.map(tile => tile.key).sort());
  assert.equal(f.requests.length, canceled.length + original.length);
  f.streamer.dispose();
  f.streamer.dispose();
  assert.ok(f.resources.every(resource => resource.disposed === 1));
});

test("long mixed-zoom navigation stays bounded and never displays overlapping parent and child coverage", async () => {
  const f = fixture(13);
  let completed = 0;
  for (let view = 0; view < 12; view++) {
    // Each selected tile has a distinct parent: 64 selected tiles plus 64
    // progressively loaded parents exercise the full ownership limit.
    const selection = Array.from({ length: 64 }, (_, index) => {
      const x = view * 256 + index * 2;
      return index % 2 === 0 ? tile(x, 0, 14) : tile(x * 2, 0, 15);
    });
    f.streamer.setSelection(selection);
    await settle();
    while (completed < f.requests.length) {
      const pending = f.requests.slice(completed);
      completed = f.requests.length;
      assert.ok(pending.length <= IMAGERY_CONCURRENCY);
      for (const request of pending) request.finish();
      await settle();
      assert.ok(f.resources.filter(resource => resource.disposed === 0).length <= IMAGERY_RESIDENT_LIMIT);
      const visible = f.resources.filter(resource => resource.visible).map(resource => resource.key.split("/").map(Number));
      for (const [z, x, y] of visible) {
        assert.ok(!visible.some(([otherZ, otherX, otherY]) => otherZ < z
          && Math.floor(x / 2 ** (z - otherZ)) === otherX
          && Math.floor(y / 2 ** (z - otherZ)) === otherY), "parent and child meshes must never compete for depth");
      }
    }
    assert.equal(f.statuses.at(-1)?.phase, "ready", `view ${view} must finish even when the cache is full`);
    assert.equal(f.resources.filter(resource => resource.visible).length, selection.length);
  }
  f.streamer.dispose();
  assert.ok(f.resources.every(resource => resource.disposed === 1));
});

test("ordinary failures are finite until explicit retry and never expose request errors", async () => {
  const f = fixture();
  f.streamer.setSelection([tile(1)]);
  await settle();
  f.requests[0].fail(new Error("https://tiles.invalid?access_token=secret"));
  await settle();
  f.streamer.setSelection([tile(1)]);
  await settle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.statuses.at(-1)?.phase, "error");
  assert.equal(JSON.stringify(f.statuses).includes("secret"), false);
  f.streamer.retry();
  await settle();
  assert.equal(f.requests.length, 2);
  f.requests[1].finish();
  await settle();
  assert.equal(f.statuses.at(-1)?.phase, "ready");
  f.streamer.dispose();
});

test("authorization and repeated source failures stop the queue without a request flood", async () => {
  for (const sourceWide of [false, true]) {
    const f = fixture();
    f.streamer.setSelection(Array.from({ length: 64 }, (_, x) => tile(x)));
    await settle();
    for (const request of f.requests.slice(0, sourceWide ? 1 : 3)) request.fail(new ImageryLoadError(sourceWide));
    await settle();
    assert.equal(f.requests.length, 6);
    assert.equal(f.statuses.at(-1)?.phase, "error");
    assert.equal(f.statuses.at(-1)?.pending, 0);
    assert.ok(f.requests.slice(sourceWide ? 1 : 3).every((request) => request.signal.aborted));
    f.streamer.dispose();
    for (const request of f.requests) request.fail();
    await settle();
  }
});

test("missing tile coverage fails individually without stopping useful neighboring imagery", async () => {
  const f = fixture();
  f.streamer.setSelection(Array.from({ length: 12 }, (_, x) => tile(x)));
  await settle();
  for (const request of f.requests.slice()) request.fail(new ImageryLoadError(false, true));
  await settle();
  assert.equal(f.requests.length, 12);
  assert.ok(f.requests.slice(6).every((request) => !request.signal.aborted));
  for (const request of f.requests.slice(6)) request.finish();
  await settle();
  assert.equal(f.statuses.at(-1)?.loaded, 6);
  assert.equal(f.statuses.at(-1)?.failed, 6);
  assert.equal(f.statuses.at(-1)?.pending, 0);
  f.streamer.dispose();
});

test("explicit retry recovers a stopped source after canceled requests finish", async () => {
  const f = fixture();
  f.streamer.setSelection([tile(1), tile(2)]);
  await settle();
  f.requests[0].fail(new ImageryLoadError(true));
  await settle();
  assert.equal(f.requests[1].signal.aborted, true);
  f.streamer.retry();
  f.requests[1].fail();
  await settle();
  for (const request of f.requests.slice(2)) request.finish();
  await settle();
  assert.equal(f.statuses.at(-1)?.phase, "ready");
  assert.equal(f.requests.length, 4);
  f.streamer.dispose();
});
