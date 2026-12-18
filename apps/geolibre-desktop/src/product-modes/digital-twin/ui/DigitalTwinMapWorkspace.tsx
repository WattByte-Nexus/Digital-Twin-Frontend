import { SpanProfile } from "./SpanProfile";
import { TwinWidgets, useTwinWidgets } from "./TwinWidgets";
import { TwinViews } from "./TwinViews";
import { TERRAIN_SOURCE } from "../scene/terrain/terrain";
import { DataPreviewLegend } from "./data/DataPreviewLegend";
import { LivePhysicsPopover } from "./LivePhysicsPopover";
import {
  Button,
  ButtonGroup,
  MapToolButton,
  Separator,
  TooltipProvider,
  toast,
  DigitalTwinReferenceControls,
  DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS,
  DEFAULT_DIGITAL_TWIN_SURVEY_VISIBILITY,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  DEFAULT_WEATHER_SETTINGS,
  DigitalTwinMonitoringStatus,
  DigitalTwinSidebar,
  DigitalTwinTopbar,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  WeatherSettingsFloatingPanel,
  type DigitalTwinDestination,
  type DigitalTwinOperator,
  type DigitalTwinRegion,
  type WeatherSettingsValue,
} from "@geolibre/ui";
import {
  Check,
  CloudSun,
  Compass,
  FlaskConical,
  History,
  Map as MapIcon,
  Maximize,
  Minus,
  Moon,
  Mountain,
  Navigation2,
  Plus,
  Radio,
  Sun,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { defaultDigitalTwinApiUrl, signOutDigitalTwin } from "../../../lib/digital-twin-api";
import {
  checkDigitalTwinEngineHealth,
  fetchLatestDigitalTwinWeather,
  type DigitalTwinWeatherDataset,
  type DigitalTwinEngineHealth,
  type DigitalTwinWeatherFreshness,
} from "../../../lib/digital-twin-status";
import { fetchDigitalTwinLiveWeather } from "../../../lib/digital-twin-live-weather";
import {
  selectAuthorizedDigitalTwinRegions,
} from "../../../lib/digital-twin-runs";
import { submitDigitalTwinRunRequest } from "../../../lib/digital-twin-scenarios";
import { NativeDataAdministration } from "./data/NativeDataAdministration";
import { useDigitalTwinRunCatalog } from "./use-digital-twin-run-catalog";
import type { DigitalTwinReadyPointCloudDataset } from "../../../lib/digital-twin-point-cloud";
import type { DigitalTwinEarthEngineLayer } from "../../../lib/digital-twin-earth-engine";
import { useTwinPointCloud } from "./use-twin-point-cloud";
import { useTwinSceneAssets } from "./use-twin-scene-assets";
import { APP_VERSION } from "../../../lib/updates";
import { mountainWeatherDateTime } from "../weather-settings-time";
import { type ScenarioRunRequest } from "./simulation-flow";
import { GroundOverlayContext } from "./SimulationOverlay";
import { PersistentTwinSceneHost } from "./PersistentTwinSceneHost";
import { TwinScene } from "../scene/TwinScene";
import { TwinRiskReview } from "./TwinRiskReview";
import { TwinGapLabel } from "./TwinInspection";
import { TwinVisualizationControls } from "./TwinVisualizationControls";
import { reviewCrownGaps } from "../scene/assets/risk-review";
import { INSPECTION_RADIUS, type TwinInspectionMode } from "../scene/assets/inspection-layer";
import type { TwinCoordinate, TwinSceneController, TwinSceneSelection, TwinViewport, TwinVisualizationMode } from "../scene/types";
import type { PointCloudDisplaySampling } from "../scene/point-cloud/geometry";
import { TwinLocalFrame } from "../scene/camera";
import { deriveTwinAssetRelationships } from "../scene/assets/asset-relationships";
import { previewConductorFrame, surveyAssociatedAssets, type TwinNetworkAsset } from "../scene/assets/network-geometry";
import {
  assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, setSceneOffset,
  type TwinSceneObjectId, type TwinSceneOffset,
} from "../scene/object-position";
import { DEFAULT_SCENE_INSPECTOR_WIDTH, sceneObjectImportedPoint, TwinSceneKey, TwinSceneObjectPicker, TwinSceneProperties } from "./TwinSceneObjects";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DEFAULT_TWIN_VIEW_LOCATION, resolveTwinImagerySource, resolveTwinReferenceSource, type TwinBasemap } from "../scene/imagery/source";
import type { ImageryStatus } from "../scene/imagery/types";
import { TwinImageryAttribution, TwinImageryControls } from "./imagery/TwinImageryControls";
import { WorkspaceSearch } from "./WorkspaceSearch";
import { AssetsView } from "./assets/AssetsView";
import { SectionErrorBoundary } from "../../../components/common/error-boundaries";
import { RunsView } from "./views/RunsView";
import { ScenariosView } from "./views/ScenariosView";
import { SettingsView } from "./views/SettingsView";

function assetVisibilityKey(asset: TwinNetworkAsset) {
  return asset.kind === "tree" ? "trees" : asset.kind === "power_pole" ? "poles" : "lines";
}

export type WorkspaceTheme = "light" | "dark";

type WeatherDataLoadState =
  | { status: "disabled" }
  | { status: "loading" }
  | { status: "ready"; regionId: string; dataset: DigitalTwinWeatherDataset | null; freshness: DigitalTwinWeatherFreshness }
  | { status: "error"; error: Error };

type EngineHealthLoadState = "checking" | DigitalTwinEngineHealth;

type LiveWeatherLoadState =
  | { status: "idle" }
  | { status: "loading" }
  | {
      status: "ready";
      condition?: string;
      nearestStation?: Awaited<ReturnType<typeof fetchDigitalTwinLiveWeather>>["nearestStation"];
      observedAt: string;
      readings: Awaited<ReturnType<typeof fetchDigitalTwinLiveWeather>>["readings"];
      unavailableReadingLabels: string[];
    }
  | { status: "error"; error: Error };

const WEATHER_LAUNCHER_SIZE = { width: 44, height: 44 };

function NorthPointer({ viewport }: { viewport: TwinViewport }) {
  const pointer = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const icon = pointer.current;
    if (!icon) return;
    const update = () => {
      icon.style.transform = `rotate(${viewport.pose().alpha + Math.PI / 2}rad)`;
    };
    update();
    return viewport.overlay.subscribe(update);
  }, [viewport]);
  return <Navigation2 ref={pointer} aria-hidden="true" className="fill-current" />;
}

function SceneCameraControls({
  controller,
  theme,
  viewMode,
  onViewModeChange,
}: {
  controller: TwinSceneController | null;
  theme: WorkspaceTheme;
  viewMode: "3d" | "plan";
  onViewModeChange: (mode: "3d" | "plan") => void;
}) {
  return (
    <ButtonGroup aria-label="Scene camera controls" className="rounded-lg bg-muted">
      {(["3d", "plan"] as const).map(mode => {
        const label = mode === "3d" ? "3D" : "Plan";
        return (
          <MapToolButton
            key={mode}
            theme={theme}
            aria-label={`${label} view`}
            aria-pressed={viewMode === mode}
            disabled={!controller}
            onClick={() => onViewModeChange(mode)}
            className="w-11 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-border"
          >
            {label}
          </MapToolButton>
        );
      })}
    </ButtonGroup>
  );
}

function MapToolbarSeparator() {
  return <Separator orientation="vertical" className="hidden h-5 bg-separator @[24rem]/mapbar:block @[42rem]/mapbar:mx-1" />;
}

function seasonForMonth(month: number): string {
  if (month >= 3 && month <= 5) return "Spring";
  if (month >= 6 && month <= 8) return "Summer";
  if (month >= 9 && month <= 11) return "Autumn";
  return "Winter";
}

function applyLiveWeather(
  current: WeatherSettingsValue,
  weather: Awaited<ReturnType<typeof fetchDigitalTwinLiveWeather>>,
): WeatherSettingsValue {
  const observedAt = mountainWeatherDateTime(weather.observedAt);
  const readings = new Map(
    weather.readings.map(presentLiveWeatherReading).map((reading) => [reading.band, reading.value]),
  );
  const readingOrCurrent = (band: string, currentValue: number) =>
    readings.get(band) ?? currentValue;
  return {
    ...current,
    date: observedAt.date,
    hour: observedAt.hour,
    minute: observedAt.minute,
    season: seasonForMonth(observedAt.month),
    temperature:
      weather.temperatureC === undefined
        ? current.temperature
        : Math.round(weather.temperatureC * 10) / 10,
    events: {
      ...current.events,
      wind:
        weather.windSpeedMph === undefined
          ? current.events.wind
          : Math.round(weather.windSpeedMph * 10) / 10,
      windDirection:
        weather.windDirectionDegrees === undefined
          ? current.events.windDirection
          : Math.round(weather.windDirectionDegrees),
      dewPoint: readingOrCurrent("dew_point_c", current.events.dewPoint),
      relativeHumidity: readingOrCurrent("relative_humidity_pct", current.events.relativeHumidity),
      windGust: readingOrCurrent("wind_gust_m_s", current.events.windGust),
      precipitationLastHour: readingOrCurrent(
        "precipitation_last_hour_m",
        current.events.precipitationLastHour,
      ),
      barometricPressure: readingOrCurrent(
        "barometric_pressure_pa",
        current.events.barometricPressure,
      ),
      seaLevelPressure: readingOrCurrent("sea_level_pressure_pa", current.events.seaLevelPressure),
      visibility: readingOrCurrent("visibility_m", current.events.visibility),
    },
  };
}

