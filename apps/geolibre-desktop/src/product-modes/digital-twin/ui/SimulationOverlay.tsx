import { Badge, Button } from "@geolibre/ui";
import type { FeatureCollection } from "geojson";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { GroundOverlay } from "../scene/ground-overlay";
import type { TwinCoordinate } from "../scene/types";
import type { IgnitionPoint } from "./simulation-flow";

export const GroundOverlayContext = createContext<GroundOverlay | null>(null);

interface Props {
  points: readonly IgnitionPoint[];
  result?: FeatureCollection;
  comparison?: boolean;
  onAdd?: (point: TwinCoordinate) => void;
  onMove?: (id: string, point: TwinCoordinate) => void;
  onSelect?: (id: string) => void;
  selectedId?: string;
}

// Densify only long edges so the outline follows sampled ground between
// distant vertices. Cache geographic stations across camera movements.
function footprintRings(result: FeatureCollection) {
  return result.features.flatMap(({ geometry }) => {
    const polygons = geometry?.type === "MultiPolygon" ? geometry.coordinates
      : geometry?.type === "Polygon" ? [geometry.coordinates] : [];
    return polygons.map(polygon => polygon.map(ring => ring.flatMap(([lon, lat], i) => {
      const [nextLon, nextLat] = ring[i + 1] ?? ring[i];
      const dx = ((nextLon - lon + 540) % 360) - 180;
      const dy = nextLat - lat;
      const length = Math.hypot(dx * Math.cos(lat * Math.PI / 180), dy) * 111_320;
      const steps = Math.min(64, Math.max(1, Math.ceil(length / 50)));
      return Array.from({ length: steps }, (_, j) => [
        ((lon + dx * j / steps + 540) % 360) - 180, lat + dy * j / steps,
      ]);
    })));
  });
}

function FireFootprint({ overlay, result, comparison }: { overlay: GroundOverlay; result: FeatureCollection; comparison?: boolean }) {
  const polygons = useMemo(() => footprintRings(result), [result]);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext("2d")!;
    return overlay.subscribe((project, width, height) => {
      const ratio = window.devicePixelRatio;
      if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
      if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = context.strokeStyle = getComputedStyle(canvas).color;
      context.setLineDash(comparison ? [] : [7.5, 5]);
      context.lineWidth = 2.5;
      for (const polygon of polygons) {
        context.beginPath();
        for (const ring of polygon) {
          let started = false;
          for (const [longitude, latitude] of ring) {
            if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) continue;
            const { x, y, z } = project({ longitude, latitude });
            if (z < 0 || z > 1) continue;
            if (!started) context.moveTo(x, y);
            else context.lineTo(x, y);
            started = true;
          }
          context.closePath();
        }
        context.globalAlpha = comparison ? 0.11 : 0.28;
        context.fill("evenodd");
        context.globalAlpha = 0.9;
        context.stroke();
      }
    });
  }, [overlay, polygons, comparison]);
  return <canvas aria-label={comparison ? "Comparison footprint" : "Simulation footprint"}
    className={`absolute inset-0 size-full ${comparison ? "text-primary" : "text-destructive"}`} ref={ref} />;
}

export function SimulationOverlay({ points, result, comparison, onAdd, onMove, onSelect, selectedId }: Props) {
  const overlay = useContext(GroundOverlayContext);
  const pins = useRef(new Map<string, HTMLElement>());
  const [drag, setDrag] = useState<{ id: string; point: TwinCoordinate }>();
  useEffect(() => {
    if (!overlay || !points.length) return;
    return overlay.subscribe(project => {
      for (const point of points) {
        const pin = pins.current.get(point.id);
        if (!pin) continue;
        const { x, y, z } = project(drag?.id === point.id ? drag.point : point);
        pin.style.visibility = z >= 0 && z <= 1 ? "visible" : "hidden";
        pin.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      }
    });
  }, [overlay, points, drag]);

  useEffect(() => {
    if (!overlay || !onAdd) return;
    const { canvas } = overlay;
    let start: PointerEvent | undefined;
    const down = (event: PointerEvent) => {
      start = event.isPrimary && !event.ctrlKey && !event.metaKey && !event.altKey && event.button === 0 ? event : undefined;
    };
    const cancel = () => { start = undefined; };
    const move = (event: PointerEvent) => {
      if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 4) cancel();
    };
    const up = (event: PointerEvent) => {
      move(event);
      if (start?.pointerId !== event.pointerId) return;
      cancel();
      const point = overlay.pick(event.clientX, event.clientY);
      if (point) onAdd(point);
    };
    const events = new AbortController();
    const options = { signal: events.signal, capture: true };
    canvas.classList.add("cursor-crosshair");
    canvas.addEventListener("pointerdown", down, options);
    canvas.addEventListener("pointermove", move, options);
    canvas.addEventListener("pointerup", up, options);
    canvas.addEventListener("pointercancel", cancel, options);
    return () => { events.abort(); canvas.classList.remove("cursor-crosshair"); };
  }, [overlay, onAdd]);

  if (!overlay?.canvas.parentElement) return null;
  return createPortal(
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {result && <FireFootprint overlay={overlay} result={result} comparison={comparison} />}
      {points.map(({ id }, index) => (
        <div key={id} className="absolute left-0 top-0" style={{ visibility: "hidden" }}
          ref={element => { if (element) pins.current.set(id, element); else pins.current.delete(id); }}>
          {onSelect ? (
            <Button type="button" size="icon" aria-label={`Ignition source ${index + 1}`}
              aria-pressed={id === selectedId} variant={id === selectedId ? "destructive" : "secondary"}
              className="pointer-events-auto relative size-8 touch-none rounded-full border-2 border-background tabular-nums shadow-md after:absolute after:-inset-1.5"
              // Pointer drags select on press. A click after release must not override
              // the selected destination when a duplicate move is rejected.
              onClick={event => { if (!onMove || event.detail === 0) onSelect(id); }}
              onPointerDown={event => {
                if (!onMove || !event.isPrimary || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                onSelect(id);
              }}
              onPointerMove={event => {
                if (!onMove || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const point = overlay.pick(event.clientX, event.clientY);
                if (point) setDrag({ id, point });
              }}
              onPointerUp={event => {
                if (drag?.id === id && event.currentTarget.hasPointerCapture(event.pointerId)) onMove?.(id, drag.point);
                setDrag(undefined);
              }}
              onLostPointerCapture={() => setDrag(undefined)}
            >{index + 1}</Button>
          ) : <Badge aria-label={`Ignition source ${index + 1}`} variant="destructive" className="size-7 justify-center rounded-full border-2 border-background tabular-nums">{index + 1}</Badge>}
        </div>
      ))}
    </div>, overlay.canvas.parentElement,
  );
}
