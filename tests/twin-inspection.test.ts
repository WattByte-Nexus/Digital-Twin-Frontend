import assert from "node:assert/strict";
import { test } from "node:test";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { DigitalTwinPowerLineAsset } from "../apps/geolibre-desktop/src/lib/digital-twin-assets";
import { deriveTwinAssetRelationships } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/asset-relationships";
import { fallArc, windArrow, windFootprint } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/inspection-layer";
import { createMeasurementLayer } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/measurement-layer";
import { previewConductorPaths, type TwinSegmentedTreeAsset } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/assets/network-geometry";
import { createTwinCamera, TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createGroundOverlay } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/ground-overlay";
import { assetSceneId, EMPTY_SCENE_OFFSETS, setSceneOffset } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/object-position";

const origin = { longitude: -105.25, latitude: 39.75, elevation: 1700 };
const frame = new TwinLocalFrame(origin);
function point(x: number, y: number, z: number) {
  const { longitude: lon, latitude: lat, elevation } = frame.toCoordinate(new Vector3(x, y, z));
  return { lon, lat, elevationM: elevation! };
}

const span: DigitalTwinPowerLineAsset = {
  kind: "power_line", regionId: "golden", assetId: "span", name: "Test span",
  coordinates: [point(0, 10, 0), point(0, 12, 30)], supportIds: ["south", "north"],
  conductorOffsetsM: [{ lateral: 0, vertical: 0 }], bounds: null, conductor: null, latestPhysics: null,
};
const low = point(3, 6, 13), high = point(6, 12, 17);
const tree: TwinSegmentedTreeAsset = {
  kind: "tree", regionId: "golden", assetId: "crown", location: point(4.5, 0, 15),
  species: null, heightM: 6, canopyRadiusM: null, sourceRef: null,
  segmentation: { bounds: [low.lon, low.lat, low.elevationM, high.lon, high.lat, high.elevationM], pointCount: 42 },
};

test("fall arc sweeps the tip at constant reach and requires a ground estimate and bearing", () => {
  const apex = new Vector3(1, 14, 2), target = new Vector3(4, 10, 6);
  const [arc] = fallArc(apex, 4, target);
  for (const point of arc) assert.ok(Math.abs(Vector3.Distance(point, new Vector3(1, 4, 2)) - 10) < 1e-8);
  assert.ok(Vector3.Distance(arc[0], apex) < 1e-8);
  assert.ok(Vector3.Distance(arc.at(-1)!, new Vector3(7, 4, 10)) < 1e-8);
  assert.deepEqual(fallArc(apex, undefined, target), []);
  assert.deepEqual(fallArc(apex, 14, target), []);
  assert.deepEqual(fallArc(apex, 4, apex), []);
});

