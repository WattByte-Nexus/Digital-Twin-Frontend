import type { TwinNetworkAsset } from "../assets/network-geometry";
import { MAX_PADDED_NODES, surveyGroundHeight, type SurveyGround } from "./survey-ground";

const METERS_PER_DEGREE = Math.PI * 6_378_137 / 180;
const REACH = 100; // Include the midpoint of a 100 m span before fading into the regional DEM.

interface Control { lon: number; lat: number; elevation: number; pole: boolean }

function groundControls(assets: readonly TwinNetworkAsset[]) {
  const controls: Control[] = [];
  for (const asset of assets) {
    if (!asset.sourceRef?.startsWith("point-cloud:")) continue;
    if (asset.kind === "power_pole") {
      controls.push({ lon: asset.base.lon, lat: asset.base.lat, elevation: asset.base.elevationM, pole: true });
    } else if (asset.kind === "tree" && asset.segmentation) {
      const [w, s, bottom, e, n] = asset.segmentation.bounds;
      controls.push({ lon: (w + e) / 2, lat: (s + n) / 2, elevation: bottom, pole: false });
    }
  }
  return controls;
}

/** Catalog polling replaces every record, including for physics-only changes.
 * Keep the same terrain object so imagery, buildings and labels stay resident. */
export function createDisplayGroundEstimator() {
  let previous: Control[] = [];
  let grid: SurveyGround | undefined;
  return (assets: readonly TwinNetworkAsset[]) => {
    const controls = groundControls(assets);
    if (previous.length !== controls.length || controls.some((point, i) => {
      const old = previous[i];
      return point.lon !== old.lon || point.lat !== old.lat || point.elevation !== old.elevation || point.pole !== old.pole;
    })) {
      grid = controls.length ? estimateDisplayGround(controls) : undefined;
      previous = controls;
    }
    return grid;
  };
}

/** Visual drape only. The lowest crown return bounds the ground from above,
 * while surveyed pole bases constrain it directly. Never use this for clearance. */
function estimateDisplayGround(controls: readonly Control[]): SurveyGround | undefined {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  let low = Infinity, high = -Infinity;
  for (const { lon, lat, elevation } of controls) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
    low = Math.min(low, elevation);
    high = Math.max(high, elevation);
  }

  // Target a 2 m lattice. Reserve four nodes for rounding the extent and
  // padding. Skip non-local datasets where the blend would span <4 cells.
  const longitudeScale = METERS_PER_DEGREE * Math.cos((south + north) * Math.PI / 360);
  const widthM = (east - west) * longitudeScale;
  const heightM = (north - south) * METERS_PER_DEGREE;
  const cell = Math.max(2, (Math.max(widthM, heightM) + 2 * REACH) / (Math.sqrt(MAX_PADDED_NODES) - 4));
  if (cell > REACH / 8 || longitudeScale < 1) return;
  const longitudeStep = cell / longitudeScale, latitudeStep = cell / METERS_PER_DEGREE;
  const padding = Math.ceil(REACH / cell);
  const stride = Math.ceil(widthM / cell) + 1 + padding * 2;
  const height = Math.ceil(heightM / cell) + 1 + padding * 2;
  const size = stride * height;
  const coverage = new Float32Array(size);
  const weightedElevations = new Float32Array(size);
  const weights = new Float32Array(size);
  const ceiling = new Float32Array(size).fill(Infinity);
  for (const { lon, lat, elevation, pole } of controls) {
    const x = (lon - west) / longitudeStep + padding;
    const y = (lat - south) / latitudeStep + padding;
    const radius = REACH / cell;
    for (let row = Math.ceil(y - radius); row <= y + radius; row++) {
      for (let col = Math.ceil(x - radius); col <= x + radius; col++) {
        const d2 = (row - y) ** 2 + (col - x) ** 2;
        if (d2 >= radius ** 2) continue;
        const index = row * stride + col;
        const distance = Math.sqrt(d2);
        const taper = Math.min(1, 2 * (1 - distance / radius));
        const influence = taper * taper * (3 - 2 * taper);
        coverage[index] = Math.max(coverage[index], influence);
        // Inverse-distance weighting. Diffuse crown returns over four cells
        // versus one for a base, so high branches cannot create local peaks.
        const weight = influence / (d2 + (pole ? 1 : 4 ** 2));
        weights[index] += weight;
        weightedElevations[index] += weight * elevation;
        if (!pole) {
          // Cap all four enclosing nodes. Relax uphill at a 1:3 grade away
          // from a low return so it constrains more than a single pixel.
          const rise = Math.max(0, distance - Math.SQRT2) * cell / (3 * influence);
          ceiling[index] = Math.min(ceiling[index], elevation + rise);
        }
      }
    }
  }
  for (let i = 0; i < size; i++) {
    if (!coverage[i]) continue;
    const estimate = Math.min(ceiling[i], weightedElevations[i] / weights[i]);
    weightedElevations[i] = coverage[i] * estimate;
  }
  const grid: SurveyGround = {
    bounds: [west, south, east, north],
    coverageBounds: [west - padding * longitudeStep, south - padding * latitudeStep,
      east + padding * longitudeStep, north + padding * latitudeStep],
    longitudeStep, latitudeStep, padding, stride, height, elevationRange: [low, high], coverage, weightedElevations,
  };
  // Constrain the four nodes used by the bilinear sample. A pole fixes
  // the local height, while a low crown can only push the surface down.
  // Repeat where neighboring observations share a cell.
  for (let pass = 0; pass < 40; pass++) {
    let adjusted = false;
    for (const { lon, lat, elevation, pole } of controls) {
      const delta = elevation - surveyGroundHeight(grid, lon, lat)!;
      if (Math.abs(delta) < 0.001 || (!pole && delta > 0)) continue;
      adjusted = true;
      const x = (lon - west) / longitudeStep + padding;
      const y = (lat - south) / latitudeStep + padding;
      const u = x - Math.floor(x), v = y - Math.floor(y);
      const start = Math.floor(y) * stride + Math.floor(x);
      // Distribute the adjustment in proportion to the sampling weights.
      // Their squared sum normalizes the change at the control to delta.
      const factor = delta / ((u ** 2 + (1 - u) ** 2) * (v ** 2 + (1 - v) ** 2));
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          const index = start + row * stride + col;
          weightedElevations[index] += factor * (col ? u : 1 - u) * (row ? v : 1 - v);
          low = Math.min(low, weightedElevations[index]);
          high = Math.max(high, weightedElevations[index]);
        }
      }
    }
    if (!adjusted) break;
  }
  return { ...grid, elevationRange: [low, high] };
}
