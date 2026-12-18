import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DEFAULT_WEATHER_SETTINGS,
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyMedia,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FilterSearch,
  FilterToolbar,
  FilterToolbarRow,
  ScrollArea,
  SelectMenu,
  SelectMenuContent,
  SelectMenuItem,
  SelectMenuTrigger,
  SelectMenuValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  surfaceThemeClassName,
  type DigitalTwinRegion,
  type SurfaceTheme,
} from "@geolibre/ui";
import { LoaderCircle, Flame, MoreHorizontal, Pencil, Plus, RefreshCw } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import {
  createDigitalTwinScenario,
  fetchDigitalTwinScenario,
  fetchDigitalTwinScenarios,
  scenarioSubmission,
  type DigitalTwinScenario,
} from "../../../../lib/digital-twin-scenarios";
import { type ScenarioRunRequest } from "../simulation-flow";
import { weatherTime } from "./scenario-setup";
import { ScenarioBuilder } from "./ScenarioBuilder";
import type { TwinSceneController } from "../../scene/types";

export function requestForSavedScenario(
  scenario: DigitalTwinScenario,
  regionName: string,
  asNew = false,
): Extract<ScenarioRunRequest, { mode: "synthetic" }> {
  return {
    mode: "synthetic",
    scenario: asNew ? `${scenario.name} copy` : scenario.name,
    scenarioId: asNew ? undefined : scenario.scenario_id,
    regionId: scenario.region_id,
    location: regionName,
    durationHours: scenario.duration_hours,
    bounds: { ...scenario.bounds },
    baseWeatherVersion: scenario.base_weather_version,
    windSpeedMph:
      scenario.wind_speed.submitted_unit === "mph"
        ? scenario.wind_speed.submitted_value
        : scenario.wind_speed.canonical_meters_per_second / 0.44704,
    windDirectionDegrees: scenario.wind_direction.submitted_bearing_degrees,
    ignitionPoints: [],
    weather: DEFAULT_WEATHER_SETTINGS,
  };
}

