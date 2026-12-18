const DAY_SKY = [136, 198, 252] as const;
const DAY_HORIZON = [248, 250, 252] as const;
const NIGHT_SKY = [7, 17, 31] as const;
const NIGHT_HORIZON = [17, 24, 39] as const;
const TWILIGHT_HORIZON = [219, 126, 91] as const;
const NIGHT_LIGHTING_OVERLAY = [4, 12, 28] as const;
const TWILIGHT_LIGHTING_OVERLAY = [84, 38, 22] as const;

type Rgb = readonly [number, number, number];

export interface TimeOfDayLightingOverlay {
  color: string;
  opacity: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

function mixRgb(from: Rgb, to: Rgb, amount: number): Rgb {
  const t = clamp01(amount);
  return from.map((channel, index) =>
    Math.round(channel + (to[index] - channel) * t),
  ) as unknown as Rgb;
}

function rgb(value: Rgb): string {
  return `rgb(${value.join(", ")})`;
}

export function timeOfDaySky(solarAltitude: number) {
  const daylight = timeOfDayIllumination(solarAltitude);
  const twilight = 1 - clamp01(Math.abs(solarAltitude + 2) / 12);
  const sky = mixRgb(NIGHT_SKY, DAY_SKY, daylight);
  const baseHorizon = mixRgb(NIGHT_HORIZON, DAY_HORIZON, daylight);
  const horizon = mixRgb(baseHorizon, TWILIGHT_HORIZON, twilight * 0.72);
  return { sky, horizon };
}

export function timeOfDayIllumination(solarAltitude: number): number {
  return smoothstep((solarAltitude + 8) / 26);
}

/** Color grade for imagery, survey geometry and sky, below the user interface. */
export function timeOfDayLightingOverlay(
  solarAltitude: number,
): TimeOfDayLightingOverlay {
  const daylight = timeOfDayIllumination(solarAltitude);
  const twilight = 1 - clamp01(Math.abs(solarAltitude + 2) / 12);
  return {
    color: rgb(
      mixRgb(NIGHT_LIGHTING_OVERLAY, TWILIGHT_LIGHTING_OVERLAY, twilight),
    ),
    opacity: (1 - daylight) * 0.68,
  };
}
