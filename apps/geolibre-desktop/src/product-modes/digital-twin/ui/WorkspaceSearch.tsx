import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  type SurfaceTheme,
} from "@geolibre/ui";
import { Boxes, History, MapPinned } from "lucide-react";
import { useState } from "react";
import type { DigitalTwinAsset } from "../../../lib/digital-twin-assets";
import {
  digitalTwinRunStatusLabel,
  type DigitalTwinRegionRecord,
  type DigitalTwinRunRecord,
} from "../../../lib/digital-twin-runs";
import {
  assetName,
  kindLabel,
  matchesAssetQuery,
} from "./assets/asset-catalog";

interface WorkspaceSearchProps {
  theme: SurfaceTheme;
  open: boolean;
  regions: readonly DigitalTwinRegionRecord[];
  runs: readonly DigitalTwinRunRecord[];
  assets: readonly DigitalTwinAsset[];
  activeRegion: DigitalTwinRegionRecord | undefined;
  onClose: () => void;
  onRegion: (regionId: string) => void;
  onRun: (run: DigitalTwinRunRecord) => void;
  onAssets: (query: string, assetId?: string) => void;
}

export function WorkspaceSearch({
  theme,
  open,
  regions,
  runs,
  assets,
  activeRegion,
  onClose,
  onRegion,
  onRun,
  onAssets,
}: WorkspaceSearchProps) {
  const [input, setInput] = useState("");
  const query = input.trim();
  const normalized = query.toLowerCase();
  const matches =
    open && normalized && activeRegion
      ? assets.filter((asset) =>
          matchesAssetQuery(asset, activeRegion.name, normalized)
        )
      : [];
  const exact = matches.find(
    (asset) => asset.assetId.toLowerCase() === normalized
  );
  const suggestions = matches.slice(0, 4);
  const close = () => {
    setInput("");
    onClose();
  };
  const select = (action: () => void) => {
    close();
    action();
  };

  return (
    <CommandDialog
      className="top-[8%] max-h-[84dvh] translate-y-0"
      description="Find a region, asset or simulation run."
      onOpenChange={(next) => {
        if (!next) close();
      }}
      open={open}
      theme={theme}
      title="Search Digital Twin"
    >
      <CommandInput
        aria-label="Search regions, assets, and runs"
        placeholder="Search regions, assets, and runs…"
        value={input}
        onValueChange={setInput}
      />
      <CommandList>
        {regions.length > 0 && (
          <CommandGroup heading="Regions">
            {regions.map((region) => (
              <CommandItem
                key={region.id}
                value={`region ${region.id} ${region.name} ${region.status}`}
                onSelect={() => select(() => onRegion(region.id))}
              >
                <MapPinned aria-hidden="true" />
                <span className="truncate">{region.name}</span>
                <span className="ms-auto text-xs text-muted-foreground">
                  {region.status === "published" ? "Published" : "Draft"}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Assets" forceMount>
          {exact && (
            <CommandItem
              value={`exact ${exact.assetId}`}
              onSelect={() => select(() => onAssets(query, exact.assetId))}
            >
              <Boxes aria-hidden="true" />
              <span className="truncate">{exact.assetId}</span>
              <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                {kindLabel(exact.kind)}
              </span>
            </CommandItem>
          )}
          <CommandItem
            value="asset catalog"
            onSelect={() => select(() => onAssets(query))}
          >
            <Boxes aria-hidden="true" />
            <span className="truncate">
              {query ? `Search assets for “${query}”` : "Open asset catalog"}
            </span>
          </CommandItem>
          {!exact &&
            suggestions.map((asset) => (
              <CommandItem
                key={asset.assetId}
                value={`asset ${asset.assetId}`}
                onSelect={() => select(() => onAssets(query, asset.assetId))}
              >
                <span className="min-w-0">
                  <span className="block truncate">{assetName(asset)}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {kindLabel(asset.kind)} · {activeRegion?.name}
                    {assetName(asset) !== asset.assetId &&
                      ` · ${asset.assetId}`}
                  </span>
                </span>
              </CommandItem>
            ))}
        </CommandGroup>
        {runs.length > 0 && (
          <CommandGroup heading="Runs">
            {runs.map((run) => (
              <CommandItem
                key={run.id}
                value={`run ${run.id} ${run.simulationId} ${run.regionName} ${
                  run.status
                } ${run.scenarioName ?? ""}`}
                onSelect={() => select(() => onRun(run))}
              >
                <History aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate">{run.id}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {digitalTwinRunStatusLabel(run.status)} · {run.regionName}
                  </span>
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
