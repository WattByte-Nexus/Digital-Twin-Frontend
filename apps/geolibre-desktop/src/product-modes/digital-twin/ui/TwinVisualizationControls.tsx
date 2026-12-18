import {
  Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
  surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import { ChevronDown, DraftingCompass, ScanLine, Trees, TriangleAlert } from "lucide-react";
import type { TwinVisualizationMode } from "../scene/types";

const modes = {
  realistic: { name: "Realistic", icon: Trees, detail: "Timber poles and shaded tree crowns" },
  engineering: { name: "Engineering", icon: DraftingCompass, detail: "High-contrast wires on muted terrain" },
  risk: { name: "Risk", icon: TriangleAlert, detail: "Review gaps between spans and trees" },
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
        <Button type="button" variant="secondary" size="sm" className="group min-h-11 shrink-0 motion-safe:active:scale-[0.97]"
          aria-label={`Visualization mode, ${name}${scanVisible && raw ? ", raw points" : ""}`}>
          <Icon aria-hidden="true" className="size-4" />{name}
          {scanVisible && raw && <ScanLine aria-hidden="true" className="size-4" />}
          <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 group-data-[state=open]:rotate-180" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={`${surfaceThemeClassName(theme)} surface-glass-overlay w-80 min-w-(--radix-dropdown-menu-trigger-width) rounded-xl p-1.5 motion-safe:ease-out motion-safe:data-[state=open]:duration-200 motion-safe:data-[state=closed]:duration-150 motion-reduce:animate-none`}>
        <DropdownMenuLabel>Visualization mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup aria-label="Visualization mode" value={mode} onValueChange={value => onModeChange(value as TwinVisualizationMode)}>
          {Object.entries(modes).map(([value, { name: title, icon: Symbol, detail }]) => (
            <DropdownMenuRadioItem key={value} value={value} aria-label={title} className="min-h-11 gap-3 rounded-lg py-2">
              <Symbol className="size-4 shrink-0" aria-hidden="true" />
              <span className="grid gap-0.5 font-medium">{title}
                <span className="text-xs font-normal text-muted-foreground">{detail}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {scanVisible && <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem indicator="box" className="min-h-11 rounded-lg" checked={raw} onCheckedChange={onRawChange} aria-label="Raw LiDAR points">
            <span className="grid gap-0.5 font-medium">Raw LiDAR points
              <span className="text-xs font-normal text-muted-foreground">Original scan colors without shading</span>
            </span>
          </DropdownMenuCheckboxItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
