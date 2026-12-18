import { Fragment } from "react";
import { Layers3 } from "lucide-react";
import { MapToolButton } from "./map-tool-button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu";
import { DEFAULT_DIGITAL_TWIN_MAP_DISPLAY_SETTINGS, type DigitalTwinMapDisplaySettings } from "./digital-twin-map-toolbar";
import { surfaceThemeClassName, type SurfaceTheme } from "../lib/surface-theme";

export type DigitalTwinReferenceSettings = Pick<DigitalTwinMapDisplaySettings,
  "placeLabels" | "roadLabels" | "poiLabels" | "waterLabels" | "roads" | "water" | "buildings" | "parks" | "boundaries">;

export const DEFAULT_DIGITAL_TWIN_REFERENCE_SETTINGS: DigitalTwinReferenceSettings = Object.fromEntries(
  ["placeLabels", "roadLabels", "poiLabels", "waterLabels", "roads", "water", "buildings", "parks", "boundaries"]
    .map(key => [key, DEFAULT_DIGITAL_TWIN_MAP_DISPLAY_SETTINGS[key as keyof DigitalTwinReferenceSettings]]),
) as DigitalTwinReferenceSettings;

const groups: { title: string; items: [keyof DigitalTwinReferenceSettings, string][] }[] = [
  { title: "Reference labels", items: [["placeLabels", "City & place names"], ["roadLabels", "Road names & route numbers"], ["poiLabels", "Points of interest"], ["waterLabels", "Water names"]] },
  { title: "Map detail", items: [["roads", "Roads & paths"], ["water", "Water features"], ["buildings", "Buildings"], ["parks", "Parks & green space"], ["boundaries", "Administrative boundaries"]] },
];

export interface DigitalTwinSurveyVisibility {
  pointCloud: boolean;
  trees: boolean;
  treeBounds: boolean;
  poles: boolean;
  lines: boolean;
}

export const DEFAULT_DIGITAL_TWIN_SURVEY_VISIBILITY: DigitalTwinSurveyVisibility = {
  pointCloud: true, trees: true, treeBounds: false, poles: true, lines: true,
};

export interface DigitalTwinSurveyControls {
  visibility: DigitalTwinSurveyVisibility;
  onVisibilityChange(value: DigitalTwinSurveyVisibility): void;
  includeGroundScan: boolean;
  onIncludeGroundScanChange(value: boolean): void;
  name?: string;
  status: string;
  attribution?: string;
  error?: string | null;
  onRetry?(): void;
  onFocus?(): void;
  focusDisabled?: boolean;
  hasAssets?: boolean;
}

function SurveySection({ survey }: { survey: DigitalTwinSurveyControls }) {
  return <>
    <DropdownMenuLabel>{survey.name || survey.hasAssets ? "Survey & model" : "Survey"}</DropdownMenuLabel>
    <div role="status" className="max-w-72 px-2 py-2 text-sm">
      {survey.name ? <p className="font-medium">{survey.name}</p> : null}
      <p className="text-muted-foreground">{survey.status}</p>
      {survey.error ? <p className="text-destructive">{survey.error}</p> : null}
    </div>
    {survey.name || survey.hasAssets ? ([["pointCloud", "Point cloud"], ["trees", "Trees"], ["treeBounds", "Tree bounding boxes"], ["poles", "Measured poles"], ["lines", "Conductor lines"]] as const).filter(([key]) => key === "pointCloud" ? survey.name : survey.hasAssets).map(([key, label]) =>
      <DropdownMenuCheckboxItem key={key} className="min-h-11 rounded-lg" checked={survey.visibility[key]} disabled={key === "treeBounds" && !survey.visibility.trees} onSelect={event => event.preventDefault()} onCheckedChange={checked => survey.onVisibilityChange({ ...survey.visibility, [key]: checked === true })}>{label}</DropdownMenuCheckboxItem>) : null}
    {survey.name ? <DropdownMenuCheckboxItem className="min-h-11 rounded-lg" checked={survey.includeGroundScan}
      disabled={!survey.visibility.pointCloud || !survey.name}
      onSelect={event => event.preventDefault()} onCheckedChange={checked => survey.onIncludeGroundScanChange(checked === true)}>
      Include ground scan
    </DropdownMenuCheckboxItem> : null}
    {survey.name && survey.onFocus ? <DropdownMenuItem className="min-h-11 rounded-lg" disabled={survey.focusDisabled} onSelect={survey.onFocus}>Focus on survey</DropdownMenuItem> : null}
    {survey.onRetry ? <DropdownMenuItem className="min-h-11 rounded-lg" onSelect={survey.onRetry}>Retry survey</DropdownMenuItem> : null}
    {survey.attribution ? <p className="max-w-72 px-2 py-2 text-xs text-muted-foreground">{survey.attribution}</p> : null}
    <DropdownMenuSeparator />
  </>;
}

/** Shared reference controls; surface and camera controls are composed by the workspace. */
export function DigitalTwinReferenceControls({ value, onValueChange, theme, disabled, error, onRetry, survey }: {
  value: DigitalTwinReferenceSettings;
  onValueChange(value: DigitalTwinReferenceSettings): void;
  theme: SurfaceTheme;
  disabled?: boolean;
  error?: boolean;
  onRetry(): void;
  survey?: DigitalTwinSurveyControls;
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <MapToolButton theme={theme} disabled={disabled && !survey} aria-label="Map layers">
        <Layers3 aria-hidden="true" /><span className="hidden @[42rem]/mapbar:inline">Layers</span>
      </MapToolButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="start"
      className={`${surfaceThemeClassName(theme)} surface-glass-overlay min-w-[max(16rem,var(--radix-dropdown-menu-trigger-width))] overscroll-y-contain rounded-xl p-1.5 motion-reduce:animate-none`}
      style={{ maxHeight: "min(36rem, 75dvh, var(--radix-dropdown-menu-content-available-height))" }}
    >
      {survey ? <SurveySection survey={survey} /> : null}
      {groups.map(({ title, items }, index) => <Fragment key={title}>
        {index > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
        {items.map(([key, label]) => <DropdownMenuCheckboxItem key={key} disabled={disabled} className="min-h-11 rounded-lg data-[disabled]:opacity-50" checked={value[key]} onSelect={event => event.preventDefault()} onCheckedChange={checked => onValueChange({ ...value, [key]: checked === true })}>{label}</DropdownMenuCheckboxItem>)}
      </Fragment>)}
      {error ? <><p role="status" className="max-w-72 px-2 py-2 text-sm text-muted-foreground">Some reference tiles could not load.</p><DropdownMenuItem className="min-h-11 rounded-lg" onSelect={onRetry}>Retry reference layers</DropdownMenuItem></> : null}
    </DropdownMenuContent>
  </DropdownMenu>;
}
