import {
  MapToolButton, Button, Card, Command, CommandEmpty, CommandInput, CommandItem, CommandList, Input, Popover,
  PopoverContent, PopoverTrigger, PropertyRow, ScrollArea, Tabs, TabsContent, TabsList, TabsTrigger, cn,
  surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import { Box, Cable, Check, ChevronRight, LoaderCircle, Move, PanelRightClose, PanelRightOpen, RotateCcw, ScanLine, TreeDeciduous, UtilityPole, X } from "lucide-react";
import type { DigitalTwinSurveyVisibility } from "@geolibre/ui";
import { useId, useRef, useState, type CSSProperties } from "react";
import { usesOlderWeather, type DigitalTwinPowerLinePhysics } from "../../../lib/digital-twin-assets";
import type { DigitalTwinReadyPointCloudDataset } from "../../../lib/digital-twin-point-cloud";
import type { TwinAssetRelationship, TwinAssetRelationships } from "../scene/assets/asset-relationships";
import { staticSag, usesMeasuredPath, type TwinNetworkAsset } from "../scene/assets/network-geometry";
import type { PointCloudDisplaySampling } from "../scene/point-cloud/geometry";
import {
  assetSceneId, type TwinSceneObjectId, type TwinSceneOffset,
} from "../scene/object-position";
import type { TwinCoordinate, TwinVisualizationMode } from "../scene/types";
import { meters, TwinInspectionControls, type InspectionControls } from "./TwinInspection";

type SceneObject = DigitalTwinReadyPointCloudDataset | TwinNetworkAsset;

function assetLabel(asset: TwinNetworkAsset) {
  switch (asset.kind) {
    case "power_pole": return "Pole";
    case "power_line": return "Conductor";
    case "tree": return "Tree";
  }
}

export function objectTitle(object: SceneObject) {
  if ("datasetId" in object) return object.name;
  const numberedAsset = /-(pole|tree)-(\d+)$/.exec(object.assetId);
  // A published span ID ends with its second support's pole ID.
  if (object.kind !== "power_line" && numberedAsset) return `${assetLabel(object)} ${Number(numberedAsset[2])}`;
  const numberedSpan = /-wire-(\d+)-(\d+)$/.exec(object.assetId);
  if (numberedSpan) return `Conductor ${Number(numberedSpan[1])}–${Number(numberedSpan[2])}`;
  if (object.kind === "power_line" && object.name) return object.name;
  return object.assetId;
}

export function TwinSceneKey({
  visibility, visualizationMode, scanStatus, loading, hoveredAsset, isolated, onToggleIsolation, onFullExtent,
}: {
  visibility: DigitalTwinSurveyVisibility;
  visualizationMode?: TwinVisualizationMode;
  scanStatus: string;
  isolated: boolean;
  onToggleIsolation?(): void;
  onFullExtent?(): void;
  loading: boolean;
  hoveredAsset?: TwinNetworkAsset;
}) {
  const key = [
    { layer: "poles", name: "Poles", shape: "h-3 w-1.5", color: visualizationMode === "engineering"
      ? "bg-[hsl(var(--dt-engineering-pole))]" : "bg-[hsl(var(--dt-survey-pole))]" },
    { layer: "lines", name: "Conductors", shape: "h-0.5 w-3", color: visualizationMode === "engineering"
      ? "bg-[hsl(var(--dt-engineering-conductor))]" : visualizationMode === "risk"
        ? "bg-[hsl(var(--dt-risk-context))]" : "bg-[hsl(var(--dt-survey-conductor))]" },
    { layer: "trees", name: "Trees", shape: "size-2.5", color: "bg-[hsl(var(--dt-survey-tree))]" },
  ] as const;
  return (
    <aside aria-label="Survey scene key" className="pointer-events-auto max-w-full">
      <Card surface="panel" className="flex-row flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2.5 py-1.5 text-xs">
        <div className="grid gap-1.5">
          <div className="flex items-center gap-2 font-medium" role="status">
            {loading
              ? <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" />
              : <ScanLine aria-hidden="true" className="size-3.5 shrink-0 text-primary" />}
            {hoveredAsset ? objectTitle(hoveredAsset) : scanStatus}
          </div>
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground" role="list">
            {key.map(({ layer, name, shape, color }) => (
              <li key={layer} className="flex items-center gap-1.5">
                <span className="grid size-3 place-items-center" aria-hidden="true">
                  <span className={cn("rounded-full", shape, color, !visibility[layer] && "opacity-30")} />
                </span>
                {name}{visibility[layer] ? null : <span className="sr-only"> (hidden)</span>}
              </li>
            ))}
          </ul>
        </div>
        {onFullExtent || onToggleIsolation ? (
          <div className="flex items-center gap-1 border-separator @[27rem]/scene:border-s @[27rem]/scene:ps-2">
            {onFullExtent ? <Button variant="ghost" size="sm" className="relative h-9 px-2 after:absolute after:inset-x-0 after:-inset-y-1" onClick={onFullExtent}>Full extent</Button> : null}
            {onToggleIsolation ? <Button variant="secondary" size="sm" className="relative h-9 px-2 after:absolute after:inset-x-0 after:-inset-y-1" onClick={onToggleIsolation}>
              {isolated ? "Show map" : "Isolate"}
            </Button> : null}
          </div>
        ) : null}
      </Card>
    </aside>
  );
}

export function sceneObjectImportedPoint(object: SceneObject, surveyCenter?: TwinCoordinate): TwinCoordinate {
  if ("datasetId" in object) {
    const [west, south, east, north] = object.bounds;
    return surveyCenter ?? { longitude: (west + east) / 2, latitude: (south + north) / 2 };
  }
  if (object.kind === "tree") {
    if (!object.segmentation) return { longitude: object.location.lon, latitude: object.location.lat };
    const [west, south, bottom, east, north, top] = object.segmentation.bounds;
    return { longitude: (west + east) / 2, latitude: (south + north) / 2, elevation: (bottom + top) / 2 };
  }
  const [start, end] = object.kind === "power_pole" ? [object.base, object.top] : object.poleTops ?? object.coordinates;
  return {
    longitude: (start.lon + end.lon) / 2,
    latitude: (start.lat + end.lat) / 2,
    elevation: (start.elevationM + end.elevationM) / 2,
  };
}

export function TwinSceneObjectPicker({
  assets, survey, theme, onSelect, onResetAll, modifiedCount,
}: {
  assets: readonly TwinNetworkAsset[];
  survey: DigitalTwinReadyPointCloudDataset | null;
  theme: SurfaceTheme;
  onSelect: (id: TwinSceneObjectId, object: SceneObject) => void;
  onResetAll: () => void;
  modifiedCount: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const search = query.trim().toLocaleLowerCase();
  const matches = (value: string) => value.toLocaleLowerCase().includes(search);
  const matchingAssets = open ? assets.filter(asset => matches(`${assetLabel(asset)} ${objectTitle(asset)} ${asset.assetId}`)) : [];
  const matchingSurvey = survey && matches(`Point cloud ${survey.name} ${survey.datasetId}`) ? survey : null;
  function choose(id: TwinSceneObjectId, object: SceneObject) {
    setOpen(false);
    setQuery("");
    onSelect(id, object);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <MapToolButton theme={theme} aria-label="Scene objects" disabled={!assets.length && !survey && modifiedCount === 0}>
          <Box aria-hidden="true" /><span className="hidden @[42rem]/mapbar:inline">Objects</span>
        </MapToolButton>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Scene objects"
        className={`${surfaceThemeClassName(theme)} surface-glass-overlay w-[min(320px,calc(100vw-24px))] min-w-(--radix-popover-trigger-width) overflow-hidden p-0 motion-reduce:animate-none`}>
        <Command shouldFilter={false} className="bg-transparent">
          <CommandInput ref={searchInput} aria-label="Search scene objects" placeholder="Search objects…" value={query} onValueChange={setQuery} />
          <CommandList aria-label="Scene objects">
            <CommandEmpty>No matching objects.</CommandEmpty>
            {matchingSurvey ? (
              <CommandItem value="survey" onSelect={() => choose("survey", matchingSurvey)} className="min-h-11">
                <span className="min-w-0 flex-1 truncate">{matchingSurvey.name}</span>
                <span className="text-xs text-muted-foreground">Point cloud</span>
              </CommandItem>
            ) : null}
            {matchingAssets.slice(0, 50).map(asset => {
              const id = assetSceneId(asset.assetId);
              return (
                <CommandItem value={id} key={id} onSelect={() => choose(id, asset)} className="min-h-11">
                  <span className="min-w-0 flex-1 truncate">{objectTitle(asset)}</span>
                  <span className="text-xs text-muted-foreground">{assetLabel(asset)}</span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
        {matchingAssets.length > 50 ? <p className="px-3 py-2 text-xs text-muted-foreground">Search to narrow {matchingAssets.length.toLocaleString()} assets.</p> : null}
        {modifiedCount ? (
          <div className="border-t p-2">
            <Button type="button" variant="ghost" className="min-h-11 w-full justify-start" onClick={() => {
              searchInput.current?.focus();
              onResetAll();
            }}>
              <RotateCcw aria-hidden="true" className="size-4" /> Reset all positions
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

const location = (longitude: number, latitude: number) => `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

function RelatedAssetRow({ asset, summary, onInspectAsset }: {
  asset: TwinNetworkAsset;
  summary: string;
  onInspectAsset: (asset: TwinNetworkAsset) => void;
}) {
  const title = objectTitle(asset);
  return (
    <li>
      <Button type="button" variant="ghost" size="sm"
        className="h-auto min-h-11 w-full justify-between px-2 py-2 text-start whitespace-normal motion-safe:active:scale-[0.97]"
        aria-label={`Inspect ${title}`} aria-description={summary} onClick={() => onInspectAsset(asset)}>
        <span className="min-w-0 wrap-break-word">
          {title}
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground tabular-nums">{summary}</span>
        </span>
        <ChevronRight aria-hidden="true" className="text-muted-foreground rtl:rotate-180" />
      </Button>
    </li>
  );
}

function SceneAssetRelationships({ relationships, onInspectAsset }: {
  relationships?: TwinAssetRelationships;
  onInspectAsset: (asset: TwinNetworkAsset) => void;
}) {
  if (!relationships || (!relationships.topology.length && !relationships.nearest.length)) {
    return <p className="py-3 text-sm text-muted-foreground">No related assets.</p>;
  }

  return (
    <div className="space-y-3">
      {relationships.topology.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Network connections</h3>
          <ul className="-mx-2 divide-y" role="list">
            {relationships.topology.map(({ kind, asset }) => (
              <RelatedAssetRow key={asset.assetId} asset={asset} onInspectAsset={onInspectAsset}
                summary={kind === "support" ? "Supporting pole" : "Attached span"} />
            ))}
          </ul>
        </section>
      ) : null}
      {relationships.nearest.length > 0 ? (
        <section>
          <h3 className="text-xs font-semibold text-muted-foreground">Nearby assets</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Gap estimates use crown bounds. Wire gaps follow the displayed curve.</p>
          <ul className="-mx-2 mt-1 divide-y" role="list">
            {relationships.nearest.map(({ asset, imported, current }) => {
              const importedGap = meters(imported.distanceM);
              const previewGap = meters(current.distanceM);
              return (
                <RelatedAssetRow key={asset.assetId} asset={asset} onInspectAsset={onInspectAsset}
                  summary={importedGap === previewGap ? `${previewGap} gap` : `${previewGap} preview · ${importedGap} imported`} />
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ConductorReadings({ physics, weatherVersion }: {
  physics: DigitalTwinPowerLinePhysics | null;
  weatherVersion: string | null;
}) {
  if (!physics) return <PropertyRow label="Calculation" value="Pending" />;
  const status = physics.status === "failed" ? "Failed" : "Completed";
  return (
    <>
      <PropertyRow label="Calculation" value={usesOlderWeather(physics, weatherVersion) ? `${status} · Older weather` : status} />
      <PropertyRow label="Weather time" value={new Date(physics.weatherVersion).toLocaleString()} />
      {physics.status === "succeeded" ? (
        <>
          <PropertyRow label="Wind speed" value={`${physics.windSpeedMps.toFixed(1)} m/s`} />
          <PropertyRow label="Max displacement" value={physics.maxDisplacementM !== 0 && Math.abs(physics.maxDisplacementM) < 0.001
            ? `${(Math.abs(physics.maxDisplacementM) * 1000).toPrecision(3)} mm` : `${Math.abs(physics.maxDisplacementM).toFixed(3)} m`} />
        </>
      ) : <PropertyRow label="Reason" value={physics.failureKind === "non_convergent" ? "Did not converge" : "Solver error"} />}
    </>
  );
}

function SceneObjectSummary({ object, sampling, weatherVersion }: {
  object: SceneObject; sampling?: PointCloudDisplaySampling; weatherVersion: string | null;
}) {
  const isSurvey = "datasetId" in object;
  const sag = !isSurvey && object.kind === "power_line" ? staticSag(object) : undefined;
  return (
    <dl className="divide-y">
      {isSurvey ? (
        <>
          <PropertyRow label="Source" value={object.attribution} />
          {sampling ? <PropertyRow label="Scene scan points" value={sampling.retainedPointCount.toLocaleString()} /> : null}
          <PropertyRow label="Source points" value={object.sourcePointCount.toLocaleString()} />
          {sampling ? <PropertyRow label="Sampling grid" value={meters(sampling.voxelSizeMeters)} /> : (
            <PropertyRow label="Minimum spacing" value={meters(object.minimumSpacingMeters)} />
          )}
        </>
      ) : object.kind === "tree" ? (
        <>
          {object.segmentation
            ? <PropertyRow label="Crown height" value={meters(object.segmentation.bounds[5] - object.segmentation.bounds[2])} />
            : <>
              <PropertyRow label="Representation" value="Inventory model" />
              <PropertyRow label="Tree height" value={object.heightM === null ? "Unknown" : meters(object.heightM)} />
              <PropertyRow label="Canopy radius" value={object.canopyRadiusM === null ? "Unknown" : meters(object.canopyRadiusM)} />
            </>}
          {object.species ? <PropertyRow label="Species" value={object.species === "unclassified_tree" ? "Unclassified" : object.species} /> : null}
          <PropertyRow label="Trunk" value="Modeled to ground" />
        </>
      ) : object.kind === "power_pole" ? (
        <>
          <PropertyRow label="Pole height" value={meters(object.top.elevationM - object.base.elevationM)} />
          <PropertyRow label="Base elevation" value={meters(object.base.elevationM)} />
          <PropertyRow label="Top elevation" value={meters(object.top.elevationM)} />
        </>
      ) : (
        <>
          <ConductorReadings physics={object.latestPhysics} weatherVersion={weatherVersion} />
          {object.poleTops && <PropertyRow label="Displayed endpoints" value="Measured pole tops" />}
          {usesMeasuredPath(object)
            ? <PropertyRow label="Wire shape" value="Measured path" />
            : <PropertyRow label="Midspan sag" value={sag !== undefined ? `${meters(sag)} · Static` : "Visual estimate"} />}
          {object.conductor ? <PropertyRow label="Span length" value={meters(object.conductor.spanLengthM)} /> : null}
          <PropertyRow label="Imported start" value={location(object.coordinates[0].lon, object.coordinates[0].lat)} />
          <PropertyRow label="Imported end" value={location(object.coordinates[1].lon, object.coordinates[1].lat)} />
        </>
      )}
    </dl>
  );
}

function SceneObjectLineage({ object }: { object: SceneObject }) {
  return (
    <dl className="divide-y">
      {"datasetId" in object ? (
        <>
          <PropertyRow label="Dataset ID" value={object.datasetId} />
          <PropertyRow label="Version" value={object.version} />
        </>
      ) : (
        <>
          <PropertyRow label="Asset ID" value={object.assetId} />
          {object.sourceRef ? <PropertyRow label="Source reference" value={object.sourceRef} /> : null}
        </>
      )}
      <PropertyRow label="Region" value={object.regionId} />
    </dl>
  );
}

function SceneObjectGeometry({ object }: { object: TwinNetworkAsset }) {
  return (
    <dl className="divide-y">
      {object.kind === "tree" ? (
        <>
          {object.segmentation && <PropertyRow label="Segment points" value={object.segmentation.pointCount.toLocaleString()} />}
          <PropertyRow label="Imported location" value={location(object.location.lon, object.location.lat)} />
        </>
      ) : object.kind === "power_pole" ? (
        <>
          <PropertyRow label="Imported base" value={location(object.base.lon, object.base.lat)} />
          <PropertyRow label="Estimated radius" value={meters(object.radiusM)} />
        </>
      ) : (
        <>
          {object.name && object.name !== objectTitle(object) ? <PropertyRow label="Survey span" value={object.name} /> : null}
          {object.supportIds ? <PropertyRow label="Supports" value={object.supportIds.join(", ")} /> : null}
          {object.measuredPath ? <PropertyRow label="Path vertices" value={object.measuredPath.length} /> : null}
        </>
      )}
    </dl>
  );
}

const POSITION_AXES = [
  ["east", "East"],
  ["north", "North"],
  ["up", "Up"],
] as const;

type SceneObjectKind = ReturnType<typeof assetLabel> | "Point cloud";
const SCENE_OBJECT_ICONS = { "Point cloud": ScanLine, Tree: TreeDeciduous, Pole: UtilityPole, Conductor: Cable };

function ScenePositionEditor({ kind, offset, onOffsetChange }: {
  kind: SceneObjectKind;
  offset: TwinSceneOffset;
  onOffsetChange: (offset: TwinSceneOffset) => void;
}) {
  return (
    <section className="rounded-md bg-muted/60 p-3">
      <h3 className="text-sm font-semibold">Preview position</h3>
      <div className="mt-1 space-y-1 text-xs leading-relaxed text-muted-foreground">
        <p>Drag the selection marker or enter offsets in meters.</p>
        {kind === "Tree" ? <p>The crown model moves. Survey points stay where they were captured.</p> : null}
        {kind === "Pole" ? <p>Attached conductor ends follow the pole.</p> : null}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {POSITION_AXES.map(([axis, label]) => (
          <label key={axis} className="min-w-0 space-y-1 text-xs text-muted-foreground">
            <span>{label}</span>
            <Input key={offset[axis]} type="number" step="any" defaultValue={offset[axis]}
              className="input-compact-number min-h-11 bg-card px-2 tabular-nums" aria-label={label + " offset (m)"}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
              onBlur={event => {
                const value = event.currentTarget.valueAsNumber;
                if (Number.isFinite(value)) onOffsetChange({ ...offset, [axis]: value });
                else event.currentTarget.value = String(offset[axis]);
              }} />
          </label>
        ))}
      </div>
    </section>
  );
}

export const DEFAULT_SCENE_INSPECTOR_WIDTH = 376;
const MIN_SCENE_INSPECTOR_WIDTH = 320;
const MAX_SCENE_INSPECTOR_WIDTH = 480;
const INSPECTOR_TAB = "min-h-11 motion-safe:duration-150 motion-reduce:transition-none data-[state=active]:border-border forced-colors:data-[state=active]:outline-2 forced-colors:data-[state=active]:-outline-offset-2";
const INSPECTOR_TAB_CONTENT = "space-y-3 px-4 py-3 focus-visible:outline-offset-[-2px]";

function SceneInspectorResizeHandle({ panelId, width, onWidthChange }: {
  panelId: string;
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const setWidth = (target: number) => onWidthChange(Math.max(MIN_SCENE_INSPECTOR_WIDTH, Math.min(MAX_SCENE_INSPECTOR_WIDTH, target)));
  return (
    <div role="separator" aria-label="Resize scene inspector" aria-orientation="vertical" aria-controls={panelId}
      aria-valuemin={MIN_SCENE_INSPECTOR_WIDTH} aria-valuemax={MAX_SCENE_INSPECTOR_WIDTH} aria-valuenow={width}
      tabIndex={0}
      className="absolute inset-y-0 -start-1.5 z-10 hidden w-3 cursor-col-resize touch-none focus-visible:outline-offset-[-2px] hover:bg-primary/10 min-[1100px]:block"
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width };
      }}
      onPointerMove={event => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const direction = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
        setWidth(drag.current.width + direction * (drag.current.x - event.clientX));
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        const direction = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
        switch (event.key) {
          case "ArrowLeft": setWidth(width + direction * 16); break;
          case "ArrowRight": setWidth(width - direction * 16); break;
          case "Home": setWidth(MIN_SCENE_INSPECTOR_WIDTH); break;
          case "End": setWidth(MAX_SCENE_INSPECTOR_WIDTH); break;
          default: return;
        }
        event.preventDefault();
      }} />
  );
}

export function TwinSceneProperties({
  object, sampling, weatherVersion, profile, relationships, titleRef, onInspectAsset, onClose, offset, moving, modified,
  onMoveModeChange, onOffsetChange, onReset, width, onWidthChange, measuredPair, ...inspection
}: InspectionControls & {
  object: SceneObject;
  profile?: React.ReactNode;
  measuredPair?: TwinAssetRelationship;
  sampling?: PointCloudDisplaySampling;
  weatherVersion: string | null;
  relationships?: TwinAssetRelationships;
  titleRef?: (heading: HTMLHeadingElement | null) => void;
  onInspectAsset: (asset: TwinNetworkAsset) => void;
  onClose: () => void;
  offset: TwinSceneOffset;
  moving: boolean;
  modified: boolean;
  onMoveModeChange: (moving: boolean) => void;
  onOffsetChange: (offset: TwinSceneOffset) => void;
  onReset: () => void;
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const panelId = useId();
  const scrollViewport = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState("summary");
  const collapseButton = useRef<HTMLButtonElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const isSurvey = "datasetId" in object;
  const kind = isSurvey ? "Point cloud" : assetLabel(object);
  const Icon = SCENE_OBJECT_ICONS[kind];
  const title = objectTitle(object);
  const supports = relationships?.topology.filter(link => link.kind === "support").map(link => objectTitle(link.asset));
  const contentId = panelId + "-content";
  function selectTab(value: string) {
    setTab(value);
    scrollViewport.current?.scrollTo({ top: 0 });
  }
  function setPanelCollapsed(next: boolean) {
    setCollapsed(next);
    requestAnimationFrame(() => (next ? expandButton : collapseButton).current?.focus());
  }

  return (
    <aside id={panelId} aria-labelledby={panelId + "-title"}
      style={{ "--scene-inspector-width": width + "px" } as CSSProperties}
      className={cn(
        "relative z-20 flex flex-col bg-card text-card-foreground",
        "max-[1100px]:absolute max-[1100px]:rounded-lg max-[1100px]:border max-[1100px]:shadow-lg",
        "max-md:inset-x-3",
        "md:max-[1100px]:end-4 md:max-[1100px]:top-16 md:max-[1100px]:bottom-32 md:max-[1100px]:w-[min(var(--scene-inspector-width),calc(50%-2rem))]",
        "min-[1100px]:h-full min-[1100px]:shrink-0 min-[1100px]:border-s",
        moving ? "max-md:bottom-10 max-md:max-h-[max(11rem,calc(50%-3rem))]" : "max-md:bottom-20 max-md:max-h-[55%]",
        collapsed ? "min-[1100px]:w-11" : "min-[1100px]:w-(--scene-inspector-width)",
      )}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (moving) {
          onMoveModeChange(false);
          moveButton.current?.focus();
        } else onClose();
      }}>
      {!collapsed ? <SceneInspectorResizeHandle panelId={panelId} width={width} onWidthChange={onWidthChange} /> : null}
      {collapsed ? (
        <Button ref={expandButton} type="button" variant="ghost" size="icon"
          aria-label="Expand scene inspector" aria-expanded={false} aria-controls={contentId}
          className="hidden size-11 min-[1100px]:inline-flex" onClick={() => setPanelCollapsed(false)}>
          <PanelRightOpen aria-hidden="true" className="rtl:rotate-180" />
        </Button>
      ) : null}
      <Tabs id={contentId} value={tab} onValueChange={selectTab}
        className={cn("min-h-0 flex-1 gap-0", collapsed && "min-[1100px]:hidden")}>
        <header className="shrink-0 px-4 pt-3 pb-2 md:pt-4 md:pb-3">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id={panelId + "-title"} ref={titleRef} tabIndex={-1}
                className="wrap-anywhere rounded-sm text-lg leading-6 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{title}</h2>
              <p className="text-xs leading-4 text-muted-foreground">
                {kind}{supports?.length === 2 && <span className="wrap-anywhere"> · {supports.join(" – ")}</span>}
              </p>
            </div>
            <Button ref={collapseButton} type="button" variant="ghost" size="icon"
              aria-label="Collapse scene inspector" aria-expanded={true} aria-controls={contentId}
              className="-mx-2 -mt-2 hidden size-11 shrink-0 min-[1100px]:inline-flex" onClick={() => setPanelCollapsed(true)}>
              <PanelRightClose aria-hidden="true" className="rtl:rotate-180" />
            </Button>
            <Button type="button" aria-label="Close scene properties" variant="ghost" size="icon"
              className="-me-2 -mt-2 size-11 shrink-0 motion-safe:active:scale-[0.97]" onClick={onClose}>
              <X aria-hidden="true" />
            </Button>
          </div>
          <TabsList aria-label="Inspector sections" className="mt-2 w-full group-data-[orientation=horizontal]/tabs:h-auto md:mt-3">
            <TabsTrigger value="summary" className={INSPECTOR_TAB}>Summary</TabsTrigger>
            {!isSurvey ? <TabsTrigger value="evidence" className={INSPECTOR_TAB}>Evidence</TabsTrigger> : null}
            <TabsTrigger value="lineage" className={INSPECTOR_TAB}>Lineage</TabsTrigger>
          </TabsList>
        </header>
        <ScrollArea viewportRef={scrollViewport}
          className="min-h-0 flex-1 border-t [&_[data-radix-scroll-area-viewport]]:overscroll-contain">
          <TabsContent value="summary" className={INSPECTOR_TAB_CONTENT}>
            {moving ? <ScenePositionEditor kind={kind} offset={offset} onOffsetChange={onOffsetChange} /> : null}
            {!isSurvey && relationships && measuredPair && (
              <TwinInspectionControls {...inspection} selected={object} pair={measuredPair} nearby={relationships.nearest}
                title={objectTitle(measuredPair.asset)} onInspectAsset={onInspectAsset} />
            )}
            {profile}
            <SceneObjectSummary object={object} sampling={sampling} weatherVersion={weatherVersion} />
          </TabsContent>
          {!isSurvey ? (
            <TabsContent value="evidence" className={INSPECTOR_TAB_CONTENT}>
              <SceneAssetRelationships relationships={relationships} onInspectAsset={onInspectAsset} />
              <SceneObjectGeometry object={object} />
            </TabsContent>
          ) : null}
          <TabsContent value="lineage" className={INSPECTOR_TAB_CONTENT}>
            <SceneObjectLineage object={object} />
          </TabsContent>
        </ScrollArea>
        <footer className="shrink-0 space-y-2 border-t px-4 py-2 md:py-3">
          {moving || modified ? (
            <p className={cn("text-xs text-muted-foreground tabular-nums", !modified && "hidden md:block")}>
              {modified ? <>Preview offset · E {meters(offset.east)} · N {meters(offset.north)} · Up {meters(offset.up)}</> : "Imported position"}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {modified ? (
              <Button type="button" variant="outline" size="sm" className="min-h-11 motion-safe:active:scale-[0.97]"
                onClick={() => {
                  moveButton.current?.focus();
                  onReset();
                }}>
                <RotateCcw aria-hidden="true" /> Reset position
              </Button>
            ) : null}
            <Button ref={moveButton} type="button" size="sm" className="min-h-11 motion-safe:active:scale-[0.97]"
              onClick={() => {
                onMoveModeChange(!moving);
                if (!moving) selectTab("summary");
              }}>
              {moving ? <Check aria-hidden="true" /> : <Move aria-hidden="true" />}
              {moving ? "Done" : "Move"}
            </Button>
          </div>
        </footer>
      </Tabs>
    </aside>
  );
}
