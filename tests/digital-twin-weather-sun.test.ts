import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_WEATHER_SETTINGS } from "../packages/ui/src/components/weather/types";
import {
  mountainWeatherDateTime,
  weatherSettingsDateMs,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/weather-settings-time";
import {
  timeOfDayIllumination,
  timeOfDayLightingOverlay,
  timeOfDaySky,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/weather-time-of-day-presentation";

describe("weatherSettingsDateMs", () => {
  it("uses the popup's local date and time in manual mode", () => {
    const dateMs = weatherSettingsDateMs({
      ...DEFAULT_WEATHER_SETTINGS,
      date: "2026-08-07",
      hour: 18,
      minute: 45,
    });
    assert.equal(dateMs, new Date(2026, 7, 7, 18, 45).getTime());
  });

  it("tracks the current instant in automatic mode", () => {
    const now = Date.UTC(2026, 7, 7, 12, 30);
    assert.equal(
      weatherSettingsDateMs({ ...DEFAULT_WEATHER_SETTINGS, mode: "auto" }, now),
      now
    );
  });

  it("falls back to the current instant for an invalid date", () => {
    const now = Date.UTC(2026, 7, 7, 12, 30);
    assert.equal(
      weatherSettingsDateMs(
        { ...DEFAULT_WEATHER_SETTINGS, date: "not-a-date" },
        now
      ),
      now
    );
    assert.equal(
      weatherSettingsDateMs(
        { ...DEFAULT_WEATHER_SETTINGS, date: "2026-02-31" },
        now
      ),
      now
    );
  });
});

describe("mountainWeatherDateTime", () => {
  it("uses Mountain Daylight Time in summer", () => {
    assert.deepEqual(mountainWeatherDateTime("2026-08-12T18:07:00Z"), {
      date: "2026-08-12",
      hour: 12,
      minute: 7,
      month: 8,
    });
  });

  it("uses Mountain Standard Time and the local date in winter", () => {
    assert.deepEqual(mountainWeatherDateTime("2026-01-01T03:15:00Z"), {
      date: "2025-12-31",
      hour: 20,
      minute: 15,
      month: 12,
    });
  });
});

describe("timeOfDaySky", () => {
  it("moves from the night palette to the day palette with solar altitude", () => {
    const night = timeOfDaySky(-30);
    const day = timeOfDaySky(60);
    assert.equal(night["sky-color"], "rgb(7, 17, 31)");
    assert.equal(day["sky-color"], "rgb(136, 198, 252)");
    assert.notEqual(night["horizon-color"], day["horizon-color"]);
  });

  it("warms the horizon around twilight", () => {
    const night = timeOfDaySky(-30);
    const twilight = timeOfDaySky(-2);
    assert.notEqual(twilight["horizon-color"], night["horizon-color"]);
  });

  it("returns bounded illumination for local raster dimming", () => {
    assert.equal(timeOfDayIllumination(-30), 0);
    assert.equal(timeOfDayIllumination(60), 1);
    assert.ok(timeOfDayIllumination(0) > 0);
    assert.ok(timeOfDayIllumination(0) < 1);
  });

  it("provides a global lighting overlay that is strongest at night", () => {
    const night = timeOfDayLightingOverlay(-30);
    const twilight = timeOfDayLightingOverlay(-2);
    const day = timeOfDayLightingOverlay(60);

    assert.ok(night.opacity >= 0.6);
    assert.ok(twilight.opacity > day.opacity);
    assert.equal(day.opacity, 0);
    assert.notEqual(night.color, twilight.color);
  });
});
