import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { TwinLocalFrame } from "../camera";
import type { TwinSceneObjectId, TwinSceneOffset } from "../object-position";
import { SELECTION_RENDERING_GROUP } from "../rendering-groups";
import { crownGeometry } from "./asset-relationships";
import { hasMeasuredCrown, networkPoint, previewConductorPaths, type TwinNetworkAsset } from "./network-geometry";

export type TwinInspectionMode = "gap" | "clearance" | "fall" | "wind";
export const INSPECTION_RADIUS = { min: 0.5, max: 15, step: 0.5, initial: 3 };

export interface InspectionWind {
  towards: number;
  mph: number;
  source: string;
}

export function windArrow(origin: Vector3, towards: number) {
  const angle = towards * Math.PI / 180;
  const along = new Vector3(Math.sin(angle), 0, Math.cos(angle));
  const cross = new Vector3(along.z, 0, -along.x).scale(0.55);
  const tip = origin.add(along.scale(4));
  const base = origin.add(along.scale(3));
  return [[origin, tip], [base.subtract(cross), tip, base.add(cross)]];
}

export interface TwinInspection {
  wind?: InspectionWind;
  selected: TwinNetworkAsset;
  related: TwinNetworkAsset;
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>;
  mode: TwinInspectionMode;
  radiusM: number;
}

export function unitBoxEdges() {
  const bottom = [
    new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, -0.5, -0.5),
    new Vector3(0.5, -0.5, 0.5), new Vector3(-0.5, -0.5, 0.5),
  ];
  const top = bottom.map(point => new Vector3(point.x, 0.5, point.z));
  return [[...bottom, bottom[0]], [...top, top[0]], ...bottom.map((point, index) => [point, top[index]])];
}

/** Sweep the modeled tree tip toward the asset. The segment bottom is not a root measurement. */
export function fallArc(apex: Vector3, ground: number | undefined, target: Vector3) {
  if (ground === undefined || !Number.isFinite(ground) || ground >= apex.y) return [];
  const pivot = new Vector3(apex.x, ground, apex.z);
  const direction = new Vector3(target.x - apex.x, 0, target.z - apex.z);
  if (direction.lengthSquared() < 1e-8) return [];
  direction.normalize();
  const height = apex.y - ground;
  const arc = Array.from({ length: 33 }, (_, index) => {
    const angle = index * Math.PI / 64;
    return pivot.add(direction.scale(height * Math.sin(angle))).addInPlaceFromFloats(0, height * Math.cos(angle), 0);
  });
  return [arc, [arc[0], pivot, arc[32]], [pivot, arc[16]]];
}

/** Engine collision bounds are a plan footprint, oriented from the imported start.
 * Draw at the chord elevation for context. Never stretch or rotate a solved footprint
 * to follow preview edits, survey pole tips, or the visual sag curve. */
export function windFootprint(frame: TwinLocalFrame, span: Extract<TwinNetworkAsset, { kind: "power_line" }>) {
  if (span.latestPhysics?.status !== "succeeded") return [];
  const { minX, maxX, minY, maxY } = span.latestPhysics.collisionEnvelopeM;
  const [start, end] = span.coordinates.map(point => networkPoint(frame, point));
  const axis = end.subtract(start);
  const length = Math.hypot(axis.x, axis.z);
  if (!length || maxX <= minX || maxY <= minY) return [];
  axis.scaleInPlace(1 / length);
  const lateral = new Vector3(-axis.z, 0, axis.x);
  return span.conductorOffsetsM.map(offset => {
    const corner = (x: number, y: number) => start.add(axis.scale(x))
      .addInPlace(lateral.scale(y + offset.lateral)).addInPlaceFromFloats(0, offset.vertical, 0);
    const first = corner(minX, minY);
    return [first, corner(maxX, minY), corner(maxX, maxY), corner(minX, maxY), first];
  });
}

export function createInspectionLayer(
  scene: Scene, frame: TwinLocalFrame, inspection: TwinInspection, target: Vector3,
  groundAt: (point: Vector3) => number | undefined,
) {
  const { selected, related, offsets, mode, radiusM } = inspection;
  const tree = selected.kind === "tree" ? selected : related;
  const asset = selected.kind === "tree" ? related : selected;
  if (!hasMeasuredCrown(tree)) return;
  const { low, high } = crownGeometry(frame, tree, offsets);
  const center = Vector3.Center(low, high);
  const size = high.subtract(low);
  const lines = unitBoxEdges().map(edge => edge.map(point => point.multiply(size).addInPlace(center)));
  const apex = new Vector3(center.x, high.y, center.z);
  const ground = mode === "fall" ? groundAt(center) : undefined;
  if (mode === "fall") lines.push(...fallArc(apex, ground, target));
  if (mode === "wind" && asset.kind === "power_line") {
    lines.push(...windFootprint(frame, asset));
    if (inspection.wind && inspection.wind.mph > 0) {
      lines.push(...windArrow(apex, inspection.wind.towards), ...windArrow(target, inspection.wind.towards));
    }
  }
  const outline = CreateLineSystem("inspection-outline", { lines, useVertexAlpha: false }, scene);
  const meshes: Mesh[] = [outline];
  let material: StandardMaterial | undefined;
  if (mode === "clearance" && asset.kind === "power_line") {
    material = new StandardMaterial("inspection-corridor", scene);
    material.disableLighting = true;
    material.alpha = 0.19;
    material.backFaceCulling = false;
    for (const points of previewConductorPaths(frame, asset, offsets)) {
      const path = points.filter((point, index) => !index || Vector3.DistanceSquared(point, points[index - 1]) > 1e-10);
      if (path.length < 2) continue;
      const tube = CreateTube("inspection-clearance", { path, radius: radiusM, tessellation: 24, cap: Mesh.CAP_ALL }, scene);
      tube.material = material;
      meshes.push(tube);
    }
  }
  for (const mesh of meshes) {
    mesh.isPickable = false;
    mesh.renderingGroupId = SELECTION_RENDERING_GROUP;
  }
  return {
    groundChanged: () => mode === "fall" && groundAt(center) !== ground,
    setEnabled(enabled: boolean) { for (const mesh of meshes) mesh.setEnabled(enabled); },
    setColor(color: Color3) {
      outline.color.copyFrom(color);
      material?.emissiveColor.copyFrom(color);
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose();
      material?.dispose();
    },
  };
}
