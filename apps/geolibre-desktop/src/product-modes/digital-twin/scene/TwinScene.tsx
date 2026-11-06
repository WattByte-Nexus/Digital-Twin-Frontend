import { useEffect, useRef } from "react";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { createTwinCamera } from "./camera";
import { createReferenceGrid } from "./reference-grid";
import type { TwinSceneProps } from "./types";

/** Persistent Babylon viewport. React owns UI; Babylon owns the canvas and camera. */
export function TwinScene({ regionId, bounds, theme, viewMode, onReady, onError, className = "" }: TwinSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const callbacks = useRef({ onReady, onError });
  callbacks.current = { onReady, onError };
  const west = bounds?.west;
  const south = bounds?.south;
  const east = bounds?.east;
  const north = bounds?.north;
  const runtimeRef = useRef<{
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
          currentEngine.stopRenderLoop(render);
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
        if (active && !document.hidden && !failed) {
          currentEngine.resize();
          navigation.camera.attachControl(canvas, false, false);
          currentEngine.runRenderLoop(render);
        }
      }
      const grid = createReferenceGrid(scene, navigation.camera);
      runtimeRef.current = { navigation, grid };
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
      }
    } catch (error) {
      callbacks.current.onError(error instanceof Error ? error : new Error(String(error)));
    }
  }, [regionId, west, south, east, north]);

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
