import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import type { createTwinCamera } from "../camera";
import { createImageryTileResource } from "../imagery/imagery-tile";
import { selectImageryTiles } from "../imagery/tile-geometry";
import { createTileStreamer } from "../imagery/tile-streamer";
import type { ImagerySource, ImageryStatus } from "../imagery/types";
import type { TerrainSurface } from "../terrain/terrain";
import { paintReferenceTile, type ReferenceStyle } from "./paint";
import { createReferenceDataCache } from "./vector-data";

/** Vector reference tiles use the same bounded selection and terrain as imagery. */
export function createReferenceLayer(scene: Scene, navigation: ReturnType<typeof createTwinCamera>, source: ImagerySource,
  initialStyle: ReferenceStyle, onStatus: (status: ImageryStatus) => void, terrain?: TerrainSurface) {
  const data = createReferenceDataCache(source.urlTemplate);
  let style = initialStyle, styleRevision = 0;
  let lastState = "", lastFrame = navigation.getFrame(), lastTerrain = -1;
  const streamer = createTileStreamer(source.minZoom, async (tile, signal) => {
    const features = await data.load(tile, signal);
    signal.throwIfAborted();
    if (!features.length && style.satellite) return {
      setVisible() {}, reproject() {}, refreshStyle: (): boolean => false, dispose() {},
    };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    // Paint in logical 256px tile coordinates, upload at 2x for crisp lettering.
    const texture = new DynamicTexture(`reference-${tile.key}`, canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
    texture.hasAlpha = style.satellite;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.anisotropicFilteringLevel = Math.min(16, scene.getEngine().getCaps().maxAnisotropy);
    let paintedRevision = -1;
    const paint = () => {
      paintReferenceTile(context, features, tile.z, style);
      texture.update(true);
      paintedRevision = styleRevision;
    };
    paint();
    const resource = createImageryTileResource(scene, navigation, tile, texture, terrain, style.satellite);
    return {
      ...resource,
      setVisible(visible: boolean) { if (visible && paintedRevision !== styleRevision) paint(); resource.setVisible(visible); },
      refreshStyle(): boolean { if (!resource.isVisible() || paintedRevision === styleRevision) return false; paint(); return true; },
      dispose() { resource.dispose(); canvas.width = canvas.height = 1; },
    };
  }, onStatus);
  return {
    setStyle(next: ReferenceStyle) { if (JSON.stringify(next) !== JSON.stringify(style)) { style = next; styleRevision++; } },
    update() {
      // Spread display changes across frames; camera motion never repaints textures.
      let remaining = 2;
      streamer.forEachResource(resource => { if (remaining > 0 && resource.refreshStyle()) remaining--; });
      const { camera } = navigation, engine = camera.getEngine(), frame = navigation.getFrame();
      const state = [camera.alpha, camera.beta, camera.radius, camera.target.x, camera.target.y, camera.target.z,
        camera.mode, engine.getRenderWidth(), engine.getRenderHeight()].join(",");
      if (lastState === state && lastFrame === frame && lastTerrain === (terrain?.revision ?? -1)) return;
      if (lastFrame !== frame || lastTerrain !== (terrain?.revision ?? -1)) streamer.forEachResource(resource => resource.reproject(frame));
      lastState = state; lastFrame = frame; lastTerrain = terrain?.revision ?? -1;
      streamer.setSelection(selectImageryTiles(camera, frame, source, terrain?.elevationRange));
    },
    retry: streamer.retry,
    setActive: streamer.setActive,
    dispose() { streamer.dispose(); data.dispose(); },
  };
}
