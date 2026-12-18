import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { TwinCoordinate, TwinSceneController } from "./types";

const EARTH_RADIUS = 6_378_137;
const RAD = Math.PI / 180;
const NORTH = -Math.PI / 2;
const DEFAULT_RADIUS = 1_000;
const DEFAULT_BETA = Math.PI / 3;
const MIN_RADIUS = 10;
const MAX_RADIUS = 20_000_000;
const FRAME_REBASE_DISTANCE = 100_000;
const normalizeLongitude = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;

function validateCoordinate(coordinate: TwinCoordinate) {
  if (!Number.isFinite(coordinate.longitude) || !Number.isFinite(coordinate.latitude)
    || Math.abs(coordinate.longitude) > 180 || Math.abs(coordinate.latitude) > 90
    || !Number.isFinite(coordinate.elevation ?? 0)) {
    throw new Error("The scene requires a finite WGS84 location (longitude ±180°, latitude ±90°).");
  }
}

/** Spherical azimuthal-equidistant navigation frame, not an engineering or terrain projection.
 * Unlike a longitude scale based on cos(latitude), this remains usable at both poles.
 */
export class TwinLocalFrame {
  private readonly sinLatitude: number;
  private readonly cosLatitude: number;
  constructor(readonly origin: TwinCoordinate) {
    validateCoordinate(origin);
    this.sinLatitude = Math.sin(origin.latitude * RAD);
    this.cosLatitude = Math.cos(origin.latitude * RAD);
  }

  toWorld(coordinate: TwinCoordinate): Vector3 {
    validateCoordinate(coordinate);
    const latitude = coordinate.latitude * RAD;
    const longitudeDelta = normalizeLongitude(coordinate.longitude - this.origin.longitude) * RAD;
    const east = Math.cos(latitude) * Math.sin(longitudeDelta);
    const north = this.cosLatitude * Math.sin(latitude)
      - this.sinLatitude * Math.cos(latitude) * Math.cos(longitudeDelta);
    const cosine = this.sinLatitude * Math.sin(latitude)
      + this.cosLatitude * Math.cos(latitude) * Math.cos(longitudeDelta);
    const sine = Math.hypot(east, north);
    const angle = Math.atan2(sine, cosine);
    const distance = angle * EARTH_RADIUS;
    // The antipode has no unique bearing; consistently place it along north.
    const scale = sine > 1e-12 ? distance / sine : 0;
    return new Vector3(
      east * scale,
      (coordinate.elevation ?? 0) - (this.origin.elevation ?? 0),
      scale === 0 ? distance : north * scale,
    );
  }

  toCoordinate(position: Vector3): TwinCoordinate {
    const distance = Math.hypot(position.x, position.z);
    const elevation = (this.origin.elevation ?? 0) + position.y;
    if (distance === 0) return { ...this.origin, elevation };
    const angle = distance / EARTH_RADIUS;
    const latitude = this.origin.latitude * RAD;
    const sine = Math.sin(angle);
    const cosine = Math.cos(angle);
    const latitudeSine = cosine * Math.sin(latitude) + position.z / distance * sine * Math.cos(latitude);
    return {
      longitude: normalizeLongitude(this.origin.longitude + Math.atan2(
        position.x * sine,
        distance * Math.cos(latitude) * cosine - position.z * Math.sin(latitude) * sine,
      ) / RAD),
      latitude: Math.asin(Math.max(-1, Math.min(1, latitudeSine))) / RAD,
      elevation,
    };
  }
}

