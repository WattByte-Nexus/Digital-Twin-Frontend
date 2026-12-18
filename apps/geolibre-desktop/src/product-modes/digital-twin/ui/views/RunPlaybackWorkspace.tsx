import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Skeleton,
  Slider,
  type ChartConfig,
} from "@geolibre/ui";
import {
  AlertCircle,
  Flame,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import type { TwinSceneController } from "../../scene/types";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import type { DigitalTwinRunRecord as CatalogRunRecord } from "../../../../lib/digital-twin-runs";
import {
  loadRunTab,
  type RunTabData,
} from "../digital-twin-run-api";
import { RunComparison } from "./RunComparison";
import { SimulationOverlay } from "../SimulationOverlay";
import { focusSceneOnIgnitions } from "../run-scene-focus";

interface RunPlaybackWorkspaceProps {
  apiUrl: string;
  sceneControllerRef: RefObject<TwinSceneController | null>;
  sceneSlot: ReactNode;
  sceneReady: boolean;
  theme: import("@geolibre/ui").SurfaceTheme;
  runs: CatalogRunRecord[];
  run: CatalogRunRecord;
}

type BehaviorData = Extract<RunTabData, { kind: "behavior" }>;
type BehaviorState =
  | { status: "loading" }
  | { status: "ready"; data: BehaviorData }
  | { status: "error"; message: string };

const AREA_CONFIG = {
  affectedAreaHectares: { label: "Affected area", color: "hsl(var(--primary))" },
} satisfies ChartConfig;

const BEHAVIOR_CONFIG = {
  activeCellCount: { label: "Active fire cells", color: "hsl(var(--destructive))" },
} satisfies ChartConfig;

const RUN_PLAYBACK_INTERVAL_MS = 250;

function PlaybackCharts({
  data,
  selectedTick,
}: {
  data: BehaviorData;
  selectedTick: number | null;
}) {
  const samples = useMemo(() => {
    const resolution = Number(data.run.grid_geometry.resolution_m);
    const squareMetersPerCell = Number.isFinite(resolution) && resolution > 0 ? resolution ** 2 : 0;
    return data.samples.map((sample) => ({
      ...sample,
      affectedAreaHectares: (sample.activeCellCount * squareMetersPerCell) / 10_000,
    }));
  }, [data]);

  if (samples.length === 0) {
    return (
      <Card className="px-5 py-8 text-center text-sm text-muted-foreground">
        Graphs will appear when the Engine publishes the first durable tick.
      </Card>
    );
  }

  return (
    <>
      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">Affected area over time</CardTitle>
          <CardDescription>Hectares derived from the persisted grid</CardDescription>
        </CardHeader>
        <CardContent className="px-4">
          <ChartContainer className="h-[190px] w-full" config={AREA_CONFIG}>
            <AreaChart data={samples} margin={{ left: 4, right: 12, top: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="tick" tickLine={false} />
              <YAxis axisLine={false} tickLine={false} width={52} />
              <ChartTooltip content={<ChartTooltipContent />} />
              {selectedTick === null ? null : <ReferenceLine stroke="var(--border)" x={selectedTick} />}
              <Area
                dataKey="affectedAreaHectares"
                fill="var(--color-affectedAreaHectares)"
                fillOpacity={0.18}
                stroke="var(--color-affectedAreaHectares)"
                strokeWidth={2}
                type="monotone"
              />
            </AreaChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">Active fire cells</CardTitle>
          <CardDescription>Recorded at each immutable simulation tick</CardDescription>
        </CardHeader>
        <CardContent className="px-4">
          <ChartContainer className="h-[190px] w-full" config={BEHAVIOR_CONFIG}>
            <LineChart data={samples} margin={{ left: 4, right: 12, top: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="tick" tickLine={false} />
              <YAxis axisLine={false} tickLine={false} width={48} />
              <ChartTooltip content={<ChartTooltipContent />} />
              {selectedTick === null ? null : <ReferenceLine stroke="var(--border)" x={selectedTick} />}
              <Line
                dataKey="activeCellCount"
                dot={false}
                stroke="var(--color-activeCellCount)"
                strokeWidth={2}
                type="monotone"
              />
            </LineChart>
          </ChartContainer>
        </CardContent>
      </Card>
    </>
  );
}

export function RunPlaybackWorkspace({
  apiUrl,
  sceneControllerRef,
  sceneSlot,
  sceneReady,
  theme, runs,
  run,
}: RunPlaybackWorkspaceProps) {
  const [behavior, setBehavior] = useState<BehaviorState>({ status: "loading" });
  const [sceneExpanded, setSceneExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [sampleIndex, setSampleIndex] = useState(0);
  const sceneCardRef = useRef<HTMLDivElement | null>(null);
  const pendingSceneBoundsRef = useRef<DOMRect | null>(null);

  useLayoutEffect(() => {
    const previousBounds = pendingSceneBoundsRef.current;
    pendingSceneBoundsRef.current = null;
    const sceneCard = sceneCardRef.current;
    if (
      !previousBounds
      || !sceneCard
      || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const nextBounds = sceneCard.getBoundingClientRect();
    if (nextBounds.width === 0 || nextBounds.height === 0) return;

    const animation = sceneCard.animate(
      [
        {
          transform: `translate(${previousBounds.left - nextBounds.left}px, ${previousBounds.top - nextBounds.top}px) scale(${previousBounds.width / nextBounds.width}, ${previousBounds.height / nextBounds.height})`,
          transformOrigin: "top left",
        },
        { transform: "none", transformOrigin: "top left" },
      ],
      {
        duration: sceneExpanded ? 260 : 210,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    );

    return () => animation.cancel();
  }, [sceneExpanded]);

  useEffect(() => {
    const controller = new AbortController();
    setBehavior({ status: "loading" });
    void loadRunTab(apiUrl, run.id, "behavior", { signal: controller.signal, completedTicks: run.completedTicks }).then(
      (data) => {
        if (controller.signal.aborted || data.kind !== "behavior") return;
        setBehavior({ status: "ready", data });
        setSampleIndex(Math.max(0, data.samples.length - 1));
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setBehavior({
          status: "error",
          message: cause instanceof Error ? cause.message : "Unexpected Digital Twin API error.",
        });
      },
    );
    return () => controller.abort();
  }, [apiUrl, reloadToken, run.completedTicks, run.id, run.resultAvailable, run.status]);

  const sampleCount = behavior.status === "ready" ? behavior.data.samples.length : 0;
  const selectedSample = behavior.status === "ready" ? behavior.data.samples[sampleIndex] : undefined;

  useEffect(() => {
    if (!playing || sampleCount < 2) return;
    const interval = window.setInterval(() => {
      setSampleIndex((current) => {
        if (current >= sampleCount - 1) {
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, RUN_PLAYBACK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [playing, sampleCount]);

  // Run snapshots may recreate this array on every tick; only geographic changes
  // should reset a camera the operator has moved.
  const ignitionCoordinatesKey = run.ignitionPoints
    .map(({ latitude, longitude }) => `${latitude},${longitude}`)
    .join(";");
  const focusedRun = useRef<string>("");
  const focusIgnitions = useEffectEvent(() => {
    const scene = sceneControllerRef.current;
    if (!scene || behavior.status === "loading") return;
    if (behavior.status === "ready" && behavior.data.run.run_id !== run.id) return;
    const key = JSON.stringify([run.id, ignitionCoordinatesKey]);
    if (focusedRun.current === key) return;
    const footprint = behavior.status === "ready" ? behavior.data.samples.at(-1)?.result : undefined;
    if (focusSceneOnIgnitions(scene, run.ignitionPoints, footprint)) focusedRun.current = key;
  });
  useEffect(() => {
    if (!sceneReady) return;
    const frame = window.requestAnimationFrame(() => {
      focusIgnitions();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [sceneReady, run.id, ignitionCoordinatesKey, behavior.status]);

  useEffect(() => {
    if (!sceneReady) return;
    const frame = window.requestAnimationFrame(() => sceneControllerRef.current?.resize());
    return () => window.cancelAnimationFrame(frame);
  }, [sceneControllerRef, sceneReady, sceneExpanded]);

  const charts =
    behavior.status === "ready" ? (
      <PlaybackCharts data={behavior.data} selectedTick={selectedSample?.tick ?? null} />
    ) : behavior.status === "error" ? (
      <Card className="items-center gap-3 px-5 py-8 text-center">
        <AlertCircle aria-hidden="true" className="size-6 text-destructive" />
        <p className="font-medium">Run graphs could not be loaded.</p>
        <p className="text-sm text-muted-foreground">{behavior.message}</p>
        <Button onClick={() => setReloadToken((token) => token + 1)} variant="outline">
          <RefreshCw aria-hidden="true" /> Retry
        </Button>
      </Card>
    ) : (
      <>
        <Card className="space-y-3 px-4 py-4"><Skeleton className="h-5 w-40" /><Skeleton className="h-[190px] w-full" /></Card>
        <Card className="space-y-3 px-4 py-4"><Skeleton className="h-5 w-36" /><Skeleton className="h-[190px] w-full" /></Card>
      </>
    );

  return (
    <section
      aria-label="Run playback and visual analysis"
      className={`grid gap-4 ${sceneExpanded ? "lg:grid-cols-1" : "lg:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.8fr)]"}`}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <Card
          className={`relative gap-0 overflow-hidden bg-muted py-0 ${sceneExpanded ? "h-[75dvh] min-h-96" : "h-[clamp(20rem,calc(100dvh-19rem),36rem)]"}`}
          ref={sceneCardRef}
        >
          <div className="absolute inset-x-0 top-0 bottom-20">{sceneSlot}</div>
          <SimulationOverlay points={run.ignitionPoints} result={selectedSample?.result} />
          <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-2">
            <Badge variant="secondary"><MapPin aria-hidden="true" /> {run.regionName}</Badge>
            <Badge variant="secondary"><Flame aria-hidden="true" /> {run.ignitionPoints.length} ignition {run.ignitionPoints.length === 1 ? "point" : "points"}</Badge>
          </div>
          <Button
            aria-label={sceneExpanded ? "Restore scene size" : "Expand scene"}
            className="absolute right-3 top-3 z-20 shadow-md"
            onClick={() => {
              pendingSceneBoundsRef.current = sceneCardRef.current?.getBoundingClientRect() ?? null;
              setSceneExpanded((expanded) => !expanded);
            }}
            size="icon"
            title={sceneExpanded ? "Restore scene size" : "Expand scene"}
            variant="secondary"
          >
            {sceneExpanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          </Button>
          <Card
            aria-label="Simulation timeline"
            surface="panel"
            className="absolute inset-x-3 bottom-3 z-10 flex-row items-center gap-3 px-3 py-2"
          >
            <Button
              aria-label={playing ? "Pause playback" : "Play playback"}
              disabled={sampleCount < 2}
              onClick={() => {
                if (!playing && sampleIndex >= sampleCount - 1) setSampleIndex(0);
                setPlaying((current) => !current);
              }}
              className="size-11"
              size="icon"
              variant="secondary"
            >
              {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </Button>
            <Slider
              aria-label="Simulation playback tick"
              className="min-w-0 flex-1"
              disabled={sampleCount < 2}
              max={Math.max(0, sampleCount - 1)}
              onValueChange={([value]) => {
                setPlaying(false);
                setSampleIndex(value ?? 0);
              }}
              step={1}
              value={[Math.min(sampleIndex, Math.max(0, sampleCount - 1))]}
            />
            <span className="whitespace-nowrap text-sm font-medium tabular-nums">
              {selectedSample ? `Tick ${selectedSample.tick}` : "No ticks"}
            </span>
          </Card>
        </Card>

        {selectedSample && <RunComparison apiUrl={apiUrl} theme={theme} runs={runs} run={run} sample={selectedSample} />}
        <p className="text-xs text-muted-foreground">Numbers mark ignition sources. The dashed outline shows the affected area at the selected tick.</p>
      </div>

      <div className={`grid gap-4 ${sceneExpanded ? "lg:grid-cols-2" : "grid-cols-1"}`}>
        {charts}
      </div>
    </section>
  );
}
