import { Badge, Button, Slider, ToggleGroup, ToggleGroupItem } from "@geolibre/ui";
import { ArrowUpRight, ChevronLeft, ChevronRight, Ruler } from "lucide-react";
import { useEffect, useRef } from "react";
import type { TwinAssetRelationship } from "../scene/assets/asset-relationships";
import { INSPECTION_RADIUS, type TwinInspectionMode } from "../scene/assets/inspection-layer";
import type { TwinNetworkMeasurement } from "../scene/assets/measurement-layer";
import type { TwinNetworkAsset } from "../scene/assets/network-geometry";
import type { GroundOverlay } from "../scene/ground-overlay";

export const meters = (value: number) => value > 0 && value < 0.01
  ? "<0.01 m" : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} m`;

/** The badge follows the actual witnesses, including their elevations. */
export function TwinGapLabel({ measurement, overlay }: { measurement: TwinNetworkMeasurement; overlay: GroundOverlay }) {
  const anchor = useRef<HTMLDivElement>(null);
  const stem = useRef<HTMLSpanElement>(null);
  const { start, end, distanceM } = measurement;
  useEffect(() => {
    const element = anchor.current, pointer = stem.current;
    if (!element || !pointer) return;
    const halfWidth = element.offsetWidth / 2, labelHeight = element.offsetHeight;
    return overlay.subscribe((project, width, height) => {
      const a = project(start), b = project(end);
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      const visible = a.z >= 0 && a.z <= 1 && b.z >= 0 && b.z <= 1 && x >= 0 && x <= width && y >= 0 && y <= height;
      element.style.visibility = visible ? "visible" : "hidden";
      if (!visible) return;
      const center = Math.max(halfWidth, Math.min(x, width - halfWidth));
      const below = y < labelHeight;
      element.style.flexDirection = below ? "column-reverse" : "column";
      element.style.transform = `translate(${center - halfWidth}px, ${y}px) translateY(${below ? 0 : -100}%)`;
      pointer.style.transform = `translateX(${x - center}px)`;
    });
  }, [overlay, start, end, distanceM]);
  if (distanceM === undefined) return null;
  return (
    <div ref={anchor} aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 flex flex-col items-center select-none">
      <Badge className="gap-1.5 border-background px-2 py-1 font-semibold tabular-nums shadow-sm">
        <Ruler /> {distanceM === 0 ? "Crown bounds overlap" : `${meters(distanceM)} est. gap`}
      </Badge>
      <span ref={stem} className="h-4 w-0.5 bg-primary" />
    </div>
  );
}

export function TwinInspectionRadius({ value, onValueChange }: { value: number; onValueChange(value: number): void }) {
  const { min, max, step } = INSPECTION_RADIUS;
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-xs font-medium">
        Review radius <span className="tabular-nums">{meters(value)}</span>
      </div>
      <Slider className="min-h-11" aria-label="Review radius (m)" min={min} max={max} step={step}
        value={[value]} onValueChange={([next]) => onValueChange(next)} />
    </div>
  );
}

export interface InspectionControls {
  windContext?: import("../scene/assets/inspection-layer").InspectionWind;
  inspectionMode: TwinInspectionMode;
  onInspectionModeChange(mode: TwinInspectionMode): void;
  inspectionRadius: number;
  onInspectionRadiusChange(radius: number): void;
  onMeasureAsset(asset: TwinNetworkAsset): void;
}

export function TwinInspectionControls({
  selected, pair, title, nearby, windContext, onInspectAsset, onMeasureAsset, inspectionMode, onInspectionModeChange,
  inspectionRadius, onInspectionRadiusChange,
}: InspectionControls & {
  selected: TwinNetworkAsset;
  pair: TwinAssetRelationship;
  title: string;
  nearby: TwinAssetRelationship[];
  onInspectAsset(asset: TwinNetworkAsset): void;
}) {
  const asset = selected.kind === "tree" ? pair.asset : selected;
  const span = asset.kind === "power_line" ? asset : undefined;
  const physics = span?.latestPhysics;
  const wind = physics?.status === "succeeded" ? physics.collisionEnvelopeM : undefined;
  const width = wind && wind.maxY - wind.minY;
  const modes: [TwinInspectionMode, string][] = [["gap", "Gap"]];
  if (span) modes.push(["clearance", "Clearance"]);
  modes.push(["fall", "Fall arc"]);
  if (span && (windContext || (wind && wind.maxX > wind.minX && wind.maxY > wind.minY))) modes.push(["wind", "Wind"]);
  const mode = modes.some(([key]) => key === inspectionMode) ? inspectionMode : "gap";
  const index = nearby.indexOf(pair);
  const step = (delta: number) => onMeasureAsset(nearby[(index + delta + nearby.length) % nearby.length].asset);
  return (
    <section aria-label="Gap inspection" className="space-y-2 rounded-md bg-muted/60 p-3">
      <div className="flex items-center justify-between gap-1">
        <div className="min-w-0" aria-live="polite" aria-atomic="true">
          <h3 className="text-xs font-medium text-muted-foreground">Estimated gap</h3>
          <div className="text-xl font-semibold tabular-nums">{meters(pair.current.distanceM)}</div>
        </div>
        {nearby.length > 1 && (
          <div className="flex items-center gap-1 text-xs tabular-nums">
            <Button variant="ghost" size="icon" aria-label="Previous gap" className="size-11 motion-safe:active:scale-[0.97]" onClick={() => step(-1)}>
              <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
            </Button>
            {index + 1} / {nearby.length}
            <Button variant="ghost" size="icon" aria-label="Next gap" className="size-11 motion-safe:active:scale-[0.97]" onClick={() => step(1)}>
              <ChevronRight aria-hidden="true" className="rtl:rotate-180" />
            </Button>
          </div>
        )}
      </div>
      <Button type="button" variant="outline" size="sm" className="min-h-11 w-full justify-between motion-safe:active:scale-[0.97]"
        aria-label={`Inspect ${title}`} onClick={() => onInspectAsset(pair.asset)}>
        <span className="truncate">{title}</span><ArrowUpRight aria-hidden="true" />
      </Button>
      <ToggleGroup type="single" variant="outline" value={mode} aria-label="Inspection overlay"
        className="w-full bg-card" onValueChange={value => { if (value) onInspectionModeChange(value as TwinInspectionMode); }}>
        {modes.map(([key, label]) => (
          <ToggleGroupItem key={key} value={key}
            className="min-h-11 flex-1 basis-auto px-1.5 text-xs motion-safe:duration-150 motion-safe:active:scale-[0.97] motion-reduce:transition-none data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {mode === "clearance" && <TwinInspectionRadius value={inspectionRadius} onValueChange={onInspectionRadiusChange} />}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {pair.current.distanceM === 0 && "Crown bounds overlap the model. Actual contact is unconfirmed. "}
        {mode === "gap" && (span ? "From the surveyed crown bounds to the displayed wire curve." : "From the surveyed crown bounds to the modeled pole shaft.")}
        {mode === "clearance" && "The envelope follows the displayed wire. The review radius is a visual aid only."}
        {mode === "fall" && "The arc estimates tip travel toward the asset using modeled ground where available. Fall direction is hypothetical."}
        {mode === "wind" && windContext && <span className="block tabular-nums">
          {windContext.source} · {windContext.mph.toFixed(1)} mph
          {windContext.mph > 0 && ` toward ${Math.round(windContext.towards) % 360}°. Both arrows show the same regional wind.`}
        </span>}
        {mode === "wind" && width && physics && <>
          Engine footprint ({physics.source === "fem" ? "FEM" : physics.source}) · {width < 1 ? `${(width * 1000).toFixed(1)} mm` : meters(width)} wide per conductor, including its diameter.
          {" "}Shown on the original span. The gap uses the displayed wire.
        </>}
      </p>
    </section>
  );
}
