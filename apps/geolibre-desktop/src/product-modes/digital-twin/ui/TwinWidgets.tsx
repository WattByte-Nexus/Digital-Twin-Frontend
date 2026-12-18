import {
  Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, surfaceThemeClassName, type SurfaceTheme,
} from "@geolibre/ui";
import { PanelsTopLeft, RotateCcw } from "lucide-react";
import { useState } from "react";

const widgets = [
  ["zoom", "Zoom buttons"],
  ["camera", "Camera tools"],
  ["extent", "Region reset"],
  ["key", "Survey legend and isolation"],
  ["weather", "Weather controls"],
  ["physics", "Conductor physics"],
  ["monitor", "Monitoring status"],
  ["risk", "Risk review"],
  ["gap", "Gap labels"],
] as const;
type Widget = typeof widgets[number][0];
const storageKey = "nexus.live.hiddenWidgets";

function readHidden(): Widget[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return widgets.flatMap(([id]) => Array.isArray(data) && data.includes(id) ? [id] : []);
  } catch { return []; }
}

export function useTwinWidgets() {
  const [hidden, setHidden] = useState(readHidden);
  function update(next: Widget[]) {
    setHidden(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { /* Keep session settings when browser storage is blocked. */ }
  }
  return {
    visible: (id: Widget) => !hidden.includes(id),
    toggle: (id: Widget) => update(hidden.includes(id) ? hidden.filter(key => key !== id) : [...hidden, id]),
    restore: () => update([]),
    customized: hidden.length > 0,
  };
}

export function TwinWidgets({ theme, settings }: { theme: SurfaceTheme; settings: ReturnType<typeof useTwinWidgets> }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Widgets" title="Show or hide map widgets"
          className="min-h-11 min-w-11 shrink-0 motion-safe:active:scale-[0.97]">
          <PanelsTopLeft aria-hidden="true" /><span className="hidden lg:inline">Widgets</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12}
        className={`${surfaceThemeClassName(theme)} surface-glass-overlay w-64 min-w-(--radix-dropdown-menu-trigger-width) overflow-y-auto motion-safe:data-[state=open]:duration-200 motion-safe:data-[state=closed]:duration-150 motion-reduce:animate-none`}>
        <DropdownMenuLabel>Live map widgets</DropdownMenuLabel>
        {widgets.map(([id, label]) => (
          <DropdownMenuCheckboxItem key={id} indicator="box" className="min-h-11"
            checked={settings.visible(id)} onCheckedChange={() => settings.toggle(id)}
            onSelect={event => event.preventDefault()}>{label}</DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!settings.customized} className="min-h-11" onSelect={settings.restore}>
          <RotateCcw aria-hidden="true" /> Restore all widgets
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
