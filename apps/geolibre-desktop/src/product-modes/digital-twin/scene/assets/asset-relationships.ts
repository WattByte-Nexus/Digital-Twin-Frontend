import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TwinLocalFrame } from "../camera";
import { assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, type TwinSceneObjectId, type TwinSceneOffset } from "../object-position";
import type { TwinCoordinate } from "../types";
import {
  hasMeasuredCrown,
  networkPoint,
  previewConductorPaths,
  treeEnvelope,
  type TwinNetworkAsset,
  type TwinSegmentedTreeAsset,
} from "./network-geometry";

type Infrastructure = Exclude<TwinNetworkAsset, { kind: "tree" }>;
type Offsets = ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>;
type Crown = { low: Vector3; high: Vector3 };
type InfrastructureGeometry =
  | { kind: "power_pole"; base: Vector3; top: Vector3; radius: number }
  | { kind: "power_line"; paths: Vector3[][] };
type ClosestPair = { crown: Vector3; infrastructure: Vector3; distanceSquared: number };
type Candidate<A extends TwinNetworkAsset> = { asset: A; pair: ClosestPair };

export interface TwinAssetDistance {
  distanceM: number;
  from: TwinCoordinate;
  to: TwinCoordinate;
}

export interface TwinAssetRelationship {
  asset: TwinNetworkAsset;
  estimate: "crown-bounds";
  imported: TwinAssetDistance;
  current: TwinAssetDistance;
}

export interface TwinAssetRelationships {
  topology: { kind: "support" | "attached-span"; asset: Infrastructure }[];
  nearest: TwinAssetRelationship[];
}

const AXES = ["x", "y", "z"] as const;
const MAX_NEARBY_TREES = 3;

function previewVector(offsets: Offsets, assetId: string) {
  const { east, north, up } = offsets.get(assetSceneId(assetId)) ?? IMPORTED_POSITION;
  return new Vector3(east, up, north);
}

export function crownGeometry(frame: TwinLocalFrame, asset: TwinSegmentedTreeAsset, offsets: Offsets): Crown {
  const { center, size } = treeEnvelope(frame, asset);
  center.addInPlace(previewVector(offsets, asset.assetId));
  const half = new Vector3(Math.abs(size.x) / 2, Math.abs(size.y) / 2, Math.abs(size.z) / 2);
  return { low: center.subtract(half), high: center.add(half) };
}

export function infrastructureGeometry(frame: TwinLocalFrame, asset: Infrastructure, offsets: Offsets): InfrastructureGeometry {
  if (asset.kind === "power_line") return { kind: asset.kind, paths: previewConductorPaths(frame, asset, offsets) };
  const offset = previewVector(offsets, asset.assetId);
  return {
    kind: asset.kind,
    base: networkPoint(frame, asset.base).addInPlace(offset),
    top: networkPoint(frame, asset.top).addInPlace(offset),
    radius: asset.radiusM,
  };
}

function closestOnSegment(box: Crown, start: Vector3, end: Vector3): ClosestPair {
  const direction = end.subtract(start);
  const intervals = [0, 1];
  for (const axis of AXES) {
    if (direction[axis] === 0) continue;
    for (const face of [box.low[axis], box.high[axis]]) {
      const time = (face - start[axis]) / direction[axis];
      if (time > 0 && time < 1) intervals.push(time);
    }
  }
  intervals.sort((a, b) => a - b);

  // Between face crossings, point-to-box squared distance is a quadratic in t.
  let distanceSquared = Infinity;
  let closestTime = 0;
  for (let index = 1; index < intervals.length; index++) {
    const low = intervals[index - 1];
    const high = intervals[index];
    const midpoint = (low + high) / 2;
    let numerator = 0;
    let denominator = 0;
    for (const axis of AXES) {
      const position = start[axis] + direction[axis] * midpoint;
      const face = Math.max(box.low[axis], Math.min(box.high[axis], position));
      if (face === position) continue;
      numerator += direction[axis] * (face - start[axis]);
      denominator += direction[axis] ** 2;
    }
    const time = denominator ? Math.max(low, Math.min(high, numerator / denominator)) : midpoint;
    let squared = 0;
    for (const axis of AXES) {
      const value = start[axis] + direction[axis] * time;
      const gap = Math.max(box.low[axis] - value, value - box.high[axis], 0);
      squared += gap ** 2;
    }
    if (squared < distanceSquared) {
      distanceSquared = squared;
      closestTime = time;
      if (squared === 0) break;
    }
  }
  const infrastructure = start.add(direction.scaleInPlace(closestTime));
  return { crown: Vector3.Clamp(infrastructure, box.low, box.high), infrastructure, distanceSquared };
}

