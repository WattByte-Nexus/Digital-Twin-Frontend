import {
  MapToolButton, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
  surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import { ChevronDown, DraftingCompass, ScanLine, Trees, TriangleAlert } from "lucide-react";
import type { TwinVisualizationMode } from "../scene/types";

const modes = {
  realistic: { name: "Realistic", icon: Trees },
  engineering: { name: "Engineering", icon: DraftingCompass },
  risk: { name: "Risk", icon: TriangleAlert },
};

export function TwinVisualizationControls({ mode, onModeChange, raw, onRawChange, scanVisible, theme }: {
  mode: TwinVisualizationMode;
  onModeChange(mode: TwinVisualizationMode): void;
  raw: boolean;
  onRawChange(raw: boolean): void;
  scanVisible: boolean;
  theme: SurfaceTheme;
}) {
  const { icon: Icon, name } = modes[mode];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <MapToolButton theme={theme} className="group"
          aria-label={`Visualization mode, ${name}${scanVisible && raw ? ", raw points" : ""}`}>
          <Icon aria-hidden="true" /><span className="hidden @[31rem]/mapbar:inline">{name}</span>
          {scanVisible && raw && <ScanLine aria-hidden="true" className="hidden @[31rem]/mapbar:block" />}
          <ChevronDown aria-hidden="true" className="hidden text-muted-foreground @[31rem]/mapbar:block motion-safe:transition-transform motion-safe:duration-150 group-aria-expanded:rotate-180" />
        </MapToolButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={`${surfaceThemeClassName(theme)} surface-glass-overlay w-56 min-w-(--radix-dropdown-menu-trigger-width) rounded-xl p-1.5 motion-safe:ease-out motion-safe:data-[state=open]:duration-200 motion-safe:data-[state=closed]:duration-150 motion-reduce:animate-none`}>
        <DropdownMenuLabel>Visualization mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup aria-label="Visualization mode" value={mode} onValueChange={value => onModeChange(value as TwinVisualizationMode)}>
          {Object.entries(modes).map(([value, { name: title, icon: Symbol }]) => (
            <DropdownMenuRadioItem key={value} value={value} aria-label={title} className="min-h-11 gap-3 rounded-lg py-2">
              <Symbol className="size-4 shrink-0" aria-hidden="true" />
              <span className="font-medium">{title}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {scanVisible && <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem indicator="box" className="min-h-11 rounded-lg" checked={raw} onCheckedChange={onRawChange} aria-label="Raw LiDAR points">
            <span className="font-medium">Raw LiDAR points</span>
          </DropdownMenuCheckboxItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
