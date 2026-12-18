import {
  MapToolButton, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuCheckboxItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@geolibre/ui";
import { Grid2X2, Image, LoaderCircle, Map, RotateCw, Satellite } from "lucide-react";
import type { TwinBasemap } from "../../scene/imagery/source";
import type { ImagerySource, ImageryStatus } from "../../scene/imagery/types";
import { TERRAIN_SOURCE } from "../../scene/terrain/terrain";
import mapboxLogo from "./mapbox-logo.svg";

export interface TwinImageryControlsProps {
  terrainEnabled: boolean;
  terrainStatus: ImageryStatus["phase"];
  onTerrainChange(enabled: boolean): void;
  onTerrainRetry(): void;
  basemap: TwinBasemap;
  source: ImagerySource | null;
  status: ImageryStatus["phase"];
  theme: "light" | "dark";
  onBasemapChange(basemap: TwinBasemap): void;
  onRetry(): void;
  onOpenConfiguration?: () => void;
}

export function TwinImageryControls({ terrainEnabled, terrainStatus, onTerrainChange, onTerrainRetry, basemap, source, status, theme, onBasemapChange, onRetry, onOpenConfiguration }: TwinImageryControlsProps) {
  const enabled = basemap !== "none";
  const phase = !enabled ? "disabled" : !source ? "unconfigured" : status;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <MapToolButton theme={theme} aria-label="Map surface" data-testid="imagery-status" data-phase={phase}>
          <Image aria-hidden="true" /><span className="hidden @[42rem]/mapbar:inline">Surface</span>
        </MapToolButton>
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
        {terrainEnabled && enabled && terrainStatus === "loading" ? <p role="status" className="px-2 py-2 text-xs text-muted-foreground">Loading elevation…</p> : null}
        {terrainEnabled && enabled && terrainStatus === "error" ? (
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
        {enabled && source && status === "error" ? (
          <>
            <DropdownMenuSeparator />
            <p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Some map tiles could not load. Check the connection or Mapbox token and retry.</p>
            <DropdownMenuItem className="min-h-11 rounded-lg" onSelect={onRetry}><RotateCw aria-hidden="true" className="size-4" />Retry map</DropdownMenuItem>
          </>
        ) : null}
        {enabled && source && status === "unsupported" ? <p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Map coverage ends at approximately 85° north and south.</p> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TwinImageryAttribution({ source, terrainEnabled = false }: { source: ImagerySource; terrainEnabled?: boolean }) {
  const linkClassName = "relative inline-flex items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:inset-x-0 after:bottom-0 after:h-9 @max-[32rem]/scene:after:h-full";
  return (
    <div role="group" aria-label="Map attribution" className="pointer-events-auto surface-glass-subtle flex w-fit max-w-full flex-wrap items-center justify-end gap-x-2 rounded-tl-md px-2 py-0.5 text-[0.6875rem] leading-5 text-foreground">
      <a href="https://www.mapbox.com/" target="_blank" rel="noopener noreferrer" className={linkClassName}>
        <img src={mapboxLogo} width={81} height={20} alt="Mapbox" />
      </a>
      {[...source.attribution, ...(terrainEnabled ? TERRAIN_SOURCE.attribution : [])].map(credit => (
        <a key={credit.href} href={credit.href} target="_blank" rel="noopener noreferrer" className={linkClassName}>{credit.label}</a>
      ))}
    </div>
  );
}
