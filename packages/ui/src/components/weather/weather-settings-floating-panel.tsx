import { CloudSun, X } from "lucide-react";
import * as React from "react";
import { flushSync } from "react-dom";
import { Button } from "../button";
import { cn } from "../../lib/utils";
import {
  FloatingMapLauncher,
  FloatingMapPanel,
  FloatingMapPanelDragHandle,
} from "../floating-map-panel";
import type {
  FloatingPanelAnchor,
  FloatingPanelSize,
} from "../floating-map-panel-geometry";
import type { WeatherSettingsPanelProps } from "./types";
import { WeatherSettingsPanel } from "./weather-settings-panel";

const WEATHER_PANEL_WIDTH = 380;
const WEATHER_PANEL_FORM_HEIGHT = 832;

export interface WeatherSettingsFloatingPanelProps
  extends WeatherSettingsPanelProps {
  defaultOpen?: boolean;
  launcherSize?: FloatingPanelSize;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  trigger?: React.ReactElement;
}

export function WeatherSettingsFloatingPanel({
  defaultOpen = false,
  launcherSize,
  onOpenChange,
  open,
  trigger,
  theme = "light",
  ...panelProps
}: WeatherSettingsFloatingPanelProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isOpen = open ?? uncontrolledOpen;
  const [anchor, setAnchor] = React.useState<FloatingPanelAnchor>({
    edge: "right",
    offset: 0,
  });
  const [panelPresent, setPanelPresent] = React.useState(isOpen);
  React.useEffect(() => {
    if (
      !isOpen &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setPanelPresent(false);
    }
  }, [isOpen]);
  const setOpen = (nextOpen: boolean) => {
    if (nextOpen) setPanelPresent(true);
    if (open === undefined) setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };
  const triggerElement = trigger ?? (
    <Button type="button" variant="outline" className="text-foreground">
      <CloudSun aria-hidden="true" />
      Weather settings
    </Button>
  );
  const panelHeight =
    WEATHER_PANEL_FORM_HEIGHT +
    (panelProps.value?.mode === "auto" && panelProps.autoWeatherStatus
      ? 24
      : 0) +
    (panelProps.value?.mode === "auto" &&
    (panelProps.autoWeatherCondition || panelProps.autoWeatherSource)
      ? 64
      : 0);

  return (
    <div className={cn("pointer-events-none absolute inset-0", panelPresent ? "z-20" : "z-10")}>
      <FloatingMapLauncher
        anchor={anchor}
        hidden={isOpen || panelPresent}
        onActivate={() => setOpen(true)}
        onAnchorChange={setAnchor}
        size={launcherSize}
      >
        {React.cloneElement(triggerElement, {
          "aria-expanded": isOpen,
          "aria-haspopup": "dialog",
        } as React.HTMLAttributes<HTMLElement>)}
      </FloatingMapLauncher>

      {isOpen || panelPresent ? (
        <FloatingMapPanel
          anchor={anchor}
          aria-label="Weather settings"
          defaultSize={{ width: WEATHER_PANEL_WIDTH, height: panelHeight }}
          onAnchorChange={setAnchor}
        >
          <div
            className={cn(
              "relative h-full origin-center",
              isOpen
                ? "animate-in fade-in-0 zoom-in-95"
                : "pointer-events-none animate-out fade-out-0 zoom-out-95"
            )}
            data-state={isOpen ? "open" : "closed"}
            onAnimationEnd={(event) => {
              if (
                !isOpen &&
                event.currentTarget === event.target &&
                event.animationName === "exit"
              ) {
                flushSync(() => setPanelPresent(false));
              }
            }}
            style={{
              transformOrigin:
                anchor.edge === "left" || anchor.edge === "right"
                  ? `${anchor.edge} ${anchor.offset * 100}%`
                  : `${anchor.offset * 100}% ${anchor.edge}`,
            }}
          >
            <WeatherSettingsPanel
              {...panelProps}
              className="h-full max-h-none w-full max-w-none"
              theme={theme}
            />
            <FloatingMapPanelDragHandle className="absolute inset-x-0 top-0 z-10 h-[46px] rounded-t-[10px]" />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-1 top-1 z-20 size-11 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Close weather settings"
              onClick={() => setOpen(false)}
            >
              <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </div>
        </FloatingMapPanel>
      ) : null}
    </div>
  );
}
