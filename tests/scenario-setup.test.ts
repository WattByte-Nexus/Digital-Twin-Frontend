import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_WEATHER_SETTINGS } from "@geolibre/ui";
import {
  matchingIgnition,
  reviewSetup,
  weatherTime,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/views/scenario-setup";
import type { ScenarioRunRequest } from "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/simulation-flow";

const request: Extract<ScenarioRunRequest, { mode: "synthetic" }> = {
  mode: "synthetic",
  scenario: "East wind",
  regionId: "region a",
  location: "Test region",
  durationHours: 4,
  baseWeatherVersion: "2026-10-09T12:00:00Z",
  bounds: { west: -106, south: 39, east: -105, north: 40 },
  windSpeedMph: 18,
  windDirectionDegrees: 90,
  ignitionPoints: [{ id: "local-1", latitude: 39.8, longitude: -105.3 }],
  weather: DEFAULT_WEATHER_SETTINGS,
};
const ready = { ready_to_simulate: true, reason_codes: [] };
const region = request.bounds;

test("review lists every missing setup field and separates saving from running", () => {
  const blank = { ...request, scenario: "", ignitionPoints: [], baseWeatherVersion: "" };
  const review = reviewSetup(blank, region, ready);
  assert.deepEqual(
    review.issues.map((item) => item.field),
    ["scenario-name", "base-weather", "manual-ignition-lat"]
  );
  assert.equal(review.canSave, false);
  const named = reviewSetup({ ...request, ignitionPoints: [] }, region, ready);
  assert.equal(named.canSave, true);
  assert.deepEqual(
    named.issues.map((item) => item.step),
    ["ignitions"]
  );
  assert.deepEqual(reviewSetup({ ...request, scenarioId: "saved" }, region, ready), {
    issues: [],
    canSave: false,
  });
});

test("run readiness requires region readiness and ignitions inside the chosen area", () => {
  const review = reviewSetup({ ...request, bounds: { ...region, north: 39.5 } }, region, null);
  assert.equal(review.canSave, true);
  assert.deepEqual(
    review.issues.map((issue) => issue.field),
    ["region-status", "ignition-list"]
  );
  assert.deepEqual(reviewSetup(request, region, ready), { issues: [], canSave: true });
});

test("direct runs validate missing times alongside ignition points", () => {
  const review = reviewSetup(
    {
      ...request,
      mode: "bounded",
      startAt: "",
      endAt: "",
      deltaTHours: 1,
      ignitionPoints: [],
    },
    region,
    ready
  );
  assert.deepEqual(
    review.issues.map((issue) => issue.field),
    ["manual-ignition-lat", "run-start-at", "run-end-at"]
  );
  assert.equal(review.canSave, false);
});

test("map picks match entered coordinates at displayed precision and exclude the moving marker", () => {
  const picked = { id: "map", latitude: 39.8000001, longitude: -105.3000001 };
  const typed = request.ignitionPoints[0];
  assert.equal(matchingIgnition([picked], typed), 0);
  assert.equal(matchingIgnition([picked], typed, picked.id), -1);
  assert.equal(matchingIgnition([picked], typed, "other"), 0);
  assert.equal(matchingIgnition([picked], { ...typed, latitude: 39.80001 }), -1);
});

test("weather times display a readable date and explicit UTC zone", () => {
  assert.equal(weatherTime("2026-10-09T06:00:00-06:00"), "Oct 9, 2026, 12:00 UTC");
});
