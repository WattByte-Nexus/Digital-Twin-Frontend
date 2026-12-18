import {
  Badge, Button, Card, CardContent, CardFooter, DEFAULT_WEATHER_SETTINGS,
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
  FloatingMapPanel, FloatingMapPanelDragHandle, Input, Label, ScrollArea,
  SelectMenu, SelectMenuContent, SelectMenuItem, SelectMenuTrigger, SelectMenuValue,
  Tabs, TabsList, TabsTrigger, surfaceThemeClassName,
  type DigitalTwinRegion, type SurfaceTheme,
} from "@geolibre/ui";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Crosshair, Flame, Save, Trash2, Undo2, Redo2, RotateCcw, X } from "lucide-react";
import { SimulationOverlay } from "../SimulationOverlay";
import type { TwinSceneController } from "../../scene/types";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { fetchDigitalTwinRegionReadiness } from "../../../../lib/digital-twin-regions";
import { requestDigitalTwinJson } from "../../../../lib/digital-twin-api";
import type { DigitalTwinRegionBounds } from "../../../../lib/digital-twin-runs";
import {
  fetchDigitalTwinWeatherPage, reviewedRunFingerprint, resolveDigitalTwinForecast,
  scenarioCreateBody, scenarioSubmission, type DigitalTwinForecast, type DigitalTwinScenario, type DigitalTwinWeatherDataset,
} from "../../../../lib/digital-twin-scenarios";
import { ScenarioIgnitionCoordinates } from "./ScenarioIgnitionCoordinates";
import { type IgnitionPoint, type ScenarioRunRequest } from "../simulation-flow";

