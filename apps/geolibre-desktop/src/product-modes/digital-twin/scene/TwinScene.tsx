import { useEffect, useRef } from "react";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { createTwinCamera } from "./camera";
import { createReferenceGrid } from "./reference-grid";
import type { TwinSceneProps } from "./types";
import { createImageryLayer } from "./imagery/imagery-layer";
import { DEFAULT_TWIN_VIEW_LOCATION } from "./imagery/source";
import type { ImageryStatus } from "./imagery/types";

/** Persistent Babylon viewport. React owns UI; Babylon owns the canvas and camera. */
export function TwinScene({
  regionId, bounds, theme, viewMode, onReady, onError,
  imagerySource = null, onImageryStatus, imageryRetryGeneration = 0,
  className = "",
}: TwinSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const callbacks = useRef({ onReady, onError, onImageryStatus });
  callbacks.current = { onReady, onError, onImageryStatus };
  const west = bounds?.west;
  const south = bounds?.south;
  const east = bounds?.east;
  const north = bounds?.north;
  const runtimeRef = useRef<{
    scene: Scene;
    active: boolean;
    imagery: ReturnType<typeof createImageryLayer> | null;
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
        }
        if (visible) {
          currentEngine.resize();
          navigation.camera.attachControl(canvas, false, false);
          currentEngine.runRenderLoop(render);
        }
      }
      const grid = createReferenceGrid(scene, navigation.camera);
      navigation.controller.focusLocation(DEFAULT_TWIN_VIEW_LOCATION);
      runtimeRef.current = { scene, navigation, grid, imagery: null, active: true };
      const imageryObserver = scene.onBeforeRenderObservable.add(() => {
        runtimeRef.current?.imagery?.update();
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
      const focusCanvas = () => canvas.focus({ preventScroll: true });
      canvas.addEventListener("contextmenu", preventMenu);
      canvas.addEventListener("pointerdown", focusCanvas);
      canvas.addEventListener("keydown", navigation.handleKey);
      document.addEventListener("visibilitychange", syncActivity);
      const observer = new ResizeObserver(() => navigation.controller.resize());
      observer.observe(canvas);
      cleanup = () => {
        runtimeRef.current?.imagery?.dispose();
        currentScene.onBeforeRenderObservable.remove(imageryObserver);
        runtimeRef.current = null;
        observer.disconnect();
        reducedMotion.removeEventListener("change", updateMotion);
        canvas.removeEventListener("contextmenu", preventMenu);
        canvas.removeEventListener("pointerdown", focusCanvas);
        canvas.removeEventListener("keydown", navigation.handleKey);
        document.removeEventListener("visibilitychange", syncActivity);
        navigation.camera.detachControl();
        currentEngine.stopRenderLoop(render);
        navigation.dispose();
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
    if (!imagerySource) {
      publish({ phase: "disabled", loaded: 0, pending: 0, failed: 0 });
      return;
    }
    const imagery = createImageryLayer(runtime.scene, runtime.navigation, imagerySource, publish);
    runtime.imagery = imagery;
    imagery.setActive(runtime.active);
    if (runtime.active) imagery.update();
    return () => {
      // The engine cleanup may have disposed this layer first; disposal is idempotent.
      imagery.dispose();
      if (runtime.imagery === imagery) runtime.imagery = null;
      if (runtimeRef.current === runtime) runtime.grid.setImageryVisible(false);
    };
  }, [imagerySource]);

  useEffect(() => {
    if (imageryRetryGeneration > 0) runtimeRef.current?.imagery?.retry();
  }, [imageryRetryGeneration]);

  useEffect(() => { runtimeRef.current?.navigation.controller.setViewMode(viewMode); }, [viewMode]);
  useEffect(() => {
    if (canvasRef.current) runtimeRef.current?.grid.updateTheme(canvasRef.current);
  }, [theme]);

  return <canvas
    ref={canvasRef}
    data-testid="twin-scene"
    tabIndex={0}
    aria-label="Digital twin scene. Drag to orbit, right-drag to pan, scroll to zoom. Arrow keys pan, Shift and arrows orbit, plus and minus zoom, N resets north."
    className={`block h-full w-full touch-none bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${theme === "dark" ? "dark" : "theme-light"} ${className}`}
  />;
}