export function createTwinCamera(scene: Scene, lifecycle: Pick<TwinSceneController, "resize" | "setActive">) {
  const camera = new ArcRotateCamera("twin-camera", NORTH, DEFAULT_BETA, DEFAULT_RADIUS, Vector3.Zero(), scene);
  camera.lowerRadiusLimit = MIN_RADIUS;
  camera.upperRadiusLimit = MAX_RADIUS;
  camera.lowerBetaLimit = 0.01;
  camera.upperBetaLimit = Math.PI / 2 - 0.02;
  camera.pinchDeltaPercentage = 0.01;
  camera.panningAxis = new Vector3(1, 1, 0);
  camera.mapPanning = true;
  camera.movement.input.setInteraction("pointer", { button: 0 }, "pan");
  camera.movement.input.setInteraction("pointer", { button: 0, modifiers: { ctrl: true } }, "rotate");
  camera.movement.input.setInteraction("pointer", { button: 2 }, "rotate");
  camera.movement.input.setInteraction("touch", { touchCount: 1 }, "pan");
  camera.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");
  let frame = new TwinLocalFrame({ longitude: 0, latitude: 0 });
  let mode: "3d" | "plan" = "3d";
  let orbitBeta = camera.beta;
  let surfaceHeight: ((longitude: number, latitude: number) => number | undefined) | undefined;

  function aspectRatio() {
    const aspect = scene.getEngine().getAspectRatio(camera);
    // A persistent viewport can briefly have no layout during a route switch.
    return Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  }

  function stopMotion() {
    camera.inertialAlphaOffset = camera.inertialBetaOffset = camera.inertialRadiusOffset = 0;
    camera.inertialPanningX = camera.inertialPanningY = 0;
    camera.movement.resetPanVelocity();
    camera.movement.resetRotationVelocity();
    camera.movement.resetZoomVelocity();
  }

  function updateProjection() {
    // Terrain clearance must use the distance that will actually render.
    // Otherwise zooming past a limit changes tilt even though radius is fixed.
    camera.radius = Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, camera.radius));
    if (surfaceHeight) {
      const center = frame.toCoordinate(camera.target);
      const height = surfaceHeight(center.longitude, center.latitude);
      if (height !== undefined) camera.target.y = height - (frame.origin.elevation ?? 0);
      const eye = frame.toCoordinate(camera.position);
      const eyeGround = surfaceHeight(eye.longitude, eye.latitude);
      if (eyeGround !== undefined && mode === "3d") {
        const clearance = Math.max(2, camera.radius * 0.005);
        const minimumRise = eyeGround - (frame.origin.elevation ?? 0) + clearance - camera.target.y;
        if (minimumRise > 0) camera.beta = Math.min(camera.beta, Math.acos(Math.min(0.99, minimumRise / camera.radius)));
      }
    }
    // Keep ordinary panning in a stable frame, but move its origin before a
    // distant target loses float precision or leaves the projection's inverse
    // disk. The frame identity tells geographic layers to rebuild positions.
    if (Math.hypot(camera.target.x, camera.target.z) > FRAME_REBASE_DISTANCE) {
      const center = frame.toCoordinate(camera.target);
      stopMotion();
      frame = new TwinLocalFrame(center);
      camera.setTarget(Vector3.Zero(), false, true, true);
    }
    // Babylon accumulates wheel deltas through inertia. Compensate for that
    // glide so reduced-motion users get the same useful navigation scale.
    camera.wheelDeltaPercentage = 0.25 * (1 - camera.inertia);
    const halfHeight = camera.radius * Math.tan(camera.fov / 2);
    const aspect = aspectRatio();
    camera.orthoTop = halfHeight;
    camera.orthoBottom = -halfHeight;
    camera.orthoLeft = -halfHeight * aspect;
    camera.orthoRight = halfHeight * aspect;
    // Reserve depth precision for the visible regional scene. A near plane
    // 10,000 times closer than the target made coplanar imagery depths unstable.
    camera.minZ = Math.max(0.1, camera.radius / 100);
    camera.maxZ = camera.radius * 100;
    camera.panningSensibility = 1_000 / camera.radius;
  }

  const observer = scene.onBeforeRenderObservable.add(updateProjection);
  const controller: TwinSceneController = {
    resetView(coordinate) {
      validateCoordinate(coordinate);
      camera.alpha = NORTH;
      orbitBeta = DEFAULT_BETA;
      camera.beta = mode === "plan" ? 0.01 : DEFAULT_BETA;
      camera.radius = DEFAULT_RADIUS;
      controller.focusLocation(coordinate);
    },
    focusLocation(coordinate) {
      validateCoordinate(coordinate);
      stopMotion();
      // Rebase at explicit focus changes to keep the scene near the origin.
      frame = new TwinLocalFrame({ ...coordinate, longitude: normalizeLongitude(coordinate.longitude) });
      camera.setTarget(Vector3.Zero(), false, true, true);
      updateProjection();
    },
    focusBounds(bounds, elevation) {
      if (![bounds.west, bounds.east, bounds.south, bounds.north].every(Number.isFinite)
        || bounds.south > bounds.north || Math.abs(bounds.south) > 90 || Math.abs(bounds.north) > 90
        || Math.abs(bounds.west) > 180 || Math.abs(bounds.east) > 180) {
        throw new Error("The scene requires valid WGS84 bounds (longitude ±180°, latitude ±90°).");
      }
      const widthDegrees = bounds.east >= bounds.west ? bounds.east - bounds.west : bounds.east + 360 - bounds.west;
      if (widthDegrees > 360 || widthDegrees < 0) throw new Error("Invalid longitude bounds.");
      const center = {
        longitude: normalizeLongitude(bounds.west + widthDegrees / 2),
        latitude: (bounds.south + bounds.north) / 2,
        elevation,
      };
      // Stepping through a local circuit should not reproject the whole scan.
      const target = frame.toWorld(center);
      if (elevation !== undefined && frame.origin.elevation !== undefined && target.length() < 2_000) {
        stopMotion();
        camera.setTarget(target, false, true, true);
      } else controller.focusLocation(center);
      const width = widthDegrees * RAD * EARTH_RADIUS * Math.cos(center.latitude * RAD);
      const depth = (bounds.north - bounds.south) * RAD * EARTH_RADIUS;
      const aspect = aspectRatio();
      // Fit a bounding sphere so tilted views also contain the entire region.
      const limitingFov = Math.min(camera.fov, 2 * Math.atan(Math.tan(camera.fov / 2) * aspect));
      camera.radius = Math.hypot(width, depth) / 2 / Math.sin(limitingFov / 2) * 1.15;
      updateProjection();
    },
    zoomBy(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      stopMotion();
      camera.radius /= factor;
      updateProjection();
    },
    setViewMode(nextMode) {
      if (nextMode === mode) return;
      stopMotion();
      if (nextMode === "plan") {
        orbitBeta = camera.beta;
        camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
        camera.lowerBetaLimit = camera.upperBetaLimit = 0.01;
        camera.beta = 0.01;
      } else {
        camera.mode = Camera.PERSPECTIVE_CAMERA;
        camera.lowerBetaLimit = 0.01;
        camera.upperBetaLimit = Math.PI / 2 - 0.02;
        camera.beta = orbitBeta;
      }
      mode = nextMode;
      updateProjection();
    },
    resetNorth() { stopMotion(); camera.alpha = NORTH; },
    getCenter() { return frame.toCoordinate(camera.target); },
    resize() { lifecycle.resize(); updateProjection(); },
    setActive: lifecycle.setActive,
  };

  function handleKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = camera.radius * 0.04;
    const target = camera.target.clone();
    switch (event.key) {
      case "+": case "=": controller.zoomBy(1.2); break;
      case "-": case "_": controller.zoomBy(1 / 1.2); break;
      case "n": case "N": controller.resetNorth(); break;
      case "ArrowUp": case "ArrowDown": case "ArrowLeft": case "ArrowRight": {
        stopMotion();
        const horizontal = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        const vertical = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
        if (event.shiftKey) {
          camera.alpha += horizontal * 0.08;
          if (mode === "3d") camera.beta = Math.max(0.01, Math.min(Math.PI / 2 - 0.02, camera.beta - vertical * 0.08));
        } else {
          target.x += (-Math.sin(camera.alpha) * horizontal - Math.cos(camera.alpha) * vertical) * step;
          target.z += (Math.cos(camera.alpha) * horizontal - Math.sin(camera.alpha) * vertical) * step;
          camera.setTarget(target, false, false, true);
        }
        break;
      }
      default: return;
    }
    event.preventDefault();
  }

  updateProjection();
  return { camera, controller, handleKey, stopMotion, getFrame: () => frame,
    pose: () => ({ center: controller.getCenter(), mode, radius: camera.radius, alpha: camera.alpha, beta: camera.beta }),
    restorePose(pose: import("./types").TwinCameraPose) {
      controller.setViewMode(pose.mode);
      controller.focusLocation(pose.center);
      camera.alpha = pose.alpha;
      camera.beta = pose.mode === "plan" ? 0.01 : pose.beta;
      camera.radius = pose.radius;
      updateProjection();
    },
    setSurfaceHeight(sampler: typeof surfaceHeight) {
      if (surfaceHeight === sampler) return;
      surfaceHeight = sampler;
      if (!sampler) camera.target.y = 0;
      updateProjection();
    },
    dispose: () => scene.onBeforeRenderObservable.remove(observer) };
}
