import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuCheckboxItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@geolibre/ui";
import { Grid2X2, Image, LoaderCircle, Map, RotateCw, Satellite } from "lucide-react";
import type { TwinBasemap } from "../../scene/imagery/source";
import type { ImagerySource, ImageryStatus } from "../../scene/imagery/types";
import { TERRAIN_SOURCE } from "../../scene/terrain/terrain";
import mapboxLogo from "./mapbox-logo.svg";

export interface TwinImageryControlsProps {
  terrainEnabled: boolean;
  terrainStatus: ImageryStatus;
  onTerrainChange(enabled: boolean): void;
  onTerrainRetry(): void;
  basemap: TwinBasemap;
  source: ImagerySource | null;
  status: ImageryStatus;
  theme: "light" | "dark";
  onBasemapChange(basemap: TwinBasemap): void;
  onRetry(): void;
  onOpenConfiguration?: () => void;
}

export function TwinImageryControls({ terrainEnabled, terrainStatus, onTerrainChange, onTerrainRetry, basemap, source, status, theme, onBasemapChange, onRetry, onOpenConfiguration }: TwinImageryControlsProps) {
  const enabled = basemap !== "none";
  const phase = !enabled ? "disabled" : !source ? "unconfigured" : status.phase;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="sm" className="min-h-11 shrink-0 motion-safe:active:scale-[0.97]"
          aria-label="Map surface" data-testid="imagery-status" data-phase={phase}
          data-loaded={status.loaded} data-pending={status.pending} data-failed={status.failed}
        >
          <Image aria-hidden="true" className="size-4" /> Surface
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={`${theme === "dark" ? "dark" : "theme-light"} surface-glass-overlay min-w-[max(16rem,var(--radix-dropdown-menu-trigger-width))] rounded-xl p-1.5 motion-reduce:animate-none`}>
        <DropdownMenuLabel>Map surface</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={basemap} onValueChange={value => {
          if (value === "satellite" || value === "map" || value === "none") onBasemapChange(value);
        }}>
          <DropdownMenuRadioItem className="min-h-11 rounded-lg" value="satellite"><Satellite aria-hidden="true" className="size-4" />Satellite imagery</DropdownMenuRadioItem>
          <DropdownMenuRadioItem className="min-h-11 rounded-lg" value="map"><Map aria-hidden="true" className="size-4" />Map</DropdownMenuRadioItem>
          <DropdownMenuRadioItem className="min-h-11 rounded-lg" value="none"><Grid2X2 aria-hidden="true" className="size-4" />No basemap</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={terrainEnabled && enabled} disabled={!source || !enabled} onCheckedChange={onTerrainChange} className="min-h-11 rounded-lg">
          Terrain
        </DropdownMenuCheckboxItem>
        {terrainEnabled && enabled && terrainStatus.phase === "loading" ? <p role="status" className="px-2 py-2 text-xs text-muted-foreground">Loading elevation…</p> : null}
        {terrainEnabled && enabled && terrainStatus.phase === "error" ? (
          <>
            <p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Some elevation tiles could not load.</p>
            <DropdownMenuItem onSelect={onTerrainRetry} className="min-h-11 rounded-lg"><RotateCw aria-hidden="true" className="size-4" />Retry terrain</DropdownMenuItem>
          </>
        ) : null}
        {enabled && phase === "loading" ? <p role="status" className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-3 motion-safe:animate-spin" />Loading map…</p> : null}
        {enabled && !source ? (
          <>
            <DropdownMenuSeparator />
            <p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Add a public Mapbox token in Settings → Environment Variables in the expert workspace.</p>
            {onOpenConfiguration ? <DropdownMenuItem className="min-h-11 rounded-lg" onSelect={onOpenConfiguration}>Open expert workspace</DropdownMenuItem> : null}
          </>
        ) : null}
        {enabled && source && (status.phase === "error" || status.failed > 0) ? (
          <>
            <DropdownMenuSeparator />
            <p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Some map tiles could not load. Check the connection or Mapbox token and retry.</p>
            <DropdownMenuItem className="min-h-11 rounded-lg" onSelect={onRetry}><RotateCw aria-hidden="true" className="size-4" />Retry map</DropdownMenuItem>
          </>
        ) : null}
        {enabled && source && status.phase === "unsupported" ? <p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Map coverage ends at approximately 85° north and south.</p> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Provider credits remain readable without a floating settings card over the map. */
export function TwinImageryAttribution({ source, terrainEnabled = false }: { source: ImagerySource; terrainEnabled?: boolean }) {
  const linkClassName = "relative inline-flex items-center rounded-sm py-1 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2";
  return (
    <div className="surface-glass-overlay flex max-w-full flex-wrap items-center justify-end gap-x-2 rounded-sm px-2 text-xs text-foreground" aria-label="Map attribution">
      <a href="https://www.mapbox.com/" target="_blank" rel="noopener noreferrer" className={linkClassName}>
        <img src={mapboxLogo} width={81} height={20} alt="Mapbox" />
      </a>
      {[...source.attribution, ...(terrainEnabled ? TERRAIN_SOURCE.attribution : [])].map(credit => (
        <a key={credit.href} href={credit.href} target="_blank" rel="noopener noreferrer" className={linkClassName}>{credit.label}</a>
      ))}
    </div>
  );
}
