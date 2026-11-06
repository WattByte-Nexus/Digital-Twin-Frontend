import { useEffect, useRef } from "react";
import "@babylonjs/core/Culling/ray";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { createTerrain } from "./terrain/terrain";
import { createTwinCamera } from "./camera";
import { createReferenceGrid } from "./reference-grid";
import { createTwinSky } from "./sky";
import type { TwinSceneProps } from "./types";
import { createImageryLayer } from "./imagery/imagery-layer";
import { DEFAULT_TWIN_VIEW_LOCATION } from "./imagery/source";
import type { ImageryStatus } from "./imagery/types";
import { DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS } from "@geolibre/ui";
import { createReferenceLayer } from "./reference/reference-layer";

/** Persistent Babylon viewport. React owns UI; Babylon owns the canvas and camera. */
export function TwinScene({
  regionId, bounds, theme, viewMode, onReady, onError,
  imagerySource = null, onImageryStatus, imageryRetryGeneration = 0,
  basemap = "satellite", referenceSource = null, referenceSettings = DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS,
  referenceRetryGeneration = 0, onReferenceStatus,
  terrainEnabled = false, terrainRetryGeneration = 0, onTerrainStatus,
  physicsTestGeneration = 0, onPhysicsTestStatus,
  className = "",
}: TwinSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const callbacks = useRef({ onReady, onError, onImageryStatus, onPhysicsTestStatus, onTerrainStatus, onReferenceStatus });
  callbacks.current = { onReady, onError, onImageryStatus, onPhysicsTestStatus, onTerrainStatus, onReferenceStatus };
  const referenceStyle = useRef({ settings: referenceSettings, satellite: basemap === "satellite", dark: theme === "dark" });
  referenceStyle.current = { settings: referenceSettings, satellite: basemap === "satellite", dark: theme === "dark" };
  const west = bounds?.west;
  const south = bounds?.south;
  const east = bounds?.east;
  const north = bounds?.north;
  const runtimeRef = useRef<{
    scene: Scene;
    active: boolean;
    terrain: ReturnType<typeof createTerrain> | null;
    physics: ReturnType<typeof import("./physics-test").createPhysicsTest> | null;
    imagery: ReturnType<typeof createImageryLayer> | null;
    references: ReturnType<typeof createReferenceLayer> | null;
    navigation: ReturnType<typeof createTwinCamera>;
    grid: ReturnType<typeof createReferenceGrid>;
  } | null>(null);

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
      const render = () => {
        if (failed) return;
        try {
          currentScene.render();
          const camera = navigation.camera;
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
        resize: () => currentEngine.resize(),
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
          runtimeRef.current.terrain?.setActive(visible);
          runtimeRef.current.references?.setActive(visible);
        }
        if (visible) {
          currentEngine.resize();
          navigation.camera.attachControl(false, false, 0);
          currentEngine.runRenderLoop(render);
        }
      }
      const sky = createTwinSky(scene, navigation.camera);
      const grid = createReferenceGrid(scene, navigation.camera);
      navigation.controller.focusLocation(DEFAULT_TWIN_VIEW_LOCATION);
      runtimeRef.current = { scene, navigation, grid, imagery: null, references: null, physics: null, terrain: null, active: true };
      const imageryObserver = scene.onBeforeRenderObservable.add(() => {
        runtimeRef.current?.terrain?.update();
        runtimeRef.current?.imagery?.update();
        runtimeRef.current?.references?.update();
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
      const focusCanvas = () => canvas.focus({ preventScroll: true });
      canvas.addEventListener("contextmenu", preventMenu);
      canvas.addEventListener("pointerdown", focusCanvas);
      canvas.addEventListener("keydown", navigation.handleKey);
      document.addEventListener("visibilitychange", syncActivity);
      const observer = new ResizeObserver(() => navigation.controller.resize());
      observer.observe(canvas);
      cleanup = () => {
        runtimeRef.current?.physics?.dispose();
        runtimeRef.current?.terrain?.dispose();
        runtimeRef.current?.imagery?.dispose();
        runtimeRef.current?.references?.dispose();
        currentScene.onBeforeRenderObservable.remove(imageryObserver);
        runtimeRef.current = null;
        observer.disconnect();
        reducedMotion.removeEventListener("change", updateMotion);
        canvas.removeEventListener("dblclick", doubleClick);
        canvas.removeEventListener("contextmenu", preventMenu);
        canvas.removeEventListener("pointerdown", focusCanvas);
        canvas.removeEventListener("keydown", navigation.handleKey);
        document.removeEventListener("visibilitychange", syncActivity);
        navigation.camera.detachControl();
        currentEngine.stopRenderLoop(render);
        navigation.dispose();
        sky.dispose();
        grid.dispose();
      };
      syncActivity();
      callbacks.current.onReady(navigation.controller);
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
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: ImageryStatus) => {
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
    runtime.navigation.setSurfaceHeight(terrain.sample);
    terrain.setActive(runtime.active);
    if (runtime.active) terrain.update();
    return () => {
      terrain.dispose();
      runtime.navigation.setSurfaceHeight(undefined);
      if (runtime.terrain === terrain) runtime.terrain = null;
    };
  }, [terrainEnabled]);

  useEffect(() => {
    if (terrainRetryGeneration > 0) runtimeRef.current?.terrain?.retry();
  }, [terrainRetryGeneration]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: ImageryStatus) => {
      // Only public counters are exposed for QA; provider URLs never enter the DOM.
      if (canvasRef.current) canvasRef.current.dataset.imageryState = JSON.stringify({
        phase: status.phase, loaded: status.loaded, pending: status.pending, failed: status.failed,
      });
      runtime.grid.setImageryVisible(
        status.phase !== "disabled" && status.phase !== "unsupported"
        && !(status.phase === "error" && status.loaded === 0),
      );
      callbacks.current.onImageryStatus?.(status);
    };
    if (basemap === "map") return;
    if (!imagerySource) {
      publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0 });
      return;
    }
    const imagery = createImageryLayer(runtime.scene, runtime.navigation, imagerySource, publish, runtime.terrain ?? undefined);
    runtime.imagery = imagery;
    imagery.setActive(runtime.active);
    if (runtime.active) imagery.update();
    return () => {
      // The engine cleanup may have disposed this layer first; disposal is idempotent.
      imagery.dispose();
      if (runtime.imagery === imagery) runtime.imagery = null;
      if (runtimeRef.current === runtime) runtime.grid.setImageryVisible(false);
    };
  }, [imagerySource, terrainEnabled, basemap]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const publish = (status: ImageryStatus) => {
      if (canvasRef.current) canvasRef.current.dataset.referenceState = JSON.stringify(status);
      callbacks.current.onReferenceStatus?.(status);
      if (basemap === "map") {
        if (canvasRef.current) canvasRef.current.dataset.imageryState = JSON.stringify(status);
        callbacks.current.onImageryStatus?.(status);
        runtime.grid.setImageryVisible(status.phase !== "disabled" && status.phase !== "unsupported" && !(status.phase === "error" && !status.loaded));
      }
    };
    if (!referenceSource || basemap === "none") { publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0 }); return; }
    const references = createReferenceLayer(runtime.scene, runtime.navigation, referenceSource, referenceStyle.current, publish, runtime.terrain ?? undefined);
    runtime.references = references;
    references.setActive(runtime.active);
    if (runtime.active) references.update();
    return () => { references.dispose(); if (runtime.references === references) runtime.references = null; };
  }, [referenceSource, terrainEnabled, basemap]);

  useEffect(() => {
    runtimeRef.current?.references?.setStyle(referenceStyle.current);
    if (canvasRef.current) canvasRef.current.dataset.referenceSettings = JSON.stringify(referenceSettings);
  }, [referenceSettings, theme]);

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
    if (canvasRef.current) runtimeRef.current?.grid.updateTheme(canvasRef.current);
    runtimeRef.current?.physics?.updateTheme();
  }, [theme]);

  return <canvas
    ref={canvasRef}
    data-testid="twin-scene"
    tabIndex={0}
    aria-label="Digital twin scene. Drag empty space to pan; right-drag or Ctrl-drag to rotate and tilt; scroll or double-click to zoom. Arrow keys pan, Shift and arrows orbit, plus and minus zoom, N resets north."
    className={`block h-full w-full touch-none bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${theme === "dark" ? "dark" : "theme-light"} ${className}`}
  />;
}
