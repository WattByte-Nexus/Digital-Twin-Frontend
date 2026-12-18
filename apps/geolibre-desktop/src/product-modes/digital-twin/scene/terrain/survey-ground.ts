type GeographicBounds = readonly [west: number, south: number, east: number, north: number];

export interface SurveyGround {
  /** Inclusive positions of the first and last observed grid nodes. */
  readonly bounds: GeographicBounds;
  readonly coverageBounds: GeographicBounds;
  readonly elevationRange: readonly [number, number];
  readonly longitudeStep: number;
  readonly latitudeStep: number;
  readonly stride: number;
  readonly height: number;
  readonly padding: number;
  readonly coverage: Float32Array;
  readonly weightedElevations: Float32Array;
}

const TRANSITION_CELLS = 3;
export const MAX_PADDED_NODES = 1_048_576;

// Fill two rings of missing nodes. The third ring remains at zero influence,
// letting bilinear sampling ease continuously into the background.
const neighborhood = [-2, -1, 0, 1, 2].flatMap(y =>
  [-2, -1, 0, 1, 2].flatMap(x => {
    const distanceSquared = x * x + y * y;
    return distanceSquared > 0 && distanceSquared <= 4
      ? [{ x, y, distanceSquared, weight: 1 / distanceSquared }]
      : [];
  }),
);

/** Parse manifest.asset.extras.surveyGround and prepare two compact sampling buffers. */
export function parseSurveyGround(input: unknown): SurveyGround | undefined {
  if (!input || typeof input !== "object") return undefined;
  const { bounds, columns, rows, elevationsMeters } = input as Record<string, unknown>;
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)
    || typeof columns !== "number" || !Number.isSafeInteger(columns) || columns < 2
    || typeof rows !== "number" || !Number.isSafeInteger(rows) || rows < 2
    || !Array.isArray(elevationsMeters) || elevationsMeters.length !== columns * rows) return undefined;
  const [west, south, east, north] = bounds as number[];
  if (west < -180 || east > 180 || south < -90 || north > 90 || east <= west || north <= south) return undefined;
  const longitudeStep = (east - west) / (columns - 1);
  const latitudeStep = (north - south) / (rows - 1);
  const stride = columns + TRANSITION_CELLS * 2;
  const height = rows + TRANSITION_CELLS * 2;
  const size = stride * height;
  if (!(longitudeStep > 0 && latitudeStep > 0) || size > MAX_PADDED_NODES) return undefined;

  const coverage = new Float32Array(size);
  const weightedElevations = new Float32Array(size);
  const interpolationWeights = new Float32Array(size);
  const nearestDistances = new Uint8Array(size);
  const origin = TRANSITION_CELLS * (stride + 1);
  let low = Infinity;
  let high = -Infinity;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const elevation = elevationsMeters[row * columns + column];
      if (elevation === null) continue;
      if (typeof elevation !== "number" || !Number.isFinite(Math.fround(elevation))) return undefined;
      const index = origin + row * stride + column;
      coverage[index] = 1;
      weightedElevations[index] = elevation;
      low = Math.min(low, elevation);
      high = Math.max(high, elevation);
    }
  }
  if (low === Infinity) return undefined;

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = origin + row * stride + column;
      if (!coverage[index]) continue;
      for (const { x, y, distanceSquared, weight } of neighborhood) {
        const neighbor = index + y * stride + x;
        if (coverage[neighbor]) continue;
        const nextWeight = interpolationWeights[neighbor] + weight;
        weightedElevations[neighbor] += (weightedElevations[index] - weightedElevations[neighbor]) * (weight / nextWeight);
        interpolationWeights[neighbor] = nextWeight;
        const previousDistance = nearestDistances[neighbor];
        if (!previousDistance || distanceSquared < previousDistance) nearestDistances[neighbor] = distanceSquared;
      }
    }
  }
  for (let index = 0; index < size; index++) {
    if (!interpolationWeights[index]) continue;
    const remaining = 1 - Math.sqrt(nearestDistances[index]) / TRANSITION_CELLS;
    const influence = remaining * remaining * (3 - 2 * remaining);
    coverage[index] = influence;
    weightedElevations[index] *= influence;
  }

  return {
    bounds: [west, south, east, north],
    coverageBounds: [
      Math.max(-180, west - longitudeStep * TRANSITION_CELLS),
      Math.max(-90, south - latitudeStep * TRANSITION_CELLS),
      Math.min(180, east + longitudeStep * TRANSITION_CELLS),
      Math.min(90, north + latitudeStep * TRANSITION_CELLS),
    ],
    elevationRange: [low, high],
    longitudeStep, latitudeStep, stride, height, padding: TRANSITION_CELLS, coverage, weightedElevations,
  };
}

function bilinear(grid: Float32Array, index: number, stride: number, u: number, v: number) {
  const bottom = grid[index] * (1 - u) + grid[index + 1] * u;
  const top = grid[index + stride] * (1 - u) + grid[index + stride + 1] * u;
  return bottom * (1 - v) + top * v;
}

/**
 * Query in WGS84 longitude and latitude. The survey contributes nothing beyond
 * its supported neighborhood. Callers can keep their background there.
 */
export function surveyGroundHeight(
  grid: SurveyGround,
  longitude: number,
  latitude: number,
  background?: number,
): number | undefined {
  const [west, south, east, north] = grid.coverageBounds;
  if (!(longitude >= west && longitude <= east && latitude >= south && latitude <= north)) return undefined;
  const x = (longitude - grid.bounds[0]) / grid.longitudeStep + grid.padding;
  const y = (latitude - grid.bounds[1]) / grid.latitudeStep + grid.padding;
  if (x < 0 || x >= grid.stride - 1 || y < 0 || y >= grid.height - 1) return undefined;
  const column = Math.floor(x);
  const row = Math.floor(y);
  const index = row * grid.stride + column;
  const u = x - column;
  const v = y - row;
  const influence = bilinear(grid.coverage, index, grid.stride, u, v);
  if (!(influence > 0)) return undefined;
  const elevation = bilinear(grid.weightedElevations, index, grid.stride, u, v);
  return background !== undefined && Number.isFinite(background)
    ? elevation + background * (1 - influence)
    : elevation / influence;
}
