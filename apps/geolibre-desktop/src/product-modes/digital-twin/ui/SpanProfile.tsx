import { Button, Slider } from "@geolibre/ui";
import { ArrowRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { conductorProfile, connectedSpans, type TwinNetworkAsset } from "../scene/assets/network-geometry";
import type { TwinSceneObjectId, TwinSceneOffset } from "../scene/object-position";
import type { TwinViewport } from "../scene/types";
import { meters } from "./TwinInspection";
import { objectTitle } from "./TwinSceneObjects";

type Line = Extract<TwinNetworkAsset, { kind: "power_line" }>;

export function SpanProfile({ viewport, line, lines, offsets, onFollow }: {
  viewport: TwinViewport;
  line: Line;
  lines: readonly Line[];
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>;
  onFollow(line: Line): void;
}) {
  const samples = useMemo(() => conductorProfile(line, offsets), [line, offsets]);
  const neighbors = useMemo(() => connectedSpans(line, lines), [line, lines]);
  const [index, setIndex] = useState(32);
  const [ground, setGround] = useState<(number | undefined)[]>([]);
  const marker = useRef<HTMLSpanElement>(null);
  const point = samples[index];
  const host = viewport.overlay.canvas.parentElement;

  useEffect(() => {
    if (!point) return;
    return viewport.overlay.subscribe((project, width, height) => {
      const elevations = samples.map(p => viewport.groundElevation(p.longitude, p.latitude));
      setGround(last => elevations.every((value, i) => value === last[i]) ? last : elevations);
      if (!marker.current) return;
      const { x, y, z } = project(point);
      marker.current.hidden = z < 0 || z > 1 || x < 0 || x > width || y < 0 || y > height;
      marker.current.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
    });
  }, [viewport, samples, point]);
  if (!point) return null;
  const heights = [...samples.map(p => p.elevation), ...ground.filter(v => v !== undefined)];
  const low = Math.min(...heights);
  const range = Math.max(1, Math.max(...heights) - low);
  const x = (i: number) => 6 + i * 288 / (samples.length - 1);
  const y = (elevation: number) => 88 - 76 * (elevation - low) / range;
  const terrain = ground.map((value, i) => value === undefined ? "" :
    `${ground[i - 1] === undefined ? "M" : "L"}${x(i)} ${y(value)}`).join(" ");
  const surface = ground[index];
  return (
    <section aria-label="Conductor elevation profile" className="space-y-2 rounded-md bg-muted/60 p-3 text-xs tabular-nums">
      <div className="flex justify-between gap-2 font-semibold"><span>Wire profile</span><span>{meters(point.distance)} along</span></div>
      <svg viewBox="0 0 300 96" className="w-full" aria-label="Wire and sampled terrain elevations" role="img">
        <path d={terrain} stroke="currentColor" fill="none" strokeWidth="2" className="text-muted-foreground" />
        <polyline points={samples.map((p, i) => x(i) + "," + y(p.elevation)).join(" ")} stroke="currentColor" strokeWidth="2" fill="none" className="text-primary" />
        <line x1={x(index)} x2={x(index)} y1={0} y2={96} stroke="currentColor" strokeDasharray="3 3" />
        <circle cx={x(index)} cy={y(point.elevation)} r="5" className="fill-primary stroke-background" strokeWidth="2" />
      </svg>
      <Slider aria-label="Distance along wire" aria-valuetext={meters(point.distance)} className="min-h-11" min={0} max={samples.length - 1} step={1} value={[index]} onValueChange={([value]) => setIndex(value)} />
      <div className="flex justify-between gap-2">
        <span className="font-medium text-primary">Wire {meters(point.elevation)}</span>
        <span>{surface === undefined ? "Ground unavailable" : "Ground " + meters(surface)}</span>
      </div>
      {surface !== undefined && <p>Vertical difference · {meters(point.elevation - surface)}</p>}
      <p className="text-muted-foreground">First displayed wire · vertical scale exaggerated.</p>
      {host && createPortal(<span aria-hidden="true" ref={marker} className="pointer-events-none absolute top-0 left-0 size-3.5 rounded-full border-2 border-background bg-primary ring-1 ring-foreground" />, host)}
      {neighbors.length > 0 && <div className="border-t pt-2">
        <h3 className="font-semibold">Follow line</h3>
        {neighbors.map(span => <Button key={span.assetId} variant="ghost" size="sm" className="h-11 w-full justify-between px-0" onClick={() => onFollow(span)}>
          <span className="truncate">{objectTitle(span)}</span><ArrowRight aria-hidden="true" />
        </Button>)}
      </div>}
    </section>
  );
}
