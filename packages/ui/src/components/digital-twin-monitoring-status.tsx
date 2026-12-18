import { formatDistanceToNowStrict } from "date-fns";
import {
  Activity,
  CircleCheck,
  CloudOff,
  CloudSun,
  TriangleAlert,
} from "lucide-react";
import { cn } from "../lib/utils";
import { Badge } from "./badge";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";

export type DigitalTwinMonitoringTone = "current" | "degraded" | "offline";

export interface DigitalTwinMonitoringStatusProps {
  className?: string;
  detail: string;
  label: string;
  observedAt?: string | null;
  onOpenWeather?: () => void;
  themeMode?: "light" | "dark";
  tone?: DigitalTwinMonitoringTone;
  onOpenDiagnostics?: () => void;
}

const monitoringStyles: Record<DigitalTwinMonitoringTone, string> = {
  current:
    "border-[hsl(var(--dt-status-ok-border))] bg-[hsl(var(--dt-status-ok-surface))] text-[hsl(var(--dt-status-ok-text))]",
  degraded:
    "border-[hsl(var(--dt-status-review-border))] bg-[hsl(var(--dt-status-review-surface))] text-[hsl(var(--dt-status-review-text))]",
  offline:
    "border-[hsl(var(--dt-status-failed-border))] bg-[hsl(var(--dt-status-failed-surface))] text-[hsl(var(--dt-status-failed-text))]",
};

export function DigitalTwinMonitoringStatus({
  className,
  detail,
  label,
  observedAt,
  onOpenWeather,
  themeMode = "dark",
  tone = "current",
  onOpenDiagnostics,
}: DigitalTwinMonitoringStatusProps) {
  const MonitoringIcon =
    tone === "offline"
      ? CloudOff
      : tone === "current"
      ? CircleCheck
      : TriangleAlert;
  const observation =
    observedAt && Number.isFinite(Date.parse(observedAt))
      ? new Date(observedAt)
      : null;
  const summary = observation
    ? formatDistanceToNowStrict(observation, {
        addSuffix: true,
        roundingMethod: "floor",
      })
    : detail;
  const themeClassName = themeMode === "dark" ? "dark" : "theme-light";
  const overlayClassName = cn(themeClassName, "surface-glass-overlay");

  return (
    <DropdownMenu>
      <span role="status" className="sr-only">
        {label}. {detail}
      </span>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`Monitoring status: ${label}. ${summary}`}
          className={cn(
            themeClassName,
            "group relative h-9 max-w-full shrink-0 after:absolute after:inset-x-0 after:-inset-y-1 rounded-full p-0 hover:bg-transparent hover:text-inherit",
            className
          )}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Badge
            className={cn(
              "h-9 min-w-0 max-w-full gap-1.5 rounded-full px-3 text-xs font-semibold transition-[filter] group-hover:brightness-110",
              monitoringStyles[tone]
            )}
            variant="outline"
          >
            <MonitoringIcon aria-hidden="true" className="h-3.5 w-3.5" />
            <span>{label}</span>
            <span className="truncate font-normal opacity-80">· {summary}</span>
          </Badge>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className={cn(
          overlayClassName,
          "w-72 min-w-[var(--radix-dropdown-menu-trigger-width)]"
        )}
        aria-label="Monitoring details"
      >
        <DropdownMenuLabel>
          {label}
          {observation && (
            <span className="mt-1 block text-xs tabular-nums">
              Last observation{" "}
              {observation.toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              })}
            </span>
          )}
          <span className="mt-1 block text-sm font-normal text-muted-foreground">
            {detail}
          </span>
        </DropdownMenuLabel>
        {(onOpenWeather || onOpenDiagnostics) && <DropdownMenuSeparator />}
        {onOpenWeather && (
          <DropdownMenuItem className="min-h-11 gap-2" onSelect={onOpenWeather}>
            <CloudSun aria-hidden="true" className="size-4" />
            Weather details
          </DropdownMenuItem>
        )}
        {onOpenDiagnostics && (
          <DropdownMenuItem
            className="min-h-11 gap-2"
            onSelect={onOpenDiagnostics}
          >
            <Activity aria-hidden="true" className="size-4" />
            Diagnostics
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
