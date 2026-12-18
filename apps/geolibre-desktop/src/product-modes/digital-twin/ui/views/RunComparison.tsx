import {
  SelectMenu, SelectMenuTrigger, SelectMenuContent, SelectMenuItem, SelectMenuValue, surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import type { FeatureCollection } from "geojson";
import { useEffect, useRef, useState } from "react";
import { requestDigitalTwinJson } from "../../../../lib/digital-twin-api";
import type { DigitalTwinRunRecord } from "../../../../lib/digital-twin-runs";
import { loadRunTab, type RunBehaviorSample } from "../digital-twin-run-api";
import { SimulationOverlay } from "../SimulationOverlay";
import { sampleAtElapsedTime } from "../run-exposure";

// One region inventory per mounted playback. Intersection work stays off
// the render thread, and scrubbing drops superseded jobs before submission.
function createCounter(apiUrl: string, region: string, signal: AbortSignal) {
  const worker = new Worker(new URL("../exposure-worker.ts", import.meta.url), { type: "module" });
  signal.addEventListener("abort", () => worker.terminate());
  let pending: (() => void) | undefined;
  let busy = true;
  let failed = false;
  let id = 0;
  const advance = () => {
    busy = false;
    const next = pending;
    pending = undefined;
    next?.();
  };
  const fail = () => { failed = true; advance(); };
  worker.onerror = fail;
  void requestDigitalTwinJson<FeatureCollection>(apiUrl, "/api/v1/regions/" + encodeURIComponent(region) + "/assets.geojson",
    { signal, headers: { Accept: "application/geo+json, application/json" } }).then(inventory => {
    if (signal.aborted) return;
    worker.postMessage({ inventory });
    advance();
  }).catch(fail);

  return (sample: RunBehaviorSample, receive: (count: number | null) => void) => {
    const key = ++id;
    const submit = () => {
      if (signal.aborted) return;
      if (failed) { receive(null); return; }
      busy = true;
      worker.onerror = () => { if (key === id) receive(null); fail(); };
      worker.onmessage = ({ data }) => {
        if (data.id === id) receive(data.count);
        advance();
      };
      worker.postMessage({ id: key, result: sample.result });
    };
    if (busy) pending = submit;
    else submit();
  };
}

function TickExposure({ apiUrl, region, sample }: { apiUrl: string; region: string; sample: RunBehaviorSample }) {
  const counter = useRef<ReturnType<typeof createCounter> | null>(null);
  const [reading, setReading] = useState<{ sample: RunBehaviorSample; count: number | null }>();
  useEffect(() => {
    const controller = new AbortController();
    counter.current = createCounter(apiUrl, region, controller.signal);
    return () => { controller.abort(); counter.current = null; };
  }, [apiUrl, region]);
  useEffect(() => { counter.current?.(sample, count => setReading({ sample, count })); }, [apiUrl, region, sample]);
  return <span className="text-xs tabular-nums">{reading?.sample !== sample ? "Checking exposure…"
    : reading.count === null ? "Asset exposure unavailable"
    : `${reading.count.toLocaleString()} ${reading.count === 1 ? "asset intersects" : "assets intersect"} the selected footprint`}</span>;
}

export function RunComparison({ apiUrl, run, runs, sample, theme }: {
  apiUrl: string; run: DigitalTwinRunRecord; runs: DigitalTwinRunRecord[]; sample: RunBehaviorSample; theme: SurfaceTheme;
}) {
  const [id, setId] = useState("");
  const [result, setResult] = useState<{ id: string; samples: RunBehaviorSample[] | null }>();
  const choices = runs.filter(other => other.id !== run.id && other.status === "COMPLETED" && other.regionId === run.regionId
    && other.completedTicks > 0 && (other.deltaTHours ?? 0) > 0);
  const other = choices.find(row => row.id === id);
  const ticks = other?.completedTicks;
  useEffect(() => {
    if (!ticks) return;
    const controller = new AbortController();
    void loadRunTab(apiUrl, id, "behavior", { signal: controller.signal, completedTicks: ticks }).then(data => {
      if (!controller.signal.aborted && data.kind === "behavior") setResult({ id, samples: data.samples });
    }).catch(() => { if (!controller.signal.aborted) setResult({ id, samples: null }); });
    return () => controller.abort();
  }, [apiUrl, id, ticks]);
  const elapsed = sample.tick * (run.deltaTHours ?? 0);
  const comparison = other && result?.id === id && result.samples
    ? sampleAtElapsedTime(result.samples, elapsed, other.deltaTHours!) : undefined;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <TickExposure apiUrl={apiUrl} region={run.regionId} sample={sample} />
      {choices.length > 0 && elapsed > 0 && <SelectMenu value={other?.id ?? "none"} onValueChange={value => { setResult(undefined); setId(value); }}>
        <SelectMenuTrigger className="min-h-11 max-w-full" aria-label="Compare a run in this region"><SelectMenuValue /></SelectMenuTrigger>
        <SelectMenuContent className={`${surfaceThemeClassName(theme)} surface-glass-overlay min-w-[var(--radix-select-trigger-width)]`}>
          <SelectMenuItem value="none">Compare a run</SelectMenuItem>
          {choices.map(row => <SelectMenuItem key={row.id} value={row.id}>{row.scenarioName ?? "Run"} · {row.id.slice(-8)}</SelectMenuItem>)}
        </SelectMenuContent>
      </SelectMenu>}
      {other && <p className="w-full text-xs text-muted-foreground tabular-nums">
        {result?.id !== id ? "Loading comparison…" : !result.samples ? "Comparison unavailable."
          : !comparison ? "No matching elapsed time in this run."
            : `Dashed · ${elapsed.toFixed(2)} h   /   Solid · tick ${comparison.tick} at ${(comparison.tick * other.deltaTHours!).toFixed(2)} h`}
      </p>}
      {comparison && <SimulationOverlay comparison points={[]} result={comparison.result} />}
    </div>
  );
}
