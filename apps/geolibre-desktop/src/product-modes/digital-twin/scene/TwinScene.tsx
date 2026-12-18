import { useEffect, useMemo, useRef, useState } from "react";
import "@babylonjs/core/Culling/ray";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { createTerrain, type TerrainSurface } from "./terrain/terrain";
import { createDisplayGroundEstimator } from "./terrain/display-ground";
import { createSurveyTerrain } from "./terrain/survey-terrain";
import { surveyGroundHeight, type SurveyGround } from "./terrain/survey-ground";
import { createGroundOverlay } from "./ground-overlay";
import { createTwinCamera } from "./camera";
import { createReferenceGrid, tokenColor } from "./reference-grid";
import { createPointCloudLayer } from "./point-cloud/point-cloud-layer";
import { createNetworkLayer } from "./assets/network-layer";
import { EMPTY_NETWORK_ASSETS, surveyNeighborhood } from "./assets/network-geometry";
import { createTwinSky } from "./sky";
import { setSurveyDepth } from "./rendering-groups";
import type { TwinCoordinate, TwinSceneProps } from "./types";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { createImageryLayer, createTiledLayer } from "./imagery/imagery-layer";
import { DEFAULT_TWIN_VIEW_LOCATION } from "./imagery/source";
import type { ImageryStatus } from "./imagery/types";
import { DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS, DEFAULT_DIGITAL_TWIN_SURVEY_VISIBILITY } from "@geolibre/ui";
import { createReferenceLayer } from "./reference/reference-layer";
import { createObjectInteractions } from "./object-interactions";
import { EMPTY_SCENE_OFFSETS, IMPORTED_POSITION } from "./object-position";

