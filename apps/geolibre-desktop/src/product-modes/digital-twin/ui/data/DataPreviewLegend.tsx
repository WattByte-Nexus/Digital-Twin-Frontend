import { Button, Card, Slider } from "@geolibre/ui";
import type { DigitalTwinEarthEngineLayer } from "../../../../lib/digital-twin-earth-engine";
import type { DigitalTwinReadyPointCloudDataset } from "../../../../lib/digital-twin-point-cloud";
import type { ImageryStatus } from "../../scene/imagery/types";

interface PreviewProps {
  layer: DigitalTwinEarthEngineLayer | DigitalTwinReadyPointCloudDataset;
  includeGroundScan: boolean;
  phase: ImageryStatus["phase"];
  gradient: string;
  opacity: number;
  onOpacityChange(value: number): void;
  onClose(): void;
}

export function DataPreviewLegend({ layer, includeGroundScan, phase, gradient, opacity, onOpacityChange, onClose }: PreviewProps) {
  const raster = "layerId" in layer ? layer : undefined;
  const status = !raster ? " · Survey preview" : phase === "error" ? " · Raster failed to load" : phase === "loading" ? " · Loading…" : "";
  const percent = Math.round(opacity * 100);
  return (
    <Card surface="panel" className="absolute inset-x-0 top-4 z-10 mx-auto w-fit max-w-[calc(100%-8rem)] gap-0 px-3 py-0 text-sm">
      <div className="flex items-center gap-2">
        <div className="min-w-0 py-1.5">
          <div role="status" className="truncate font-medium" title={layer.name}>{layer.name}{status}</div>
          <div className="truncate text-xs text-muted-foreground" title={layer.version}>
            {layer.version ? `Version ${layer.version}` : null}
            {!raster ? includeGroundScan ? " · Ground included" : " · Crowns only" : null}
          </div>
        </div>
        <Button variant="ghost" className="min-h-11 shrink-0" onClick={onClose}>{raster ? "Hide layer" : "End preview"}</Button>
      </div>
      {raster && gradient && phase !== "error" ? (
        <div className="min-w-0 text-xs tabular-nums">
          <div className="flex items-center gap-2" aria-label="Raster scale">
            <span>{raster.style.rescaleMin}</span>
            <div aria-hidden="true" className="h-2 flex-1 rounded-full" style={{ backgroundImage: gradient }} />
            <span>{raster.style.rescaleMax} {raster.units}</span>
          </div>
          <div className="flex items-center gap-3">
            Opacity
            <Slider className="h-11" aria-label="Raster opacity" value={[percent]} max={100}
              onValueChange={([value]) => onOpacityChange(value / 100)} />
            <span className="w-10 text-right">{percent}%</span>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
