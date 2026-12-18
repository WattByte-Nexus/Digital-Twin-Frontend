import type { DigitalTwinRegionBounds } from "../../../../lib/digital-twin-runs";
import {
  directRunBody,
  scenarioCreateBody,
  scenarioSubmission,
  utcTimestamp,
} from "../../../../lib/digital-twin-scenarios";
import type { IgnitionPoint, ScenarioRunRequest } from "../simulation-flow";

export type SetupStep = "area" | "ignitions" | "weather" | "time" | "review";

const utc = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
  timeZoneName: "short",
});

export function weatherTime(value: string) {
  return Number.isFinite(Date.parse(value)) ? utc.format(new Date(value)) : value;
}

export function ignitionLabel({ latitude, longitude }: Omit<IgnitionPoint, "id">) {
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

// Compare at the displayed precision so a retyped marker matches its map pick.
export function matchingIgnition(
  points: IgnitionPoint[],
  target: Omit<IgnitionPoint, "id">,
  movingId?: string
) {
  const label = ignitionLabel(target);
  return points.findIndex((point) => point.id !== movingId && ignitionLabel(point) === label);
}

interface SetupIssue {
  step: Exclude<SetupStep, "review">;
  field: string;
  message: string;
}

export function reviewSetup(
  request: ScenarioRunRequest,
  region: DigitalTwinRegionBounds | null,
  readiness: { ready_to_simulate: boolean; reason_codes: string[] } | null
) {
  const issues: SetupIssue[] = [];
  const { ignitionPoints: points } = request;
  if (!request.regionId)
    issues.push({ step: "area", field: "scenario-location", message: "Choose a region" });
  if (request.mode === "synthetic") {
    const { bounds, windSpeedMph, windDirectionDegrees, durationHours } = request;
    if (!request.scenario.trim())
      issues.push({ step: "area", field: "scenario-name", message: "Name your scenario" });
    if (!region) issues.push({ step: "area", field: "region-status", message: "Check region bounds" });
    else if (
      !(
        region.west <= bounds.west &&
        bounds.west < bounds.east &&
        bounds.east <= region.east &&
        region.south <= bounds.south &&
        bounds.south < bounds.north &&
        bounds.north <= region.north
      )
    ) {
      issues.push({ step: "area", field: "scenario-west", message: "Set bounds inside the region" });
    }
    if (!request.baseWeatherVersion)
      issues.push({ step: "weather", field: "base-weather", message: "Choose base weather" });
    if (!Number.isFinite(windSpeedMph) || windSpeedMph < 0)
      issues.push({
        step: "weather",
        field: "run-wind-speed",
        message: "Enter a wind speed of 0 mph or more",
      });
    if (!(windDirectionDegrees >= 0 && windDirectionDegrees < 360))
      issues.push({
        step: "weather",
        field: "run-wind-direction",
        message: "Enter a direction from 0° to under 360°",
      });
    if (!Number.isInteger(durationHours) || durationHours <= 0)
      issues.push({
        step: "time",
        field: "simulation-duration",
        message: "Enter a whole number of hours above zero",
      });
    if (!issues.length) {
      try {
        scenarioCreateBody(scenarioSubmission(request));
      } catch {
        issues.push({ step: "weather", field: "base-weather", message: "Choose a valid weather version" });
      }
    }
  }
  const canSave = request.mode === "synthetic" && !request.scenarioId && !issues.length;

  if (!readiness?.ready_to_simulate && (region || request.mode !== "synthetic"))
    issues.push({
      step: "area",
      field: "region-status",
      message: readiness?.reason_codes.join(", ").replaceAll("_", " ") || "Check region readiness",
    });
  const extent = request.mode === "synthetic" ? request.bounds : region;
  if (!points.length)
    issues.push({ step: "ignitions", field: "manual-ignition-lat", message: "Add an ignition point" });
  else if (points.length > (request.mode === "synthetic" ? 100 : 1)) {
    issues.push({
      step: "ignitions",
      field: "ignition-list",
      message: request.mode === "synthetic" ? "Keep up to 100 ignitions" : "Keep only one ignition",
    });
  } else if (
    extent &&
    points.some(
      ({ latitude, longitude }) =>
        !(
          longitude >= extent.west &&
          longitude <= extent.east &&
          latitude >= extent.south &&
          latitude <= extent.north
        )
    )
  ) {
    issues.push({
      step: "ignitions",
      field: "ignition-list",
      message: "Move ignitions inside the simulation area",
    });
  }
  if (request.mode !== "synthetic") {
    if (request.mode === "bounded") {
      for (const [field, value] of [
        ["start", request.startAt],
        ["end", request.endAt],
      ]) {
        try {
          utcTimestamp(value);
        } catch {
          issues.push({
            step: "time",
            field: `run-${field}-at`,
            message: `Enter a valid ${field} time with UTC offset`,
          });
        }
      }
    } else if (!(request.durationHours > 0))
      issues.push({ step: "time", field: "simulation-duration", message: "Enter a duration above zero" });
    if (!(request.deltaTHours > 0))
      issues.push({ step: "time", field: "run-timestep", message: "Enter a timestep above zero" });
    if (!issues.length) {
      try {
        directRunBody(request);
      } catch (error) {
        issues.push({
          step: "time",
          field: request.mode === "bounded" ? "run-end-at" : "run-timestep",
          message: error instanceof Error ? error.message : "Check simulation time",
        });
      }
    }
  }
  return { issues, canSave };
}
