import { Camera } from "@babylonjs/core/Cameras/camera";
import type { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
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
  onAssetHover?(id: TwinSceneObjectId | null): void;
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
const SELECTION_MARKER_RADIUS_PX = 10;
const MOVE_HANDLE_RADIUS_PX = 22;

interface PointerLocation { x: number; y: number }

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
  const defaultCursor = canvas.style.cursor;
  const babylonCursorHandling = scene.doNotHandleCursors;
  scene.doNotHandleCursors = true;
  let press: { id: number; x: number; y: number; moved: boolean } | undefined;
  let drag: { id: TwinSceneObjectId; pointer: number; start: Vector3; offset: TwinSceneOffset } | undefined;
  let queuedHover: PointerLocation | undefined;
  let hovered: {
    id: TwinSceneObjectId; point: Vector3; view: number; projection: number;
    offset: TwinSceneOffset | undefined;
  } | undefined;
  let publishedHover: TwinSceneObjectId | null = null;
  let notifyHover: ObjectInteractionOptions["onAssetHover"];
  const corners = [-1, 1].flatMap(x => [-1, 1].map(y => [
    new Vector3(x * 0.55, y, 0), new Vector3(x, y, 0), new Vector3(x, y * 0.55, 0),
  ]));
  const marker = CreateLineSystem("scene-object-selection", { lines: corners, useVertexAlpha: false }, scene);
  marker.billboardMode = Mesh.BILLBOARDMODE_ALL;
  marker.isPickable = false;
  marker.renderingGroupId = SELECTION_RENDERING_GROUP;
  marker.setEnabled(false);
  const hoverRing = CreateTorus("scene-object-hover", { diameter: 2, thickness: 0.18, tessellation: 24 }, scene);
  hoverRing.bakeTransformIntoVertices(Matrix.RotationX(Math.PI / 2));
  hoverRing.billboardMode = Mesh.BILLBOARDMODE_ALL;
  hoverRing.isPickable = false;
  hoverRing.renderingGroupId = SELECTION_RENDERING_GROUP;
  hoverRing.setEnabled(false);
  const hoverMaterial = new StandardMaterial("scene-object-hover-material", scene);
  hoverMaterial.disableLighting = true;
  hoverRing.material = hoverMaterial;

  let selectionPoint: Vector3 | undefined;
  function markerScale(point: Vector3, radiusPixels: number) {
    const viewportHeight = Math.max(1, canvas.clientHeight);
    const sceneHeight = camera.mode === Camera.ORTHOGRAPHIC_CAMERA
      ? (camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1)
      : 2 * Vector3.Distance(camera.position, point) * Math.tan(camera.fov / 2);
    return radiusPixels * sceneHeight / viewportHeight;
  }
  function updateSelection({ selection, offsets, visibility }: ObjectInteractionOptions) {
    const visible = selection?.id === "survey"
      ? visibility.pointCloud
      : selection && network.isVisible(selection.id);
    marker.setEnabled(Boolean(selection && visible));
    if (!selection || !visible) {
      selectionPoint = undefined;
      return;
    }
    const { east, north, up } = offsets.get(selection.id) ?? IMPORTED_POSITION;
    selectionPoint = navigation.getFrame().toWorld(selection.importedPoint).addInPlaceFromFloats(east, up, north);
    marker.position.copyFrom(selectionPoint);
    marker.scaling.setAll(markerScale(selectionPoint, SELECTION_MARKER_RADIUS_PX));
  }

  const rayAt = (x: number, y: number) => scene.createPickingRay(x, y, null, camera);
  const pointerLocation = (event: PointerEvent): PointerLocation => {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  function pickMoveHandle(ray: Ray, selection: TwinSceneSelection | null) {
    if (!selection || !selectionPoint) return undefined;
    const toMarker = selectionPoint.subtract(ray.origin);
    const distanceAlongRay = Vector3.Dot(toMarker, ray.direction);
    if (distanceAlongRay < 0) return undefined;
    const distanceFromRay = toMarker.subtractInPlace(ray.direction.scale(distanceAlongRay)).length();
    const handleRadius = marker.scaling.x * (MOVE_HANDLE_RADIUS_PX / SELECTION_MARKER_RADIUS_PX);
    if (distanceFromRay <= handleRadius) return { id: selection.id, point: selectionPoint };
    return undefined;
  }

  function pickNetwork(x: number, y: number, moveSelection: TwinSceneSelection | null = null) {
    const ray = rayAt(x, y);
    const neighbor = rayAt(x + PICK_TOLERANCE, y);
    const nearTolerance = Vector3.Distance(ray.origin, neighbor.origin);
    const toleranceSlope = Vector3.Distance(ray.direction, neighbor.direction);
    const asset = pickMoveHandle(ray, moveSelection)
      ?? network.pick(ray, Math.max(0.05, nearTolerance + camera.radius * toleranceSlope));
    return { ray, nearTolerance, toleranceSlope, asset };
  }

  function pick(x: number, y: number, moveSelection: TwinSceneSelection | null = null) {
    const { ray, nearTolerance, toleranceSlope, asset } = pickNetwork(x, y, moveSelection);
    if (asset) return asset;
    const point = getPointCloud()?.pick(ray, nearTolerance, toleranceSlope, camera.maxZ);
    return point ? { id: "survey" as const, point } : undefined;
  }

  function publishHover(id: TwinSceneObjectId | null, callback = getOptions().onAssetHover) {
    if (id === publishedHover) return;
    publishedHover = id;
    if (id !== null) notifyHover = callback;
    notifyHover?.(id);
    if (id === null) notifyHover = undefined;
  }

  function clearHover() {
    queuedHover = undefined;
    hovered = undefined;
    hoverRing.setEnabled(false);
    if (!drag) canvas.style.cursor = defaultCursor;
    publishHover(null);
  }

  function updateHover(options: ObjectInteractionOptions) {
    if (!queuedHover && !hovered) return;
    if (!enabled || !options.onAssetHover || drag) {
      clearHover();
      return;
    }
    const view = camera.getViewMatrix().updateFlag;
    const projection = camera.getProjectionMatrix().updateFlag;
    if (queuedHover) {
      const { x, y } = queuedHover;
      queuedHover = undefined;
      const { asset: hit } = pickNetwork(x, y, options.moving ? options.selection : null);
      hovered = hit && { ...hit, view, projection, offset: options.offsets.get(hit.id) };
    }
    if (!hovered || !network.isVisible(hovered.id) || hovered.view !== view || hovered.projection !== projection
      || hovered.offset !== options.offsets.get(hovered.id)) {
      clearHover();
      return;
    }
    const selected = options.selection?.id === hovered.id;
    canvas.style.cursor = selected && options.moving ? "grab" : "pointer";
    hoverRing.setEnabled(!selected);
    if (!selected) {
      hoverRing.position.copyFrom(hovered.point);
      hoverRing.scaling.setAll(markerScale(hovered.point, 8));
    }
    publishHover(selected ? null : hovered.id, options.onAssetHover);
  }

  // At most one hover pick per painted frame, with no point-cloud scan.
  const observer = scene.onBeforeRenderObservable.add(() => {
    const options = getOptions();
    updateSelection(options);
    updateHover(options);
  });

  function pointerDown(event: PointerEvent) {
    clearHover();
    if (!enabled || !getOptions().onObjectSelect || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const { x, y } = pointerLocation(event);
    press = { id: event.pointerId, x, y, moved: false };
    const { moving, selection, offsets } = getOptions();
    if (!moving || !selection || !selectionPoint) return;
    const hit = pick(x, y, selection);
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
    if (!drag && enabled && getOptions().onAssetHover && event.isPrimary && event.pointerType === "mouse"
      && !event.buttons && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (press?.id === event.pointerId) press = undefined;
      queuedHover = pointerLocation(event);
    } else if (!drag) clearHover();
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
    canvas.style.cursor = defaultCursor;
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
    clearHover();
    if (drag?.pointer === event.pointerId) finishDrag(true);
    if (press?.id === event.pointerId) press = undefined;
  }

  function keyDown(event: KeyboardEvent) {
    clearHover();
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
  canvas.addEventListener("pointerleave", clearHover);
  canvas.addEventListener("wheel", clearHover, { passive: true });
  canvas.addEventListener("keydown", keyDown);
  return {
    setColors(selectionColor: Color3, hoverColor: Color3) {
      marker.color.copyFrom(selectionColor);
      hoverMaterial.emissiveColor.copyFrom(hoverColor);
    },
    setActive(active: boolean) {
      enabled = active;
      if (!active) {
        finishDrag(true);
        clearHover();
        press = undefined;
      }
    },
    dispose() {
      finishDrag(false);
      clearHover();
      scene.doNotHandleCursors = babylonCursorHandling;
      canvas.removeEventListener("pointerdown", pointerDown, true);
      canvas.removeEventListener("pointermove", pointerMove, true);
      canvas.removeEventListener("pointerup", pointerUp, true);
      canvas.removeEventListener("pointercancel", pointerCancel, true);
      canvas.removeEventListener("lostpointercapture", pointerCancel);
      canvas.removeEventListener("pointerleave", clearHover);
      canvas.removeEventListener("wheel", clearHover);
      canvas.removeEventListener("keydown", keyDown);
      scene.onBeforeRenderObservable.remove(observer);
      marker.dispose(false, true);
      hoverRing.dispose(false, true);
    },
  };
}
