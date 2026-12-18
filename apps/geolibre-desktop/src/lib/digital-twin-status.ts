import {
  requestDigitalTwinJson,
  normalizeDigitalTwinApiUrl,
  resolveDigitalTwinApiUrl,
} from "./digital-twin-api";
import { fetchDigitalTwinWeatherPage } from "./digital-twin-scenarios";

type FetchLike = typeof fetch;

export type DigitalTwinEngineHealth = "ready" | "degraded" | "offline";

export interface DigitalTwinWeatherDataset {
  datasetId: string;
  bounds?: { west: number; south: number; east: number; north: number };
  ready: boolean;
  observedAt: string;
  freshUntil: string;
  sourceKind: "observation" | "analysis" | "forecast";
}

export interface DigitalTwinWeatherFreshness {
  status: "current" | "stale" | "missing";
  observedAt: string | null;
}

/**
 * Assess the newest available observation/analysis against the Engine's expiry.
 * @param datasets Exact weather descriptors; forecasts never establish live freshness.
 * @param nowMs Current UTC time in milliseconds, injectable for deterministic checks.
 * @returns Missing for no usable observations, otherwise current or stale with its time.
 */
export function selectDigitalTwinWeather(
  datasets: readonly DigitalTwinWeatherDataset[],
  nowMs = Date.now(),
): { dataset: DigitalTwinWeatherDataset | null; freshness: DigitalTwinWeatherFreshness } {
  const dataset = datasets
    .filter((entry) => entry.ready && entry.sourceKind !== "forecast" &&
      Date.parse(entry.observedAt) <= nowMs)
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
  if (!dataset) return { dataset: null, freshness: { status: "missing", observedAt: null } };
  return {
    dataset,
    freshness: {
      status: nowMs <= Date.parse(dataset.freshUntil) ? "current" : "stale",
      observedAt: dataset.observedAt,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fetchFor(options: { fetchImpl?: FetchLike }): FetchLike {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch?.bind(globalThis);
  if (!fetchImpl) {
    throw new Error("This environment cannot connect to the Digital Twin API.");
  }
  return fetchImpl;
}

async function hasExpectedStatus(
  fetchImpl: FetchLike,
  url: string,
  expectedStatus: "live" | "ready",
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const body = await requestDigitalTwinJson<unknown>(url, url, { fetchImpl, signal, cache: "no-cache" });
    return isRecord(body) && body.status === expectedStatus;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    return false;
  }
}

/**
 * Check both Engine health contracts. A live process that has not completed
 * startup is reported as degraded, while an unreachable process is offline.
 */
export async function checkDigitalTwinEngineHealth(
  value: string,
  options: { fetchImpl?: FetchLike; signal?: AbortSignal } = {},
): Promise<DigitalTwinEngineHealth> {
  const apiUrl = normalizeDigitalTwinApiUrl(value);
  const fetchImpl = fetchFor(options);
  const [live, ready] = await Promise.all([
    hasExpectedStatus(
      fetchImpl,
      resolveDigitalTwinApiUrl(apiUrl, "/api/v1/health/live"),
      "live",
      options.signal,
    ),
    hasExpectedStatus(
      fetchImpl,
      resolveDigitalTwinApiUrl(apiUrl, "/api/v1/health/ready"),
      "ready",
      options.signal,
    ),
  ]);
  if (!live) return "offline";
  return ready ? "ready" : "degraded";
}

/** Stop at the first usable page of the Engine's newest-first catalog. */
export async function fetchLatestDigitalTwinWeather(
  value: string,
  regionId: string,
  options: { fetchImpl?: FetchLike; signal?: AbortSignal; nowMs?: number } = {},
) {
  const apiUrl = normalizeDigitalTwinApiUrl(value);
  const normalizedRegionId = regionId.trim();
  if (!normalizedRegionId) throw new Error("A region ID is required.");
  const { nowMs = Date.now(), ...request } = options;
  const cursors = new Set<string>();
  let cursor: string | null = null;
  while (true) {
    const page = await fetchDigitalTwinWeatherPage(apiUrl, normalizedRegionId, cursor, request, 5);
    const datasets = page.items.map((item, index) => {
      if (!isRecord(item) || typeof item.dataset_id !== "string" || !item.dataset_id.trim()) {
        throw new Error(`Weather dataset ${index + 1} is invalid.`);
      }
      if (typeof item.ready !== "boolean") {
        throw new Error(`Weather dataset ${index + 1} is missing its ready state.`);
      }
      if (
        typeof item.version !== "string" || !Number.isFinite(Date.parse(item.version)) ||
        typeof item.fresh_until !== "string" || !Number.isFinite(Date.parse(item.fresh_until)) ||
        Date.parse(item.fresh_until) <= Date.parse(item.version) ||
        !["observation", "analysis", "forecast"].includes(String(item.source_kind))
      ) {
        throw new Error(`Weather dataset ${index + 1} has invalid freshness metadata.`);
      }
      return {
        datasetId: item.dataset_id,
        ready: item.ready,
        bounds: item.bounds,
        observedAt: item.version,
        freshUntil: item.fresh_until,
        sourceKind: item.source_kind,
      };
    });
    const result = selectDigitalTwinWeather(datasets, nowMs);
    if (result.dataset || !page.next_cursor) return result;
    cursor = page.next_cursor;
    if (cursors.has(cursor)) throw new Error("Repeated weather page cursor.");
    cursors.add(cursor);
  }
}