function liveWeatherStatusText(state: LiveWeatherLoadState): string | undefined {
  if (state.status === "loading") return "Loading live weather from the Digital Twin Engine…";
  if (state.status === "ready") {
    const observedAt = mountainWeatherDateTime(state.observedAt);
    const localTimestamp = `${observedAt.date} ${String(observedAt.hour).padStart(2, "0")}:${String(
      observedAt.minute,
    ).padStart(2, "0")} Mountain Time`;
    const unavailable = state.unavailableReadingLabels.length;
    return unavailable > 0
      ? `Live Engine weather · ${localTimestamp} · ${unavailable} ${
          unavailable === 1 ? "reading" : "readings"
        } unavailable`
      : `Live Engine weather · ${localTimestamp}`;
  }
  if (state.status === "error") return `Live weather unavailable · ${state.error.message}`;
  return undefined;
}

function presentLiveWeatherReading(
  reading: Awaited<ReturnType<typeof fetchDigitalTwinLiveWeather>>["readings"][number],
) {
  const rounded = (value: number, digits = 1) => {
    const scale = 10 ** digits;
    return Math.round(value * scale) / scale;
  };
  switch (reading.band) {
    case "wind_gust_m_s":
      return {
        ...reading,
        label: "Wind gust",
        unit: "mph",
        value: rounded(reading.value * 2.2369362920544),
      };
    case "precipitation_last_hour_m":
      return {
        ...reading,
        label: "Precipitation (last hour)",
        unit: "mm",
        value: rounded(reading.value * 1_000, 2),
      };
    case "barometric_pressure_pa":
      return {
        ...reading,
        label: "Barometric pressure",
        unit: "hPa",
        value: rounded(reading.value / 100),
      };
    case "sea_level_pressure_pa":
      return {
        ...reading,
        label: "Sea-level pressure",
        unit: "hPa",
        value: rounded(reading.value / 100),
      };
    case "visibility_m":
      return {
        ...reading,
        label: "Visibility",
        unit: "km",
        value: rounded(reading.value / 1_000),
      };
    default:
      return { ...reading, value: rounded(reading.value) };
  }
}

function liveWeatherSourceText(state: LiveWeatherLoadState): string | undefined {
  if (state.status !== "ready" || !state.nearestStation) return undefined;
  const station = state.nearestStation;
  const distance = station.distanceKm.toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });
  return `${station.id} · ${distance} km away · ${station.provider} · ${station.qualityStatus}`;
}

export interface DigitalTwinMapWorkspaceProps {
  activeDestination?: DigitalTwinDestination;
  activeRegionId?: string;
  authorizedRegionIds: string[];
  digitalTwinApiUrl?: string;
  location?: string;
  operator?: DigitalTwinOperator;
  organizationName?: string;
  showWeather?: boolean;
  themeMode?: WorkspaceTheme;
  onNavigate?: (destination: DigitalTwinDestination, regionId: string, resourceId?: string) => void;
  canPerform?: (regionId: string, action: string) => boolean;
  onOpenAccount?: () => void;
  onOpenDiagnostics?: () => void;
  onOpenExpertWorkspace?: () => void;
  onToggleTheme?: () => void;
}

