import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { DigitalTwinAsset, DigitalTwinPowerLineAsset, DigitalTwinPowerPoleAsset, DigitalTwinTreeAsset } from "../../../../lib/digital-twin-assets";
import { TwinLocalFrame } from "../camera";
import type { TwinCoordinate } from "../types";
import { assetSceneId, IMPORTED_POSITION, type TwinSceneObjectId, type TwinSceneOffset } from "../object-position";

export type TwinSegmentedTreeAsset = DigitalTwinTreeAsset & { segmentation: NonNullable<DigitalTwinTreeAsset["segmentation"]> };
type TwinPowerLine = DigitalTwinPowerLineAsset & { poleTops?: DigitalTwinPowerLineAsset["coordinates"] };
export type TwinNetworkAsset = DigitalTwinTreeAsset | DigitalTwinPowerPoleAsset | TwinPowerLine;
export function hasMeasuredCrown(asset: TwinNetworkAsset): asset is TwinSegmentedTreeAsset {
  return asset.kind === "tree" && asset.segmentation != null;
}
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
  // Fragment-only surveys may have no support links. Frame an actual pole
  // near the median of the measured network, independent of distant outliers.
  if (!representative && poles.size) {
    const bases = Array.from(poles.values(), pole => networkPoint(frame, pole.base));
    const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const x = median(bases.map(point => point.x)), z = median(bases.map(point => point.z));
    for (const point of bases) {
      const score = Math.hypot(point.x - x, point.z - z);
      if (!representative || score < representative.score) representative = { center: point, edge: 55, score };
    }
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

/** Draw published connections at the measured pole heads, keeping calculation coordinates intact. */
export function selectTwinNetworkAssets(assets: readonly DigitalTwinAsset[], regionId: string): TwinNetworkAsset[] {
  const byId = new Map<string, DigitalTwinAsset>();
  for (const asset of assets) {
    if (asset.regionId !== regionId) throw new Error("Asset response belongs to another region.");
    if (byId.has(asset.assetId)) throw new Error("Asset response contains duplicate identities.");
    byId.set(asset.assetId, asset);
  }
  const connectedCaptures = new Set<string>();
  const scene = assets.map<TwinNetworkAsset>(asset => {
    if (asset.kind !== "power_line" || !asset.supportIds || asset.measuredPath) return asset;
    const capture = asset.sourceRef?.match(/^(point-cloud:[^:]+:[^:]+):connection:/)?.[1];
    if (!capture) return asset;
    const [start, end] = asset.supportIds.map(id => byId.get(id));
    if (start?.kind !== "power_pole" || end?.kind !== "power_pole"
      || !start.sourceRef.startsWith(`${capture}:pole:`) || !end.sourceRef.startsWith(`${capture}:pole:`)) return asset;
    connectedCaptures.add(capture);
    return { ...asset, poleTops: [start.top, end.top] };
  });
  // Unattached traces are evidence for the computed network, not additional spans.
  return scene.filter(asset => {
    if (asset.kind !== "power_line" || asset.supportIds || !asset.measuredPath) return true;
    const capture = asset.sourceRef?.match(/^(point-cloud:[^:]+:[^:]+):wire:/)?.[1];
    return !capture || !connectedCaptures.has(capture);
  });
}

export function networkAssetGeometryKey(asset: TwinNetworkAsset): string {
  if (asset.kind === "tree") return JSON.stringify([asset.assetId, asset.regionId, asset.kind, asset.segmentation, asset.location, asset.heightM, asset.canopyRadiusM, asset.sourceRef]);
  return JSON.stringify(asset.kind === "power_pole"
    ? [asset.assetId, asset.regionId, asset.kind, asset.base, asset.top, asset.radiusM]
    : [asset.assetId, asset.regionId, asset.kind, asset.poleTops ?? asset.coordinates, asset.measuredPath, asset.supportIds,
      asset.conductorOffsetsM, staticSag(asset)]);
}

export function networkPoint(frame: TwinLocalFrame, point: DigitalTwinPowerPoleAsset["base"]): Vector3 {
  return frame.toWorld({ longitude: point.lon, latitude: point.lat, elevation: point.elevationM });
}

export function conductorPaths(frame: TwinLocalFrame, asset: TwinPowerLine): Vector3[][] {
  if (asset.poleTops) return [asset.poleTops.map(point => networkPoint(frame, point))];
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

function pathLengths(path: readonly Vector3[]) {
  const lengths = [0];
  for (let index = 1; index < path.length; index++) {
    lengths.push(lengths[index - 1] + Vector3.Distance(path[index - 1], path[index]));
  }
  return lengths;
}

/** Same midspan drop as the Engine's static feature projection, in metres. */
export function staticSag(asset: TwinPowerLine) {
  const cable = asset.conductor;
  if (!cable) return undefined;
  return cable.staticSagM ?? cable.massPerMeterKgM * 9.81 * cable.spanLengthM ** 2 / (8 * cable.horizontalTensionN);
}

/** Apply sag after positioning the supports. A fixed number of segments keeps
 * the render and picking buffers reusable when an operator moves a pole. */
export function previewConductorPaths(
  frame: TwinLocalFrame,
  asset: TwinPowerLine,
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>,
): Vector3[][] {
  const paths = placedConductorPaths(frame, asset, offsets);
  if (asset.measuredPath && !asset.supportIds) return paths;
  const sag = staticSag(asset);
  return paths.map(path => {
    if (path.length !== 2) return path;
    const [start, end] = path;
    const horizontal = Math.hypot(end.x - start.x, end.z - start.z);
    // Endpoint-only captures have no cable properties. Keep this visual
    // estimate bounded and separate from the Engine's calculation inputs.
    const drop = horizontal > 0 ? sag ?? Math.min(2, horizontal * 0.02) : 0;
    const segments = 16;
    const curve = [start];
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const point = Vector3.Lerp(start, end, t);
      point.y -= 4 * drop * t * (1 - t);
      curve.push(point);
    }
    curve.push(end);
    return curve;
  });
}

function placedConductorPaths(
  frame: TwinLocalFrame,
  asset: TwinPowerLine,
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>,
): Vector3[][] {
  const paths = conductorPaths(frame, asset);
  const span = offsets.get(assetSceneId(asset.assetId));
  const supportOffsets = asset.supportIds?.map(id => offsets.get(assetSceneId(id)));
  if (!supportOffsets?.some(Boolean)) {
    if (!span) return paths;
    for (const path of paths) {
      for (const point of path) point.addInPlaceFromFloats(span.east, span.up, span.north);
    }
    return paths;
  }

  const firstAnchor = networkPoint(frame, (asset.poleTops ?? asset.coordinates)[0]);
  const spanOffset = span ?? IMPORTED_POSITION;
  for (const path of paths) {
    const reversed = Vector3.DistanceSquared(path[0], firstAnchor) > Vector3.DistanceSquared(path[path.length - 1], firstAnchor);
    const from = supportOffsets[reversed ? 1 : 0] ?? IMPORTED_POSITION;
    const to = supportOffsets[reversed ? 0 : 1] ?? IMPORTED_POSITION;
    const lengths = pathLengths(path);
    const length = lengths[path.length - 1];
    for (let index = 0; index < path.length; index++) {
      const t = length > 0 ? lengths[index] / length : index / Math.max(1, path.length - 1);
      path[index].addInPlaceFromFloats(
        spanOffset.east + from.east + (to.east - from.east) * t,
        spanOffset.up + from.up + (to.up - from.up) * t,
        spanOffset.north + from.north + (to.north - from.north) * t,
      );
    }
  }
  return paths;
}

const wrapLongitude = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;
const finiteCoordinate = (coordinate: TwinCoordinate) =>
  Number.isFinite(coordinate.longitude) && Number.isFinite(coordinate.latitude) && Number.isFinite(coordinate.elevation);

function conductorFrame(asset: TwinPowerLine) {
  const anchor = (asset.poleTops ?? asset.coordinates)[0];
  return new TwinLocalFrame({ longitude: anchor.lon, latitude: anchor.lat, elevation: anchor.elevationM });
}

export function usesMeasuredPath(asset: TwinPowerLine) {
  if (!asset.measuredPath) return false;
  // The inspector must use the same support matching as the rendered line.
  return !asset.supportIds || conductorPaths(conductorFrame(asset), asset)[0].length > 2;
}

/** Equally spaced stations along the first displayed wire, including both ends. */
export function conductorProfile(asset: TwinPowerLine, offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>) {
  const frame = conductorFrame(asset);
  const path = previewConductorPaths(frame, asset, offsets)[0];
  if (!path || path.length < 2) return [];
  const lengths = pathLengths(path);
  const length = lengths[lengths.length - 1];
  let edge = 1;
  return Array.from({ length: 65 }, (_, i) => {
    const distance = length * i / 64;
    while (edge < path.length - 1 && lengths[edge] < distance) edge++;
    const step = lengths[edge] - lengths[edge - 1];
    const t = step > 0 ? (distance - lengths[edge - 1]) / step : 0;
    const point = frame.toCoordinate(Vector3.Lerp(path[edge - 1], path[edge], t));
    return { ...point, distance, elevation: point.elevation! };
  });
}

export function connectedSpans(asset: TwinPowerLine, lines: readonly TwinPowerLine[]) {
  return lines.filter(line => line.assetId !== asset.assetId && line.regionId === asset.regionId
    && line.supportIds?.some(id => asset.supportIds?.includes(id)));
}

/** Frame the visible preview and anchor selection halfway along one displayed path. */
export function previewConductorFrame(
  asset: TwinPowerLine,
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>,
) {
  const frame = conductorFrame(asset);
  const paths = previewConductorPaths(frame, asset, offsets);
  const path = paths.find(points => points.length > 0);
  if (!path) return undefined;

  const lengths = pathLengths(path);
  const half = lengths[path.length - 1] / 2;
  let midpoint = path[0];
  for (let index = 1; index < path.length; index++) {
    if (lengths[index] < half) continue;
    const edgeLength = lengths[index] - lengths[index - 1];
    midpoint = Vector3.Lerp(path[index - 1], path[index], edgeLength > 0 ? (half - lengths[index - 1]) / edgeLength : 0);
    break;
  }
  const center = frame.toCoordinate(midpoint);
  if (!finiteCoordinate(center)) return undefined;
  let west = center.longitude, east = center.longitude, south = center.latitude, north = center.latitude;
  for (const conductor of paths) {
    for (const point of conductor) {
      const coordinate = frame.toCoordinate(point);
      if (!finiteCoordinate(coordinate)) return undefined;
      const longitude = center.longitude + wrapLongitude(coordinate.longitude - center.longitude);
      west = Math.min(west, longitude);
      east = Math.max(east, longitude);
      south = Math.min(south, coordinate.latitude);
      north = Math.max(north, coordinate.latitude);
    }
  }
  const offset = offsets.get(assetSceneId(asset.assetId)) ?? IMPORTED_POSITION;
  const importedPoint = frame.toCoordinate(midpoint.subtract(new Vector3(offset.east, offset.up, offset.north)));
  if (!finiteCoordinate(importedPoint)) return undefined;
  const padding = 0.00006;
  const coversGlobe = east - west + padding * 2 >= 360;
  return {
    bounds: {
      west: coversGlobe ? -180 : wrapLongitude(west - padding),
      east: coversGlobe ? 180 : wrapLongitude(east + padding),
      south: Math.max(-90, south - padding),
      north: Math.min(90, north + padding),
    },
    elevation: center.elevation,
    importedPoint,
  };
}

/** Absolute native-point envelope, independent of inventory height/canopy estimates. */
export function treeEnvelope(frame: TwinLocalFrame, asset: TwinSegmentedTreeAsset) {
  const [west, south, bottom, east, north, top] = asset.segmentation.bounds;
  const minimum = frame.toWorld({ longitude: west, latitude: south, elevation: bottom });
  const maximum = frame.toWorld({ longitude: east, latitude: north, elevation: top });
  return { center: minimum.add(maximum).scale(0.5), size: maximum.subtract(minimum) };
}

/** Inventory symbols follow the original display proportions. They provide no
 * surveyed elevation or crown bounds for distance measurements. */
export function inventoryTreeModel(asset: DigitalTwinTreeAsset) {
  const height = asset.heightM ?? 8;
  const radius = asset.canopyRadiusM ?? 2.5;
  return { height, radius, centerHeight: height * 0.7, diameter: radius * 2, crownHeight: height * 0.6 };
}