interface ScenarioBuilderProps {
  canPerform?: (regionId: string, action: string) => boolean;
  apiUrl: string;
  activeRegionId: string;
  initialRequest?: ScenarioRunRequest;
  sceneControllerRef: RefObject<TwinSceneController | null>;
  sceneSlot: ReactNode;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onRun: (request: ScenarioRunRequest, idempotencyKey: string) => Promise<void>;
  onSave: (request: Extract<ScenarioRunRequest, { mode: "synthetic" }>, idempotencyKey: string) => Promise<DigitalTwinScenario>;
  regions: readonly DigitalTwinRegion[];
  theme: SurfaceTheme;
}
import { ignitionLabel, matchingIgnition, reviewSetup, weatherTime, type SetupStep } from "./scenario-setup";
const SETUP_STEPS = ["area", "ignitions", "weather", "time", "review"] as const;
function pointId(): string {
  return `ignition-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ScenarioBuilder({ canPerform = () => false, apiUrl, activeRegionId, initialRequest, sceneControllerRef, sceneSlot, onClose, onDirtyChange, onRun, onSave, regions, theme }: ScenarioBuilderProps) {
  const initialSynthetic = initialRequest?.mode === "synthetic" ? initialRequest : undefined;
  const [scenarioName, setScenarioName] = useState(initialSynthetic?.scenario ?? "");
  const [scenarioId, setScenarioId] = useState(initialSynthetic?.scenarioId);
  const [mode, setMode] = useState<ScenarioRunRequest["mode"]>(initialRequest?.mode ?? "synthetic");
  const [regionId, setRegionId] = useState(initialRequest?.regionId ?? activeRegionId);
  const [durationHours, setDurationHours] = useState(initialRequest && "durationHours" in initialRequest ? initialRequest.durationHours : 4);
  const [deltaTHours, setDeltaTHours] = useState(initialRequest && "deltaTHours" in initialRequest ? initialRequest.deltaTHours : 1);
  const [startAt, setStartAt] = useState(initialRequest?.mode === "bounded" ? initialRequest.startAt : "");
  const [endAt, setEndAt] = useState(initialRequest?.mode === "bounded" ? initialRequest.endAt : "");
  const [windSpeed, setWindSpeed] = useState(initialSynthetic?.windSpeedMph ?? 18);
  const [windDirection, setWindDirection] = useState(initialSynthetic?.windDirectionDegrees ?? 90);
  const [customBounds, setBounds] = useState<DigitalTwinRegionBounds | null>(initialSynthetic?.bounds ?? null);
  const [regionBounds, setRegionBounds] = useState<DigitalTwinRegionBounds | null>(null);
  const bounds = customBounds ?? regionBounds;
  const [baseWeatherVersion, setBaseWeatherVersion] = useState(initialSynthetic?.baseWeatherVersion ?? "");
  const [weatherDatasets, setWeatherDatasets] = useState<DigitalTwinWeatherDataset[]>([]);
  const [weatherCursor, setWeatherCursor] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [readiness, setReadiness] = useState<{ ready_to_simulate: boolean; reason_codes: string[] } | null>(null);
  const [activeStep, setActiveStep] = useState<SetupStep>(initialSynthetic?.scenarioId ? "ignitions" : "area");
  const [pointHistory, setPointHistory] = useState<IgnitionPoint[][]>([initialRequest?.ignitionPoints ?? []]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const points = pointHistory[historyIndex];
  const [compact, setCompact] = useState(false);
  const [placementActive, setPlacementActive] = useState(true);
  const [selectedId, setSelectedId] = useState<string>();
  const [submission, setSubmission] = useState<"run" | "save" | null>(null);
  const isSubmitting = submission !== null;
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [forecastIssueAt, setForecastIssueAt] = useState(new Date().toISOString());
  const [forecastValidAt, setForecastValidAt] = useState("");
  const [forecast, setForecast] = useState<DigitalTwinForecast | null>(null);
  const [forecastError, setForecastError] = useState<string | null>(null);
  const [forecastLoading, setForecastLoading] = useState(false);
  const forecastController = useRef<AbortController | null>(null);
  useEffect(() => () => forecastController.current?.abort(), []);
  const clearForecast = () => {
    forecastController.current?.abort();
    setForecastLoading(false);
    setForecast(null);
    setForecastError(null);
  };
  const checkForecast = async () => {
    const controller = new AbortController();
    forecastController.current = controller;
    setForecastLoading(true);
    setForecastError(null);
    setForecast(null);
    try {
      const result = await resolveDigitalTwinForecast(apiUrl, regionId, forecastIssueAt, forecastValidAt, { signal: controller.signal });
      if (!controller.signal.aborted) setForecast(result);
    } catch (cause) {
      if (!controller.signal.aborted) setForecastError(cause instanceof Error ? cause.message : "Forecast unavailable.");
    } finally {
      if (!controller.signal.aborted) setForecastLoading(false);
    }
  };
  const frozenRef = useRef<{ fingerprint: string; key: string; request: ScenarioRunRequest } | null>(null);
  const frozenSaveRef = useRef<{ fingerprint: string; key: string; request: Extract<ScenarioRunRequest, { mode: "synthetic" }> } | null>(null);
  const weather = initialRequest?.weather ?? DEFAULT_WEATHER_SETTINGS;
  const location = regions.find((region) => region.id === regionId)?.name ?? regionId;
  const maximumPoints = mode === "synthetic" ? 100 : 1;
  const selectedPoint = points.find(point => point.id === selectedId) ?? points.at(-1);
  const [duplicateId, setDuplicateId] = useState<string>();
  const duplicateIndex = points.findIndex(point => point.id === duplicateId);
  const duplicateNotice = duplicateIndex >= 0 ? `Ignition ${duplicateIndex + 1} already uses this location.` : null;
  const workspace = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 768));
    observer.observe(workspace.current!);
    return () => observer.disconnect();
  }, []);
  const placing = activeStep === "ignitions" && placementActive && (compact || !narrow) && !isSubmitting;
  const editPoints = (next: IgnitionPoint[]) => {
    setDuplicateId(undefined);
    setPointHistory([...pointHistory.slice(0, historyIndex + 1), next]);
    setHistoryIndex(historyIndex + 1);
  };
  const restorePoints = (index: number) => {
    setDuplicateId(undefined);
    setHistoryIndex(index);
  };
  const placePoint = (target: Omit<IgnitionPoint, "id">, movingId?: string) => {
    const match = matchingIgnition(points, target, movingId);
    if (match >= 0) {
      setSelectedId(points[match].id);
      setDuplicateId(points[match].id);
      return false;
    }
    if (!movingId && points.length >= maximumPoints) return false;
    const point = { id: movingId ?? pointId(), latitude: target.latitude, longitude: target.longitude };
    editPoints(movingId
      ? points.map(existing => existing.id === movingId ? point : existing)
      : [...points, point]);
    setSelectedId(point.id);
    return true;
  };
  const undoPoint = () => restorePoints(historyIndex - 1);
  const portalClass = `${surfaceThemeClassName(theme)} surface-glass-overlay min-w-[var(--radix-select-trigger-width)]`;

  useEffect(() => {
    const controller = new AbortController();
    setSourcesLoading(true);
    setSourceError(null);
    setReadiness(null);
    setWeatherDatasets([]);
    setWeatherCursor(null);
    void Promise.all([
      requestDigitalTwinJson<{ bounds: DigitalTwinRegionBounds }>(apiUrl, `/api/v1/regions/${encodeURIComponent(regionId)}`, { signal: controller.signal }),
      fetchDigitalTwinWeatherPage(apiUrl, regionId, null, { signal: controller.signal }),
      fetchDigitalTwinRegionReadiness(apiUrl, regionId, { signal: controller.signal }),
    ]).then(([region, page, ready]) => {
      if (controller.signal.aborted) return;
      setRegionBounds(region.bounds);
      setWeatherDatasets(page.items);
      setWeatherCursor(page.next_cursor);
      setReadiness(ready);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setSourceError(cause instanceof Error ? cause.message : "Region inputs are unavailable.");
    }).finally(() => { if (!controller.signal.aborted) setSourcesLoading(false); });
    return () => controller.abort();
  }, [apiUrl, regionId]);


  const request: ScenarioRunRequest = mode === "synthetic"
    ? { mode, scenario: scenarioName, scenarioId, regionId, location, durationHours, ignitionPoints: points, weather,
        bounds: bounds ?? { west: 0, south: 0, east: 0, north: 0 }, baseWeatherVersion, windSpeedMph: windSpeed, windDirectionDegrees: windDirection }
    : mode === "bounded"
      ? { mode, regionId, location, ignitionPoints: points, weather, startAt, endAt, deltaTHours }
      : { mode, regionId, location, ignitionPoints: points, weather, durationHours, deltaTHours };
  const { issues, canSave } = reviewSetup(request, regionBounds, readiness);
  const selectedWeather = weatherDatasets.find(dataset => dataset.version === baseWeatherVersion);
  const weatherSource = (dataset: DigitalTwinWeatherDataset) =>
    [dataset.provider, dataset.source_kind].map(value => value.replaceAll("_", " ")).join(" · ");
  const weatherDetails = baseWeatherVersion && (
    <div className="space-y-1 break-words text-sm">
      <p>{weatherTime(baseWeatherVersion)}</p>
      {selectedWeather && <p>{weatherSource(selectedWeather)}</p>}
      <p className="break-all text-xs text-muted-foreground">Version {baseWeatherVersion}</p>
    </div>
  );
  const setupValues = { mode, regionId, scenarioName, durationHours, deltaTHours, startAt, endAt, windSpeed, windDirection, customBounds, baseWeatherVersion };
  const editableFingerprint = JSON.stringify({ ...setupValues, points });
  const savedFingerprintRef = useRef(editableFingerprint);
  const dirty = editableFingerprint !== savedFingerprintRef.current;
  const focusField = useRef<string | null>(null);
  useEffect(() => {
    if (focusField.current) {
      document.getElementById(focusField.current)?.focus();
      focusField.current = null;
    }
  }, [activeStep, compact]);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const currentStepIndex = SETUP_STEPS.indexOf(activeStep);

  const handleRun = async () => {
    setSubmission("run"); setSubmissionError(null);
    try {
      const fingerprint = reviewedRunFingerprint(request);
      if (frozenRef.current?.fingerprint !== fingerprint) frozenRef.current = { fingerprint, key: crypto.randomUUID(), request: structuredClone(request) };
      await onRun(frozenRef.current.request, frozenRef.current.key);
    } catch (cause) { setSubmissionError(cause instanceof Error ? cause.message : "Run submission failed."); }
    finally { setSubmission(null); }
  };
  const handleSave = async () => {
    if (request.mode !== "synthetic") return;
    setSubmission("save"); setSubmissionError(null);
    try {
      const fingerprint = JSON.stringify(scenarioCreateBody(scenarioSubmission(request)));
      if (frozenSaveRef.current?.fingerprint !== fingerprint) frozenSaveRef.current = { fingerprint, key: crypto.randomUUID(), request: structuredClone(request) };
      const saved = await onSave(frozenSaveRef.current.request, frozenSaveRef.current.key);
      // A scenario save persists environmental intent; run ignitions remain local.
      savedFingerprintRef.current = JSON.stringify({ ...setupValues, points: [] });
      setScenarioId(saved.scenario_id); setSavedMessage(`Saved as ${saved.scenario_id}`);
    } catch (cause) { setSubmissionError(cause instanceof Error ? cause.message : "Scenario save failed."); }
    finally { setSubmission(null); }
  };
  const loadMoreWeather = async () => {
    if (!weatherCursor) return;
    setSourcesLoading(true); setSourceError(null);
    try {
      const page = await fetchDigitalTwinWeatherPage(apiUrl, regionId, weatherCursor);
      setWeatherDatasets((current) => [...current, ...page.items]); setWeatherCursor(page.next_cursor);
    } catch (cause) { setSourceError(cause instanceof Error ? cause.message : "More weather could not be loaded."); }
    finally { setSourcesLoading(false); }
  };
  const changeRegion = (next: string) => {
    setDuplicateId(undefined); setRegionId(next); setBounds(null); setRegionBounds(null); setBaseWeatherVersion(""); setPointHistory([[]]); setHistoryIndex(0); clearForecast();
  };

  const placementToggle = (
    <Button id="placement-toggle" variant="outline" className="min-h-11" aria-pressed={placementActive}
      aria-label={placementActive ? "Pause map placement" : "Place on map"}
      onClick={() => setPlacementActive(active => !active)}>
      <Crosshair aria-hidden="true" />{placementActive ? (narrow ? "Pause" : "Pause map placement") : "Place on map"}
    </Button>
  );

  return (
    <div ref={workspace} className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <div className="relative min-h-0 flex-1">{sceneSlot}</div>
      <SimulationOverlay points={points} selectedId={selectedId} onSelect={id => { setSelectedId(id); setDuplicateId(undefined); }}
        onAdd={placing && points.length < maximumPoints ? placePoint : undefined}
        onMove={placing ? (id, point) => placePoint(point, id) : undefined} />
      {compact && activeStep === "ignitions" ? (
        <Card surface="panel" className={`${surfaceThemeClassName(theme)} flex shrink-0 flex-row flex-wrap items-center gap-2 rounded-none border-t px-3 py-1.5`}>
          <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs tabular-nums max-sm:basis-full max-sm:flex-row max-sm:items-center max-sm:justify-between" role="status">
            <p className="shrink-0 font-semibold">{points.length} / {maximumPoints} ignitions</p>
            <p className="text-muted-foreground">{duplicateNotice ?? (selectedPoint ? ignitionLabel(selectedPoint) : placing ? "Tap to place" : "Placement paused")}</p>
          </div>
          {placementToggle}
          <Button size="icon" className="size-11" variant="ghost" aria-label="Undo ignition" disabled={!historyIndex} onClick={undoPoint}><Undo2 aria-hidden="true" /></Button>
          <Button className="ms-auto min-h-11" variant="secondary" id="finish-placement" onClick={() => { focusField.current = "placement-toggle"; setCompact(false); }}><ChevronUp aria-hidden="true" /> Done</Button>
        </Card>
      ) : <FloatingMapPanel aria-label="Simulation run setup" defaultSize={{ width: 416, height: 831 }}>
        <Card className={`${surfaceThemeClassName(theme)} relative h-full gap-0 overflow-hidden py-0`} surface="panel">
          <FloatingMapPanelDragHandle className="absolute inset-x-0 top-0 z-10 h-14" />
          <header className="relative flex bg-background items-start gap-3 border-b px-4 py-3">
            <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">Run setup</h2><p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]" role="status">{scenarioId ? (savedMessage ?? `Saved scenario ${scenarioId}`) : dirty ? "Unsaved changes" : "New setup"}{scenarioId && dirty && " · Unsaved ignitions"}</p></div>
            {activeStep === "ignitions" && !narrow ? <Button aria-label="Collapse run setup" className="relative z-20 size-11" size="icon" variant="ghost" onClick={() => { focusField.current = "finish-placement"; setCompact(true); }}><ChevronDown aria-hidden="true" /></Button> : null}
            <Button aria-label="Close run setup" disabled={isSubmitting} className="relative z-20 size-11" onClick={() => dirty ? setDiscardOpen(true) : onClose()} size="icon" variant="ghost"><X aria-hidden="true" /></Button>
          </header>
          <Tabs value={activeStep} onValueChange={(value) => setActiveStep(value as SetupStep)} className="px-3 pt-3">
            <TabsList className="w-full">{SETUP_STEPS.map((step) => <TabsTrigger key={step} value={step} className="flex-1 capitalize">{step}</TabsTrigger>)}</TabsList>
          </Tabs>
          <ScrollArea className="min-h-0 flex-1"><CardContent className="space-y-4 p-4">
            <fieldset disabled={isSubmitting} className="min-w-0 space-y-4">
            {activeStep === "area" ? <>
              <div className="space-y-2"><Label htmlFor="run-input-mode">Input mode</Label><SelectMenu value={mode} onValueChange={(next) => { setMode(next as ScenarioRunRequest["mode"]); setSavedMessage(null); }} disabled={Boolean(scenarioId)}><SelectMenuTrigger id="run-input-mode" className="w-full"><SelectMenuValue /></SelectMenuTrigger><SelectMenuContent className={portalClass}><SelectMenuItem value="synthetic">Synthetic wind scenario</SelectMenuItem><SelectMenuItem value="present_forecast">Present / forecast</SelectMenuItem><SelectMenuItem value="bounded">Bounded UTC interval</SelectMenuItem></SelectMenuContent></SelectMenu></div>
              <div className="space-y-2"><Label htmlFor="scenario-location">Simulation region</Label><SelectMenu value={regionId} onValueChange={changeRegion} disabled={Boolean(scenarioId) || sourcesLoading}><SelectMenuTrigger id="scenario-location" className="w-full"><SelectMenuValue placeholder="Choose a region" /></SelectMenuTrigger><SelectMenuContent className={portalClass}>{regions.map((region) => <SelectMenuItem key={region.id} value={region.id}>{region.name}</SelectMenuItem>)}</SelectMenuContent></SelectMenu></div>
              {mode === "synthetic" ? <><Label htmlFor="scenario-name">Scenario name</Label><Input id="scenario-name" value={scenarioName} onChange={(event) => setScenarioName(event.target.value)} disabled={Boolean(scenarioId)} placeholder="Name this scenario" /><p className="text-xs text-muted-foreground">Use the full region or adjust the bounds. Saved scenarios are read-only.</p><div className="grid grid-cols-2 gap-3">{(["west", "south", "east", "north"] as const).map((edge) => <div key={edge} className="space-y-1"><Label htmlFor={`scenario-${edge}`} className="capitalize">{edge}</Label><Input id={`scenario-${edge}`} type="number" step="any" value={bounds?.[edge] ?? ""} disabled={Boolean(scenarioId) || !bounds} onChange={event => bounds && setBounds({ ...bounds, [edge]: Number(event.target.value) })} /></div>)}</div></> : null}
              <div id="region-status" tabIndex={-1} className="rounded-md border p-3"><Badge variant={readiness?.ready_to_simulate ? "default" : "secondary"}>{readiness?.ready_to_simulate ? "Region ready" : sourcesLoading ? "Checking region…" : "Region not ready"}</Badge><p className="mt-2 text-xs text-muted-foreground">{readiness?.reason_codes.join(", ").replaceAll("_", " ") || "Review shows what’s needed to run."}</p></div>
              {scenarioId ? <p className="text-xs text-muted-foreground">To change saved conditions, return to the library and choose Edit as new.</p> : null}
            </> : null}
            {activeStep === "ignitions" ? <>
              <h3 className="font-semibold">Ignitions</h3>
              <p className="text-sm text-muted-foreground">{mode === "synthetic" ? "Add 1–100 points for this run. Saved scenarios exclude ignitions." : "Add one point for this run."}</p>
              {narrow ? (
                <Button id="placement-toggle" className="min-h-11 w-full" onClick={() => {
                  focusField.current = "finish-placement";
                  setPlacementActive(true);
                  setCompact(true);
                }}><Crosshair aria-hidden="true" />Place on map</Button>
              ) : placementToggle}
              <p role="status" className={duplicateNotice ? "text-sm font-medium text-foreground" : "text-xs text-muted-foreground"}>
                {duplicateNotice ?? "Drag a marker to move it or enter coordinates below."}
              </p>
              <ScenarioIgnitionCoordinates disabled={points.length >= maximumPoints} onAdd={(latitude, longitude) => {
                const added = placePoint({ latitude, longitude });
                sceneControllerRef.current?.focusLocation({ latitude, longitude });
                return added;
              }} />
              <div id="ignition-list" tabIndex={-1} role="status" className="text-sm font-medium">
                {points.length} of {maximumPoints} ignitions
              </div>
              <div className="flex flex-wrap gap-2 [&_button]:min-h-11">
                <Button size="sm" variant="outline" disabled={!historyIndex} onClick={undoPoint}><Undo2 aria-hidden="true" /> Undo</Button>
                <Button size="sm" variant="outline" disabled={historyIndex === pointHistory.length - 1}
                  onClick={() => restorePoints(historyIndex + 1)}><Redo2 aria-hidden="true" /> Redo</Button>
                <Button size="sm" variant="outline" disabled={!points.length} onClick={() => editPoints([])}><RotateCcw aria-hidden="true" /> Clear all</Button>
              </div>
              {points.map((point, index) => (
                <div className="flex items-center gap-2 rounded-md border p-2" key={point.id}>
                  <Badge variant={selectedId === point.id ? "destructive" : "outline"}>{index + 1}</Badge>
                  <span className="flex-1 text-xs tabular-nums">{ignitionLabel(point)}</span>
                  <Button className="size-11" aria-label={`Remove ignition source ${index + 1}`} size="icon" variant="ghost"
                    onClick={() => editPoints(points.filter(candidate => candidate.id !== point.id))}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </> : null}
            {activeStep === "weather" ? <>
              {mode === "synthetic" ? <>
                <h3 className="font-semibold">Base weather</h3>
                <p className="text-xs text-muted-foreground">Scene appearance and lighting do not change these inputs.</p>
                <SelectMenu value={baseWeatherVersion} onValueChange={setBaseWeatherVersion} disabled={Boolean(scenarioId)}>
                  <SelectMenuTrigger id="base-weather" className="w-full" aria-label="Base weather version">
                    <SelectMenuValue placeholder="Choose base weather">{baseWeatherVersion && weatherTime(baseWeatherVersion)}</SelectMenuValue>
                  </SelectMenuTrigger>
                  <SelectMenuContent position="popper" className={`${portalClass} w-[var(--radix-select-trigger-width)]`}>
                    {baseWeatherVersion && !selectedWeather && <SelectMenuItem value={baseWeatherVersion}>{weatherTime(baseWeatherVersion)}</SelectMenuItem>}
                    {weatherDatasets.map(dataset => (
                      <SelectMenuItem key={dataset.dataset_id} value={dataset.version} disabled={!dataset.ready}>
                        <span className="min-w-0">
                          <span className="block font-medium">{weatherTime(dataset.version)}{dataset.ready ? "" : " · unavailable"}</span>
                          <span className="block text-xs">{weatherSource(dataset)}</span>
                          <span className="block break-all text-xs text-muted-foreground">{dataset.version}</span>
                        </span>
                      </SelectMenuItem>
                    ))}
                  </SelectMenuContent>
                </SelectMenu>
                {weatherCursor ? <Button disabled={sourcesLoading} onClick={() => { void loadMoreWeather(); }} variant="outline">{sourcesLoading ? "Loading…" : "Load older weather"}</Button> : null}
                {weatherDetails}
                {selectedWeather && <p className="text-xs text-muted-foreground">Live monitoring until {weatherTime(selectedWeather.fresh_until)}. You can still simulate with older weather.</p>}
                <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label htmlFor="run-wind-speed">Wind speed (mph)</Label><Input id="run-wind-speed" type="number" min="0" step="any" value={windSpeed} disabled={Boolean(scenarioId)} onChange={(event) => setWindSpeed(Number(event.target.value))} /></div><div className="space-y-2"><Label htmlFor="run-wind-direction">Travel towards (°)</Label><Input id="run-wind-direction" type="number" min="0" max="359.999" step="any" value={windDirection} disabled={Boolean(scenarioId)} onChange={(event) => setWindDirection(Number(event.target.value))} /></div></div>
              </> : <>
                <h3 className="font-semibold">Forecast availability</h3><p className="text-xs text-muted-foreground">Preview a forecast for one time. Weather is selected when the simulation runs.</p>
                <Label htmlFor="forecast-issue-cutoff">Issue at or before (ISO UTC)</Label><Input id="forecast-issue-cutoff" value={forecastIssueAt} onChange={(event) => { setForecastIssueAt(event.target.value); clearForecast(); }} />
                <Label htmlFor="forecast-valid-time">Valid at (ISO UTC)</Label><Input id="forecast-valid-time" placeholder="2026-10-09T18:00:00Z" value={forecastValidAt} onChange={(event) => { setForecastValidAt(event.target.value); clearForecast(); }} />
                <Button variant="outline" disabled={forecastLoading} onClick={() => { void checkForecast(); }}>{forecastLoading ? "Checking…" : "Check forecast"}</Button>
                {forecast ? <div className="rounded-md border p-3 text-xs"><p>{forecast.ready ? "Available" : "Unavailable"}: {forecast.dataset_id}</p><p>Issued {weatherTime(forecast.issue_time)}</p><p>Valid {weatherTime(forecast.valid_time)}</p><p>{forecast.fields.join(", ")}</p></div> : null}{forecastError ? <p role="alert" className="text-sm text-destructive">{forecastError}</p> : null}
              </>}
            </> : null}
            {activeStep === "time" ? <>
              <h3 className="font-semibold">Simulation time</h3>
              {mode === "bounded" ? <><Label htmlFor="run-start-at">Start instant (ISO with UTC offset)</Label><Input id="run-start-at" value={startAt} onChange={(event) => setStartAt(event.target.value)} placeholder="2026-10-09T12:00:00Z" /><Label htmlFor="run-end-at">End instant (ISO with UTC offset)</Label><Input id="run-end-at" value={endAt} onChange={(event) => setEndAt(event.target.value)} placeholder="2026-10-09T14:00:00Z" /></> : <><Label htmlFor="simulation-duration">Duration (hours)</Label><Input id="simulation-duration" type="number" min={mode === "synthetic" ? 1 : 0.01} step={mode === "synthetic" ? 1 : "any"} disabled={Boolean(scenarioId)} value={durationHours} onChange={(event) => setDurationHours(Number(event.target.value))} /></>}
              {mode === "synthetic" ? <p className="text-xs text-muted-foreground">The Engine uses one-hour timesteps for synthetic scenarios.</p> : <><Label htmlFor="run-timestep">Timestep (hours)</Label><Input id="run-timestep" type="number" step="any" min="0.000001" value={deltaTHours} onChange={(event) => setDeltaTHours(Number(event.target.value))} /><p className="text-xs text-muted-foreground">Choose a step that divides the interval evenly for bounded runs.</p></>}
            </> : null}
            {activeStep === "review" ? <>
              <h3 className="font-semibold">{issues.length ? "Before you run" : "Ready to run"}</h3>
              {issues.length > 0 && <div className="space-y-1">
                {issues.map(({ field, step, message }) => (
                  <Button key={field} variant="outline" className="h-auto min-h-11 w-full justify-between whitespace-normal text-left"
                    onClick={() => { focusField.current = field; setActiveStep(step); }}>
                    {message}<ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                  </Button>
                ))}
              </div>}
              <div className="space-y-1 rounded-md border p-3 text-sm [overflow-wrap:anywhere]">
                <p className="font-semibold">{scenarioName && mode === "synthetic" ? scenarioName : location}</p>
                <p>{scenarioName && mode === "synthetic" && `${location} · `}{points.length} ignition point{points.length === 1 ? "" : "s"}</p>
                {mode === "synthetic" ? <>
                  <p>{durationHours} h · {windSpeed} mph towards {windDirection}°</p>
                  {weatherDetails}
                  {bounds && <p className="text-xs tabular-nums text-muted-foreground">Bounds {bounds.west}, {bounds.south} → {bounds.east}, {bounds.north}</p>}
                </> : mode === "bounded" ? <>
                  {startAt && <p>Start {weatherTime(startAt)}</p>}
                  {endAt && <p>End {weatherTime(endAt)}</p>}
                  <p>{deltaTHours} h timestep</p>
                </> : <p>Present / forecast · {durationHours} h · {deltaTHours} h timestep</p>}
              </div>
              {mode === "synthetic" && !scenarioId && (
                <p className="text-xs text-muted-foreground">Saved scenarios exclude ignition points.</p>
              )}
            </> : null}
            </fieldset>
            {sourceError ? <p role="alert" className="text-sm text-destructive">{sourceError}</p> : null}
            {submissionError ? <p role="alert" className="text-sm text-destructive">{submissionError}</p> : null}
          </CardContent></ScrollArea>
          {activeStep !== "review" && <section aria-label="Configuration summary" className="grid grid-cols-4 divide-x border-t bg-background text-center text-xs"><div className="p-2"><p className="text-muted-foreground">Region</p><p className="truncate font-medium">{location}</p></div><div className="p-2"><p className="text-muted-foreground">Ignitions</p><p className="tabular-nums">{points.length}</p></div><div className="p-2"><p className="text-muted-foreground">Weather</p><p>{mode === "synthetic" ? (baseWeatherVersion ? `${windSpeed} mph` : "Required") : "Automatic"}</p></div><div className="p-2"><p className="text-muted-foreground">Time</p><p>{mode === "bounded" ? "UTC interval" : `${durationHours} h`}</p></div></section>}
          <CardFooter className="mt-auto flex-row justify-between gap-2 border-t p-3 @container/actions [&_button]:min-h-11 [&_button]:px-3">
            <Button variant="outline" aria-label="Back" disabled={currentStepIndex === 0 || isSubmitting}
              onClick={() => setActiveStep(SETUP_STEPS[currentStepIndex - 1])}>
              <ArrowLeft aria-hidden="true" /><span className={activeStep === "review" && mode === "synthetic" && !scenarioId ? "hidden @[23rem]/actions:inline" : undefined}>Back</span>
            </Button>
            {activeStep === "review" ? (
              <>
                {mode === "synthetic" && !scenarioId && (
                  <Button disabled={!canPerform(regionId, "scenarios:create") || !canSave || isSubmitting} variant="outline" aria-label="Save scenario without running"
                    onClick={() => { void handleSave(); }}>
                    <Save aria-hidden="true" />
                    {submission === "save" ? "Saving…" : "Save"}
                  </Button>
                )}
                <Button disabled={!canPerform(regionId, "runs:submit") || issues.length > 0 || isSubmitting} aria-label="Run simulation"
                  onClick={() => { void handleRun(); }}>
                  <Flame aria-hidden="true" />
                  {submission === "run" ? "Submitting…" : <span>Run<span className="hidden @[22rem]/actions:inline"> simulation</span></span>}
                </Button>
              </>
            ) : (
              <Button onClick={() => setActiveStep(SETUP_STEPS[currentStepIndex + 1])}>
                Next<ArrowRight aria-hidden="true" />
              </Button>
            )}
          </CardFooter>
        </Card>
      </FloatingMapPanel>}
      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}><DialogContent className={`${surfaceThemeClassName(theme)} surface-glass-overlay`}><DialogHeader><DialogTitle>Discard local changes?</DialogTitle><DialogDescription>Closing discards unsaved changes and ignition points.</DialogDescription></DialogHeader><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setDiscardOpen(false)}>Keep editing</Button><Button variant="destructive" onClick={onClose}>Discard changes</Button></div></DialogContent></Dialog>
    </div>
  );
}
