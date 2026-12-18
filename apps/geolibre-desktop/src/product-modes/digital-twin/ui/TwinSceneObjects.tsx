import {
  Badge, Button, Card, CardAction, CardContent, CardHeader, CardTitle, Command, CommandEmpty,
  CommandInput, CommandItem, CommandList, Input, Popover, PopoverContent, PopoverTrigger, PropertyRow,
  Separator, Toggle, surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import { Box, Check, Focus, LoaderCircle, Move, RotateCcw, Ruler, ScanLine, X } from "lucide-react";
import type { DigitalTwinSurveyVisibility } from "@geolibre/ui";
import { useId, useRef, useState } from "react";
import type { DigitalTwinReadyPointCloudDataset } from "../../../lib/digital-twin-point-cloud";
import type { TwinAssetRelationships } from "../scene/assets/asset-relationships";
import type { TwinNetworkAsset } from "../scene/assets/network-geometry";
import type { PointCloudDisplaySampling } from "../scene/point-cloud/geometry";
import {
  assetSceneId, type TwinSceneObjectId, type TwinSceneOffset,
} from "../scene/object-position";
import type { TwinCoordinate } from "../scene/types";

type SceneObject = DigitalTwinReadyPointCloudDataset | TwinNetworkAsset;

function assetLabel(asset: TwinNetworkAsset) {
  switch (asset.kind) {
    case "power_pole": return "Pole";
    case "power_line": return "Conductor";
    case "tree": return "Tree";
  }
}

function objectTitle(object: SceneObject) {
  if ("datasetId" in object) return object.name;
  const numberedAsset = /-(pole|tree)-(\d+)$/.exec(object.assetId);
  if (numberedAsset) return `${assetLabel(object)} ${Number(numberedAsset[2])}`;
  const numberedSpan = /-wire-(\d+)-(\d+)$/.exec(object.assetId);
  if (numberedSpan) return `Conductor ${Number(numberedSpan[1])}–${Number(numberedSpan[2])}`;
  if (object.kind === "power_line" && object.name) return object.name;
  return object.assetId;
}

const SCENE_KEY = [
  { layer: "poles", name: "Poles", shape: "h-3 w-1.5 rounded-full bg-[hsl(var(--dt-survey-pole))]" },
  { layer: "lines", name: "Conductors", shape: "h-0.5 w-3 rounded-full bg-[hsl(var(--dt-survey-conductor))]" },
  { layer: "trees", name: "Trees", shape: "size-2.5 rounded-full bg-[hsl(var(--dt-survey-tree))]" },
] as const;

export function TwinSceneKey({
  visibility, scanStatus, loading, hoveredAsset,
}: {
  visibility: DigitalTwinSurveyVisibility;
  scanStatus: string;
  loading: boolean;
  hoveredAsset?: TwinNetworkAsset;
}) {
  return (
    <aside aria-label="Survey scene key" className="pointer-events-auto">
      <Card surface="panel" className="gap-1.5 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 font-medium" role="status">
          {loading
            ? <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 text-primary motion-safe:animate-spin" />
            : <ScanLine aria-hidden="true" className="size-3.5 shrink-0 text-primary" />}
          {hoveredAsset ? objectTitle(hoveredAsset) : scanStatus}
        </div>
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground" role="list">
          {SCENE_KEY.map(({ layer, name, shape }) => (
            <li key={layer} className="flex items-center gap-1.5">
              <span className="grid size-3 place-items-center" aria-hidden="true">
                <span className={`${shape} ${visibility[layer] ? "" : "opacity-30"}`} />
              </span>
              {name}{visibility[layer] ? null : <span className="sr-only"> (hidden)</span>}
            </li>
          ))}
        </ul>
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
        <Button type="button" variant="ghost" size="sm" aria-label="Scene objects"
          disabled={!assets.length && !survey && modifiedCount === 0}
          className="min-h-11 min-w-11 motion-safe:active:scale-[0.97]">
          <Box aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Objects</span>
        </Button>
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

const meters = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} m`;
const location = (longitude: number, latitude: number) => `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

interface SceneRelationshipsActions {
  measuredAssetId?: string;
  onMeasureAsset?: (assetId: string) => void;
  onInspectAsset?: (asset: TwinNetworkAsset) => void;
}

function InspectAssetButton({ asset, onInspectAsset }: Pick<SceneRelationshipsActions, "onInspectAsset"> & { asset: TwinNetworkAsset }) {
  if (!onInspectAsset) return null;
  return (
    <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11 px-2 motion-safe:active:scale-[0.97]"
      aria-label={`Inspect ${objectTitle(asset)}`} onClick={() => onInspectAsset(asset)}>
      <Focus aria-hidden="true" className="size-3.5" /> Inspect
    </Button>
  );
}

function SceneAssetRelationships({
  relationships, measuredAssetId, onMeasureAsset, onInspectAsset,
}: SceneRelationshipsActions & { relationships: TwinAssetRelationships }) {
  const estimateId = useId();
  return (
    <section className="space-y-3 py-3">
      <h3 className="text-sm font-semibold">Relationships</h3>
      {relationships.topology.length > 0 ? (
        <div className="space-y-1">
          <h4 className="text-xs font-medium text-muted-foreground">Network connections</h4>
          <ul className="divide-y" role="list">
            {relationships.topology.map(({ kind, asset }) => (
              <li key={asset.assetId} className="flex items-center justify-between gap-1">
                <div className="min-w-0 break-words text-xs">
                  <p className="font-medium">{objectTitle(asset)}</p>
                  <p className="text-muted-foreground">{kind === "support" ? "Supporting pole" : "Attached span"}</p>
                </div>
                <InspectAssetButton asset={asset} onInspectAsset={onInspectAsset} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {relationships.nearest.length > 0 ? (
        <div className="space-y-1">
          <h4 className="text-xs font-medium text-muted-foreground">Nearby assets</h4>
          <p id={estimateId} className="text-xs leading-relaxed text-muted-foreground">Gaps are estimated from crown bounds.</p>
          <ul className="divide-y" role="list">
            {relationships.nearest.map(({ asset, imported, current }) => {
              const measured = measuredAssetId === asset.assetId;
              const title = objectTitle(asset);
              return (
                <li key={asset.assetId} className="space-y-1 pb-2">
                  <div className="flex items-center justify-between gap-1">
                    <p className="min-w-0 break-words text-xs font-medium">{title}</p>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {onMeasureAsset ? (
                        <Toggle type="button" size="sm" variant="outline" pressed={measured}
                          className="min-h-11 min-w-11 gap-1 px-2 text-xs data-[state=on]:border-primary motion-safe:active:scale-[0.97]"
                          aria-label={`Measure ${title}`} aria-describedby={estimateId}
                          onPressedChange={() => onMeasureAsset(asset.assetId)}>
                          {measured ? <Check aria-hidden="true" className="size-3.5" /> : <Ruler aria-hidden="true" className="size-3.5" />}
                          Measure
                        </Toggle>
                      ) : null}
                      <InspectAssetButton asset={asset} onInspectAsset={onInspectAsset} />
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                    <div>
                      <dt className="text-muted-foreground">Imported gap</dt>
                      <dd className="font-medium">{meters(imported.distanceM)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Preview gap</dt>
                      <dd className="font-medium">{meters(current.distanceM)}</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function SceneObjectMetadata({ object, sampling }: { object: SceneObject; sampling?: PointCloudDisplaySampling }) {
  return (
    <dl className="divide-y">
      {"datasetId" in object ? (
        <>
          <PropertyRow label="Dataset ID" value={object.datasetId} />
          <PropertyRow label="Source" value={object.attribution} />
          <PropertyRow label="Version" value={object.version} />
          {sampling ? <PropertyRow label="Scene scan points" value={sampling.retainedPointCount.toLocaleString()} /> : null}
          <PropertyRow label="Source points" value={object.sourcePointCount.toLocaleString()} />
          {sampling ? <PropertyRow label="Sampling grid" value={meters(sampling.voxelSizeMeters)} /> : (
            <PropertyRow label="Minimum spacing" value={meters(object.minimumSpacingMeters)} />
          )}
        </>
      ) : (
        <>
          {object.kind === "tree" ? (
            <>
              {object.species ? <PropertyRow label="Species" value={object.species} /> : null}
              <PropertyRow label="Crown height" value={meters(object.segmentation.bounds[5] - object.segmentation.bounds[2])} />
              <PropertyRow label="Trunk" value="Modeled to ground" />
              <PropertyRow label="Segment points" value={object.segmentation.pointCount.toLocaleString()} />
              <PropertyRow label="Imported location" value={location(object.location.lon, object.location.lat)} />
            </>
          ) : object.kind === "power_pole" ? (
            <>
              <PropertyRow label="Pole height" value={meters(object.top.elevationM - object.base.elevationM)} />
              <PropertyRow label="Imported base" value={location(object.base.lon, object.base.lat)} />
              <PropertyRow label="Base elevation" value={meters(object.base.elevationM)} />
              <PropertyRow label="Top elevation" value={meters(object.top.elevationM)} />
              <PropertyRow label="Estimated radius" value={meters(object.radiusM)} />
            </>
          ) : (
            <>
              {object.name && object.name !== objectTitle(object) ? <PropertyRow label="Survey span" value={object.name} /> : null}
              {object.conductor ? <PropertyRow label="Span length" value={meters(object.conductor.spanLengthM)} /> : null}
              {object.supportIds ? <PropertyRow label="Supports" value={object.supportIds.join(", ")} /> : null}
              {object.poleTops && <PropertyRow label="Displayed endpoints" value="Measured pole tops" />}
              <PropertyRow label="Imported start" value={location(object.coordinates[0].lon, object.coordinates[0].lat)} />
              <PropertyRow label="Imported end" value={location(object.coordinates[1].lon, object.coordinates[1].lat)} />
              {object.measuredPath ? <PropertyRow label="Path vertices" value={object.measuredPath.length} /> : null}
            </>
          )}
          <PropertyRow label="Asset ID" value={object.assetId} />
          {object.sourceRef ? <PropertyRow label="Source reference" value={object.sourceRef} /> : null}
        </>
      )}
      <PropertyRow label="Region" value={object.regionId} />
    </dl>
  );
}

const POSITION_AXES = [
  ["east", "East"],
  ["north", "North"],
  ["up", "Up"],
] as const;

export function TwinSceneProperties({
  object, sampling, offset, moving, modified, relationships, measuredAssetId, titleRef,
  onMeasureAsset, onInspectAsset, onMoveModeChange, onOffsetChange, onReset, onClose,
}: SceneRelationshipsActions & {
  object: SceneObject;
  sampling?: PointCloudDisplaySampling;
  offset: TwinSceneOffset;
  moving: boolean;
  modified: boolean;
  relationships?: TwinAssetRelationships;
  titleRef?: (heading: HTMLHeadingElement | null) => void;
  onMoveModeChange: (moving: boolean) => void;
  onOffsetChange: (offset: TwinSceneOffset) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const kind = "datasetId" in object ? "Point cloud" : assetLabel(object);
  const title = objectTitle(object);
  return (
    <aside aria-labelledby={titleId}
      className="pointer-events-none absolute inset-x-3 bottom-20 z-20 flex h-[32%] flex-col justify-end sm:start-auto sm:end-4 sm:top-16 sm:bottom-32 sm:h-auto sm:w-[min(19rem,calc(100%-5rem))] sm:justify-start">
      <Card surface="panel" className="pointer-events-auto max-h-full gap-0 overflow-hidden py-0">
        <CardHeader className="gap-x-2 border-b px-4 pt-3 [.border-b]:pb-3">
          <div className="min-w-0 self-center">
            <Badge variant="outline" className="mb-1">{kind}</Badge>
            <CardTitle>
              <h2 id={titleId} ref={titleRef} tabIndex={-1}
                className="break-words rounded-sm text-sm leading-snug focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{title}</h2>
            </CardTitle>
          </div>
          <CardAction>
            <Button type="button" aria-label="Close scene properties" variant="ghost" size="icon" className="size-11" onClick={onClose}>
              <X aria-hidden="true" className="size-4" />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="overflow-y-auto overscroll-contain px-4">
          <div className="space-y-2 py-3">
            <div className="flex flex-wrap items-center gap-1">
              <Button type="button" variant={moving ? "default" : "secondary"} size="sm" className="min-h-11"
                onClick={() => onMoveModeChange(!moving)}>
                {moving ? <Check aria-hidden="true" /> : <Move aria-hidden="true" />}
                {moving ? "Done" : "Move"}
              </Button>
              <Button type="button" variant="ghost" size="sm" className="min-h-11"
                aria-disabled={!modified} onClick={() => { if (modified) onReset(); }}>
                <RotateCcw aria-hidden="true" /> Reset position
              </Button>
            </div>
            {moving ? (
              <>
                <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
                  <p>Drag the object in the scene or enter offsets in meters.</p>
                  {kind === "Tree" ? <p>The crown model moves. Survey points stay where they were captured.</p> : null}
                  {kind === "Pole" ? <p>Attached conductor ends follow the pole.</p> : null}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {POSITION_AXES.map(([axis, label]) => (
                    <label key={axis} className="min-w-0 space-y-1 text-xs text-muted-foreground">
                      <span>{label}</span>
                      <Input key={offset[axis]} type="number" step="any" defaultValue={offset[axis]}
                        className="min-h-11 px-2 tabular-nums" aria-label={`${label} offset (m)`}
                        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                        onBlur={event => {
                          const value = event.currentTarget.valueAsNumber;
                          if (Number.isFinite(value)) onOffsetChange({ ...offset, [axis]: value });
                          else event.currentTarget.value = String(offset[axis]);
                        }} />
                    </label>
                  ))}
                </div>
              </>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {modified ? `Preview offset · E ${meters(offset.east)} · N ${meters(offset.north)} · Up ${meters(offset.up)}` : "Imported position"}
            </p>
          </div>
          <Separator />
          {relationships && (relationships.topology.length > 0 || relationships.nearest.length > 0) ? (
            <>
              <SceneAssetRelationships relationships={relationships} measuredAssetId={measuredAssetId}
                onMeasureAsset={onMeasureAsset} onInspectAsset={onInspectAsset} />
              <Separator />
            </>
          ) : null}
          <SceneObjectMetadata object={object} sampling={sampling} />
        </CardContent>
      </Card>
    </aside>
  );
}