test("scene labels project supplied elevations while ground-only points still follow the terrain", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const navigation = createTwinCamera(scene, { resize() {}, setActive() {} });
  navigation.controller.focusLocation(origin);
  const canvas = { clientWidth: 640, clientHeight: 480 } as HTMLCanvasElement;
  const overlay = createGroundOverlay(canvas, scene, navigation, () => ({
    sample: () => 1708, revision: 0, elevationRange: undefined, revisionFor: () => "",
  }));
  let projected = false;
  const unsubscribe = overlay.subscribe(project => {
    const ground = project({ longitude: origin.longitude, latitude: origin.latitude });
    assert.equal(Vector3.Distance(ground, project({ ...origin, elevation: 1708 })), 0);
    assert.ok(Vector3.Distance(ground, project(origin)) > 0);
    projected = true;
  });
  try {
    scene.render();
    assert.ok(projected);
  } finally {
    unsubscribe();
    navigation.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("wind footprints use imported orientation, solver bounds and independent bundle offsets", () => {
  assert.deepEqual(windFootprint(frame, span), []);
  const envelope = windFootprint(frame, {
    ...span, conductorOffsetsM: [{ lateral: 0, vertical: 0 }, { lateral: 2, vertical: -1 }],
    poleTops: [point(0, 10, 0), point(30, 10, 0)],
    latestPhysics: {
      status: "succeeded", source: "fem", tick: 1, lineSnapshot: 1, weatherVersion: "2026-05-01T00:00:00Z",
      weatherSourceRef: "weather", featureContractVersion: "v1", modelVersion: "v1", modelChecksum: "checksum",
      cachedFromTick: null, routingReason: null, solverVersion: "v1", surrogateConfidence: null,
      windSpeedMps: 10, midspanDisplacementM: 0.1, maxDisplacementM: 0.2, maxDisplacementPositionM: 15,
      collisionEnvelopeM: { minX: 0, maxX: 30, minY: -0.21, maxY: 0.21 },
    },
  });
  assert.equal(envelope.length, 2);
  assert.ok(Vector3.Distance(envelope[0][0], new Vector3(0.21, 10, 0)) < 1e-6);
  assert.ok(Vector3.Distance(envelope[1][2], new Vector3(-2.21, 11, 30)) < 1e-6);
});

test("inspection follows displayed pole edits and sag, rebases, hides and disposes independently of selection", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const navigation = createTwinCamera(scene, { resize() {}, setActive() {} });
  navigation.controller.focusLocation(origin);
  let visible = true;
  let ground: number | undefined;
  const layer = createMeasurementLayer(scene, navigation, () => visible, () => ground);
  const offsets = setSceneOffset(EMPTY_SCENE_OFFSETS, assetSceneId("north"), { east: 2, up: 3, north: 0 });
  const [pair] = deriveTwinAssetRelationships([tree, span], span, offsets, undefined, frame).nearest;
  const measurement = {
    assetIds: [assetSceneId(span.assetId), assetSceneId(tree.assetId)],
    start: pair.current.from, end: pair.current.to, distanceM: pair.current.distanceM,
  };
  const inspection = { selected: span, related: tree, offsets, radiusM: 2 };
  try {
    layer.setMeasurement(measurement);
    const baseline = [scene.meshes.length, scene.materials.length];
    layer.setMeasurement({ ...measurement, inspection: { ...inspection, mode: "clearance" } });
    function checkCorridor() {
      const tube = scene.getMeshByName("inspection-clearance")!;
      assert.equal(tube.isPickable, false);
      const positions = tube.getVerticesData(VertexBuffer.PositionKind)!;
      const [path] = previewConductorPaths(navigation.getFrame(), span, offsets);
      for (const center of [path[0], path[8], path[16]]) {
        let matching = 0;
        for (let index = 0; index < positions.length; index += 3) {
          const distance = Vector3.Distance(Vector3.FromArray(positions, index), center);
          if (Math.abs(distance - inspection.radiusM) < 1e-4) matching++;
        }
        assert.ok(matching >= 24, "corridor follows the rendered path at the chosen radius");
      }
    }
    checkCorridor();
    navigation.controller.focusLocation({ ...origin, elevation: 1699 });
    layer.update();
    checkCorridor();
    visible = false;
    layer.update();
    assert.equal(scene.getMeshByName("inspection-clearance")!.isEnabled(), false);
    assert.equal(scene.getMeshByName("inspection-outline")!.isEnabled(), false);
    visible = true;
    layer.setMeasurement({ ...measurement, inspection: { ...inspection, mode: "fall" } });
    assert.equal(scene.getMeshByName("inspection-clearance"), null);
    const outline = scene.getMeshByName("inspection-outline")!;
    assert.equal(outline.isPickable, false);
    const boundsCount = outline.getTotalVertices();
    ground = 1;
    layer.update();
    assert.ok(scene.getMeshByName("inspection-outline")!.getTotalVertices() > boundsCount);
    layer.setMeasurement(null);
    assert.deepEqual([scene.meshes.length, scene.materials.length], baseline);
  } finally {
    layer.dispose();
    navigation.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test("wind markers point toward the supplied compass bearing at the asset elevation", () => {
  const origin = new Vector3(1, 17, 3);
  assert.deepEqual(windArrow(origin, 0)[0][1].asArray(), [1, 17, 7]);
  assert.ok(Vector3.Distance(windArrow(origin, 90)[0][1], new Vector3(5, 17, 3)) < 1e-7);
});
