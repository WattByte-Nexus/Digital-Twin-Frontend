import { Button, Label, Popover, PopoverContent, PopoverTrigger, Switch } from "@geolibre/ui";
import { LoaderCircle, RotateCw, Satellite } from "lucide-react";
import { useId } from "react";
import type { ImagerySource, ImageryStatus } from "../../scene/imagery/types";
import mapboxLogo from "./mapbox-logo.svg";

export interface TwinImageryControlsProps {
  enabled: boolean;
  source: ImagerySource | null;
  status: ImageryStatus;
  theme: "light" | "dark";
  onEnabledChange(enabled: boolean): void;
  onRetry(): void;
  onOpenConfiguration?: () => void;
}

function imagerySummary({ enabled, source, status }: Pick<TwinImageryControlsProps, "enabled" | "source" | "status">) {
  if (!enabled) return "Imagery off";
  if (!source) return "Set up imagery";
  if (status.phase === "loading") return "Loading imagery…";
  if (status.phase === "error") return status.loaded ? "Some imagery unavailable" : "Imagery unavailable";
  if (status.phase === "unsupported") return "Outside imagery coverage";
  return "Satellite imagery";
}

export function TwinImageryControls(props: TwinImageryControlsProps) {
  const { enabled, source, status, theme, onEnabledChange, onRetry, onOpenConfiguration } = props;
  const switchId = useId();
  const summary = imagerySummary(props);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="glass" className="pointer-events-auto min-h-11 min-w-0 max-w-full motion-safe:active:scale-[0.97]" aria-label="Imagery settings">
          {enabled && source && status.phase === "loading"
            ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
            : <Satellite aria-hidden="true" className="size-4" />}
          <span
            className="truncate"
            data-testid="imagery-status"
            data-phase={!enabled ? "disabled" : !source ? "unconfigured" : status.phase}
            data-loaded={status.loaded}
            data-pending={status.pending}
            data-failed={status.failed}
          >{summary}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={`${theme === "dark" ? "dark" : "theme-light"} surface-glass-overlay pointer-events-auto min-w-[var(--radix-popover-trigger-width)] space-y-3 motion-reduce:animate-none`}>
        <div className="flex min-h-11 items-center justify-between gap-4">
          <Label htmlFor={switchId}>Satellite imagery</Label>
          <Switch id={switchId} checked={enabled} onCheckedChange={onEnabledChange} />
        </div>
        <p className="text-sm text-muted-foreground">Imagery is shown on flat ground. Elevation is not included.</p>
        {enabled && !source ? (
          <div className="space-y-2 text-sm">
            <p>Add a public <code className="font-mono text-xs">VITE_MAPBOX_ACCESS_TOKEN</code> in the expert workspace’s Settings → Environment Variables, or configure it in the deployment environment.</p>
            <p className="text-muted-foreground">Saved runtime settings apply automatically. Build environment changes require a restart.</p>
            {onOpenConfiguration ? <Button variant="outline" className="min-h-11" onClick={onOpenConfiguration}>Open expert workspace</Button> : null}
          </div>
        ) : null}
        {enabled && source && (status.phase === "error" || status.failed > 0) ? (
          <div className="space-y-2 text-sm">
            <p role="status">Some imagery could not load. Check the connection and Mapbox token permissions, then retry.</p>
            <Button variant="outline" className="min-h-11" onClick={onRetry}><RotateCw aria-hidden="true" className="size-4" />Retry imagery</Button>
          </div>
        ) : null}
        {enabled && source && status.phase === "unsupported" ? <p role="status" className="text-sm">Satellite imagery is available between approximately 85° south and 85° north.</p> : null}
      </PopoverContent>
    </Popover>
  );
}

/** Unmodified logo supplied by Mapbox's attribution guide; no theme recoloring. */
export function TwinImageryAttribution({ source }: { source: ImagerySource }) {
  return (
    <div className="surface-glass-overlay flex max-w-full flex-wrap items-center gap-x-2 rounded-md px-2 text-xs text-foreground" aria-label="Imagery attribution">
      <a href="https://www.mapbox.com/" target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <img src={mapboxLogo} width={81} height={20} alt="Mapbox" />
      </a>
      {source.attribution.map((credit) => (
        <a key={credit.href} href={credit.href} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{credit.label}</a>
      ))}
    </div>
  );
}
