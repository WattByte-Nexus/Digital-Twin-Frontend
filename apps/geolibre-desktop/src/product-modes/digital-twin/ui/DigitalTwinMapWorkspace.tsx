import {
  Button,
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
  MapPinned,
  Maximize,
  Minus,
  Moon,
  Mountain,
  Plus,
  Radio,
  Sun,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { defaultDigitalTwinApiUrl, signOutDigitalTwin } from "../../../lib/digital-twin-api";
import {
  checkDigitalTwinEngineHealth,
  digitalTwinWeatherFreshness,
  fetchDigitalTwinWeatherDatasets,
  type DigitalTwinEngineHealth,
  type DigitalTwinWeatherFreshness,
} from "../../../lib/digital-twin-status";
import { fetchDigitalTwinLiveWeather } from "../../../lib/digital-twin-live-weather";
import {
  digitalTwinRunStatusLabel,
  selectAuthorizedDigitalTwinRegions,
} from "../../../lib/digital-twin-runs";
import { submitDigitalTwinRunRequest } from "../../../lib/digital-twin-scenarios";
import { NativeDataAdministration } from "./data/NativeDataAdministration";
import { useDigitalTwinRunCatalog } from "./use-digital-twin-run-catalog";
import { useTwinPointCloud } from "./use-twin-point-cloud";
import { useTwinSceneAssets } from "./use-twin-scene-assets";
import { APP_VERSION } from "../../../lib/updates";
import { mountainWeatherDateTime } from "../weather-settings-time";
import { type ScenarioRunRequest } from "./simulation-flow";
import { PersistentTwinSceneHost } from "./PersistentTwinSceneHost";
import { TwinScene } from "../scene/TwinScene";
import type { TwinCoordinate, TwinSceneController, TwinSceneSelection } from "../scene/types";
import type { PointCloudDisplaySampling } from "../scene/point-cloud/geometry";
import { TwinLocalFrame } from "../scene/camera";
import { deriveTwinAssetRelationships } from "../scene/assets/asset-relationships";
import { previewConductorFrame, surveyAssociatedAssets, type TwinNetworkAsset } from "../scene/assets/network-geometry";
import {
  assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, setSceneOffset,
  type TwinSceneObjectId, type TwinSceneOffset,
} from "../scene/object-position";
import { sceneObjectImportedPoint, TwinSceneKey, TwinSceneObjectPicker, TwinSceneProperties } from "./TwinSceneObjects";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DEFAULT_TWIN_VIEW_LOCATION, resolveTwinImagerySource, resolveTwinReferenceSource, type TwinBasemap } from "../scene/imagery/source";
import type { ImageryStatus } from "../scene/imagery/types";
import { TwinImageryAttribution, TwinImageryControls } from "./imagery/TwinImageryControls";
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
  | { status: "ready"; freshness: DigitalTwinWeatherFreshness }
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

const FLOATING_SCENE_ACTION_BUTTON_CLASS_NAME =
  "size-11 surface-glass-overlay text-foreground motion-safe:active:scale-[0.97]";