function closestOnShaft(box: Crown, base: Vector3, top: Vector3, radius: number): ClosestPair {
  const axis = top.subtract(base);
  const height = axis.length();
  const initial = closestOnSegment(box, base, top);
  if (!height || initial.distanceSquared === 0) return initial;
  axis.scaleInPlace(1 / height);

  let crown = initial.crown;
  let infrastructure = initial.infrastructure;
  // Project between the box and the finite cylinder. Clamp the axial height
  // separately from the radial component so the shaft keeps its flat caps.
  for (let step = 0; step < 12; step++) {
    const relative = crown.subtract(base);
    const along = Vector3.Dot(relative, axis);
    const radial = relative.subtractInPlace(axis.scale(along));
    const length = radial.length();
    if (length > radius) radial.scaleInPlace(radius / length);
    infrastructure = base.add(axis.scale(Math.max(0, Math.min(height, along)))).addInPlace(radial);
    const next = Vector3.Clamp(infrastructure, box.low, box.high);
    const delta = Vector3.DistanceSquared(crown, next);
    crown = next;
    if (delta < 1e-12) break;
  }
  return { crown, infrastructure, distanceSquared: Vector3.DistanceSquared(crown, infrastructure) };
}

export function closestPair(box: Crown, geometry: InfrastructureGeometry): ClosestPair | undefined {
  if (geometry.kind === "power_pole") return closestOnShaft(box, geometry.base, geometry.top, geometry.radius);
  let best: ClosestPair | undefined;
  for (const path of geometry.paths) {
    for (let index = 1; index < path.length; index++) {
      const pair = closestOnSegment(box, path[index - 1], path[index]);
      if (!best || pair.distanceSquared < best.distanceSquared) best = pair;
      if (best.distanceSquared === 0) return best;
    }
  }
  return best;
}

export function infrastructureBounds(geometry: InfrastructureGeometry): Crown | undefined {
  const points = geometry.kind === "power_pole" ? [geometry.base, geometry.top] : geometry.paths.flat();
  if (!points.length) return undefined;
  const low = points[0].clone();
  const high = points[0].clone();
  for (const point of points) {
    low.minimizeInPlace(point);
    high.maximizeInPlace(point);
  }
  if (geometry.kind === "power_pole") {
    const radius = geometry.radius;
    low.addInPlaceFromFloats(-radius, -radius, -radius);
    high.addInPlaceFromFloats(radius, radius, radius);
  }
  return { low, high };
}

export function boxGapSquared(a: Crown, b: Crown) {
  let squared = 0;
  for (const axis of AXES) {
    const gap = Math.max(a.low[axis] - b.high[axis], b.low[axis] - a.high[axis], 0);
    squared += gap ** 2;
  }
  return squared;
}

function measure(frame: TwinLocalFrame, pair: ClosestPair, fromCrown: boolean): TwinAssetDistance {
  return {
    distanceM: Math.sqrt(pair.distanceSquared),
    from: frame.toCoordinate(fromCrown ? pair.crown : pair.infrastructure),
    to: frame.toCoordinate(fromCrown ? pair.infrastructure : pair.crown),
  };
}

function relationshipFrame(selected: TwinNetworkAsset) {
  const point = selected.kind === "tree" ? selected.location
    : selected.kind === "power_pole" ? selected.base : selected.coordinates[0];
  return new TwinLocalFrame({ longitude: point.lon, latitude: point.lat });
}

function topologyLinks(assets: readonly TwinNetworkAsset[], selected: Infrastructure): TwinAssetRelationships["topology"] {
  if (selected.kind === "power_pole") {
    return assets.flatMap(asset => asset.kind === "power_line" && asset.supportIds?.includes(selected.assetId)
      ? [{ kind: "attached-span", asset }] : []);
  }
  const supports = assets.filter(asset => asset.kind === "power_pole");
  return (selected.supportIds ?? []).flatMap(assetId => {
    const asset = supports.find(pole => pole.assetId === assetId);
    return asset ? [{ kind: "support", asset }] : [];
  });
}

