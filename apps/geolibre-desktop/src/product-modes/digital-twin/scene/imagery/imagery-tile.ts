import type { TerrainSurface } from "../terrain/terrain";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { TwinLocalFrame } from "../camera";
import { createImageryTileVertexData } from "./tile-geometry";
import { ImageryLoadError } from "./tile-streamer";
import type { ImageryTile } from "./types";

/** One tile's mesh ownership and lazy, geographically scoped terrain updates. */
export function createImageryTileResource(
  scene: Scene,
  navigation: { getFrame(): TwinLocalFrame },
  tile: ImageryTile,
  texture: Texture,
  terrain?: TerrainSurface,
  overlay = false,
) {
  const mesh = new Mesh(`satellite-${tile.key}`, scene);
  const material = new StandardMaterial(`satellite-${tile.key}`, scene);
  try {
    createImageryTileVertexData(tile, navigation.getFrame(), terrain?.sample, !overlay, terrain?.meshRefinement).applyToMesh(mesh, true);
    mesh.isPickable = false;
    mesh.setEnabled(false);
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.diffuseTexture = texture;
    material.specularColor = Color3.Black();
    material.backFaceCulling = false;
    if (overlay) {
      // Reference paint shares the ground's vertices. Bias only this skirt-free
      // surface; never bias the vertical terrain seals.
      material.zOffset = -1;
      material.useAlphaFromDiffuseTexture = true;
      material.disableDepthWrite = true;
    }
    // Coverage swaps already prevent parent/child overlap. Keep real depth:
    // slope-scaled polygon offset pulls near-vertical terrain skirts through
    // the ground and exposes them as tall fins at tile boundaries.
    mesh.material = material;
  } catch {
    mesh.dispose(); material.dispose(); texture.dispose();
    throw new ImageryLoadError();
  }
  let geometryFrame = navigation.getFrame();
  let geometryRevision = terrain?.revisionFor(tile);
  let checkedRevision = terrain?.revision;
  const synchronizeGeometry = (frame: TwinLocalFrame) => {
    if (frame === geometryFrame && checkedRevision === terrain?.revision) return;
    const revision = terrain?.revisionFor(tile);
    if (frame !== geometryFrame || revision !== geometryRevision) {
      createImageryTileVertexData(tile, frame, terrain?.sample, !overlay, terrain?.meshRefinement).applyToMesh(mesh, true);
      geometryFrame = frame;
      geometryRevision = revision;
    }
    checkedRevision = terrain?.revision;
  };
  return {
    isVisible: () => mesh.isEnabled(),
    setVisible(visible: boolean) {
      if (visible) synchronizeGeometry(navigation.getFrame());
      mesh.setEnabled(visible);
    },
    reproject(frame: TwinLocalFrame) { if (mesh.isEnabled()) synchronizeGeometry(frame); },
    dispose() { mesh.dispose(); material.dispose(); texture.dispose(); },
  };
}