function SceneCameraControls({
  controller,
  viewMode,
  onViewModeChange,
}: {
  controller: TwinSceneController | null;
  viewMode: "3d" | "plan";
  onViewModeChange: (mode: "3d" | "plan") => void;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Scene camera controls">
      <Button
        size="sm"
        variant={viewMode === "3d" ? "secondary" : "ghost"}
        aria-pressed={viewMode === "3d"}
        aria-label="3D view"
        disabled={!controller}
        onClick={() => onViewModeChange("3d")}
        className="min-h-11 min-w-11 motion-safe:active:scale-[0.97]"
      >
        <Mountain aria-hidden="true" className="size-4" /> 3D
      </Button>
      <Button
        size="sm"
        variant={viewMode === "plan" ? "secondary" : "ghost"}
        aria-pressed={viewMode === "plan"}
        aria-label="Plan view"
        disabled={!controller}
        onClick={() => onViewModeChange("plan")}
        className="min-h-11 min-w-11 motion-safe:active:scale-[0.97]"
      >
        <MapIcon aria-hidden="true" className="size-4" /> Plan
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Reset north"
        title="Reset north"
        disabled={!controller}
        onClick={() => controller?.resetNorth()}
        className="size-11 motion-safe:active:scale-[0.97]"
      >
        <Compass aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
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
  onNavigate?: (destination: DigitalTwinDestination, resourceId?: string) => void;
  canManageData?: boolean;
  onOpenDiagnostics?: () => void;
  onOpenExpertWorkspace?: () => void;
  onSelectRegion?: (regionId: string) => void;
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
  canManageData = false,
  onOpenDiagnostics,
  onOpenExpertWorkspace,
  onSelectRegion,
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
  const [basemap, setBasemap] = useState<TwinBasemap>("satellite");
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
  const [viewMode, setViewMode] = useState<"3d" | "plan">("3d");
  const [activeThemeMode, setActiveThemeMode] = useState(themeMode);
  const [localRegionId, setLocalRegionId] = useState(
    controlledRegionId ?? authorizedRegionIds[0] ?? "",
  );
  const [localDestination, setLocalDestination] = useState<DigitalTwinDestination>("live");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [scenarioDirty, setScenarioDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [scenarioBuilderOpen, setScenarioBuilderOpen] = useState(false);
  const activeRegionId = controlledRegionId ?? localRegionId;
  const includeGroundScan = groundScanByRegion[activeRegionId] ?? true;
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
  const [sceneController, setSceneController] = useState<TwinSceneController | null>(null);
  const [sceneError, setSceneError] = useState<Error | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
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
  const sceneAssets = useTwinSceneAssets(digitalTwinApiUrl, activeCatalogRegion?.id, showLiveSceneChrome);

  const survey = useTwinPointCloud(digitalTwinApiUrl, activeCatalogRegion?.id, showLiveSceneChrome);
  const [surveyInspectionRegionId, setSurveyInspectionRegionId] = useState<string>();
  const pointCloudDataset = useMemo(() => survey.dataset ? {
    ...survey.dataset,
    tilesetUrl: includeGroundScan ? new URL("full/tileset.json", survey.dataset.tilesetUrl).href : survey.dataset.tilesetUrl,
  } : null, [survey.dataset, includeGroundScan]);
  const activeScanSampling = includeGroundScan && scanSampling?.version === pointCloudDataset?.version ? scanSampling?.statistics : undefined;
  const interactionEnabled = showLiveSceneChrome && activeDestination === "live";
  const surveyScope = surveyVisibility.pointCloud && interactionEnabled
    && activeCatalogRegion?.id === surveyInspectionRegionId ? survey.dataset?.datasetId : undefined;
  const networkAssets = useMemo(() => {
    if (!surveyScope) return sceneAssets.assets;
    const associated = surveyAssociatedAssets(sceneAssets.assets, surveyScope);
    return associated.length ? associated : sceneAssets.assets;
  }, [sceneAssets.assets, surveyScope]);
  const sceneIdentity = JSON.stringify([digitalTwinApiUrl, activeCatalogRegion?.id, survey.dataset?.datasetId, survey.dataset?.version]);
  const [preview, setPreview] = useState({
    sceneIdentity,
    offsets: EMPTY_SCENE_OFFSETS,
    selection: null as TwinSceneSelection | null,
    // Undefined follows the nearest result. Null means the operator hid the measurement.
    measuredAssetId: undefined as string | null | undefined,
    moving: false,
  });
  if (preview.sceneIdentity !== sceneIdentity) {
    setPreview({ sceneIdentity, offsets: EMPTY_SCENE_OFFSETS, selection: null, measuredAssetId: undefined, moving: false });
  }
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
    ? deriveTwinAssetRelationships(networkAssets, selectedAsset, preview.offsets, preview.measuredAssetId ?? undefined)
    : undefined, [networkAssets, selectedAsset, preview.offsets, preview.measuredAssetId]);
  const measuredPair = preview.measuredAssetId === undefined
    ? relationships?.nearest[0]
    : relationships?.nearest.find(pair => pair.asset.assetId === preview.measuredAssetId);
  const measurement = useMemo(() => {
    if (!selectedAsset || !measuredPair || !surveyVisibility[assetVisibilityKey(selectedAsset)]
      || !surveyVisibility[assetVisibilityKey(measuredPair.asset)]) return null;
    return {
      start: measuredPair.current.from, end: measuredPair.current.to,
      assetIds: [assetSceneId(selectedAsset.assetId), assetSceneId(measuredPair.asset.assetId)],
    };
  }, [selectedAsset, measuredPair, surveyVisibility]);

  function measureAsset(assetId: string) {
    const target = relationships?.nearest.find(pair => pair.asset.assetId === assetId)?.asset;
    if (!selectedAsset || !target) return;
    const next = measurement && measuredPair?.asset.assetId === assetId ? null : assetId;
    if (next) setSurveyVisibility(current => ({
      ...current, [assetVisibilityKey(selectedAsset)]: true, [assetVisibilityKey(target)]: true,
    }));
    setPreview(current => ({ ...current, measuredAssetId: next }));
  }

  function selectSceneObject(next: TwinSceneSelection | null) {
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
    const importedPoint = spanFrame?.importedPoint ?? sceneObjectImportedPoint(object, surveyCenter);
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

  function showSurveySurface() {
    setSurveyInspectionRegionId(activeCatalogRegion?.id);
    setBasemap("none");
    setTerrainEnabled(false);
  }

  function focusSurvey() {
    if (!survey.dataset) return;
    if (interactionEnabled) {
      showSurveySurface();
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

  const handleSceneReady = useCallback((controller: TwinSceneController | null) => {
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

    const controller = new AbortController();
    let disposed = false;
    const refresh = () => {
      const center = sceneController.getCenter();
      setLiveWeather((current) => (current.status === "ready" ? current : { status: "loading" }));
      void fetchDigitalTwinLiveWeather(
        digitalTwinApiUrl,
        activeRegionId,
        {
          longitude: center.longitude,
          latitude: center.latitude,
        },
        { signal: controller.signal },
      ).then(
        (weather) => {
          if (disposed) return;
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
          if (disposed || (cause instanceof Error && cause.name === "AbortError")) return;
          setLiveWeather({
            status: "error",
            error: cause instanceof Error ? cause : new Error("Live weather request failed."),
          });
        },
      );
    };

    refresh();
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      disposed = true;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [
    activeRegionId,
    digitalTwinApiUrl,
    handleWeatherSettingsChange,
    sceneController,
    showWeather,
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
      void fetchDigitalTwinWeatherDatasets(digitalTwinApiUrl, activeRegionId, {
        signal: controller.signal,
      }).then(
        (datasets) => {
          if (!controller.signal.aborted) {
            setWeatherData({
              status: "ready",
              freshness: digitalTwinWeatherFreshness(datasets),
            });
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
        detail: observedAt
          ? `Last observation ${new Date(observedAt).toLocaleString()}`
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

      if (isCommandShortcut) {
        event.preventDefault();
        setSearchOpen(false);
        setCommandOpen(true);
      } else if (isSearchShortcut) {
        event.preventDefault();
        setCommandOpen(false);
        setSearchOpen(true);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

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

  const openSearchResult = (action: () => void) => {
    action();
    setSearchOpen(false);
  };

  const runCommand = (action: () => void) => {
    action();
    setCommandOpen(false);
  };

  const commitNavigation = (destination: DigitalTwinDestination, resourceId?: string) => {
    setSettingsOpen(false);
    setDataOpen(false);
    setLocalDestination(destination);
    onNavigate?.(destination, resourceId);
  };

  const requestWorkspaceChange = (action: () => void) => {
    if (scenarioDirty) setPendingLeave(() => action);
    else action();
  };
  const navigateTo = (destination: DigitalTwinDestination, resourceId?: string) => {
    if (destination === activeDestination && !resourceId && !dataOpen && !settingsOpen) return;
    requestWorkspaceChange(() => commitNavigation(destination, resourceId));
  };

  const launchSimulation = async (request: ScenarioRunRequest, idempotencyKey: string) => {
    const submission = await submitDigitalTwinRunRequest(digitalTwinApiUrl, request, {
      idempotencyKey,
    });
    refreshRunCatalog();
    setScenarioDirty(false);
    commitNavigation("runs", submission.runId);
  };

  const selectRegion = (regionId: string) => {
    if (!regions.some((region) => region.id === regionId)) return;
    requestWorkspaceChange(() => {
      setLocalRegionId(regionId);
      onSelectRegion?.(regionId);
    });
  };

  const toggleTheme = () => {
    setActiveThemeMode((current) => (current === "light" ? "dark" : "light"));
    onToggleTheme?.();
  };

  const sceneSurface = (
    <div
      className="relative h-full min-h-0 w-full overflow-hidden bg-background"
      ref={setScenePanelContainer}
    >
      <TwinScene
        regionId={activeRegionId}
        bounds={activeCatalogRegion?.bounds}
        theme={activeThemeMode}
        viewMode={viewMode}
        networkAssets={networkAssets}
        assetPhase={sceneAssets.phase}
        objectOffsets={interactionEnabled ? preview.offsets : EMPTY_SCENE_OFFSETS}
        measurement={measurement}
        selectedObject={selectedObject ? selection : null}
        moveSelectedObject={interactionEnabled && preview.moving}
        onObjectSelect={interactionEnabled ? selectSceneObject : undefined}
        onAssetHover={interactionEnabled ? setHoveredAssetId : undefined}
        onObjectMove={interactionEnabled ? moveSceneObject : undefined}
        onObjectMoveCancel={interactionEnabled ? () => setSceneMoveMode(false) : undefined}
        surveyVisibility={surveyVisibility}
        pointCloudDataset={pointCloudDataset}
        onInitialSurveyFrame={interactionEnabled ? showSurveySurface : undefined}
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
      <div className="pointer-events-none absolute inset-x-4 bottom-2 z-10 flex flex-wrap items-end gap-2">
        {interactionEnabled && (survey.loading || survey.dataset || networkAssets.length > 0) ? (
          <TwinSceneKey visibility={surveyVisibility} scanStatus={scanStatus} loading={scanLoading} hoveredAsset={hoveredAsset} />
        ) : null}
        {imagerySource && basemap !== "none" ? (
          <div className="pointer-events-auto ms-auto"><TwinImageryAttribution source={imagerySource} terrainEnabled={terrainEnabled} /></div>
        ) : null}
      </div>
      {sceneError ? (
        <div role="alert" className="surface-glass-overlay absolute inset-x-4 top-4 z-20 rounded-lg border border-destructive p-4 text-sm text-foreground">
          <p className="font-semibold">The 3D viewport could not start</p>
          <p>{sceneError.message}</p>
        </div>
      ) : null}

      {showLiveSceneChrome && sceneController && !sceneError ? (
        <>
          {selectedObject && selection ? (
            <TwinSceneProperties key={selection.id}
              object={selectedObject}
              sampling={activeScanSampling}
              offset={selectedOffset}
              moving={preview.moving}
              modified={preview.offsets.has(selection.id)}
              relationships={relationships}
              measuredAssetId={measurement ? measuredPair?.asset.assetId : undefined}
              titleRef={focusRelatedInspectorTitle}
              onMeasureAsset={measureAsset}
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
          ) : null}
          <div className="absolute left-4 top-4 z-10 flex flex-col gap-2">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className={FLOATING_SCENE_ACTION_BUTTON_CLASS_NAME}
              aria-label="Zoom in"
              title="Zoom in"
              onClick={zoomIn}
            >
              <Plus aria-hidden="true" className="size-4" strokeWidth={2.5} />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className={FLOATING_SCENE_ACTION_BUTTON_CLASS_NAME}
              aria-label="Zoom out"
              title="Zoom out"
              onClick={zoomOut}
            >
              <Minus aria-hidden="true" className="size-4" strokeWidth={2.5} />
            </Button>
          </div>
          <div className={`absolute z-10 ${selectedObject ? "left-4 top-32" : "right-4 top-16"}`}>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className={`${FLOATING_SCENE_ACTION_BUTTON_CLASS_NAME} border-0`}
              disabled={sceneController === null}
              aria-label={frameViewLabel}
              title={frameViewLabel}
              onClick={frameView}
            >
              <Maximize aria-hidden="true" className="size-4 text-foreground" strokeWidth={2.5} />
            </Button>
          </div>
          <div className={`absolute bottom-16 right-4 z-10 flex flex-col items-end gap-2 ${selectedObject || survey.dataset ? "max-sm:inset-x-16 max-sm:top-4 max-sm:bottom-auto" : ""}`}>
            <DigitalTwinMonitoringStatus
              className={selectedObject || survey.dataset ? "max-sm:[&_[data-slot=badge]>span:last-child]:hidden" : undefined}
              detail={monitoringStatus.detail}
              label={monitoringStatus.label}
              themeMode={activeThemeMode}
              tone={monitoringStatus.tone}
            />
          </div>

          {showWeather && activeDestination === "live" ? (
            <WeatherSettingsFloatingPanel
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
              theme={activeThemeMode}
              location={activeCatalogRegion?.name ?? "Selected region"}
              value={weatherSettings}
              onValueChange={handleWeatherSettingsChange}
              trigger={
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className={FLOATING_SCENE_ACTION_BUTTON_CLASS_NAME}
                  aria-label="Open weather settings"
                  title="Weather settings"
                >
                  <CloudSun aria-hidden="true" />
                </Button>
              }
            />
          ) : null}
        </>
      ) : null}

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
      <SidebarProvider className="min-h-0" style={{ "--sidebar-width": "12rem" } as CSSProperties}>
        {!settingsOpen ? (
          <DigitalTwinSidebar
            activeDestination={activeDestination}
            activeRegionId={activeRegionId}
            appVersion={`v${APP_VERSION}`}
            regions={regions}
            themeMode={activeThemeMode}
            onNavigate={navigateTo}
            onOpenData={() =>
              requestWorkspaceChange(() => {
                setSettingsOpen(false);
                setDataOpen(true);
              })
            }
            onOpenSettings={() => requestWorkspaceChange(() => setSettingsOpen(true))}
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
          {!settingsOpen ? (
            <DigitalTwinTopbar
              alerts={[]}
              alertsCount={0}
              alertsPanelContainer={scenePanelContainer}
              mapToolbar={
                showLiveSceneChrome ? (
                  <div className="flex items-center gap-1">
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
                        onIncludeGroundScanChange: enabled => setGroundScanByRegion(current => ({ ...current, [activeRegionId]: enabled })),
                        status: surveyStatus, attribution: survey.dataset?.attribution, error: survey.error,
                        onRetry: retrySurvey, focusDisabled: !survey.dataset || !surveyCenter,
                        onFocus: focusSurvey,
                      }} />
                    {interactionEnabled ? (
                      <TwinSceneObjectPicker assets={networkAssets} survey={survey.dataset} theme={activeThemeMode}
                        modifiedCount={preview.offsets.size}
                        onResetAll={() => setPreview(current => ({ ...current, offsets: EMPTY_SCENE_OFFSETS, moving: false }))}
                        onSelect={inspectSceneObject}
                      />
                    ) : null}
                    <SceneCameraControls
                      controller={sceneController}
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
              onOpenAdministration={
                canManageData ? () => requestWorkspaceChange(() => setDataOpen(true)) : undefined
              }
              onOpenDiagnostics={
                onOpenDiagnostics ? () => requestWorkspaceChange(onOpenDiagnostics) : undefined
              }
              onOpenExpertWorkspace={
                onOpenExpertWorkspace
                  ? () => requestWorkspaceChange(onOpenExpertWorkspace)
                  : undefined
              }
              onOpenSearch={() => setSearchOpen(true)}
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
                  Leaving this setup discards unsaved inputs and ignition points. Saved Engine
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
          <CommandDialog
            className="top-[8%] translate-y-0"
            description="Look up regions and simulation runs, or open the asset catalog."
            onOpenChange={setSearchOpen}
            open={searchOpen}
            theme={activeThemeMode}
            title="Search Digital Twin"
          >
            <CommandInput placeholder="Search regions and runs…" />
            <CommandList>
              <CommandEmpty>No matching regions or runs.</CommandEmpty>
              <CommandGroup heading="Regions">
                {authorizedCatalogRegions.map((region) => (
                  <CommandItem
                    className="items-start py-2.5"
                    key={region.id}
                    onSelect={() =>
                      openSearchResult(() => {
                        navigateTo("live");
                        selectRegion(region.id);
                      })
                    }
                    value={`region ${region.name} ${region.status}`}
                  >
                    <MapPinned aria-hidden="true" className="mt-0.5" />
                    <span className="min-w-0">
                      <span className="block truncate">{region.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {region.status === "published"
                          ? "Published operational area"
                          : "Draft operational area"}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup heading="Assets">
                <CommandItem onSelect={() => openSearchResult(() => navigateTo("assets"))}>
                  Open asset catalog
                </CommandItem>
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup heading="Runs">
                {authorizedRuns.map((run) => (
                  <CommandItem
                    className="items-start py-2.5"
                    key={run.id}
                    onSelect={() => openSearchResult(() => navigateTo("runs", run.id))}
                    value={`run ${run.id} ${run.simulationId} ${run.regionName} ${run.status}`}
                  >
                    <History aria-hidden="true" className="mt-0.5" />
                    <span className="min-w-0">
                      <span className="block truncate">{run.id}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {digitalTwinRunStatusLabel(run.status)} · {run.regionName}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </CommandDialog>

          <CommandDialog
            description="Run navigation, camera, and workspace commands."
            onOpenChange={setCommandOpen}
            open={commandOpen}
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
                activeRasterIds={[]}
                canPreviewMap={false}
                apiUrl={digitalTwinApiUrl}
                regions={regions}
                canManage={canManageData}
                theme={activeThemeMode}
                onClose={() => setDataOpen(false)}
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
                viewMode={viewMode}
                onViewModeChange={changeViewMode}
                onOpenScenarios={() => navigateTo("scenarios")}
                accountInitials={operator.initials}
                accountName={operator.name}
                onClose={() => setSettingsOpen(false)}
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
                canManage={canManageData}
                apiUrl={digitalTwinApiUrl}
                location={location}
                onOpenAsset={(assetId) => navigateTo("assets", assetId || undefined)}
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
                onDirtyChange={setScenarioDirty}
                apiUrl={digitalTwinApiUrl}
                activeRegionId={activeRegionId}
                creationRequest={scenarioCreationRequest}
                sceneControllerRef={sceneControllerRef}
                sceneSlot={sceneHost}
                onBuilderOpenChange={handleBuilderOpenChange}
                onRun={launchSimulation}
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
                canCancel={canManageData}
                authorizedRegionIds={authorizedRegionIds}
                apiUrl={digitalTwinApiUrl}
                error={runCatalogError}
                lastSuccessAt={runCatalogLastSuccessAt}
                isLoading={runCatalogLoading}
                location={location}
                sceneControllerRef={sceneControllerRef}
                sceneSlot={sceneHost}
                onCreateScenario={() => {
                  setScenarioCreationRequest((request) => request + 1);
                  navigateTo("scenarios");
                }}
                onOpenRun={(runId) => navigateTo("runs", runId)}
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
    </div>
  );
}
