import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { DigitalTwinAsset, DigitalTwinPowerLineAsset, DigitalTwinPowerPoleAsset, DigitalTwinTreeAsset } from "../../../../lib/digital-twin-assets";
import { TwinLocalFrame } from "../camera";
import type { TwinCoordinate } from "../types";

export type TwinSegmentedTreeAsset = DigitalTwinTreeAsset & { segmentation: NonNullable<DigitalTwinTreeAsset["segmentation"]> };
export type TwinNetworkAsset = DigitalTwinPowerPoleAsset | DigitalTwinPowerLineAsset | TwinSegmentedTreeAsset;
export const EMPTY_NETWORK_ASSETS: readonly TwinNetworkAsset[] = [];

export function surveyAssociatedAssets(assets: readonly TwinNetworkAsset[], datasetId: string) {
  const sourcePrefix = `point-cloud:${datasetId}:`;
  return assets.filter(asset => asset.sourceRef?.startsWith(sourcePrefix));
}

/** Frame a span with nearby connections, favoring central junctions in the import. */
export function surveyNeighborhood(assets: readonly TwinNetworkAsset[], datasetId: string, surveyCenter: TwinCoordinate) {
  const associated = surveyAssociatedAssets(assets, datasetId);
  const poles = new Map(associated.filter(asset => asset.kind === "power_pole").map(pole => [pole.assetId, pole]));
  const spans = associated.flatMap(asset => {
    if (asset.kind !== "power_line" || !asset.supportIds) return [];
    const start = poles.get(asset.supportIds[0]);
    const end = poles.get(asset.supportIds[1]);
    return start && end ? [{ start, end }] : [];
  });
  const degree = new Map<string, number>();
  for (const { start, end } of spans) {
    for (const id of [start.assetId, end.assetId]) degree.set(id, (degree.get(id) ?? 0) + 1);
  }
  const frame = new TwinLocalFrame(surveyCenter);
  let representative: { center: Vector3; edge: number; score: number } | undefined;
  for (const { start, end } of spans) {
    const startPoint = networkPoint(frame, start.base);
    const endPoint = networkPoint(frame, end.base);
    const center = startPoint.add(endPoint).scale(0.5);
    const connections = (degree.get(start.assetId) ?? 1) + (degree.get(end.assetId) ?? 1);
    const score = Math.hypot(center.x, center.z) / connections ** 2;
    if (representative && representative.score <= score) continue;
    const edge = Math.max(36, Math.min(90, Vector3.Distance(startPoint, endPoint) * 0.7));
    representative = { center, edge, score };
  }
  if (!representative) return undefined;
  const { center, edge } = representative;
  const bottom = frame.toCoordinate(center.add(new Vector3(-edge, 0, -edge)));
  const top = frame.toCoordinate(center.add(new Vector3(edge, 0, edge)));
  return {
    bounds: { west: bottom.longitude, south: bottom.latitude, east: top.longitude, north: top.latitude },
    elevation: frame.toCoordinate(center).elevation,
  };
}

/** Keep the canonical identities and measured geometry; never invent supports. */
export function selectTwinNetworkAssets(assets: readonly DigitalTwinAsset[], regionId: string): TwinNetworkAsset[] {
  const ids = new Set<string>();
  for (const asset of assets) {
    if (asset.regionId !== regionId) throw new Error("Asset response belongs to another region.");
    if (ids.has(asset.assetId)) throw new Error("Asset response contains duplicate identities.");
    ids.add(asset.assetId);
  }
  return assets.filter((asset): asset is TwinNetworkAsset => asset.kind !== "tree" || asset.segmentation != null);
}

export function networkAssetGeometryKey(asset: TwinNetworkAsset): string {
  if (asset.kind === "tree") return JSON.stringify([asset.assetId, asset.regionId, asset.kind, asset.segmentation, asset.sourceRef]);
  return JSON.stringify(asset.kind === "power_pole"
    ? [asset.assetId, asset.regionId, asset.kind, asset.base, asset.top, asset.radiusM]
    : [asset.assetId, asset.regionId, asset.kind, asset.coordinates, asset.measuredPath, asset.supportIds, asset.conductorOffsetsM]);
}

export function networkPoint(frame: TwinLocalFrame, point: DigitalTwinPowerPoleAsset["base"]): Vector3 {
  return frame.toWorld({ longitude: point.lon, latitude: point.lat, elevation: point.elevationM });
}

export function conductorPaths(frame: TwinLocalFrame, asset: DigitalTwinPowerLineAsset): Vector3[][] {
  // An attached span uses the canonical supports and keeps every interior path point when anchored there.
  // A fragment without supports retains all of its imported points.
  if (asset.supportIds || asset.measuredPath) {
    const anchors = asset.coordinates.map(point => networkPoint(frame, point));
    const path = asset.measuredPath?.map(point => networkPoint(frame, point));
    if (!asset.supportIds && path) return [path];
    if (!path || path.length < 2) return [anchors];
    const first = path[0];
    const last = path[path.length - 1];
    const matches = (point: Vector3, anchor: Vector3) => Vector3.DistanceSquared(point, anchor) < 1e-6;
    if (matches(first, anchors[0]) && matches(last, anchors[1])) {
      return [[anchors[0], ...path.slice(1, -1), anchors[1]]];
    }
    if (matches(first, anchors[1]) && matches(last, anchors[0])) {
      return [[anchors[1], ...path.slice(1, -1), anchors[0]]];
    }
    return [anchors];
  }
  const points = asset.coordinates.map(point => networkPoint(frame, point));
  const direction = points[1].subtract(points[0]);
  const lateralAxis = new Vector3(-direction.z, 0, direction.x).normalize();
  return asset.conductorOffsetsM.map(offset => points.map(point =>
    point.add(lateralAxis.scale(offset.lateral)).add(new Vector3(0, offset.vertical, 0)),
  ));
}

/** Absolute native-point envelope, independent of inventory height/canopy estimates. */
export function treeEnvelope(frame: TwinLocalFrame, asset: TwinSegmentedTreeAsset) {
  const [west, south, bottom, east, north, top] = asset.segmentation.bounds;
  const minimum = frame.toWorld({ longitude: west, latitude: south, elevation: bottom });
  const maximum = frame.toWorld({ longitude: east, latitude: north, elevation: top });
  return { center: minimum.add(maximum).scale(0.5), size: maximum.subtract(minimum) };
}
