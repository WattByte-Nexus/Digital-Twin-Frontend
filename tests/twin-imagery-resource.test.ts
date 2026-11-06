import assert from "node:assert/strict";
import { test } from "node:test";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TwinLocalFrame } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/camera";
import { createImageryTileResource } from "../apps/geolibre-desktop/src/product-modes/digital-twin/scene/imagery/imagery-tile";

test("terrain arrivals do not rebuild unrelated or hidden cached meshes", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = new TwinLocalFrame({ longitude: -105.22, latitude: 39.75 });
  let samples = 0;
  let height = 100;
  const versions = new Map<string, string>();
  const terrain = {
    revision: 0,
    revisionFor: (tile: { key: string }) => versions.get(tile.key) ?? "",
    elevationRange: [1700, 2000] as const,
    sample: () => { samples++; return height; },
  };
  try {
    const resources = Array.from({ length: 32 }, (_, i) => {
      const x = 13612 + i;
      const tile = { x, y: 24868, z: 16, key: `16/${x}/24868` };
      const resource = createImageryTileResource(scene, { getFrame: () => frame }, tile, new Texture(null, scene), terrain);
      resource.setVisible(true);
      return resource;
    });
    const samplesPerTile = samples / resources.length;
    samples = 0;
    terrain.revision++;
    versions.set("16/13612/24868", "changed");
    height = 150;
    resources.forEach(resource => resource.reproject(frame));
    assert.equal(samples, samplesPerTile, "one DEM update must not rebuild the entire resident cache");
    const mesh = scene.getMeshByName("satellite-16/13612/24868")!;
    assert.equal(mesh.getVerticesData(VertexBuffer.PositionKind)![1], 150);
    resources[0].setVisible(false);
    samples = 0;
    terrain.revision++;
    versions.set("16/13612/24868", "changed-again");
    height = 200;
    resources.forEach(resource => resource.reproject(frame));
    assert.equal(samples, 0, "hidden cached meshes must not spend frame time rebuilding");
    resources[0].setVisible(true);
    assert.equal(samples, samplesPerTile);
    assert.equal(mesh.getVerticesData(VertexBuffer.PositionKind)![1], 200, "a returning tile refreshes before becoming visible");
    samples = 0;
    frame = new TwinLocalFrame({ longitude: -105.21, latitude: 39.75, elevation: 200 });
    resources.forEach(resource => resource.reproject(frame));
    assert.equal(samples, samplesPerTile * resources.length, "geographic rebasing still updates every visible mesh");
    resources.forEach(resource => resource.dispose());
    assert.equal(scene.meshes.length, 0);
    assert.equal(scene.materials.length, 0);
    assert.equal(scene.textures.length, 0);
  } finally { scene.dispose(); engine.dispose(); }
});