/** Persistent Babylon viewport. React owns UI; Babylon owns the canvas and camera. */
export function TwinScene({
  regionId, bounds, theme, weather, viewMode, onReady, onError,
  visualizationMode = "realistic", rawPoints = false, riskReview,
  networkAssets = EMPTY_NETWORK_ASSETS, assetPhase = "unassigned",
  surveyVisibility = DEFAULT_DIGITAL_TWIN_SURVEY_VISIBILITY, pointCloudDataset = null, pointCloudRetryGeneration = 0, onPointCloudStatus, onInitialSurveyFrame,
  objectOffsets = EMPTY_SCENE_OFFSETS, selectedObject = null, measurement = null, moveSelectedObject = false, onObjectSelect, onAssetHover, onObjectMove, onObjectMoveCancel,
  raster, rasterOpacity = raster?.style.opacity ?? 1, onRasterLegend, onRasterStatus, imagerySource = null, onImageryStatus, imageryRetryGeneration = 0,
  basemap = "satellite", referenceSource = null, referenceSettings = DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS,
  referenceRetryGeneration = 0, onReferenceStatus,
  terrainEnabled = false, terrainRetryGeneration = 0, onTerrainStatus,
  physicsTestGeneration = 0, onPhysicsTestStatus,
  className = "",
}: TwinSceneProps) {
  const opacityRef = useRef(rasterOpacity);
  const weatherRef = useRef(weather);
  weatherRef.current = weather;
  const labelCanvas = useRef<HTMLCanvasElement>(null);
  const lighting = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [publishedGround, setPublishedGround] = useState<{ key: string; grid: SurveyGround }>();
  const groundKey = JSON.stringify([regionId, pointCloudDataset?.datasetId, pointCloudDataset?.version]);
  const surveyGround = publishedGround?.key === groundKey ? publishedGround.grid : undefined;
  const estimateGround = useMemo(createDisplayGroundEstimator, []);
  const displayGround = useMemo(() => surveyGround ?? estimateGround(networkAssets), [surveyGround, networkAssets, estimateGround]);
  const callbacks = useRef({ onReady, onError, onRasterStatus, onRasterLegend, onImageryStatus, onPhysicsTestStatus, onTerrainStatus, onReferenceStatus, onPointCloudStatus, onInitialSurveyFrame });
  callbacks.current = { onReady, onError, onRasterStatus, onRasterLegend, onImageryStatus, onPhysicsTestStatus, onTerrainStatus, onReferenceStatus, onPointCloudStatus, onInitialSurveyFrame };
  const referenceStyle = useRef({ settings: referenceSettings, satellite: basemap === "satellite", dark: theme === "dark", visualizationMode });
  referenceStyle.current = { settings: referenceSettings, satellite: basemap === "satellite", dark: theme === "dark", visualizationMode };
  const surveyVisibilityRef = useRef(surveyVisibility);
  surveyVisibilityRef.current = surveyVisibility;
  const initialFrame = useRef({ regionId, used: false });
  const publishedSurvey = useRef<{ dataset: NonNullable<TwinSceneProps["pointCloudDataset"]>; center: TwinCoordinate } | null>(null);
  const surveyNetwork = useRef({ assets: networkAssets, phase: assetPhase });
  surveyNetwork.current = { assets: networkAssets, phase: assetPhase };
  const interactionOptions = useRef({
    offsets: objectOffsets, selection: selectedObject, moving: moveSelectedObject,
    visibility: surveyVisibility, onObjectSelect, onAssetHover, onObjectMove, onObjectMoveCancel,
  });
  interactionOptions.current = {
    offsets: objectOffsets, selection: selectedObject, moving: moveSelectedObject,
    visibility: surveyVisibility, onObjectSelect, onAssetHover, onObjectMove, onObjectMoveCancel,
  };
  const west = bounds?.west;
  const south = bounds?.south;
  const east = bounds?.east;
  const north = bounds?.north;
  const canFrameSurvey = Boolean(onInitialSurveyFrame);
  const runtimeRef = useRef<{
    scene: Scene;
    requestRender(): void;
    active: boolean;
    imageryVisible: boolean;
    pointCloudVisible: boolean;
    terrain: ReturnType<typeof createTerrain> | null;
    surface?: TerrainSurface;
    surveyGround?: SurveyGround;
    physics: ReturnType<typeof import("./physics-test").createPhysicsTest> | null;
    raster?: ReturnType<typeof createTiledLayer>;
    imagery: ReturnType<typeof createImageryLayer> | null;
    references: ReturnType<typeof createReferenceLayer> | null;
    pointCloud: ReturnType<typeof createPointCloudLayer> | null;
    network: ReturnType<typeof createNetworkLayer>;
    objectInteractions: ReturnType<typeof createObjectInteractions>;
    navigation: ReturnType<typeof createTwinCamera>;
    grid: ReturnType<typeof createReferenceGrid>;
  } | null>(null);

  function framePublishedSurvey() {
    const survey = publishedSurvey.current;
    const runtime = runtimeRef.current;
    const onFrame = callbacks.current.onInitialSurveyFrame;
    if (!runtime?.active || !survey || !onFrame || !surveyVisibilityRef.current.pointCloud
      || initialFrame.current.used || survey.dataset.regionId !== initialFrame.current.regionId
      || surveyNetwork.current.phase === "loading") return;
    initialFrame.current.used = true;
    const [west, south, east, north] = survey.dataset.bounds;
    const neighborhood = surveyNeighborhood(surveyNetwork.current.assets, survey.dataset.datasetId, survey.center);
    runtime.navigation.controller.focusBounds(neighborhood?.bounds ?? { west, south, east, north }, neighborhood?.elevation ?? survey.center.elevation);
    onFrame();
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let engine: Engine | undefined;
    let scene: Scene | undefined;
    let cleanup = () => {};
    try {
      engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true }, true);
      engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
      scene = new Scene(engine);
      const currentEngine = engine;
      const currentScene = scene;
      let active = true;
      let failed = false;
      // Custom interaction picking already runs once per frame.
      currentScene.skipPointerMovePicking = true;
      // Keep Babylon's input pump, but submit GPU work only through the last
      // inertia and point-refinement frames. Streams wake the scene separately.
      let drawUntil = 0;
      let framesRemaining = 0;
      const requestRender = () => {
        drawUntil = performance.now() + 240;
        framesRemaining = 2;
      };
      const markUserNavigation = () => { initialFrame.current.used = true; requestRender(); };
      function userNavigation<Args extends unknown[]>(action: (...args: Args) => void) {
        return (...args: Args) => {
          markUserNavigation();
          action(...args);
        };
      }
      let reportedView = -1;
      let reportedFrame: ReturnType<typeof navigation.getFrame> | undefined;
      let reportedMode: number | undefined;
      const render = () => {
        if (failed) return;
        try {
          if (!framesRemaining && performance.now() >= drawUntil && !runtimeRef.current?.physics
            && !runtimeRef.current?.references?.repainting) return;
          if (framesRemaining) framesRemaining--;
          currentScene.render();
          const camera = navigation.camera;
          const view = camera.getViewMatrix().updateFlag;
          const frame = navigation.getFrame();
          if (reportedFrame === frame && reportedView === view && reportedMode === camera.mode) return;
          requestRender();
          reportedView = view;
          reportedFrame = frame;
          reportedMode = camera.mode;
          const state = JSON.stringify({
            mode: camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? "plan" : "3d",
            radius: camera.radius,
            bearing: camera.alpha,
            target: navigation.controller.getCenter(),
          });
          if (canvas.dataset.cameraState !== state) canvas.dataset.cameraState = state;
        }
        catch (error) {
          failed = true;
          syncActivity();
          callbacks.current.onError(error instanceof Error ? error : new Error(String(error)));
        }
      };
      const navigation = createTwinCamera(scene, {
        resize: () => { currentEngine.resize(); requestRender(); },
        setActive(nextActive) {
          active = nextActive;
          syncActivity();
        },
      });
      function syncActivity() {
        currentEngine.stopRenderLoop(render);
        navigation.camera.detachControl();
        const visible = active && !document.hidden && !failed;
        if (runtimeRef.current) {
          runtimeRef.current.active = visible;
          runtimeRef.current.imagery?.setActive(visible);
          runtimeRef.current.raster?.setActive(visible);
          runtimeRef.current.terrain?.setActive(visible);
          runtimeRef.current.references?.setActive(visible);
          runtimeRef.current.pointCloud?.setActive(visible);
          runtimeRef.current.objectInteractions.setActive(visible);
        }
        if (visible) {
          requestRender();
          currentEngine.resize();
          navigation.camera.attachControl(false, false, 0);
          currentEngine.runRenderLoop(render);
          framePublishedSurvey();
        }
      }
      const sky = createTwinSky(scene, navigation.camera, () => {
        const runtime = runtimeRef.current;
        return !runtime?.pointCloudVisible || runtime.imageryVisible;
      }, () => weatherRef.current, navigation.controller.getCenter, lighting.current!);
      const grid = createReferenceGrid(scene, navigation.camera);
      const network = createNetworkLayer(scene, navigation);
      const objectInteractions = createObjectInteractions(canvas, scene, navigation, network,
        () => runtimeRef.current?.pointCloud ?? null, () => interactionOptions.current);
      navigation.controller.focusLocation(DEFAULT_TWIN_VIEW_LOCATION);
      runtimeRef.current = { scene, requestRender, navigation, grid, network, objectInteractions, pointCloud: null, imagery: null, references: null, physics: null, terrain: null, active: true, imageryVisible: false, pointCloudVisible: false };
      const imageryObserver = scene.onBeforeRenderObservable.add(() => {
        runtimeRef.current?.terrain?.update();
        runtimeRef.current?.imagery?.update();
        runtimeRef.current?.raster?.update();
        runtimeRef.current?.references?.update();
        runtimeRef.current?.network.update();
        runtimeRef.current?.pointCloud?.update();
      });
      grid.updateTheme(canvas);
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
      const updateMotion = () => {
        navigation.camera.inertia = reducedMotion.matches ? 0 : 0.7;
        navigation.camera.panningInertia = reducedMotion.matches ? 0 : 0.7;
      };
      updateMotion();
      reducedMotion.addEventListener("change", updateMotion);
      const preventMenu = (event: Event) => event.preventDefault();
      const doubleClick = (event: MouseEvent) => {
        if (currentScene.pick(event.offsetX, event.offsetY)?.pickedMesh?.name.startsWith("physics-test-")) return;
        event.preventDefault();
        navigation.controller.zoomBy(event.shiftKey ? 0.5 : 2);
      };
      canvas.addEventListener("dblclick", doubleClick);
      const focusCanvas = () => {
        markUserNavigation();
        canvas.focus({ preventScroll: true });
      };
      const handleKey = (event: KeyboardEvent) => {
        navigation.handleKey(event);
        if (event.defaultPrevented) markUserNavigation();
      };
      canvas.addEventListener("contextmenu", preventMenu);
      canvas.addEventListener("pointerdown", focusCanvas);
      canvas.addEventListener("wheel", markUserNavigation, { passive: true });
      canvas.addEventListener("keydown", handleKey);
      document.addEventListener("visibilitychange", syncActivity);
      const observer = new ResizeObserver(() => navigation.controller.resize());
      observer.observe(canvas);
      const redrawEvents = ["pointermove", "pointerleave", "pointerup", "pointercancel", "webglcontextrestored"];
      for (const event of redrawEvents) canvas.addEventListener(event, requestRender);
      cleanup = () => {
        runtimeRef.current?.physics?.dispose();
        runtimeRef.current?.terrain?.dispose();
        runtimeRef.current?.imagery?.dispose();
        runtimeRef.current?.raster?.dispose();
        runtimeRef.current?.references?.dispose();
        objectInteractions.dispose();
        runtimeRef.current?.network.dispose();
        runtimeRef.current?.pointCloud?.dispose();
        currentScene.onBeforeRenderObservable.remove(imageryObserver);
        runtimeRef.current = null;
        observer.disconnect();
        for (const event of redrawEvents) canvas.removeEventListener(event, requestRender);
        reducedMotion.removeEventListener("change", updateMotion);
        canvas.removeEventListener("dblclick", doubleClick);
        canvas.removeEventListener("contextmenu", preventMenu);
        canvas.removeEventListener("pointerdown", focusCanvas);
        canvas.removeEventListener("wheel", markUserNavigation);
        canvas.removeEventListener("keydown", handleKey);
        document.removeEventListener("visibilitychange", syncActivity);
        navigation.camera.detachControl();
        currentEngine.stopRenderLoop(render);
        navigation.dispose();
        sky.dispose();
        grid.dispose();
      };
      syncActivity();
      const controller = navigation.controller;
      callbacks.current.onReady({
        ...controller,
        setViewMode: userNavigation(controller.setViewMode),
        groundElevation: (lon, lat) => {
          const runtime = runtimeRef.current;
          const regional = runtime?.terrain?.sample(lon, lat);
          return runtime?.surveyGround ? surveyGroundHeight(runtime.surveyGround, lon, lat, regional) ?? regional : regional;
        },
        pose: navigation.pose,
        restorePose: userNavigation(navigation.restorePose),
        treeCenter: network.treeCenter,
        overlay: createGroundOverlay(canvas, currentScene, navigation, () => runtimeRef.current?.surface, requestRender),
        focusBounds: userNavigation(controller.focusBounds),
        focusLocation: userNavigation(controller.focusLocation),
        resetView: userNavigation(controller.resetView),
        zoomBy: userNavigation(controller.zoomBy),
        resetNorth: userNavigation(controller.resetNorth),
      });
    } catch (error) {
      cleanup();
      scene?.dispose();
      engine?.dispose();
      scene = undefined;
      engine = undefined;
      cleanup = () => {};
      callbacks.current.onError(error instanceof Error ? error : new Error(String(error)));
    }
    return () => {
      cleanup();
      callbacks.current.onReady(null);
      scene?.dispose();
      engine?.dispose();
    };
  }, []);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    if (initialFrame.current.regionId !== regionId) {
      initialFrame.current = { regionId, used: false };
    }
    if (initialFrame.current.used) return;
    try {
      if (west !== undefined && south !== undefined && east !== undefined && north !== undefined) {
        runtime.navigation.controller.focusBounds({ west, south, east, north });
      } else {
        runtime.navigation.controller.focusLocation(DEFAULT_TWIN_VIEW_LOCATION);
      }
    } catch (error) {
      callbacks.current.onError(error instanceof Error ? error : new Error(String(error)));
    }
  }, [regionId, west, south, east, north]);

  useEffect(() => {
    runtimeRef.current?.network.setAssets(networkAssets);
    framePublishedSurvey();
  }, [networkAssets, assetPhase]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: import("./point-cloud/point-cloud-layer").PointCloudStatus) => {
      runtime.requestRender();
      if (canvasRef.current) canvasRef.current.dataset.pointCloudState = JSON.stringify(status);
      runtime.pointCloudVisible = status.loaded > 0 && status.phase !== "disabled";
      runtime.imagery?.setSurveyContext(runtime.pointCloudVisible);
      runtime.network.setCapturedSurvey(runtime.pointCloudVisible && status.phase !== "error" ? pointCloudDataset : null);
      runtime.grid.setImageryVisible(runtime.imageryVisible || runtime.pointCloudVisible);
      if (pointCloudDataset && status.center) {
        publishedSurvey.current = { dataset: pointCloudDataset, center: status.center };
        framePublishedSurvey();
      }
      callbacks.current.onPointCloudStatus?.(status);
    };
    publishedSurvey.current = null;
    if (!pointCloudDataset) {
      publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0, residentBytes: 0, residentPoints: 0 });
      return;
    }
    const layer = createPointCloudLayer(runtime.scene, runtime.navigation, pointCloudDataset, publish, undefined, grid => {
      setPublishedGround(previous => previous?.key === groundKey ? previous : { key: groundKey, grid });
    });
    runtime.pointCloud = layer;
    layer.setOffset(interactionOptions.current.offsets.get("survey") ?? IMPORTED_POSITION);
    layer.setVisible(surveyVisibilityRef.current.pointCloud);
    layer.setActive(runtime.active);
    layer.update();
    return () => {
      layer.dispose();
      publishedSurvey.current = null;
      if (runtime.pointCloud === layer) {
        runtime.pointCloud = null;
        runtime.pointCloudVisible = false;
        if (runtimeRef.current === runtime) runtime.grid.setImageryVisible(runtime.imageryVisible);
      }
    };
  }, [pointCloudDataset, groundKey]);

  useEffect(() => {
    framePublishedSurvey();
  }, [canFrameSurvey, surveyVisibility.pointCloud]);

  useEffect(() => {
    runtimeRef.current?.network.setOffsets(objectOffsets);
    runtimeRef.current?.pointCloud?.setOffset(objectOffsets.get("survey") ?? IMPORTED_POSITION);
  }, [objectOffsets]);

  useEffect(() => {
    runtimeRef.current?.network.setSelected(selectedObject?.id);
  }, [selectedObject?.id]);

  useEffect(() => {
    runtimeRef.current?.network.setMeasurement(measurement);
  }, [measurement]);

  useEffect(() => {
    runtimeRef.current?.network.setVisibility(surveyVisibility);
    runtimeRef.current?.pointCloud?.setVisible(surveyVisibility.pointCloud);
  }, [surveyVisibility]);

  useEffect(() => {
    if (pointCloudRetryGeneration > 0) runtimeRef.current?.pointCloud?.retry();
  }, [pointCloudRetryGeneration]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: ImageryStatus) => {
      runtime.requestRender();
      if (canvasRef.current) canvasRef.current.dataset.terrainState = JSON.stringify({
        ...status, elevation: runtime.navigation.controller.getCenter().elevation,
      });
      callbacks.current.onTerrainStatus?.(status);
    };
    if (!terrainEnabled) {
      publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0 });
      return;
    }
    const terrain = createTerrain(runtime.navigation, publish);
    runtime.terrain = terrain;
    terrain.setActive(runtime.active);
    if (runtime.active) terrain.update();
    return () => {
      terrain.dispose();
      if (runtime.terrain === terrain) runtime.terrain = null;
    };
  }, [terrainEnabled]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const flat = () => basemap === "none" ? undefined : runtime.navigation.getFrame().origin.elevation;
    const surface = displayGround ? createSurveyTerrain(displayGround, runtime.terrain, flat) : runtime.terrain ?? undefined;
    runtime.surface = surface;
    // Keep estimated terrain and the flat background out of profile measurements.
    runtime.surveyGround = surveyGround;
    runtime.network.setSurfaceHeight(surface ?? (basemap === "none" ? undefined : { revision: 0, sample: flat }));
    runtime.navigation.setSurfaceHeight(terrainEnabled ? surface?.sample : undefined);
  }, [terrainEnabled, displayGround, surveyGround, basemap]);

  useEffect(() => {
    opacityRef.current = rasterOpacity;
    runtimeRef.current?.raster?.setOpacity(rasterOpacity);
  }, [rasterOpacity]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || !raster) return;
    const controller = new AbortController();
    const { signal } = controller;
    callbacks.current.onRasterStatus?.("loading");
    void import("../digital-twin-raster").then(async ({ loadRaster }) => {
      if (signal.aborted) return;
      const { read, gradient } = await loadRaster(raster, signal);
      if (signal.aborted) return;
      runtime.raster = createTiledLayer(runtime.scene, runtime.navigation,
        { minZoom: 0, maxZoom: 22, tileSize: 256 },
        status => { runtime.requestRender(); callbacks.current.onRasterStatus?.(status.phase); }, runtime.surface,
        async (tile, cancellation) => {
          const rgba = await read(tile, cancellation);
          if (!rgba || cancellation.aborted || signal.aborted) return null;
          const texture = RawTexture.CreateRGBATexture(rgba, 256, 256, runtime.scene, true, true);
          texture.hasAlpha = true;
          texture.wrapU = texture.wrapV = RawTexture.CLAMP_ADDRESSMODE;
          return texture;
        }, true);
      runtime.requestRender();
      runtime.raster.setOpacity(opacityRef.current);
      runtime.raster.setActive(runtime.active);
      callbacks.current.onRasterLegend?.(gradient);
    }).catch(() => { if (!signal.aborted) callbacks.current.onRasterStatus?.("error"); });
    return () => {
      controller.abort();
      runtime.raster?.dispose();
      runtime.raster = undefined;
    };
  }, [raster, terrainEnabled, displayGround, basemap]);

  useEffect(() => {
    if (terrainRetryGeneration > 0) runtimeRef.current?.terrain?.retry();
  }, [terrainRetryGeneration]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: ImageryStatus) => {
      runtime.requestRender();
      // Only public counters are exposed for QA; provider URLs never enter the DOM.
      if (canvasRef.current) canvasRef.current.dataset.imageryState = JSON.stringify({
        phase: status.phase, loaded: status.loaded, pending: status.pending, failed: status.failed,
      });
      runtime.imageryVisible = status.phase !== "disabled" && status.phase !== "unsupported"
        && !(status.phase === "error" && status.loaded === 0);
      runtime.grid.setImageryVisible(runtime.imageryVisible || runtime.pointCloudVisible);
      callbacks.current.onImageryStatus?.(status);
    };
    if (basemap === "map") return;
    if (!imagerySource || basemap === "none") {
      publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0 });
      return;
    }
    const imagery = createImageryLayer(runtime.scene, runtime.navigation, imagerySource, publish, runtime.surface);
    runtime.imagery = imagery;
    imagery.setSurveyContext(runtime.pointCloudVisible);
    imagery.setActive(runtime.active);
    if (runtime.active) imagery.update();
    return () => {
      // The engine cleanup may have disposed this layer first; disposal is idempotent.
      imagery.dispose();
      if (runtime.imagery === imagery) runtime.imagery = null;
      runtime.imageryVisible = false;
      if (runtimeRef.current === runtime) runtime.grid.setImageryVisible(runtime.pointCloudVisible);
    };
  }, [imagerySource, terrainEnabled, basemap, displayGround]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: ImageryStatus) => {
      runtime.requestRender();
      if (canvasRef.current) canvasRef.current.dataset.referenceState = JSON.stringify(status);
      callbacks.current.onReferenceStatus?.(status);
      if (basemap === "map") {
        if (canvasRef.current) canvasRef.current.dataset.imageryState = JSON.stringify(status);
        callbacks.current.onImageryStatus?.(status);
        runtime.imageryVisible = status.phase !== "disabled" && status.phase !== "unsupported" && !(status.phase === "error" && !status.loaded);
        runtime.grid.setImageryVisible(runtime.imageryVisible || runtime.pointCloudVisible);
      }
    };
    if (!referenceSource || basemap === "none") { publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0 }); return; }
    const overlay = createGroundOverlay(canvasRef.current!, runtime.scene, runtime.navigation, () => runtime.surface);
    const references = createReferenceLayer(runtime.scene, runtime.navigation, referenceSource, referenceStyle.current,
      labelCanvas.current!, overlay, publish, runtime.surface);
    runtime.references = references;
    references.setActive(runtime.active);
    if (runtime.active) references.update();
    return () => { references.dispose(); if (runtime.references === references) runtime.references = null; };
  }, [referenceSource, terrainEnabled, basemap, displayGround]);

  useEffect(() => {
    runtimeRef.current?.references?.setStyle(referenceStyle.current);
    if (canvasRef.current) canvasRef.current.dataset.referenceSettings = JSON.stringify(referenceSettings);
  }, [referenceSettings, theme, visualizationMode]);

  useEffect(() => { if (referenceRetryGeneration > 0) runtimeRef.current?.references?.retry(); }, [referenceRetryGeneration]);

  useEffect(() => {
    if (imageryRetryGeneration > 0) { runtimeRef.current?.imagery?.retry(); runtimeRef.current?.references?.retry(); }
  }, [imageryRetryGeneration]);

  useEffect(() => { runtimeRef.current?.navigation.controller.setViewMode(viewMode); }, [viewMode]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    const canvas = canvasRef.current;
    if (!runtime || !canvas) return;
    const publish = (phase: "idle" | "loading" | "running" | "error") => {
      canvas.dataset.physicsState = JSON.stringify({ phase });
      callbacks.current.onPhysicsTestStatus?.(phase);
    };
    if (!physicsTestGeneration) { publish("idle"); return; }
    let cancelled = false;
    let demo: typeof runtime.physics = null;
    let frameObserver: ReturnType<typeof runtime.scene.onBeforeRenderObservable.add> = null;
    publish("loading");
    void (async () => {
      const { loadTestPhysics, createPhysicsTest } = await import("./physics-test");
      const instance = await loadTestPhysics();
      if (cancelled || runtime.scene.isDisposed) return;
      const { navigation } = runtime;
      // Rebase at the visible location, then frame the local drop in meters.
      navigation.controller.focusLocation(navigation.controller.getCenter());
      navigation.controller.setViewMode("3d");
      navigation.controller.zoomBy(navigation.camera.radius / 65);
      navigation.camera.beta = Math.PI / 3;
      demo = createPhysicsTest(runtime.scene, instance, canvas, navigation.getFrame(), runtime.terrain ?? undefined);
      runtime.physics = demo;
      const frame = navigation.getFrame();
      frameObserver = runtime.scene.onBeforeRenderObservable.add(() => {
        // A new geographic origin invalidates this deliberately local experiment.
        if (navigation.getFrame() !== frame) {
          demo?.dispose();
          runtime.physics = null;
          runtime.scene.onBeforeRenderObservable.remove(frameObserver);
          publish("idle");
        }
      });
      publish("running");
    })().catch(error => {
      if (!cancelled) {
        console.error("Physics test could not start", error);
        publish("error");
      }
    });
    return () => {
      cancelled = true;
      runtime.scene.onBeforeRenderObservable.remove(frameObserver);
      demo?.dispose();
      if (runtime.physics === demo) runtime.physics = null;
    };
  }, [physicsTestGeneration, regionId]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (runtime) setSurveyDepth(runtime.scene, visualizationMode, basemap !== "none" && Boolean(displayGround));
    runtime?.imagery?.setSurveyContext(runtime.pointCloudVisible, visualizationMode, theme === "dark");
    runtime?.network.setShadowsVisible(basemap !== "none" && visualizationMode !== "engineering");
  }, [visualizationMode, theme, imagerySource, terrainEnabled, basemap, displayGround]);

  useEffect(() => {
    runtimeRef.current?.pointCloud?.setPresentation(visualizationMode, rawPoints);
  }, [visualizationMode, rawPoints, pointCloudDataset, groundKey]);

  useEffect(() => {
    if (canvasRef.current) runtimeRef.current?.network.setReview(riskReview, tokenColor(canvasRef.current, "--dt-risk-review"));
  }, [riskReview, theme]);

  useEffect(() => {
    if (canvasRef.current) runtimeRef.current?.grid.updateTheme(canvasRef.current);
    runtimeRef.current?.physics?.updateTheme();
    const engineering = visualizationMode === "engineering";
    const risk = visualizationMode === "risk";
    if (canvasRef.current) runtimeRef.current?.network.setColors(
      tokenColor(canvasRef.current, engineering ? "--dt-engineering-pole" : "--dt-survey-pole"),
      tokenColor(canvasRef.current, engineering ? "--dt-engineering-conductor" : risk ? "--dt-risk-context" : "--dt-survey-conductor"),
      tokenColor(canvasRef.current, "--dt-survey-tree"),
      tokenColor(canvasRef.current, "--dt-survey-tree-trunk"), tokenColor(canvasRef.current, "--foreground"),
      engineering ? 4 : 2.6,
    );
    if (canvasRef.current) runtimeRef.current?.network.setMeasurementColor(tokenColor(canvasRef.current, "--primary"));
    if (canvasRef.current) runtimeRef.current?.objectInteractions.setColors(tokenColor(canvasRef.current, "--primary"), tokenColor(canvasRef.current, "--foreground"));
  }, [theme, visualizationMode]);

  useEffect(() => { runtimeRef.current?.requestRender(); });

  return <><canvas
    ref={canvasRef}
    data-testid="twin-scene"
    data-visualization={visualizationMode}
    data-point-style={rawPoints ? "raw" : "styled"}
    data-review-spans={riskReview?.spans.length}
    data-measured-assets={measurement?.assetIds.join(" ")}
    data-network-state={JSON.stringify({ phase: assetPhase, visibility: surveyVisibility, trees: networkAssets.filter(asset => asset.kind === "tree").length, poles: networkAssets.filter(asset => asset.kind === "power_pole").length, lines: networkAssets.filter(asset => asset.kind === "power_line").length })}
    tabIndex={0}
    aria-label="Digital twin scene. Select an object to inspect it. Drag empty space to pan; right-drag or Ctrl-drag to rotate and tilt; scroll or double-click to zoom. Arrow keys pan, Shift and arrows orbit, plus and minus zoom, N resets north."
    className={`block h-full w-full touch-none bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${theme === "dark" ? "dark" : "theme-light"} ${className}`}
  />
    <div ref={lighting} aria-hidden="true" className="pointer-events-none absolute inset-0" />
    <canvas ref={labelCanvas} aria-hidden="true" data-testid="twin-labels" className="pointer-events-none absolute inset-0 size-full" />
  </>;
}
