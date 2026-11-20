import { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { DigitalTwinSurveyVisibility } from "@geolibre/ui";
import type { createTwinCamera } from "./camera";
import type { createNetworkLayer } from "./assets/network-layer";
import type { createPointCloudLayer } from "./point-cloud/point-cloud-layer";
import { IMPORTED_POSITION, type TwinSceneObjectId, type TwinSceneOffset } from "./object-position";
import type { TwinSceneSelection } from "./types";
import { SELECTION_RENDERING_GROUP } from "./rendering-groups";

interface ObjectInteractionOptions {
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>;
  selection: TwinSceneSelection | null;
  moving: boolean;
  visibility: DigitalTwinSurveyVisibility;
  onObjectSelect?(selection: TwinSceneSelection | null): void;
  onObjectMove?(id: TwinSceneObjectId, offset: TwinSceneOffset): void;
  onObjectMoveCancel?(): void;
}

function horizontalIntersection(origin: Vector3, direction: Vector3, elevation: number) {
  if (Math.abs(direction.y) < 1e-4) return undefined;
  const distance = (elevation - origin.y) / direction.y;
  return distance >= 0 ? origin.add(direction.scale(distance)) : undefined;
}

const MOVE_THRESHOLD = 4;
const PICK_TOLERANCE = 5;

export function createObjectInteractions(
  canvas: HTMLCanvasElement,
  scene: Scene,
  navigation: ReturnType<typeof createTwinCamera>,
  network: ReturnType<typeof createNetworkLayer>,
  getPointCloud: () => ReturnType<typeof createPointCloudLayer> | null,
  getOptions: () => ObjectInteractionOptions,
) {
  const { camera } = navigation;
  let enabled = true;
  let press: { id: number; x: number; y: number; moved: boolean } | undefined;
  let drag: { id: TwinSceneObjectId; pointer: number; start: Vector3; offset: TwinSceneOffset } | undefined;
  const corners = [-1, 1].flatMap(x => [-1, 1].map(y => [
    new Vector3(x * 0.55, y, 0), new Vector3(x, y, 0), new Vector3(x, y * 0.55, 0),
  ]));
  const marker = CreateLineSystem("scene-object-selection", { lines: corners, useVertexAlpha: false }, scene);
  marker.billboardMode = Mesh.BILLBOARDMODE_ALL;
  marker.isPickable = false;
  marker.renderingGroupId = SELECTION_RENDERING_GROUP;
  marker.setEnabled(false);
  let selectionPoint: Vector3 | undefined;
  const observer = scene.onBeforeRenderObservable.add(() => {
    const { selection, offsets } = getOptions();
    const visible = selection?.id === "survey"
      ? getOptions().visibility.pointCloud
      : selection && network.isVisible(selection.id);
    marker.setEnabled(Boolean(selection && visible));
    if (!selection || !visible) {
      selectionPoint = undefined;
      return;
    }
    const { east, north, up } = offsets.get(selection.id) ?? IMPORTED_POSITION;
    selectionPoint = navigation.getFrame().toWorld(selection.importedPoint).addInPlaceFromFloats(east, up, north);
    marker.position.copyFrom(selectionPoint);
    const viewportHeight = Math.max(1, canvas.clientHeight);
    const sceneHeight = camera.mode === Camera.ORTHOGRAPHIC_CAMERA
      ? (camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1)
      : 2 * Vector3.Distance(camera.position, selectionPoint) * Math.tan(camera.fov / 2);
    marker.scaling.setAll(10 * sceneHeight / viewportHeight);
  });

  const rayAt = (x: number, y: number) => scene.createPickingRay(x, y, null, camera);
  const pointerLocation = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  function pick(x: number, y: number) {
    const ray = rayAt(x, y);
    const neighbor = rayAt(x + PICK_TOLERANCE, y);
    const nearTolerance = Vector3.Distance(ray.origin, neighbor.origin);
    const toleranceSlope = Vector3.Distance(ray.direction, neighbor.direction);
    const asset = network.pick(ray, Math.max(0.05, nearTolerance + camera.radius * toleranceSlope));
    if (asset) return asset;
    const point = getPointCloud()?.pick(ray, nearTolerance, toleranceSlope, camera.maxZ);
    return point ? { id: "survey" as const, point } : undefined;
  }

  function pointerDown(event: PointerEvent) {
    if (!enabled || !getOptions().onObjectSelect || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const { x, y } = pointerLocation(event);
    press = { id: event.pointerId, x, y, moved: false };
    const { moving, selection, offsets } = getOptions();
    if (!moving || !selection || !selectionPoint) return;
    const hit = pick(x, y);
    if (hit?.id !== selection.id) return;
    const { origin, direction } = rayAt(x, y);
    const start = horizontalIntersection(origin, direction, hit.point.y);
    if (!start) return;
    navigation.stopMotion();
    drag = { id: selection.id, pointer: event.pointerId, start, offset: offsets.get(selection.id) ?? IMPORTED_POSITION };
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function pointerMove(event: PointerEvent) {
    if (!press || press.id !== event.pointerId) return;
    if (press.moved && !drag) return;
    const { x, y } = pointerLocation(event);
    press.moved ||= Math.hypot(x - press.x, y - press.y) > MOVE_THRESHOLD;
    if (!drag) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!press.moved) return;
    const { origin, direction } = rayAt(x, y);
    const position = horizontalIntersection(origin, direction, drag.start.y);
    if (!position) return;
    const round = (value: number) => Math.round(value * 100) / 100;
    getOptions().onObjectMove?.(drag.id, {
      east: round(drag.offset.east + position.x - drag.start.x),
      up: drag.offset.up,
      north: round(drag.offset.north + position.z - drag.start.z),
    });
  }

  function finishDrag(restore: boolean) {
    if (!drag) return;
    const { id, pointer, offset } = drag;
    drag = undefined;
    press = undefined;
    canvas.style.removeProperty("cursor");
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    if (restore) getOptions().onObjectMove?.(id, offset);
  }

  function pointerUp(event: PointerEvent) {
    if (press?.id !== event.pointerId) return;
    if (drag) {
      event.stopImmediatePropagation();
      finishDrag(false);
      return;
    }
    const { x, y } = pointerLocation(event);
    const moved = press.moved || Math.hypot(x - press.x, y - press.y) > MOVE_THRESHOLD;
    press = undefined;
    if (moved) return;
    const { onObjectSelect, offsets } = getOptions();
    const hit = pick(x, y);
    if (!hit) {
      onObjectSelect?.(null);
      return;
    }
    const { east, north, up } = offsets.get(hit.id) ?? IMPORTED_POSITION;
    const importedPoint = navigation.getFrame().toCoordinate(hit.point.subtract(new Vector3(east, up, north)));
    onObjectSelect?.({ id: hit.id, importedPoint });
  }

  function pointerCancel(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) finishDrag(true);
    if (press?.id === event.pointerId) press = undefined;
  }

  function keyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !getOptions().selection) return;
    event.preventDefault();
    if (drag) finishDrag(true);
    else if (getOptions().moving) getOptions().onObjectMoveCancel?.();
    else getOptions().onObjectSelect?.(null);
  }

  canvas.addEventListener("pointerdown", pointerDown, true);
  canvas.addEventListener("pointermove", pointerMove, true);
  canvas.addEventListener("pointerup", pointerUp, true);
  canvas.addEventListener("pointercancel", pointerCancel, true);
  canvas.addEventListener("lostpointercapture", pointerCancel);
  canvas.addEventListener("keydown", keyDown);
  return {
    setColor(color: Color3) { marker.color.copyFrom(color); },
    setActive(active: boolean) {
      enabled = active;
      if (!active) {
        finishDrag(true);
        press = undefined;
      }
    },
    dispose() {
      finishDrag(false);
      canvas.removeEventListener("pointerdown", pointerDown, true);
      canvas.removeEventListener("pointermove", pointerMove, true);
      canvas.removeEventListener("pointerup", pointerUp, true);
      canvas.removeEventListener("pointercancel", pointerCancel, true);
      canvas.removeEventListener("lostpointercapture", pointerCancel);
      canvas.removeEventListener("keydown", keyDown);
      scene.onBeforeRenderObservable.remove(observer);
      marker.dispose(false, true);
    },
  };
}