export function DigitalTwinMapWorkspace({
  activeDestination: controlledDestination,
  activeRegionId: controlledRegionId,
  authorizedRegionIds,
  digitalTwinApiUrl = defaultDigitalTwinApiUrl(),
  location = "",
  operator = {
    name: "Maya Chen",
    role: "Grid operations supervisor",
    initials: "MC",
  },
  organizationName = "WattByte Nexus",
  showWeather = true,
  themeMode = "light",
  onNavigate,
  canPerform = () => false,
  onOpenAccount,
  onOpenDiagnostics,
  onOpenExpertWorkspace,
  onToggleTheme,
}: DigitalTwinMapWorkspaceProps) {
  const sceneControllerRef = useRef<TwinSceneController | null>(null);
  const sceneParkingHostRef = useRef<HTMLDivElement | null>(null);
  const [sceneContentEl] = useState(() => {
    const element = document.createElement("div");
    element.className = "contents";
    return element;
  });
  const [sceneStarted, setSceneStarted] = useState(false);
  const activateScene = useCallback(() => setSceneStarted(true), []);
  const setSceneParkingHost = useCallback(
    (host: HTMLDivElement | null) => {
      sceneParkingHostRef.current = host;
      if (host && !sceneContentEl.isConnected) host.replaceChildren(sceneContentEl);
    },
    [sceneContentEl],
  );
  const [weatherData, setWeatherData] = useState<WeatherDataLoadState>({
    status: showWeather ? "loading" : "disabled",
  });
  const [engineHealth, setEngineHealth] = useState<EngineHealthLoadState>("checking");
  const [surface, setSurface] = useState<Exclude<TwinBasemap, "none">>("satellite");
  const [isolated, setIsolated] = useState(false);
  const basemap = isolated ? "none" : surface;
  function setBasemap(next: TwinBasemap) {
    if (next !== "none") setSurface(next);
    setIsolated(next === "none");
  }
  const [imagerySource, setImagerySource] = useState(() => resolveTwinImagerySource("satellite"));
  const [referenceSource, setReferenceSource] = useState(() => resolveTwinReferenceSource());
  const [surveyVisibility, setSurveyVisibility] = useState(DEFAULT_DIGITAL_TWIN_SURVEY_VISIBILITY);
  const [hoveredAssetId, setHoveredAssetId] = useState<TwinSceneObjectId | null>(null);
  const [groundScanByRegion, setGroundScanByRegion] = useState<Record<string, boolean>>({ "golden-co": false });
  const [surveyCenter, setSurveyCenter] = useState<TwinCoordinate>();
  const [scanSampling, setScanSampling] = useState<{ version: string; statistics: PointCloudDisplaySampling }>();
  const [pointCloudPhase, setPointCloudPhase] = useState<"disabled" | "loading" | "ready" | "error">("disabled");
  const [pointCloudRetryGeneration, setPointCloudRetryGeneration] = useState(0);
  const [referenceSettings, setReferenceSettings] = useState(DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS);
  const [referenceStatus, setReferenceStatus] = useState<ImageryStatus["phase"]>("loading");
  const [referenceRetryGeneration, setReferenceRetryGeneration] = useState(0);
  const [imageryRetryGeneration, setImageryRetryGeneration] = useState(0);
  const [terrainEnabled, setTerrainEnabled] = useState(true);
  const [terrainRetryGeneration, setTerrainRetryGeneration] = useState(0);
  const [terrainStatus, setTerrainStatus] = useState<ImageryStatus["phase"]>("loading");
  // Tile counters stay on the scene for diagnostics. The workspace only renders
  // phase changes, not every tile completion during navigation.
  const [imageryStatus, setImageryStatus] = useState<ImageryStatus["phase"]>("loading");
  useEffect(() => {
    const refresh = () => {
      const source = resolveTwinImagerySource(basemap);
      setImagerySource((current) => current?.urlTemplate === source?.urlTemplate ? current : source);
      const references = basemap === "none" ? null : resolveTwinReferenceSource();
      setReferenceSource(current => current?.urlTemplate === references?.urlTemplate ? current : references);
    };
    // Mount may follow the runtime environment provider's initial settings load.
    refresh();
    window.addEventListener("geolibre:runtime-env-change", refresh);
    return () => window.removeEventListener("geolibre:runtime-env-change", refresh);
  }, [basemap]);
  const [visualizationMode, setVisualizationMode] = useState<TwinVisualizationMode>("realistic");
  const [rawPoints, setRawPoints] = useState(false);
  const [inspectionRadius, setInspectionRadius] = useState(INSPECTION_RADIUS.initial);
  const [inspectionChoice, setInspectionChoice] = useState<TwinInspectionMode>();
  const [viewMode, setViewMode] = useState<"3d" | "plan">("3d");
  const [activeThemeMode, setActiveThemeMode] = useState(themeMode);
  const [sceneInspectorWidth, setSceneInspectorWidth] = useState(DEFAULT_SCENE_INSPECTOR_WIDTH);
  const [localRegionId, setLocalRegionId] = useState(
    controlledRegionId ?? authorizedRegionIds[0] ?? "",
  );
  const [localDestination, setLocalDestination] = useState<DigitalTwinDestination>("live");
  const [section, setSection] = useState<"settings" | "data" | null>(null);
  const settingsOpen = section === "settings";
  const dataOpen = section === "data";
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [assetSearch, setAssetSearch] = useState({ query: "", revision: 0 });
  const [mapTarget, setMapTarget] = useState<Pick<TwinNetworkAsset, "regionId" | "assetId"> | null>(null);
  const [scenarioDirty, setScenarioDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [scenarioBuilderOpen, setScenarioBuilderOpen] = useState(false);
  const activeRegionId = controlledRegionId ?? localRegionId;
  const activeDestination = controlledDestination ?? localDestination;
  const showLiveSceneChrome =
    !settingsOpen &&
    !dataOpen &&
    (activeDestination === "live" || (activeDestination === "scenarios" && scenarioBuilderOpen));
  const [weatherSettings, setWeatherSettings] = useState<WeatherSettingsValue>(() => ({
    ...DEFAULT_WEATHER_SETTINGS,
    events: { ...DEFAULT_WEATHER_SETTINGS.events },
  }));
  const weatherSettingsRef = useRef(weatherSettings);
  const [liveWeather, setLiveWeather] = useState<LiveWeatherLoadState>({
    status: "idle",
  });
  const [sceneController, setSceneController] = useState<TwinViewport | null>(null);
  const [sceneError, setSceneError] = useState<Error | null>(null);

  const [dialog, setDialog] = useState<"search" | "commands" | null>(null);
  const [scenarioCreationRequest, setScenarioCreationRequest] = useState(0);
  const handleBuilderOpenChange = useCallback((open: boolean) => {
    setScenarioBuilderOpen(open);
    if (open) setScenarioCreationRequest(0);
  }, []);
  const {
    catalog: runCatalog,
    error: runCatalogError,
    isLoading: runCatalogLoading,
    lastSuccessAt: runCatalogLastSuccessAt,
    refresh: refreshRunCatalog,
  } = useDigitalTwinRunCatalog(digitalTwinApiUrl);
  const authorizedCatalogRegions = useMemo(
    () => selectAuthorizedDigitalTwinRegions(runCatalog.regions, authorizedRegionIds),
    [authorizedRegionIds, runCatalog.regions],
  );
  const authorizedCatalogRegionIds = useMemo(
    () => new Set(authorizedCatalogRegions.map((region) => region.id)),
    [authorizedCatalogRegions],
  );
  const regions = useMemo<Array<DigitalTwinRegion & { status: "draft" | "published" }>>(
    () =>
      authorizedCatalogRegions.map((region) => ({
        id: region.id,
        name: region.name,
        description: `${region.name} operational area`,
        status: region.status,
        bounds: region.bounds,
      })),
    [authorizedCatalogRegions],
  );
  const authorizedRuns = useMemo(
    () => runCatalog.runs.filter((run) => authorizedCatalogRegionIds.has(run.regionId)),
    [authorizedCatalogRegionIds, runCatalog.runs],
  );
  const activeCatalogRegion = authorizedCatalogRegions.find(
    (region) => region.id === activeRegionId,
  );
  const sceneAssets = useTwinSceneAssets(digitalTwinApiUrl, activeCatalogRegion?.id, showLiveSceneChrome || dialog === "search");

  const [dataPreview, setDataPreview] = useState<{
    apiUrl: string;
    layer: DigitalTwinReadyPointCloudDataset | DigitalTwinEarthEngineLayer;
  }>();
  const layer = dataPreview?.apiUrl === digitalTwinApiUrl && dataPreview.layer.regionId === activeCatalogRegion?.id
    ? dataPreview.layer : undefined;
  const raster = layer && "layerId" in layer ? layer : undefined;
  const [rasterOpacity, setRasterOpacity] = useState(1);
  const [rasterGradient, setRasterGradient] = useState("");
  const [rasterPhase, setRasterPhase] = useState<ImageryStatus["phase"]>("loading");
  const chosenSurvey = layer && "datasetId" in layer ? layer : undefined;
  const [previewGroundScan, setPreviewGroundScan] = useState(false);
  const includeGroundScan = chosenSurvey ? previewGroundScan : groundScanByRegion[activeRegionId] ?? true;
  const activeSurvey = useTwinPointCloud(digitalTwinApiUrl, activeCatalogRegion?.id, showLiveSceneChrome && !chosenSurvey);
  const survey = chosenSurvey
    ? { ...activeSurvey, loading: false, error: null, dataset: chosenSurvey }
    : activeSurvey;
  const [surveyInspectionRegionId, setSurveyInspectionRegionId] = useState<string>();
  const pointCloudDataset = useMemo(() => survey.dataset ? {
    ...survey.dataset,
    includeGroundScan,
    tilesetUrl: includeGroundScan ? new URL("full/tileset.json", survey.dataset.tilesetUrl).href : survey.dataset.tilesetUrl,
  } : null, [survey.dataset, includeGroundScan]);
  const activeScanSampling = includeGroundScan && scanSampling?.version === pointCloudDataset?.version ? scanSampling?.statistics : undefined;
  const interactionEnabled = showLiveSceneChrome && activeDestination === "live";
  const widgets = useTwinWidgets();
  const [focusMode, setFocusMode] = useState(false);
  const focused = interactionEnabled && focusMode;
  const viewsKey = JSON.stringify(["nexus.views", organizationName, activeRegionId]);
  useEffect(() => { if (!interactionEnabled) setFocusMode(false); }, [interactionEnabled]);
  const surveyScope = surveyVisibility.pointCloud && interactionEnabled
    && activeCatalogRegion?.id === surveyInspectionRegionId ? survey.dataset?.datasetId : undefined;
  const networkAssets = useMemo(() => {
    if (!surveyScope) return sceneAssets.assets;
    const associated = surveyAssociatedAssets(sceneAssets.assets, surveyScope);
    return associated.length ? associated : sceneAssets.assets;
  }, [sceneAssets.assets, surveyScope]);
  const powerLines = useMemo(() => networkAssets.filter(asset => asset.kind === "power_line"), [networkAssets]);
  const sceneIdentity = JSON.stringify([digitalTwinApiUrl, activeCatalogRegion?.id, survey.dataset?.datasetId, survey.dataset?.version]);
  const [preview, setPreview] = useState({
    sceneIdentity,
    offsets: EMPTY_SCENE_OFFSETS,
    excludedTrees: [] as string[],
    selection: null as TwinSceneSelection | null,
    // Keep the same reference asset while moving the selected object.
    measuredAssetId: undefined as string | undefined,
    moving: false,
  });
  if (preview.sceneIdentity !== sceneIdentity) {
    setInspectionChoice(undefined);
    setPreview({ sceneIdentity, excludedTrees: [], offsets: EMPTY_SCENE_OFFSETS, selection: null, measuredAssetId: undefined, moving: false });
  }
  const mode = interactionEnabled ? visualizationMode : "realistic";
  const baselineReview = useMemo(() => mode === "risk"
    ? reviewCrownGaps(networkAssets, preview.offsets, inspectionRadius) : undefined,
  [mode, networkAssets, preview.offsets, inspectionRadius]);
  const riskReview = useMemo(() => {
    if (!baselineReview || !preview.excludedTrees.length) return baselineReview;
    const excluded = new Set(preview.excludedTrees);
    return reviewCrownGaps(networkAssets.filter(asset => asset.kind !== "tree" || !excluded.has(asset.assetId)),
      preview.offsets, inspectionRadius);
  }, [baselineReview, networkAssets, preview.excludedTrees, preview.offsets, inspectionRadius]);
  const selection = interactionEnabled ? preview.selection : null;
  const selectedObject = selection?.id === "survey"
    ? survey.dataset
    : selection && networkAssets.find(asset => assetSceneId(asset.assetId) === selection.id);
  const selectedOffset = selection ? preview.offsets.get(selection.id) ?? IMPORTED_POSITION : IMPORTED_POSITION;
  const hoveredAsset = hoveredAssetId ? networkAssets.find(asset => assetSceneId(asset.assetId) === hoveredAssetId) : undefined;
  const shouldFocusRelatedInspector = useRef(false);
  const focusRelatedInspectorTitle = useCallback((heading: HTMLHeadingElement | null) => {
    if (!heading || !shouldFocusRelatedInspector.current) return;
    shouldFocusRelatedInspector.current = false;
    heading.focus({ preventScroll: true });
  }, []);

  const selectedAsset = selectedObject && "kind" in selectedObject ? selectedObject : undefined;
  const relationships = useMemo(() => selectedAsset
    ? deriveTwinAssetRelationships(networkAssets, selectedAsset, preview.offsets, preview.measuredAssetId)
    : undefined, [networkAssets, selectedAsset, preview.offsets, preview.measuredAssetId]);
  const measuredPair = preview.measuredAssetId === undefined
    ? relationships?.nearest[0]
    : relationships?.nearest.find(pair => pair.asset.assetId === preview.measuredAssetId);
  const inspectionMode = inspectionChoice ?? (mode === "risk" && selectedAsset?.kind === "power_line" ? "clearance" : "gap");
  const windContext = useMemo(() => {
    if (!showWeather || !measuredPair) return undefined;
    const { wind: mph, windDirection } = weatherSettings.events;
    if (weatherSettings.mode === "manual") return { mph, towards: windDirection, source: "Manual wind" };
    if (liveWeather.status !== "ready") return undefined;
    const readings = new Map(liveWeather.readings.map(r => [r.band, r.value]));
    const from = readings.get("wind_direction");
    const towards = readings.get("wind_towards_direction") ?? (from === undefined ? undefined : (from + 180) % 360);
    if (towards === undefined || !readings.has("wind_velocity")) return undefined;
    return { mph, towards, source: "Observed " + new Date(liveWeather.observedAt).toLocaleString() };
  }, [showWeather, measuredPair, liveWeather, weatherSettings]);
  const measurement = useMemo(() => {
    if (!selectedAsset || !measuredPair || !surveyVisibility[assetVisibilityKey(selectedAsset)]
      || !surveyVisibility[assetVisibilityKey(measuredPair.asset)]) return null;
    return {
      start: measuredPair.current.from, end: measuredPair.current.to, distanceM: measuredPair.current.distanceM,
      inspection: {
        selected: selectedAsset, related: measuredPair.asset, offsets: preview.offsets,
        mode: inspectionMode, radiusM: inspectionRadius, wind: windContext,
      },
      assetIds: [assetSceneId(selectedAsset.assetId), assetSceneId(measuredPair.asset.assetId)],
    };
  }, [selectedAsset, measuredPair, surveyVisibility, preview.offsets, inspectionMode, inspectionRadius, windContext]);

  function selectSceneObject(next: TwinSceneSelection | null) {
    if (next?.id !== preview.selection?.id) setInspectionChoice(undefined);
    setPreview(current => ({
      ...current,
      selection: next,
      measuredAssetId: current.selection?.id === next?.id ? current.measuredAssetId : undefined,
      moving: current.selection?.id === next?.id && current.moving,
    }));
  }

  function moveSceneObject(id: TwinSceneObjectId, offset: TwinSceneOffset) {
    setPreview(current => {
      if (current.sceneIdentity !== sceneIdentity) return current;
      const offsets = setSceneOffset(current.offsets, id, offset);
      return offsets === current.offsets ? current : {
        ...current, offsets,
        measuredAssetId: current.measuredAssetId === undefined ? measuredPair?.asset.assetId : current.measuredAssetId,
      };
    });
  }

  function setSceneMoveMode(moving: boolean) {
    setPreview(current => ({ ...current, moving }));
  }

  function inspectSceneObject(id: TwinSceneObjectId, object: Parameters<typeof sceneObjectImportedPoint>[0]) {
    const spanFrame = "kind" in object && object.kind === "power_line" ? previewConductorFrame(object, preview.offsets) : undefined;
    const treeCenter = "kind" in object && object.kind === "tree" && !object.segmentation ? sceneController?.treeCenter(id) : undefined;
    const importedPoint = spanFrame?.importedPoint ?? treeCenter ?? sceneObjectImportedPoint(object, surveyCenter);
    selectSceneObject({ id, importedPoint });
    if ("datasetId" in object) {
      focusSurvey();
      return;
    }
    setSurveyVisibility(current => ({ ...current, [assetVisibilityKey(object)]: true }));
    if (object.kind === "power_line") {
      if (spanFrame) sceneControllerRef.current?.focusBounds(spanFrame.bounds, spanFrame.elevation);
      return;
    }
    const frame = new TwinLocalFrame(importedPoint);
    const offset = preview.offsets.get(id) ?? IMPORTED_POSITION;
    const coordinate = frame.toCoordinate(new Vector3(offset.east, offset.up, offset.north));
    const { longitude, latitude } = coordinate;
    sceneControllerRef.current?.focusBounds({
      west: longitude - 0.00012, south: latitude - 0.00012,
      east: longitude + 0.00012, north: latitude + 0.00012,
    }, coordinate.elevation);
  }

  function scopeSurveyAssets() {
    setSurveyInspectionRegionId(activeCatalogRegion?.id);
  }

  function focusSurvey() {
    if (!survey.dataset) return;
    if (interactionEnabled) {
      scopeSurveyAssets();
      setSurveyVisibility(current => current.pointCloud ? current : { ...current, pointCloud: true });
    }
    const [west, south, east, north] = survey.dataset.bounds;
    const point = sceneObjectImportedPoint(survey.dataset, surveyCenter);
    const offset = preview.offsets.get("survey") ?? IMPORTED_POSITION;
    const center = new TwinLocalFrame(point).toCoordinate(new Vector3(offset.east, offset.up, offset.north));
    sceneControllerRef.current?.focusBounds({ west, south, east, north }, center.elevation);
    sceneControllerRef.current?.focusLocation(center);
  }
  const surveyStatus = !activeCatalogRegion ? "Select a published region to load its survey"
    : survey.loading ? "Checking published survey…"
    : !survey.dataset ? survey.result?.status === "none" ? "No survey published for this region"
      : survey.result?.status === "queued" ? "Survey build queued"
      : survey.result?.status === "building" ? "Survey build in progress"
      : survey.result?.status === "failed" ? "Survey build failed" : "Survey unavailable"
    : !surveyVisibility.pointCloud ? "Point cloud hidden"
    : pointCloudPhase === "loading" ? "Streaming visible survey tiles…"
    : pointCloudPhase === "error" ? "Some survey tiles could not load"
    : "Published survey ready";
  const retrySurvey = () => { survey.retry(); setPointCloudRetryGeneration(value => value + 1); };
  const scanLoading = surveyVisibility.pointCloud && (survey.loading || pointCloudPhase === "loading");
  const scanLabel = includeGroundScan ? "RGB scan" : "Tree crowns";
  const scanStatus = !surveyVisibility.pointCloud ? `${scanLabel} hidden`
    : scanLoading ? `Streaming ${scanLabel.toLowerCase()}…`
    : pointCloudPhase === "error" || survey.error ? `${scanLabel} incomplete`
    : survey.dataset && pointCloudPhase === "ready" ? `${scanLabel} ready`
    : survey.dataset ? `Preparing ${scanLabel.toLowerCase()}…` : "No published scan";

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    const checkHealth = () => {
      void checkDigitalTwinEngineHealth(digitalTwinApiUrl, {
        signal: controller.signal,
      }).then(
        (health) => {
          if (!disposed) setEngineHealth(health);
        },
        (cause: unknown) => {
          if (disposed || (cause instanceof Error && cause.name === "AbortError")) return;
          setEngineHealth("offline");
        },
      );
    };
    setEngineHealth("checking");
    checkHealth();
    const interval = window.setInterval(checkHealth, 60_000);
    return () => {
      disposed = true;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [digitalTwinApiUrl]);
  const [scenePanelContainer, setScenePanelContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    setActiveThemeMode(themeMode);
  }, [themeMode]);

  const handleSceneReady = useCallback((controller: TwinViewport | null) => {
    sceneControllerRef.current = controller;
    setSceneController(controller);
    if (controller) {
      setSceneError(null);
      controller.setActive(sceneContentEl.parentElement !== sceneParkingHostRef.current);
    }
  }, [sceneContentEl]);

  const handleWeatherSettingsChange = useCallback((nextValue: WeatherSettingsValue) => {
    weatherSettingsRef.current = nextValue;
    setWeatherSettings(nextValue);
  }, []);

  useEffect(() => {
    if (weatherSettings.mode !== "auto") {
      setLiveWeather({ status: "idle" });
      return;
    }
    if (!showWeather || !sceneController || !activeRegionId) return;

    if (weatherData.status === "error") {
      setLiveWeather({ status: "error", error: weatherData.error });
      return;
    }
    if (weatherData.status !== "ready" || weatherData.regionId !== activeRegionId) {
      setLiveWeather({ status: "loading" });
      return;
    }
    if (!weatherData.dataset) {
      setLiveWeather({ status: "error", error: new Error("No usable weather observations.") });
      return;
    }

    const controller = new AbortController();
    const center = sceneController.getCenter();
    setLiveWeather((current) => (current.status === "ready" ? current : { status: "loading" }));
    void fetchDigitalTwinLiveWeather(
      digitalTwinApiUrl,
      activeRegionId,
      weatherData.dataset,
      {
        longitude: center.longitude,
        latitude: center.latitude,
      },
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) },
    ).then(
      (weather) => {
        if (controller.signal.aborted) return;
        const current = weatherSettingsRef.current;
        if (current.mode !== "auto") return;
        handleWeatherSettingsChange(applyLiveWeather(current, weather));
        setLiveWeather({
          status: "ready",
          condition: weather.condition,
          nearestStation: weather.nearestStation,
          observedAt: weather.observedAt,
          readings: weather.readings,
          unavailableReadingLabels: weather.unavailableReadingLabels,
        });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setLiveWeather({
          status: "error",
          error: cause instanceof Error ? cause : new Error("Live weather request failed."),
        });
      },
    );
    return () => controller.abort();
  }, [
    activeRegionId,
    digitalTwinApiUrl,
    handleWeatherSettingsChange,
    sceneController,
    showWeather,
    weatherData,
    weatherSettings.mode,
  ]);

  useEffect(() => {
    if (!showWeather) {
      setWeatherData({ status: "disabled" });
      return;
    }
    if (!activeRegionId) {
      setWeatherData({
        status: "error",
        error: new Error("No active region selected."),
      });
      return;
    }
    const controller = new AbortController();
    setWeatherData({ status: "loading" });
    const refresh = () => {
      void fetchLatestDigitalTwinWeather(digitalTwinApiUrl, activeRegionId, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      }).then(
        (result) => {
          if (!controller.signal.aborted) {
            setWeatherData({ status: "ready", regionId: activeRegionId, ...result });
          }
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          setWeatherData({
            status: "error",
            error: cause instanceof Error ? cause : new Error("Weather data request failed."),
          });
        },
      );
    };
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [activeRegionId, digitalTwinApiUrl, showWeather]);

  const monitoringStatus = useMemo(() => {
    if (engineHealth === "checking") {
      return {
        label: "Connecting",
        detail: "Checking Engine",
        tone: "degraded" as const,
      };
    }
    if (engineHealth === "offline") {
      return {
        label: "Offline",
        detail: "Engine health check failed",
        tone: "offline" as const,
      };
    }
    if (engineHealth === "degraded") {
      return {
        label: "Degraded",
        detail: "Engine is not ready",
        tone: "degraded" as const,
      };
    }
    if (sceneAssets.phase === "error") {
      return {
        label: "Degraded",
        detail: sceneAssets.assets.length ? "Asset refresh failed · Showing last loaded assets" : "Region assets unavailable",
        tone: "degraded" as const,
      };
    }
    if (sceneAssets.phase === "loading") {
      return { label: "Loading", detail: "Region assets", tone: "degraded" as const };
    }
    if (weatherData.status === "loading") {
      return {
        label: "Loading",
        detail: "Weather data",
        tone: "degraded" as const,
      };
    }
    if (weatherData.status === "error") {
      return {
        label: "Degraded",
        detail: "Weather data unavailable",
        tone: "degraded" as const,
      };
    }
    if (weatherData.status === "ready" && weatherData.freshness.status !== "current") {
      const observedAt = weatherData.freshness.observedAt;
      return {
        label: observedAt ? "Stale weather" : "Weather unavailable",
        observedAt,
        detail: observedAt
          ? "Live conditions may have changed since this observation. Check the weather before using these readings."
          : "No usable observations",
        tone: "degraded" as const,
      };
    }
    return {
      label: "Current",
      detail:
        weatherData.status === "ready"
          ? "Weather data loaded"
          : "Engine connected · Weather disabled",
      tone: "current" as const,
    };
  }, [engineHealth, weatherData, sceneAssets.phase, sceneAssets.assets.length]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || (target instanceof Element && target.closest('[role="dialog"]'))) return;
      const isEditableTarget =
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches("input, textarea, select, [role='textbox']"));
      const isCommandShortcut = event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey);
      const isSearchShortcut =
        event.key === "/" &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !isEditableTarget;

      if (!isEditableTarget && interactionEnabled && !event.metaKey && !event.ctrlKey && !event.altKey
        && (event.key.toLowerCase() === "f" || (focused && event.key === "Escape"))) {
        event.preventDefault();
        if (!event.repeat) {
          setWeatherOpen(false);
          setFocusMode(current => !current);
        }
        return;
      }
      if (isCommandShortcut) {
        event.preventDefault();
        setDialog("commands");
      } else if (isSearchShortcut) {
        event.preventDefault();
        setDialog("search");
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [interactionEnabled, focused]);

  const changeViewMode = (mode: "3d" | "plan") => {
    setViewMode(mode);
    sceneControllerRef.current?.setViewMode(mode);
  };
  const selectedRegionBounds = activeCatalogRegion?.bounds;
  const frameViewLabel = selectedRegionBounds ? "Zoom to selected region" : "Reset map view";
  const zoomIn = () => sceneControllerRef.current?.zoomBy(1.25);
  const zoomOut = () => sceneControllerRef.current?.zoomBy(0.8);
  const frameView = () => {
    setSurveyInspectionRegionId(undefined);
    if (selectedRegionBounds) sceneControllerRef.current?.focusBounds(selectedRegionBounds);
    else sceneControllerRef.current?.resetView(DEFAULT_TWIN_VIEW_LOCATION);
  };

  const runCommand = (action: () => void) => {
    setDialog(null);
    action();
  };

  const commitNavigation = (
    destination: DigitalTwinDestination,
    resourceId?: string,
    regionId = activeRegionId,
  ) => {
    setSection(null);
    setWeatherOpen(false);
    setMapTarget(null);
    if (destination !== "assets") setAssetSearch({ query: "", revision: 0 });
    if (regionId !== activeRegionId) {
      setDataPreview(current => current?.layer.regionId === regionId ? current : undefined);
      setLocalRegionId(regionId);
    }
    setLocalDestination(destination);
    onNavigate?.(destination, regionId, resourceId);
  };

  const closeSection = () => {
    setSection(null);
    requestAnimationFrame(() => {
      const active = document.querySelector<HTMLElement>('[data-sidebar="menu-button"][aria-current="page"]');
      (active ?? document.querySelector<HTMLElement>('[data-sidebar="trigger"]'))?.focus();
    });
  };

  const requestWorkspaceChange = (action: () => void) => {
    if (scenarioDirty) setPendingLeave(() => action);
    else action();
  };
  const navigateTo = (destination: DigitalTwinDestination, resourceId?: string) => {
    if (destination === "scenarios" && activeDestination === destination && scenarioBuilderOpen && !section) return;
    requestWorkspaceChange(() => commitNavigation(destination, resourceId));
  };

  const launchSimulation = async (request: ScenarioRunRequest, idempotencyKey: string) => {
    if (!canPerform(request.regionId, "runs:submit")) throw new Error("Run submission is not available for this region.");
    const submission = await submitDigitalTwinRunRequest(digitalTwinApiUrl, request, {
      idempotencyKey,
    });
    refreshRunCatalog();
    setScenarioDirty(false);
    commitNavigation("runs", submission.runId, request.regionId);
  };

  const selectRegion = (regionId: string) => {
    if (!authorizedCatalogRegionIds.has(regionId)) return;
    requestWorkspaceChange(() => commitNavigation(activeDestination, undefined, regionId));
  };

  const showAssetOnMap = (asset: TwinNetworkAsset) => {
    if (!authorizedCatalogRegionIds.has(asset.regionId)) return;
    commitNavigation("live", undefined, asset.regionId);
    setDataPreview(undefined);
    setSurveyInspectionRegionId(undefined);
    setMapTarget({ regionId: asset.regionId, assetId: asset.assetId });
  };

  // Opening a catalog item may first have to mount the map and load a different region.
  const inspectMapTarget = useEffectEvent((asset: TwinNetworkAsset) => {
    shouldFocusRelatedInspector.current = true;
    setSurveyInspectionRegionId(undefined);
    inspectSceneObject(assetSceneId(asset.assetId), asset);
    setMapTarget(null);
  });
  useEffect(() => {
    if (!mapTarget || !interactionEnabled || activeRegionId !== mapTarget.regionId ||
      !sceneController || survey.loading || sceneAssets.phase === "loading") return;
    const frame = requestAnimationFrame(() => {
      const asset = sceneAssets.assets.find(item => item.assetId === mapTarget.assetId);
      if (asset) inspectMapTarget(asset);
      else {
        setMapTarget(null);
        toast.error("This asset is unavailable on the map.");
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [mapTarget, interactionEnabled, activeRegionId, sceneController, survey.loading, sceneAssets.phase, sceneAssets.assets]);

  const openDataPreview = (descriptor: DigitalTwinReadyPointCloudDataset | DigitalTwinEarthEngineLayer) => {
    const { regionId } = descriptor;
    if (!authorizedCatalogRegionIds.has(regionId)) return;
    setDataPreview({ apiUrl: digitalTwinApiUrl, layer: descriptor });
    if ("datasetId" in descriptor) {
      setSurveyVisibility(current => ({ ...current, pointCloud: true }));
      setPreviewGroundScan(false);
      setSurveyInspectionRegionId(regionId);
    } else {
      setRasterGradient("");
      setRasterOpacity(Math.max(0, Math.min(1, descriptor.style.opacity ?? 1)));
      setRasterPhase("loading");
      setIsolated(false);
    }
    commitNavigation("live", undefined, regionId);
  };

  const focusDataPreview = useEffectEvent(() => {
    if (!layer || !sceneController) return;
    if ("datasetId" in layer) {
      const [west, south, east, north] = layer.bounds;
      sceneController.focusBounds({ west, south, east, north }, surveyCenter?.elevation);
    } else if (activeCatalogRegion?.bounds) sceneController.focusBounds(activeCatalogRegion.bounds);
  });
  const previewReady = Boolean(sceneController && layer && (!chosenSurvey || surveyCenter));
  useEffect(() => {
    if (!previewReady || !interactionEnabled) return;
    const frame = requestAnimationFrame(() => focusDataPreview());
    return () => cancelAnimationFrame(frame);
  }, [layer, previewReady, interactionEnabled]);

  const toggleTheme = () => {
    setActiveThemeMode((current) => (current === "light" ? "dark" : "light"));
    onToggleTheme?.();
  };

  const sceneWorld = (
    <div
      className="@container/scene relative min-h-0 flex-1 overflow-hidden bg-background"
      ref={setScenePanelContainer}
    >
      <TwinScene
        regionId={activeRegionId}
        bounds={activeCatalogRegion?.bounds}
        theme={activeThemeMode}
        viewMode={viewMode}
        visualizationMode={mode}
        rawPoints={interactionEnabled && rawPoints && Boolean(survey.dataset)}
        riskReview={riskReview}
        weather={showWeather && interactionEnabled ? weatherSettings : undefined}
        networkAssets={networkAssets}
        assetPhase={sceneAssets.phase}
        objectOffsets={interactionEnabled ? preview.offsets : EMPTY_SCENE_OFFSETS}
        measurement={measurement}
        selectedObject={selectedObject ? selection : null}
        moveSelectedObject={interactionEnabled && !focused && preview.moving}
        onObjectSelect={interactionEnabled && !focused ? selectSceneObject : undefined}
        onAssetHover={interactionEnabled && !focused ? setHoveredAssetId : undefined}
        onObjectMove={interactionEnabled ? moveSceneObject : undefined}
        onObjectMoveCancel={interactionEnabled ? () => setSceneMoveMode(false) : undefined}
        surveyVisibility={surveyVisibility}
        pointCloudDataset={pointCloudDataset}
        onInitialSurveyFrame={interactionEnabled && !raster ? scopeSurveyAssets : undefined}
        pointCloudRetryGeneration={pointCloudRetryGeneration}
        onPointCloudStatus={status => {
          setPointCloudPhase(status.phase);
          setSurveyCenter(previous => previous?.longitude === status.center?.longitude && previous?.latitude === status.center?.latitude && previous?.elevation === status.center?.elevation ? previous : status.center);
          const statistics = status.displaySampling;
          if (statistics && pointCloudDataset) {
            setScanSampling(previous => previous?.version === pointCloudDataset.version
              ? previous : { version: pointCloudDataset.version, statistics });
          }
        }}
        onReady={handleSceneReady}
        onError={setSceneError}
        raster={interactionEnabled ? raster : undefined}
        rasterOpacity={rasterOpacity}
        onRasterLegend={setRasterGradient}
        onRasterStatus={setRasterPhase}
        imagerySource={imagerySource}
        basemap={basemap}
        referenceSource={referenceSource}
        referenceSettings={referenceSettings}
        referenceRetryGeneration={referenceRetryGeneration}
        onReferenceStatus={status => setReferenceStatus(status.phase)}
        onImageryStatus={status => setImageryStatus(status.phase)}
        imageryRetryGeneration={imageryRetryGeneration}
        terrainEnabled={terrainEnabled && basemap !== "none" && Boolean(imagerySource)}
        terrainRetryGeneration={terrainRetryGeneration}
        onTerrainStatus={status => setTerrainStatus(status.phase)}
      />
      {focused && <Button className="surface-glass absolute top-4 right-4 z-10 h-11" variant="secondary"
        onClick={() => setFocusMode(false)}>Exit focus · Esc</Button>}
      {!focused && widgets.visible("gap") && measurement && sceneController && <TwinGapLabel overlay={sceneController.overlay} measurement={measurement} />}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-end">
        <div className="flex w-full flex-wrap-reverse items-end justify-between gap-2 px-4 pb-4">
          {!focused && interactionEnabled && widgets.visible("key") && (survey.loading || survey.dataset || networkAssets.length > 0) ? (
            <TwinSceneKey visualizationMode={mode} visibility={surveyVisibility} scanStatus={scanStatus} loading={scanLoading} hoveredAsset={hoveredAsset}
              onFullExtent={survey.dataset && surveyCenter ? focusSurvey : undefined}
              isolated={isolated} onToggleIsolation={survey.dataset && !raster && surveyVisibility.pointCloud
                ? () => setIsolated(value => !value) : undefined} />
          ) : null}
          {showLiveSceneChrome && !focused && sceneController && !sceneError && (
            <div className="pointer-events-auto ms-auto flex max-w-full flex-wrap items-center justify-end gap-2 empty:hidden @[46rem]/scene:flex-col @[46rem]/scene:items-end">
              {interactionEnabled && widgets.visible("physics") && powerLines.length > 0 && (
                <LivePhysicsPopover
                  lines={powerLines}
                  weatherVersion={weatherData.status === "ready" ? weatherData.freshness.observedAt : null}
                  theme={activeThemeMode}
                  onOpenAsset={assetId => navigateTo("assets", assetId)}
                />
              )}
              {(!interactionEnabled || widgets.visible("monitor")) && <DigitalTwinMonitoringStatus
                className="rounded-lg [&_[data-slot=badge]]:rounded-lg @max-[46rem]/scene:[&_[data-slot=badge]>span:last-child]:hidden"
                detail={monitoringStatus.detail}
                observedAt={monitoringStatus.observedAt}
                onOpenWeather={showWeather && interactionEnabled && widgets.visible("weather") ? () => setWeatherOpen(true) : undefined}
                onOpenDiagnostics={onOpenDiagnostics ? () => requestWorkspaceChange(onOpenDiagnostics) : undefined}
                label={monitoringStatus.label}
                themeMode={activeThemeMode}
                tone={monitoringStatus.tone}
              />}
            </div>
          )}
        </div>
        {imagerySource && basemap !== "none" ? (
          <TwinImageryAttribution source={imagerySource} terrainEnabled={terrainEnabled} />
        ) : null}
      </div>
      {!focused && interactionEnabled && layer ? (
        <DataPreviewLegend layer={layer} includeGroundScan={includeGroundScan} phase={rasterPhase}
          gradient={rasterGradient} opacity={rasterOpacity} onOpacityChange={setRasterOpacity}
          onClose={() => setDataPreview(undefined)} />
      ) : null}
      {sceneError ? (
        <div role="alert" className="surface-glass-overlay absolute inset-x-4 top-4 z-20 rounded-lg border border-destructive p-4 text-sm text-foreground">
          <p className="font-semibold">The 3D viewport could not start</p>
          <p>{sceneError.message}</p>
        </div>
      ) : null}

      {showLiveSceneChrome && !focused && sceneController && !sceneError ? (
        <TooltipProvider delayDuration={300}>
          {widgets.visible("risk") && riskReview && baselineReview && (
            <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2">
              <TwinRiskReview review={riskReview} before={baselineReview.spans.length}
                excluded={preview.excludedTrees} onExclude={excludedTrees => setPreview(current => ({ ...current, excludedTrees }))} radius={inspectionRadius} onRadiusChange={setInspectionRadius}
                theme={activeThemeMode} onInspect={({ span, tree }) => {
                  inspectSceneObject(assetSceneId(span.assetId), span);
                  setSurveyVisibility(current => ({ ...current, trees: true, lines: true }));
                  setPreview(current => ({ ...current, measuredAssetId: tree.assetId }));
                  setInspectionChoice("clearance");
                }} />
            </div>
          )}
          <ButtonGroup orientation="vertical" aria-label="Map navigation"
            className="surface-glass-overlay absolute left-4 top-4 z-10 divide-y divide-separator rounded-lg empty:hidden">
            {(!interactionEnabled || widgets.visible("compass")) && (
              <MapToolButton theme={activeThemeMode} side="right" className="size-11" aria-label="Reset north"
                onClick={() => sceneController.resetNorth()}>
                <NorthPointer viewport={sceneController} />
              </MapToolButton>
            )}
            {(!interactionEnabled || widgets.visible("zoom")) && (
              <>
                <MapToolButton theme={activeThemeMode} side="right" className="size-11" aria-label="Zoom in" onClick={zoomIn}>
                  <Plus aria-hidden="true" />
                </MapToolButton>
                <MapToolButton theme={activeThemeMode} side="right" className="size-11" aria-label="Zoom out" onClick={zoomOut}>
                  <Minus aria-hidden="true" />
                </MapToolButton>
              </>
            )}
            {(!interactionEnabled || widgets.visible("extent")) && (
              <MapToolButton theme={activeThemeMode} side="right" className="size-11" aria-label={frameViewLabel} onClick={frameView}>
                <Maximize aria-hidden="true" />
              </MapToolButton>
            )}
            {interactionEnabled && widgets.visible("camera") &&
              <TwinViews key={viewsKey} viewport={sceneController} storageKey={viewsKey} theme={activeThemeMode}
                onMode={changeViewMode} onFocus={() => { setWeatherOpen(false); setFocusMode(true); }}
                attribution={[...(basemap !== "none" && imagerySource ? [...imagerySource.attribution,
                  ...(terrainEnabled ? TERRAIN_SOURCE.attribution : [])].map(credit => credit.label) : []),
                  ...(surveyVisibility.pointCloud && survey.dataset ? [survey.dataset.attribution] : [])].join("  ·  ")} />}
          </ButtonGroup>

          {showWeather && widgets.visible("weather") && activeDestination === "live" ? (
            <WeatherSettingsFloatingPanel
              open={weatherOpen}
              onOpenChange={setWeatherOpen}
              autoWeatherCondition={
                liveWeather.status === "ready" ? liveWeather.condition : undefined
              }
              autoWeatherReadings={
                liveWeather.status === "ready"
                  ? liveWeather.readings.map(presentLiveWeatherReading).map((reading) => ({
                      id: reading.band,
                      label: reading.label,
                      unit: reading.unit,
                      value: reading.value,
                    }))
                  : undefined
              }
              autoWeatherSource={liveWeatherSourceText(liveWeather)}
              autoWeatherStatus={liveWeatherStatusText(liveWeather)}
              launcherSize={WEATHER_LAUNCHER_SIZE}
              theme={activeThemeMode}
              location={activeCatalogRegion?.name ?? "Selected region"}
              value={weatherSettings}
              onValueChange={handleWeatherSettingsChange}
              trigger={
                <MapToolButton theme={activeThemeMode} side="left" className="surface-glass-overlay size-11"
                  aria-label="Open weather settings">
                  <CloudSun aria-hidden="true" />
                </MapToolButton>
              }
            />
          ) : null}
        </TooltipProvider>
      ) : null}

    </div>
  );
  const sceneInspector = showLiveSceneChrome && !focused && sceneController && !sceneError && selectedObject && selection ? (
    <TwinSceneProperties key={selection.id}
      object={selectedObject}
      profile={selectedAsset?.kind === "power_line" && surveyVisibility.lines && (
        <SpanProfile viewport={sceneController} line={selectedAsset} lines={powerLines} offsets={preview.offsets}
          onFollow={next => { shouldFocusRelatedInspector.current = true; inspectSceneObject(assetSceneId(next.assetId), next); }} />
      )}
      weatherVersion={weatherData.status === "ready" ? weatherData.freshness.observedAt : null}
      width={sceneInspectorWidth}
      onWidthChange={setSceneInspectorWidth}
      sampling={activeScanSampling}
      offset={selectedOffset}
      moving={preview.moving}
      modified={preview.offsets.has(selection.id)}
      relationships={relationships}
      measuredPair={measurement ? measuredPair : undefined}
      windContext={windContext}
      inspectionMode={inspectionMode}
      onInspectionModeChange={setInspectionChoice}
      inspectionRadius={inspectionRadius}
      onInspectionRadiusChange={setInspectionRadius}
      onMeasureAsset={asset => {
        setSurveyVisibility(current => ({ ...current, [assetVisibilityKey(asset)]: true }));
        setPreview(current => ({ ...current, measuredAssetId: asset.assetId }));
      }}
      titleRef={focusRelatedInspectorTitle}
      onInspectAsset={asset => {
        shouldFocusRelatedInspector.current = true;
        inspectSceneObject(assetSceneId(asset.assetId), asset);
      }}
      onMoveModeChange={setSceneMoveMode}
      onOffsetChange={offset => moveSceneObject(selection.id, offset)}
      onReset={() => moveSceneObject(selection.id, IMPORTED_POSITION)}
      onClose={() => {
        selectSceneObject(null);
        scenePanelContainer?.querySelector("canvas")?.focus({ preventScroll: true });
      }}
    />
  ) : null;
  const sceneSurface = (
    <div className="relative flex h-full w-full min-h-0 overflow-hidden">
      {sceneWorld}
      {sceneInspector}
    </div>
  );
  const sceneHost = (
    <PersistentTwinSceneHost
      contentEl={sceneContentEl}
      sceneControllerRef={sceneControllerRef}
      onActivate={activateScene}
      parkingHostRef={sceneParkingHostRef}
    />
  );

  return (
    <div
      className={`${
        activeThemeMode === "dark" ? "dark" : "theme-light"
      } flex h-full w-full overflow-hidden bg-background`}
    >
      <GroundOverlayContext.Provider value={sceneController?.overlay ?? null}>
      <SidebarProvider className="min-h-0" style={{ "--sidebar-width": "12rem" } as CSSProperties}>
        {!settingsOpen && !focused ? (
          <DigitalTwinSidebar
            activeDestination={activeDestination}
            activeRegionId={activeRegionId}
            appVersion={`v${APP_VERSION}`}
            regions={regions}
            themeMode={activeThemeMode}
            onNavigate={navigateTo}
            dataActive={dataOpen}
            onOpenData={() => requestWorkspaceChange(() => setSection("data"))}
            onOpenSettings={() => requestWorkspaceChange(() => setSection("settings"))}
            onSelectRegion={selectRegion}
          />
        ) : null}
        <SidebarInset className="relative min-h-0 min-w-0 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none invisible absolute bottom-0 end-0 overflow-hidden"
            data-digital-twin-scene-parking=""
            ref={setSceneParkingHost}
          />
          {sceneStarted ? createPortal(sceneSurface, sceneContentEl) : null}
          {!settingsOpen && !focused ? (
            <DigitalTwinTopbar
              alerts={[]}
              alertsCount={0}
              alertsPanelContainer={scenePanelContainer}
              mapToolbar={
                showLiveSceneChrome ? (
                  <div className="flex shrink-0 items-center @[24rem]/mapbar:gap-0.5 @[42rem]/mapbar:gap-1">
                    <TwinImageryControls
                      terrainEnabled={terrainEnabled}
                      terrainStatus={terrainStatus}
                      onTerrainChange={setTerrainEnabled}
                      onTerrainRetry={() => setTerrainRetryGeneration(generation => generation + 1)}
                      basemap={basemap}
                      source={imagerySource}
                      status={imageryStatus}
                      theme={activeThemeMode}
                      onBasemapChange={setBasemap}
                      onRetry={() => setImageryRetryGeneration(generation => generation + 1)}
                      onOpenConfiguration={onOpenExpertWorkspace
                        ? () => requestWorkspaceChange(onOpenExpertWorkspace)
                        : undefined}
                    />
                    <DigitalTwinReferenceControls value={referenceSettings} onValueChange={setReferenceSettings}
                      theme={activeThemeMode} disabled={!referenceSource || basemap === "none"} error={referenceStatus === "error"}
                      onRetry={() => setReferenceRetryGeneration(generation => generation + 1)}
                      survey={{ visibility: surveyVisibility, onVisibilityChange: setSurveyVisibility,
                        includeGroundScan, name: survey.dataset?.name,
                        onIncludeGroundScanChange: enabled => chosenSurvey ? setPreviewGroundScan(enabled) : setGroundScanByRegion(current => ({ ...current, [activeRegionId]: enabled })),
                        status: surveyStatus, attribution: survey.dataset?.attribution, error: survey.error,
                        onRetry: survey.error || pointCloudPhase === "error" ? retrySurvey : undefined, focusDisabled: !survey.dataset || !surveyCenter,
                        onFocus: focusSurvey,
                        hasAssets: networkAssets.length > 0,
                      }} />
                    {interactionEnabled ? (
                      <TwinSceneObjectPicker assets={networkAssets} survey={survey.dataset} theme={activeThemeMode}
                        modifiedCount={preview.offsets.size}
                        onResetAll={() => setPreview(current => ({ ...current, offsets: EMPTY_SCENE_OFFSETS, moving: false }))}
                        onSelect={inspectSceneObject}
                      />
                    ) : null}
                    {interactionEnabled && <MapToolbarSeparator />}
                    {interactionEnabled && (
                      <TwinVisualizationControls mode={mode} theme={activeThemeMode}
                        onModeChange={next => { setVisualizationMode(next); setInspectionChoice(undefined); }}
                        raw={rawPoints} onRawChange={setRawPoints} scanVisible={Boolean(survey.dataset) && surveyVisibility.pointCloud} />
                    )}
                    {interactionEnabled && <TwinWidgets theme={activeThemeMode} settings={widgets} />}
                    <MapToolbarSeparator />
                    <SceneCameraControls
                      controller={sceneController}
                      theme={activeThemeMode}
                      viewMode={viewMode}
                      onViewModeChange={changeViewMode}
                    />
                  </div>
                ) : undefined
              }
              operator={operator}
              organizationName={organizationName}
              sidebarTrigger={<SidebarTrigger />}
              themeMode={activeThemeMode}
              onOpenAccount={onOpenAccount ? () => requestWorkspaceChange(onOpenAccount) : undefined}
              onOpenAdministration={
                canPerform(activeRegionId, "region:write") || canPerform(activeRegionId, "assets:write") || canPerform(activeRegionId, "surveys:submit") ? () => requestWorkspaceChange(() => setSection("data")) : undefined
              }
              onOpenDiagnostics={
                onOpenDiagnostics ? () => requestWorkspaceChange(onOpenDiagnostics) : undefined
              }
              onOpenExpertWorkspace={
                onOpenExpertWorkspace
                  ? () => requestWorkspaceChange(onOpenExpertWorkspace)
                  : undefined
              }
              onOpenSearch={() => setDialog("search")}
              onToggleTheme={toggleTheme}
              onSignOut={
                import.meta.env.DEV ? undefined : () => requestWorkspaceChange(signOutDigitalTwin)
              }
            />
          ) : null}

          <Dialog
            open={pendingLeave !== null}
            onOpenChange={(open) => {
              if (!open) setPendingLeave(null);
            }}
          >
            <DialogContent
              className={`${activeThemeMode === "dark" ? "dark" : "theme-light"} surface-glass-overlay`}
            >
              <DialogHeader>
                <DialogTitle>Discard local setup changes?</DialogTitle>
                <DialogDescription>
                  Leaving this setup discards unsaved inputs and ignition points. Saved
                  scenarios remain available.
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setPendingLeave(null)}>
                  Keep editing
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => {
                    const leave = pendingLeave;
                    setPendingLeave(null);
                    setScenarioDirty(false);
                    leave?.();
                  }}
                >
                  Discard and leave
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          <WorkspaceSearch
            open={dialog === "search"}
            theme={activeThemeMode}
            regions={authorizedCatalogRegions}
            activeRegion={activeCatalogRegion}
            assets={sceneAssets.assets}
            runs={authorizedRuns}
            onClose={() => setDialog(null)}
            onRegion={regionId => requestWorkspaceChange(() => commitNavigation("live", undefined, regionId))}
            onRun={run => requestWorkspaceChange(() => commitNavigation("runs", run.id, run.regionId))}
            onAssets={(query, id) => requestWorkspaceChange(() => {
              setAssetSearch(current => ({ query, revision: current.revision + 1 }));
              commitNavigation("assets", id);
            })}
          />

          <CommandDialog
            description="Run navigation, camera, and workspace commands."
            onOpenChange={open => setDialog(open ? "commands" : null)}
            open={dialog === "commands"}
            theme={activeThemeMode}
            title="Workspace command palette"
          >
            <CommandInput placeholder="Search workspace commands…" />
            <CommandList>
              <CommandEmpty>No matching commands.</CommandEmpty>
              <CommandGroup heading="Navigation">
                <CommandItem onSelect={() => runCommand(() => navigateTo("live"))}>
                  <Radio aria-hidden="true" />
                  Open live monitoring
                </CommandItem>
                <CommandItem onSelect={() => runCommand(() => navigateTo("scenarios"))}>
                  <FlaskConical aria-hidden="true" />
                  Open scenarios
                </CommandItem>
                <CommandItem onSelect={() => runCommand(() => navigateTo("runs"))}>
                  <History aria-hidden="true" />
                  Open runs
                </CommandItem>
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup heading="Scene camera">
                <CommandItem
                  disabled={sceneController === null}
                  onSelect={() => runCommand(frameView)}
                >
                  <Maximize aria-hidden="true" />
                  {frameViewLabel}
                </CommandItem>
                <CommandItem onSelect={() => runCommand(() => changeViewMode("3d"))}>
                  <Mountain aria-hidden="true" />
                  Switch to 3D view
                  {viewMode === "3d" ? <Check aria-hidden="true" className="ms-auto" /> : null}
                </CommandItem>
                <CommandItem onSelect={() => runCommand(() => changeViewMode("plan"))}>
                  <MapIcon aria-hidden="true" />
                  Switch to plan view
                  {viewMode === "plan" ? <Check aria-hidden="true" className="ms-auto" /> : null}
                </CommandItem>
                <CommandItem
                  onSelect={() =>
                    runCommand(() =>
                      sceneControllerRef.current?.resetNorth(),
                    )
                  }
                >
                  <Compass aria-hidden="true" />
                  Reset north
                </CommandItem>
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup heading="Appearance">
                <CommandItem onSelect={() => runCommand(toggleTheme)}>
                  {activeThemeMode === "light" ? (
                    <Moon aria-hidden="true" />
                  ) : (
                    <Sun aria-hidden="true" />
                  )}
                  Switch to {activeThemeMode === "light" ? "dark" : "light"} theme
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </CommandDialog>

          {dataOpen ? (
            <SectionErrorBoundary fallbackClassName="h-full w-full" label="Data administration">
              <NativeDataAdministration
                activeRegionId={activeRegionId}
                activeRasterIds={raster ? [raster.id] : []}
                onRasterRemoved={() => setDataPreview(undefined)}
                onPointCloudSelected={openDataPreview}
                onRasterPrepared={openDataPreview}
                apiUrl={digitalTwinApiUrl}
                regions={regions}
                canPerform={canPerform}
                theme={activeThemeMode}
                onClose={closeSection}
                onRegionsChanged={refreshRunCatalog}
                onAssetsChanged={refreshRunCatalog}
              />
            </SectionErrorBoundary>
          ) : settingsOpen ? (
            <SectionErrorBoundary fallbackClassName="h-full w-full" label="Settings workspace">
              <SettingsView
                apiUrl={digitalTwinApiUrl}
                theme={activeThemeMode}
                onToggleTheme={toggleTheme}
                workspace={{
                  viewMode,
                  onViewModeChange: changeViewMode,
                  onOpenScenarios: () => navigateTo("scenarios"),
                }}
                accountInitials={operator.initials}
                accountName={operator.name}
                onClose={closeSection}
                organizationName={organizationName}
              />
            </SectionErrorBoundary>
          ) : activeDestination === "assets" ? (
            <SectionErrorBoundary
              fallbackClassName="h-full w-full"
              label="Asset catalog"
              resetKeys={[activeRegionId, location]}
            >
              <AssetsView
                key={assetSearch.revision}
                initialQuery={assetSearch.query}
                activeRegionId={activeRegionId}
                onShowOnMap={showAssetOnMap}
                canManage={canPerform(activeRegionId, "assets:write")}
                apiUrl={digitalTwinApiUrl}
                location={location}
                onOpenAsset={(assetId, regionId) => commitNavigation("assets", assetId || undefined, regionId)}
                regions={regions}
                theme={activeThemeMode}
              />
            </SectionErrorBoundary>
          ) : activeDestination === "scenarios" ? (
            <SectionErrorBoundary
              fallbackClassName="h-full w-full"
              label="Scenario catalog"
              resetKeys={[activeRegionId, location]}
            >
              <ScenariosView
                key={activeRegionId}
                onDirtyChange={setScenarioDirty}
                apiUrl={digitalTwinApiUrl}
                activeRegionId={activeRegionId}
                creationRequest={scenarioCreationRequest}
                sceneControllerRef={sceneControllerRef}
                sceneSlot={sceneHost}
                onBuilderOpenChange={handleBuilderOpenChange}
                onRun={launchSimulation}
                canPerform={canPerform}
                regions={regions}
                theme={activeThemeMode}
              />
            </SectionErrorBoundary>
          ) : activeDestination === "runs" ? (
            <SectionErrorBoundary
              fallbackClassName="h-full w-full"
              label="Run catalog"
              resetKeys={[activeRegionId, location]}
            >
              <RunsView
                sceneReady={sceneController !== null}
                canCancelRun={(regionId) => canPerform(regionId, "runs:cancel")}
                authorizedRegionIds={authorizedRegionIds}
                apiUrl={digitalTwinApiUrl}
                error={runCatalogError}
                lastSuccessAt={runCatalogLastSuccessAt}
                isLoading={runCatalogLoading}
                location={location}
                sceneControllerRef={sceneControllerRef}
                sceneSlot={sceneHost}
                canCreateScenario={canPerform(activeRegionId, "scenarios:create")}
                onCreateScenario={() => {
                  setScenarioCreationRequest((request) => request + 1);
                  navigateTo("scenarios");
                }}
                onOpenRun={(runId, regionId) => commitNavigation("runs", runId, regionId)}
                onRefresh={refreshRunCatalog}
                onReturnToRuns={() => navigateTo("runs")}
                regions={authorizedCatalogRegions}
                runs={authorizedRuns}
                theme={activeThemeMode}
              />
            </SectionErrorBoundary>
          ) : (
            sceneHost
          )}
        </SidebarInset>
      </SidebarProvider>
      </GroundOverlayContext.Provider>
    </div>
  );
}
