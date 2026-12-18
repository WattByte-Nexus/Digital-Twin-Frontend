import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tsImport } from "tsx/esm/api";
import {
  checkDigitalTwinEngineHealth,
  selectDigitalTwinWeather,
  fetchLatestDigitalTwinWeather,
  type DigitalTwinWeatherDataset,
} from "../apps/geolibre-desktop/src/lib/digital-twin-status";

describe("Digital Twin monitoring status", () => {
  it("updates observation age without repeating timestamps in live announcements", async () => {
    const { DigitalTwinMonitoringStatus } = await tsImport(
      "../packages/ui/src/components/digital-twin-monitoring-status.tsx",
      { parentURL: import.meta.url, tsconfig: "tsconfig.base.json" },
    );
    const render = (minutesAgo: number) => renderToStaticMarkup(createElement(DigitalTwinMonitoringStatus, {
      label: "Stale weather",
      detail: "Live conditions may have changed.",
      tone: "degraded",
      observedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    }));
    for (const minutes of [12, 27]) {
      const html = render(minutes);
      assert.match(html, new RegExp(`Monitoring status: Stale weather. ${minutes} minutes ago`));
      assert.match(html, /role="status"[^>]*>Stale weather\. Live conditions may have changed\.<\/span>/);
    }
  });

  const timestamps = {
    version: "2026-09-18T02:40:00Z",
    fresh_until: "2026-09-18T03:40:00Z",
    source_kind: "observation",
  };
  it("checks the Engine liveness and readiness endpoints", async () => {
    const calls: string[] = [];
    const health = await checkDigitalTwinEngineHealth("http://127.0.0.1:8000", {
      fetchImpl: (async (input: string | URL | Request) => {
        calls.push(String(input));
        return Response.json({ status: String(input).endsWith("/live") ? "live" : "ready" });
      }) as typeof fetch,
    });

    assert.equal(health, "ready");
    assert.deepEqual(calls.sort(), [
      "http://127.0.0.1:8000/api/v1/health/live",
      "http://127.0.0.1:8000/api/v1/health/ready",
    ]);
  });

  it("reports a live Engine with failed readiness as degraded", async () => {
    const health = await checkDigitalTwinEngineHealth("http://127.0.0.1:8000", {
      fetchImpl: (async (input: string | URL | Request) =>
        String(input).endsWith("/live")
          ? Response.json({ status: "live" })
          : new Response(null, { status: 503 })) as typeof fetch,
    });

    assert.equal(health, "degraded");
  });

  it("skips future, forecast and pending pages, then stops before older history", async () => {
    const calls: string[] = [];
    const ready = { dataset_id: "weather:boulder:latest", ready: true, ...timestamps };
    const result = await fetchLatestDigitalTwinWeather("http://127.0.0.1:8000", "boulder/co", {
      nowMs: Date.parse("2026-09-18T03:00:00Z"),
      fetchImpl: async (input) => {
        calls.push(String(input));
        return Response.json(calls.length === 1 ? {
          items: [
            { ...ready, version: "2026-09-18T03:20:00Z" },
            { ...ready, source_kind: "forecast" },
            { ...ready, ready: false },
          ],
          next_cursor: "next/page",
        } : { items: [ready], next_cursor: "older" });
      },
    });
    assert.equal(result.dataset?.datasetId, ready.dataset_id);
    assert.deepEqual(result.freshness, { observedAt: ready.version, status: "current" });
    assert.deepEqual(calls, [
      "http://127.0.0.1:8000/api/v1/regions/boulder%2Fco/weather-datasets?limit=5",
      "http://127.0.0.1:8000/api/v1/regions/boulder%2Fco/weather-datasets?limit=5&cursor=next%2Fpage",
    ]);
  });

  const observation: DigitalTwinWeatherDataset = {
    datasetId: "weather:golden:observation",
    ready: true,
    observedAt: "2026-09-18T02:40:00Z",
    freshUntil: "2026-09-18T03:40:00Z",
    sourceKind: "observation",
  };

  it("expires ready weather at the Engine-configured time without losing its timestamp", () => {
    assert.deepEqual(selectDigitalTwinWeather([observation], Date.parse("2026-09-18T03:00:00Z")).freshness, {
      status: "current", observedAt: observation.observedAt,
    });
    assert.deepEqual(selectDigitalTwinWeather([observation], Date.parse("2026-09-18T03:40:01Z")).freshness, {
      status: "stale", observedAt: observation.observedAt,
    });
  });

  it("does not confuse empty, unavailable, forecast or future data with live observations", () => {
    for (const datasets of [
      [],
      [{ ...observation, ready: false }],
      [{ ...observation, sourceKind: "forecast" as const }],
      [{ ...observation, observedAt: "2026-09-18T04:00:00Z" }],
    ]) {
      assert.deepEqual(selectDigitalTwinWeather(datasets, Date.parse("2026-09-18T03:00:00Z")).freshness, {
        status: "missing", observedAt: null,
      });
    }
  });

  it("selects the newest ready analysis or observation without mutating the catalog", () => {
    const datasets = [
      { ...observation, observedAt: "2026-09-18T01:00:00Z", freshUntil: "2026-09-18T02:00:00Z" },
      { ...observation, sourceKind: "analysis" as const },
    ];
    assert.equal(selectDigitalTwinWeather(datasets, Date.parse("2026-09-18T03:00:00Z")).freshness.status, "current");
    assert.equal(datasets[0].observedAt, "2026-09-18T01:00:00Z");
  });

  it("rejects malformed or absent freshness metadata", async () => {
    for (const metadata of [{}, { ...timestamps, fresh_until: "invalid" }, { ...timestamps, fresh_until: timestamps.version }]) {
      await assert.rejects(fetchLatestDigitalTwinWeather("http://127.0.0.1:8000", "golden-co", {
        fetchImpl: (async () => Response.json({ items: [{ dataset_id: "weather:golden", ready: true, ...metadata }], next_cursor: null })) as typeof fetch,
      }), /invalid freshness metadata/);
    }
  });
});