function orderCandidates(a: Candidate<TwinNetworkAsset>, b: Candidate<TwinNetworkAsset>) {
  return a.pair.distanceSquared - b.pair.distanceSquared
    || a.asset.assetId.localeCompare(b.asset.assetId);
}

function includePinned<A extends TwinNetworkAsset>(ranked: Candidate<A>[], pinned: Candidate<A> | undefined) {
  if (pinned && !ranked.some(hit => hit.asset.assetId === pinned.asset.assetId)) ranked.push(pinned);
  return ranked;
}

/** Resolve displayed topology and rank crown bounds estimates at the current preview placement. */
export function deriveTwinAssetRelationships(
  assets: readonly TwinNetworkAsset[],
  selected: TwinNetworkAsset,
  offsets: Offsets,
  measuredAssetId?: string,
  frame = relationshipFrame(selected),
): TwinAssetRelationships {
  const nearest: TwinAssetRelationship[] = [];
  if (selected.kind === "tree") {
    if (!hasMeasuredCrown(selected)) return { topology: [], nearest };
    const currentBox = crownGeometry(frame, selected, offsets);
    const importedBox = crownGeometry(frame, selected, EMPTY_SCENE_OFFSETS);
    const byKind = new Map<Infrastructure["kind"], Candidate<Infrastructure>>();
    let pinned: Candidate<Infrastructure> | undefined;
    for (const asset of assets) {
      if (asset.kind === "tree") continue;
      const pair = closestPair(currentBox, infrastructureGeometry(frame, asset, offsets));
      if (!pair) continue;
      const hit = { asset, pair };
      const current = byKind.get(asset.kind);
      if (!current || orderCandidates(hit, current) < 0) byKind.set(asset.kind, hit);
      if (asset.assetId === measuredAssetId) pinned = hit;
    }
    const ranked = (["power_pole", "power_line"] as const).flatMap(kind => {
      const hit = byKind.get(kind);
      return hit ? [hit] : [];
    });
    for (const hit of includePinned(ranked, pinned)) {
      const imported = closestPair(importedBox, infrastructureGeometry(frame, hit.asset, EMPTY_SCENE_OFFSETS));
      if (imported) nearest.push({
        asset: hit.asset, estimate: "crown-bounds",
        imported: measure(frame, imported, true), current: measure(frame, hit.pair, true),
      });
    }
    return { topology: [], nearest };
  }

  const currentGeometry = infrastructureGeometry(frame, selected, offsets);
  const topology = topologyLinks(assets, selected);
  const bounds = infrastructureBounds(currentGeometry);
  if (!bounds) return { topology, nearest };
  const importedGeometry = infrastructureGeometry(frame, selected, EMPTY_SCENE_OFFSETS);
  const candidates = assets.flatMap(asset => {
    if (!hasMeasuredCrown(asset)) return [];
    const box = crownGeometry(frame, asset, offsets);
    return [{ asset, box, lowerBound: boxGapSquared(box, bounds) }];
  }).sort((a, b) => a.lowerBound - b.lowerBound);
  const ranked: Candidate<TwinSegmentedTreeAsset>[] = [];
  let pinned: Candidate<TwinSegmentedTreeAsset> | undefined;
  for (const { asset, box, lowerBound } of candidates) {
    const selectedTarget = asset.assetId === measuredAssetId;
    const cutoff = ranked[MAX_NEARBY_TREES - 1]?.pair.distanceSquared ?? Infinity;
    // The entire shaft or span fits its box, so this gap cannot exceed the real estimate.
    if (!selectedTarget && lowerBound > cutoff) continue;
    const pair = closestPair(box, currentGeometry);
    if (!pair) continue;
    const hit = { asset, pair };
    if (selectedTarget) pinned = hit;
    ranked.push(hit);
    ranked.sort(orderCandidates);
    if (ranked.length > MAX_NEARBY_TREES) ranked.pop();
  }
  for (const hit of includePinned(ranked, pinned)) {
    const imported = closestPair(crownGeometry(frame, hit.asset, EMPTY_SCENE_OFFSETS),
      importedGeometry);
    if (imported) nearest.push({
      asset: hit.asset, estimate: "crown-bounds",
      imported: measure(frame, imported, false), current: measure(frame, hit.pair, false),
    });
  }
  return { topology, nearest };
}
