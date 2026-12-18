import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TwinLocalFrame } from "../camera";

/** WGS84 ECEF to ellipsoidal geographic coordinates, including the poles. */
export function ecefCoordinate(x: number, y: number, z: number) {
  const a = 6378137, e2 = 6.6943799901413165e-3;
  const p = Math.hypot(x, y);
  if (p < 1e-8) return { longitude: 0, latitude: z < 0 ? -90 : 90, elevation: Math.abs(z) - a * Math.sqrt(1 - e2) };
  let latitude = Math.atan2(z, p * (1 - e2));
  for (let i = 0; i < 8; i++) {
    const n = a / Math.sqrt(1 - e2 * Math.sin(latitude) ** 2);
    const next = Math.atan2(z + e2 * n * Math.sin(latitude), p);
    // Converge to well below a micrometer at Earth radius.
    const converged = Math.abs(next - latitude) < 1e-14;
    latitude = next;
    if (converged) break;
  }
  const n = a / Math.sqrt(1 - e2 * Math.sin(latitude) ** 2);
  const elevation = Math.abs(Math.cos(latitude)) > 0.5 ? p / Math.cos(latitude) - n : z / Math.sin(latitude) - n * (1 - e2);
  return { longitude: Math.atan2(y, x) * 180 / Math.PI, latitude: latitude * 180 / Math.PI, elevation };
}

/** Project only on content load or frame rebase. Mesh-relative offsets stay small. */
export function projectPoints(offsets: Float32Array, rtc: readonly number[], frame: TwinLocalFrame) {
  const origin = frame.toWorld(ecefCoordinate(rtc[0], rtc[1], rtc[2]));
  const positions = new Float32Array(offsets.length);
  for (let i = 0; i < offsets.length; i += 3) {
    const point = frame.toWorld(ecefCoordinate(rtc[0] + offsets[i], rtc[1] + offsets[i + 1], rtc[2] + offsets[i + 2]));
    positions[i] = point.x - origin.x;
    positions[i + 1] = point.y - origin.y;
    positions[i + 2] = point.z - origin.z;
  }
  return { positions, origin };
}

export interface PointTile {
  id: number;
  url?: string;
  box: number[];
  error: number;
  points: number;
  children: PointTile[];
  parent?: PointTile;
}

export interface PointCloudDisplaySampling {
  retainedPointCount: number;
  voxelSizeMeters: number;
}

export function pointCloudDisplaySampling(value: unknown): PointCloudDisplaySampling | undefined {
  const statistics = (value as { asset?: { extras?: { displaySampling?: Partial<PointCloudDisplaySampling> } } } | null)
    ?.asset?.extras?.displaySampling;
  const retainedPointCount = statistics?.retainedPointCount;
  const voxelSizeMeters = statistics?.voxelSizeMeters;
  if (typeof retainedPointCount !== "number" || !Number.isSafeInteger(retainedPointCount) || retainedPointCount <= 0
    || typeof voxelSizeMeters !== "number" || !Number.isFinite(voxelSizeMeters) || voxelSizeMeters <= 0) return undefined;
  return { retainedPointCount, voxelSizeMeters };
}

/** Engine publication profile: explicit REPLACE hierarchy in ECEF, no tile transforms. */
export function parsePointHierarchy(value: unknown, baseUrl: string): PointTile {
  let count = 0;
  function parse(value: unknown, parent?: PointTile, depth = 0): PointTile {
    if (!value || typeof value !== "object" || ++count > 50000 || depth > 32) throw new Error("Invalid point-cloud hierarchy.");
    const v = value as Record<string, unknown>;
    const b = (v.boundingVolume as { box?: unknown } | undefined)?.box;
    if (!Array.isArray(b) || b.length !== 12 || !b.every(Number.isFinite) || v.transform !== undefined
      || (v.refine !== undefined && v.refine !== "REPLACE") || typeof v.geometricError !== "number" || !Number.isFinite(v.geometricError) || v.geometricError < 0) throw new Error("Unsupported point-cloud spatial profile.");
    const content = v.content as { uri?: unknown; url?: unknown } | undefined;
    const uri = content?.uri ?? content?.url;
    const points = (v.extras as { pointCount?: unknown } | undefined)?.pointCount;
    if (content && (typeof uri !== "string" || !Number.isSafeInteger(points) || (points as number) < 0)) throw new Error("Point tiles require a point count and URI.");
    const tile: PointTile = { id: count, box: b, error: v.geometricError, points: (points as number | undefined) ?? 0, children: [], parent };
    if (typeof uri === "string") {
      const url = new URL(uri, baseUrl);
      if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid point tile URL.");
      tile.url = url.href;
    }
    if (v.children !== undefined && !Array.isArray(v.children)) throw new Error("Invalid tile children.");
    tile.children = ((v.children ?? []) as unknown[]).map(child => parse(child, tile, depth + 1));
    return tile;
  }
  const root = (value as { root?: unknown } | null)?.root;
  return parse(root);
}

/** A conservative local sphere from the ECEF box's eight projected corners. */
export function tileSphere(tile: PointTile, frame: TwinLocalFrame) {
  const b = tile.box;
  const center = frame.toWorld(ecefCoordinate(b[0], b[1], b[2]));
  let radius = 0;
  for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) {
    const corner = frame.toWorld(ecefCoordinate(b[0] + i*b[3] + j*b[6] + k*b[9], b[1] + i*b[4] + j*b[7] + k*b[10], b[2] + i*b[5] + j*b[8] + k*b[11]));
    radius = Math.max(radius, Vector3.Distance(center, corner));
  }
  return { center, radius: radius + 0.01 };
}