interface ScenariosViewProps {
  canPerform?: (regionId: string, action: string) => boolean;
  apiUrl: string;
  activeRegionId: string;
  creationRequest: number;
  sceneControllerRef: RefObject<TwinSceneController | null>;
  sceneSlot: ReactNode;
  onBuilderOpenChange: (open: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onRun: (request: ScenarioRunRequest, idempotencyKey: string) => Promise<void>;
  regions: readonly DigitalTwinRegion[];
  theme: SurfaceTheme;
}

export function ScenariosView({ canPerform = () => false,
  apiUrl,
  activeRegionId,
  creationRequest,
  sceneControllerRef,
  sceneSlot,
  onBuilderOpenChange,
  onDirtyChange,
  onRun,
  regions,
  theme,
}: ScenariosViewProps) {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [initialRequest, setInitialRequest] = useState<ScenarioRunRequest | undefined>();
  const [scenarios, setScenarios] = useState<DigitalTwinScenario[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [regionId, setRegionId] = useState(activeRegionId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [lastSuccess, setLastSuccess] = useState<Date | null>(null);

  useEffect(() => {
    onBuilderOpenChange(builderOpen);
  }, [builderOpen, onBuilderOpenChange]);
  useEffect(() => {
    if (creationRequest > 0) {
      setInitialRequest(undefined);
      setBuilderOpen(true);
    }
  }, [creationRequest]);
  useEffect(() => {
    setRegionId(activeRegionId);
  }, [activeRegionId]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setScenarios([]);
    setCursor(null);
    setLastSuccess(null);
    void fetchDigitalTwinScenarios(apiUrl, regionId, null, { signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        setScenarios(page.items);
        setCursor(page.next_cursor);
        setLastSuccess(new Date());
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Couldn’t load scenarios.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [apiUrl, regionId, revision]);

  const openScenario = async (scenarioId: string, asNew: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const scenario = await fetchDigitalTwinScenario(apiUrl, scenarioId);
      setInitialRequest(
        requestForSavedScenario(
          scenario,
          regions.find((region) => region.id === scenario.region_id)?.name ?? scenario.region_id,
          asNew,
        ),
      );
      setBuilderOpen(true);
    } catch {
      setError("Couldn’t open this scenario. Select it to try again.");
    } finally {
      setLoading(false);
    }
  };
  const loadMore = async () => {
    if (!cursor) return;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchDigitalTwinScenarios(apiUrl, regionId, cursor);
      setScenarios((current) => [...current, ...page.items]);
      setCursor(page.next_cursor);
      setLastSuccess(new Date());
    } catch {
      setError("Couldn’t load more scenarios. Try again.");
    } finally {
      setLoading(false);
    }
  };
  const saveScenario = async (
    request: Extract<ScenarioRunRequest, { mode: "synthetic" }>,
    idempotencyKey: string,
  ) => {
    if (!canPerform(request.regionId, "scenarios:create")) throw new Error("Scenario creation is not available for this region.");
    const saved = await createDigitalTwinScenario(apiUrl, scenarioSubmission(request), {
      idempotencyKey: `scenario-${idempotencyKey}`,
    });
    setRegionId(saved.region_id);
    setQuery("");
    setRevision((current) => current + 1);
    return saved;
  };
  if (builderOpen)
    return (
      <ScenarioBuilder
        canPerform={canPerform}
        apiUrl={apiUrl}
        activeRegionId={regionId}
        initialRequest={initialRequest}
        sceneControllerRef={sceneControllerRef}
        sceneSlot={sceneSlot}
        onClose={() => setBuilderOpen(false)}
        onDirtyChange={onDirtyChange}
        onRun={onRun}
        onSave={saveScenario}
        regions={regions}
        theme={theme}
      />
    );

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visible = scenarios.filter((scenario) =>
    `${scenario.name} ${scenario.scenario_id} ${scenario.region_id} ${scenario.base_weather_version}`
      .toLocaleLowerCase()
      .includes(normalizedQuery),
  );
  const portalClass = `${surfaceThemeClassName(
    theme,
  )} surface-glass-overlay min-w-[var(--radix-select-trigger-width)]`;
  const firstSetup = !loading && !error && !scenarios.length && !normalizedQuery && !cursor;
  const refresh = () => setRevision((current) => current + 1);
  const createButton = (
    <Button
      disabled={loading || !canPerform(activeRegionId, "scenarios:create")}
      onClick={() => {
        setInitialRequest(undefined);
        setBuilderOpen(true);
      }}
    >
      <Plus aria-hidden="true" />
      New setup
    </Button>
  );
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-4 px-5 pb-2 pt-5 lg:px-7">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Scenarios</h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            Reuse weather and wind settings. Choose ignition points for each run.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lastSuccess && (
            <span className="text-xs tabular-nums text-muted-foreground">
              Last updated {lastSuccess.toLocaleTimeString()}
            </span>
          )}
          <Button disabled={loading} onClick={refresh} variant="outline">
            <RefreshCw aria-hidden="true" />
            Refresh
          </Button>
          {!firstSetup && createButton}
        </div>
      </header>
      <div className="px-5 py-3 lg:px-7">
        <FilterToolbar>
          <FilterToolbarRow>
            <FilterSearch
              aria-label="Search scenarios"
              placeholder="Search scenarios…"
              value={query}
              onValueChange={setQuery}
            />
            <SelectMenu disabled={loading} value={regionId} onValueChange={setRegionId}>
              <SelectMenuTrigger className="w-52" aria-label="Scenario region">
                <SelectMenuValue />
              </SelectMenuTrigger>
              <SelectMenuContent position="popper" className={portalClass}>
                {regions.map((region) => (
                  <SelectMenuItem key={region.id} value={region.id}>
                    {region.name}
                  </SelectMenuItem>
                ))}
              </SelectMenuContent>
            </SelectMenu>
          </FilterToolbarRow>
        </FilterToolbar>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 px-5 pb-5 lg:px-7">
          {error && (
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-2">
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
                {!scenarios.length && (
                  <Button onClick={refresh} variant="outline">
                    Try again
                  </Button>
                )}
              </CardContent>
            </Card>
          )}
          {(!error || scenarios.length > 0) && (
            <Card className="gap-0 overflow-hidden py-0">
              <CardHeader className="px-5 py-4">
                <CardTitle>Scenario library</CardTitle>
                {scenarios.length > 0 && (
                  <CardDescription role="status" className="tabular-nums">
                    {visible.length !== scenarios.length && `${visible.length} of `}
                    {scenarios.length} {scenarios.length === 1 ? "scenario" : "scenarios"}
                    {cursor && " · more available"}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className="p-0">
                {visible.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Scenario</TableHead>
                        <TableHead>Region</TableHead>
                        <TableHead>Wind</TableHead>
                        <TableHead>Duration</TableHead>
                        <TableHead>Base weather</TableHead>
                        <TableHead>
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.map((scenario) => (
                        <TableRow key={scenario.scenario_id}>
                          <TableCell>
                            <Button
                              className="h-auto p-0 text-left font-semibold"
                              variant="link"
                              disabled={loading || !canPerform(scenario.region_id, "runs:submit")}
                              onClick={() => {
                                void openScenario(scenario.scenario_id, false);
                              }}
                            >
                              {scenario.name}
                            </Button>
                            <p className="mt-1 font-mono text-xs text-muted-foreground">
                              {scenario.scenario_id}
                            </p>
                          </TableCell>
                          <TableCell>
                            {regions.find((region) => region.id === scenario.region_id)?.name ??
                              scenario.region_id}
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {scenario.wind_speed.submitted_value} {scenario.wind_speed.submitted_unit} towards{" "}
                            {scenario.wind_direction.submitted_bearing_degrees}°
                          </TableCell>
                          <TableCell className="tabular-nums">{scenario.duration_hours} h</TableCell>
                          <TableCell title={scenario.base_weather_version} className="text-xs tabular-nums">
                            {weatherTime(scenario.base_weather_version)}
                          </TableCell>
                          <TableCell>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  aria-label={`Actions for ${scenario.name}`}
                                  disabled={loading}
                                >
                                  <MoreHorizontal aria-hidden="true" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent
                                align="end"
                                className={`${surfaceThemeClassName(
                                  theme,
                                )} surface-glass-overlay min-w-[var(--radix-dropdown-menu-trigger-width)]`}
                              >
                                <DropdownMenuItem
                                  disabled={!canPerform(scenario.region_id, "runs:submit")}
                                  onSelect={() => {
                                    void openScenario(scenario.scenario_id, false);
                                  }}
                                >
                                  <Flame aria-hidden="true" />
                                  Run saved scenario
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={!canPerform(scenario.region_id, "scenarios:create")}
                                  onSelect={() => {
                                    void openScenario(scenario.scenario_id, true);
                                  }}
                                >
                                  <Pencil aria-hidden="true" />
                                  Edit as new
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : loading ? (
                  <Empty role="status">
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-7 motion-safe:animate-spin text-muted-foreground"
                    />
                    Loading scenarios…
                  </Empty>
                ) : (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Flame aria-hidden="true" />
                      </EmptyMedia>
                      <EmptyTitle>{firstSetup ? "No saved scenarios" : "No matching scenarios"}</EmptyTitle>
                      <EmptyDescription>
                        {firstSetup
                          ? "Save a setup for this region to reuse it in future simulations."
                          : cursor
                          ? "Search covers loaded scenarios. Load more to expand your search."
                          : "Try a different search or choose another region."}
                      </EmptyDescription>
                    </EmptyHeader>
                    {firstSetup
                      ? createButton
                      : normalizedQuery && (
                          <Button variant="outline" onClick={() => setQuery("")}>
                            Reset search
                          </Button>
                        )}
                  </Empty>
                )}
              </CardContent>
            </Card>
          )}
          {cursor ? (
            <Button
              disabled={loading}
              onClick={() => {
                void loadMore();
              }}
              variant="outline"
            >
              {loading ? "Loading…" : "Load more scenarios"}
            </Button>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
