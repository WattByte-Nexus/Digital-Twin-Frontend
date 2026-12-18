import type { GroundOverlay } from "../ground-overlay";
import { createReferenceLabels, tileLabels } from "./labels";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Camera } from "@babylonjs/core/Cameras/camera";
import type { Scene } from "@babylonjs/core/scene";
import type { createTwinCamera } from "../camera";
import { createImageryTileResource } from "../imagery/imagery-tile";
import { selectImageryTiles } from "../imagery/tile-geometry";
import { createTileStreamer } from "../imagery/tile-streamer";
import type { ImagerySource, ImageryStatus } from "../imagery/types";
import type { TerrainSurface } from "../terrain/terrain";
import { paintReferenceTile, type ReferenceStyle } from "./paint";
import { createReferenceDataCache } from "./vector-data";
import { createBuildingTile } from "./buildings";

/** Vector reference tiles use the same bounded selection and terrain as imagery. */
export function createReferenceLayer(scene: Scene, navigation: ReturnType<typeof createTwinCamera>, source: ImagerySource,
  initialStyle: ReferenceStyle, labelCanvas: HTMLCanvasElement, overlay: GroundOverlay, onStatus: (status: ImageryStatus) => void, terrain?: TerrainSurface) {
  const labels = createReferenceLabels(labelCanvas, overlay, () => style);
  const data = createReferenceDataCache(source.urlTemplate);
  const buildingMaterial = new StandardMaterial("reference-buildings", scene);
  buildingMaterial.specularColor.setAll(0);
  buildingMaterial.backFaceCulling = false;
  function updateMaterial({ dark, satellite }: ReferenceStyle) {
    // Keep context below the contrast of selected infrastructure, even in full sun.
    const dim = dark && !satellite;
    buildingMaterial.diffuseColor.setAll(dim ? 0.48 : 0.6);
    buildingMaterial.emissiveColor.setAll(dim ? 0.31 : 0.42);
  }
  updateMaterial(initialStyle);
  let style = initialStyle, styleRevision = 0, repaintPending = false;
  let lastState = "", lastFrame = navigation.getFrame(), lastTerrain = -1;
  const streamer = createTileStreamer(source.minZoom, async (tile, signal) => {
    const features = await data.load(tile, signal);
    signal.throwIfAborted();
    if (!features.length && style.satellite) return {
      setVisible() {}, reproject() {}, refreshStyle: (): boolean => false, dispose() {},
    };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const context = canvas.getContext("2d")!;
    // Geometry alone needs one texel per map pixel. Text is drawn at display resolution.
    const texture = new DynamicTexture(`reference-${tile.key}`, canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
    texture.hasAlpha = style.satellite;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.anisotropicFilteringLevel = Math.min(16, scene.getEngine().getCaps().maxAnisotropy);
    const candidates = tileLabels(features, tile);
    let paintedRevision = -1;
    const paint = () => {
      paintReferenceTile(context, features, tile.z, style);
      texture.update(true);
      paintedRevision = styleRevision;
    };
    paint();
    const resource = createImageryTileResource(scene, navigation, tile, texture, terrain, style.satellite);
    const buildings = createBuildingTile(scene, tile, features, buildingMaterial, terrain);
    const updateBuildings = () => buildings.update(resource.isVisible() && navigation.camera.mode !== Camera.ORTHOGRAPHIC_CAMERA,
      navigation.getFrame(), style.settings, style.visualizationMode);
    return {
      ...resource,
      setVisible(visible: boolean) {
        const changed = visible !== resource.isVisible();
        const repaint = visible && paintedRevision !== styleRevision;
        if (repaint) paint();
        if (changed) labels.setTile(tile.key, visible ? candidates : undefined);
        resource.setVisible(visible);
        if (changed || repaint) updateBuildings();
      },
      reproject(frame: ReturnType<typeof navigation.getFrame>) {
        resource.reproject(frame);
        if (resource.isVisible()) updateBuildings();
      },
      refreshStyle(): boolean {
        if (!resource.isVisible() || paintedRevision === styleRevision) return false;
        paint();
        updateBuildings();
        return true;
      },
      dispose() { labels.setTile(tile.key, undefined); buildings.dispose(); resource.dispose(); canvas.width = canvas.height = 1; },
    };
  }, onStatus);
  let lastMode = navigation.camera.mode;
  return {
    get repainting() { return repaintPending; },
    setStyle(next: ReferenceStyle) {
      if (JSON.stringify(next) === JSON.stringify(style)) return;
      style = next; styleRevision++; repaintPending = true;
      updateMaterial(style);
      labels.invalidate();
    },
    update() {
      // Spread display changes across frames; camera motion never repaints textures.
      if (repaintPending) {
        let remaining = 2;
        streamer.forEachResource(resource => { if (remaining > 0 && resource.refreshStyle()) remaining--; });
        repaintPending = remaining === 0;
      }
      const { camera } = navigation, engine = camera.getEngine(), frame = navigation.getFrame();
      const state = [camera.alpha, camera.beta, camera.radius, camera.target.x, camera.target.y, camera.target.z,
        camera.mode, engine.getRenderWidth(), engine.getRenderHeight()].join(",");
      if (lastState === state && lastFrame === frame && lastTerrain === (terrain?.revision ?? -1)) return;
      if (lastFrame !== frame || lastTerrain !== (terrain?.revision ?? -1) || lastMode !== camera.mode) {
        streamer.forEachResource(resource => resource.reproject(frame));
      }
      lastMode = camera.mode;
      lastState = state; lastFrame = frame; lastTerrain = terrain?.revision ?? -1;
      streamer.setSelection(selectImageryTiles(camera, frame, source, terrain?.elevationRange));
    },
    retry: streamer.retry,
    setActive: streamer.setActive,
    dispose() { streamer.dispose(); data.dispose(); labels.dispose(); buildingMaterial.dispose(); },
  };
}
