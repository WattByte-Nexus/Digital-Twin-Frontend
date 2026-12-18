import assert from "node:assert/strict";
import test from "node:test";
import fixture from "./fixtures/twin-reference-tile.json";
import { decodeReferenceTile, referenceDataTile, referenceTileFeatures, createReferenceDataCache } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/reference/vector-data";
import { tileLabels } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/reference/labels";
import { referenceFeatureGroup, referenceFeatureVisible, satelliteRoadStyle } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/reference/paint";

const settings = { placeLabels: true, roadLabels: true, poiLabels: true, waterLabels: true, roads: true, water: true, buildings: true, parks: true, boundaries: true };
const bytes = Uint8Array.from(fixture);
const features = decodeReferenceTile(bytes.buffer);
const tile = (x: number, y: number, z: number) => ({ x, y, z, key: `${z}/${x}/${y}` });

test("Streets v8 geometry and all nine reference categories are independently selectable", () => {
  assert.equal(features.length, 8);
  const road = features.find(f => f.layer === "road")!;
  assert.equal(road.properties.name_en, "Test Road");
  assert.equal(referenceFeatureGroup(road, true), "roadLabels");
  assert.equal(referenceFeatureVisible(road, { ...settings, roads: false }, 16, true), true);
  assert.equal(referenceFeatureVisible(road, { ...settings, roadLabels: false }, 16), true);
  for (const key of Object.keys(settings) as (keyof typeof settings)[]) {
    const label = key.endsWith("Labels");
    const matching = features.filter(f => referenceFeatureGroup(f, label) === key);
    assert.ok(matching.length, `fixture covers ${key}`);
    assert.ok(matching.every(f => referenceFeatureVisible(f, settings, 16, label)));
    assert.ok(matching.every(f => !referenceFeatureVisible(f, { ...settings, [key]: false }, 16, label)));
  }
});

test("satellite limits local strokes and overzoom labels anchor once inside the visible tile", () => {
  assert.equal(satelliteRoadStyle("street", 13), undefined);
  assert.equal(satelliteRoadStyle("tertiary", 13), undefined);
  assert.ok(satelliteRoadStyle("primary", 13)!.opacity > satelliteRoadStyle("street", 16)!.opacity);
  const road = { ...features.find(f => f.layer === "road")!, properties: { name: "Church Ditch" },
    paths: [[{ x: -5, y: 0.5 }, { x: 1.5, y: 0.5 }]] };
  const labels = tileLabels([road, { ...road, properties: { name: "Church ditch" } }], tile(32768, 32768, 16));
  assert.equal(labels.length, 1);
  assert.equal(labels[0].longitude, 180 / 65536);
  assert.equal(tileLabels([road], tile(0, 0, 10)).length, 0);
});

test("overzoom crops parent features into the correct geographic child without out-of-range provider requests", () => {
  const child = tile(9, 13, 18), parent = referenceDataTile(child);
  assert.deepEqual(parent, tile(2, 3, 16));
  const transformed = referenceTileFeatures([{ layer: "place_label", type: 1, properties: { name: "Anchor" }, paths: [[{ x: .375, y: .375 }]] }], parent, child);
  assert.deepEqual(transformed[0].paths, [[{ x: .5, y: .5 }]]);
  assert.equal(referenceTileFeatures([{ ...features[0], paths: [[{ x: .99, y: .99 }]] }], parent, child).length, 0);
});

test("shared vector parent requests survive one child's cancellation and cached toggles need no new fetch", async () => {
  const original = globalThis.fetch;
  let requests = 0;
  let resolve!: (response: Response) => void;
  let fetchSignal: AbortSignal | undefined;
  globalThis.fetch = async (_url, options) => { requests++; fetchSignal = options?.signal ?? undefined; return new Promise<Response>(done => { resolve = done; }); };
  const cache = createReferenceDataCache("https://example.test/{z}/{x}/{y}.pbf");
  try {
    const first = new AbortController(), second = new AbortController();
    const a = cache.load(tile(9, 13, 18), first.signal);
    const b = cache.load(tile(10, 13, 18), second.signal);
    first.abort();
    await assert.rejects(a);
    assert.equal(fetchSignal?.aborted, false);
    resolve(new Response(bytes));
    await b;
    await cache.load(tile(10, 13, 18), new AbortController().signal);
    assert.equal(requests, 1);
  } finally { cache.dispose(); globalThis.fetch = original; }
});
