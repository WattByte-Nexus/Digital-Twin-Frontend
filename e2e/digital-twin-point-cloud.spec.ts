import { imageryTile, setImageryToken } from "./twin-raster-fixture";
import { expect, test, type Page } from "./test";
import fixtures from "../tests/fixtures/digital-twin-engine.api-fixtures.json";
import networkAssets from "../tests/fixtures/twin-network-assets.json";

const longitude = -105.25, latitude = 39.75;
const pointCount = 441;
const elevation = 1745;
// Focus above the points: the native reference grid must not occlude survey detail below its target.
const manifestCenterElevation = elevation + 50;
const surveyAssets = [...networkAssets, {
  kind: "tree",
  asset_id: "survey-tree-1",
  region_id: "golden-co",
  location: { lon: -105.24968, lat: 39.75026 },
  species: null,
  height_m: 7,
  canopy_radius_m: 1,
  source_ref: "browser-test-survey",
  segmentation: {
    bounds: [-105.24969, 39.75025, 1745, -105.24967, 39.75027, 1752],
    point_count: 20,
  },
}];

function ecef(lon: number, lat: number, altitude: number): number[] {
  const longitude = lon * Math.PI / 180, latitude = lat * Math.PI / 180;
  const n = 6378137 / Math.sqrt(1 - 6.6943799901413165e-3 * Math.sin(latitude) ** 2);
  return [(n + altitude) * Math.cos(latitude) * Math.cos(longitude), (n + altitude) * Math.cos(latitude) * Math.sin(longitude), (n * (1 - 6.6943799901413165e-3) + altitude) * Math.sin(latitude)];
}
const rtc = ecef(longitude, latitude, elevation);

/** Real PNTS v1 bytes: WGS84 ECEF RTC, float positions, packed RGB. */
function pointTile(crowns: boolean): Buffer {
  let json = JSON.stringify({ POINTS_LENGTH: pointCount, RTC_CENTER: rtc, POSITION: { byteOffset: 0 }, RGB: { byteOffset: pointCount * 12 } });
  while ((28 + json.length) % 8) json += " ";
  const binaryLength = Math.ceil(pointCount * 15 / 8) * 8;
  const buffer = Buffer.alloc(28 + json.length + binaryLength);
  buffer.write("pnts");
  [1, buffer.length, json.length, binaryLength, 0, 0].forEach((n, i) => buffer.writeUInt32LE(n, 4 + i * 4));
  buffer.write(json, 28);
  let index = 0;
  for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++, index++) {
    const coordinate = ecef(longitude + x * 0.000025, latitude + y * 0.00002, elevation);
    coordinate.forEach((value, axis) => buffer.writeFloatLE(value - rtc[axis], 28 + json.length + index * 12 + axis * 4));
    Buffer.from(crowns ? [0, 255, 255] : [255, 0, 255]).copy(buffer, 28 + json.length + pointCount * 12 + index * 3);
  }
  return buffer;
}

async function installSurvey(page: Page, options: { failTiles?: boolean; withAssets?: boolean; withSampling?: boolean; manifestGate?: Promise<unknown> } = {}) {
  const requests: string[] = [];
  let failed = options.failTiles ?? false;
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 401, body: "Imagery unavailable in survey test" }));
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ status: 404 }));
  await page.route("**/api/digital-twin/access", route => route.fulfill({ json: {
    subject_id: "survey-operator", display_name: "Survey operator", organization: { id: "test", name: "Test operations" },
    roles: ["administrator"], capabilities: ["digital-twin", "administration"],
    regions: [{ id: "golden-co", name: "Golden" }], most_recently_used_region_id: "golden-co", saved_start_location: "digital-twin",
  } }));
  const descriptor = {
    dataset_id: "golden-lidar", region_id: "golden-co", name: "Golden recipe12 fixture", status: "ready", format: "3d-tiles-point-cloud",
    tileset_url: "/survey-fixture/recipe12/tileset.json", bounds: [-105.2505, 39.7495, -105.2495, 39.7505], bounds_crs: "EPSG:4326",
    position_crs: "EPSG:4978", scene_scale: { linear_unit: "meter", meters_per_unit: 1 }, attributes: ["position", "color"],
    point_count: pointCount, source_point_count: options.withSampling ? 1000 : pointCount, minimum_spacing_m: 0.05, version: "recipe12", attribution: "Deterministic survey fixture",
    updated_at: "2026-11-13T00:00:00Z", failure_code: null, latest_build: { status: "ready", version: "recipe12", updated_at: "2026-11-13T00:00:00Z", failure_code: null },
  };
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, "");
    let json: unknown = { items: [], next_cursor: null };
    if (path === "/regions") json = fixtures.region_page;
    else if (path === "/regions/golden-co") json = fixtures.region;
    else if (path.endsWith("/point-cloud-datasets")) json = { items: [descriptor], active_dataset_id: descriptor.dataset_id };
    else if (path.endsWith("/weather-datasets")) json = fixtures.weather_page;
    else if (path.endsWith("/readiness")) json = fixtures.region_readiness;
    else if (path.endsWith("/assets")) json = options.withAssets ? surveyAssets : [];
    else if (path === "/data-sources") json = [];
    else if (path.endsWith(".geojson")) json = { type: "FeatureCollection", features: [] };
    else if (path === "/health/live") json = { status: "live" };
    else if (path === "/health/ready") json = { status: "ready" };
    await route.fulfill({ json });
  });
  await page.route("**/survey-fixture/**", async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path.endsWith(".pnts")) {
      await route.fulfill(failed ? { status: 503, body: "Temporary fixture failure" } : { contentType: "application/octet-stream", body: pointTile(!path.includes("/full/")) });
      return;
    }
    await options.manifestGate;
    const extras = options.withSampling && path.includes("/full/") ? {
      displaySampling: { voxelSizeMeters: 0.6, retainedPointCount: pointCount },
    } : undefined;
    await route.fulfill({ json: { asset: { version: "1.0", tilesetVersion: "recipe12", extras }, geometricError: 0, root: {
      boundingVolume: { box: [...ecef(longitude, latitude, manifestCenterElevation), 100, 0, 0, 0, 100, 0, 0, 0, 100] }, geometricError: 0, refine: "REPLACE",
      content: { uri: "points.pnts" }, extras: { pointCount },
    } } });
  });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  return { requests, recover: () => { failed = false; } };
}

async function focusSurvey(page: Page) {
  await page.goto("/regions/golden-co/live");
  await page.getByRole("button", { name: "Plan view", exact: true }).click();
  await expect.poll(async () => (await surveyState(page)).center?.elevation).toBeCloseTo(manifestCenterElevation, 3);
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /Focus (on )?survey/ })).toBeEnabled();
  await page.getByRole("menuitem", { name: /Focus (on )?survey/ }).click();
}
async function surveyState(page: Page) {
  return JSON.parse(await page.getByTestId("twin-scene").getAttribute("data-point-cloud-state") ?? "{}");
}
async function cameraState(page: Page) {
  return JSON.parse(await page.getByTestId("twin-scene").getAttribute("data-camera-state") ?? "{}");
}
async function coloredPoints(page: Page, layer: "crowns" | "ground") {
  const screenshot = await page.getByTestId("twin-scene").screenshot();
  return page.evaluate(async ({ base64, layer }) => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 2] > 180 && (layer === "crowns" ? pixels[i] < 80 && pixels[i + 1] > 180 : pixels[i] > 180 && pixels[i + 1] < 80)) count++;
    }
    return count;
  }, { base64: screenshot.toString("base64"), layer });
}

const groundControl = (page: Page) => page.getByRole("menuitemcheckbox", { name: "Include ground scan", exact: true });

test("a published survey frames once with the surface clear of imported elevations", async ({ page }) => {
  await installSurvey(page);
  await page.goto("/regions/golden-co/live");
  await expect.poll(async () => (await cameraState(page)).target?.elevation).toBeCloseTo(manifestCenterElevation, 3);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  const scene = page.getByTestId("twin-scene");
  await expect.poll(() => scene.evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    const gl = canvas.getContext("webgl2")!;
    return new Promise<number>(resolve => requestAnimationFrame(() => {
      const pixel = new Uint8Array(4);
      gl.readPixels(5, 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      resolve(Math.max(...pixel.slice(0, 3)));
    }));
  })).toBeLessThan(50);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Map surface", exact: true }).click();
  await expect(page.getByRole("menuitemradio", { name: "No basemap", exact: true })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true }).click();
  const zoom = (await cameraState(page)).radius;
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(async () => (await cameraState(page)).radius).toBeLessThan(zoom);
  const movedCamera = await cameraState(page);
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await groundControl(page).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "ground")).toBeGreaterThan(100);
  expect(await cameraState(page)).toEqual(movedCamera);
  await page.getByRole("button", { name: "Map surface", exact: true }).click();
  await expect(page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true })).toBeChecked();
});

test("the RGB scan stays visible against satellite and elevated reference terrain", async ({ page }) => {
  await installSurvey(page);
  const aerial = await imageryTile(page, "#707070");
  // Terrarium RGB encodes 1775 m, 30 m above the fixture's scan.
  const dem = await imageryTile(page, "rgb(134, 239, 0)");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: aerial }));
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ contentType: "image/png", body: dem }));
  await page.goto("/regions/golden-co/live");
  await setImageryToken(page, "imagery-test");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  const surface = page.getByRole("button", { name: "Map surface", exact: true });
  await surface.click();
  await page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true }).click();
  const canvas = page.getByTestId("twin-scene");
  const phase = async (attribute: string) => JSON.parse(await canvas.getAttribute(attribute) ?? "{}").phase;
  await expect.poll(() => phase("data-imagery-state")).toBe("ready");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await surface.click();
  await page.getByRole("menuitemcheckbox", { name: "Terrain", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => phase("data-terrain-state")).toBe("ready");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await groundControl(page).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "ground")).toBeGreaterThan(100);
});

test("the survey manifest does not override camera navigation already in progress", async ({ page }) => {
  const { promise: manifestGate, resolve } = Promise.withResolvers<void>();
  await installSurvey(page, { manifestGate });
  await page.goto("/regions/golden-co/live");
  const { west, east } = fixtures.region.bounds;
  await expect.poll(async () => (await cameraState(page)).target?.longitude).toBeCloseTo((west + east) / 2, 5);
  const priorRadius = (await cameraState(page)).radius;
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(async () => (await cameraState(page)).radius).toBeLessThan(priorRadius);
  const movedCamera = await cameraState(page);
  resolve();
  await expect.poll(async () => (await surveyState(page)).center?.elevation).toBeCloseTo(manifestCenterElevation, 3);
  expect(await cameraState(page)).toEqual(movedCamera);
});

test("Golden opens with crowns, trees, poles and conductors without requesting ground tiles", async ({ page }) => {
  const { requests } = await installSurvey(page, { withAssets: true });
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await focusSurvey(page);
  await expect.poll(async () => (await surveyState(page)).phase).toBe("ready");
  await expect.poll(async () => (await surveyState(page)).residentPoints).toBe(pointCount);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await expect(page.getByText("Tree crowns ready", { exact: true })).toBeVisible();
  expect(requests.filter(path => path.includes("/full/"))).toEqual([]);
  await page.getByTestId("twin-scene").screenshot({ path: "/tmp/babylon-survey-default-crowns.png" });
  const canvas = page.getByTestId("twin-scene");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-network-state") ?? "{}")).toMatchObject({
    phase: "ready", trees: 1, poles: 2, lines: 2,
    visibility: { pointCloud: true, trees: true, poles: true, lines: true },
  });
  await canvas.evaluate(element => { element.dataset.surveyIdentity = "original"; });
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await expect(groundControl(page)).not.toBeChecked();
  for (const name of [/^(Segmented )?trees$/i, /^(Measured )?poles$/i, /^(Conductor )?lines$/i]) {
    const toggle = page.getByRole("menuitemcheckbox", { name });
    await expect(toggle).toBeChecked(); await toggle.click(); await expect(toggle).not.toBeChecked();
  }
  await page.getByRole("menuitemcheckbox", { name: "Point cloud", exact: true }).click();
  await expect.poll(async () => (await surveyState(page)).phase).toBe("disabled");
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "crowns")).toBe(0);
  const before = requests.filter(path => path.endsWith(".pnts")).length;
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Point cloud", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await surveyState(page)).phase).toBe("ready");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  expect(requests.filter(path => path.endsWith(".pnts")).length).toBe(before);
  expect(requests.filter(path => path.includes("/full/"))).toEqual([]);
  await expect(canvas).toHaveAttribute("data-survey-identity", "original");
  expect(errors).toEqual([]);
});

test("ground scan opt-in loads the combined scan and turning it off restores crowns and camera state", async ({ page }) => {
  const { requests } = await installSurvey(page);
  await focusSurvey(page);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  expect(requests.some(path => path.endsWith("/points.pnts") && !path.includes("/full/"))).toBe(true);
  expect(requests.filter(path => path.includes("/full/"))).toEqual([]);
  const camera = await cameraState(page);

  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await expect(groundControl(page)).not.toBeChecked();
  await groundControl(page).click();
  await expect(groundControl(page)).toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => requests.some(path => path.endsWith("/full/points.pnts"))).toBe(true);
  expect(requests).toContain("/survey-fixture/recipe12/full/tileset.json");
  await expect.poll(async () => (await surveyState(page)).phase).toBe("ready");
  await expect(page.getByText("RGB scan ready", { exact: true })).toBeVisible();
  await expect.poll(() => coloredPoints(page, "ground")).toBeGreaterThan(100);
  expect(await coloredPoints(page, "crowns")).toBe(0);
  expect(await cameraState(page)).toEqual(camera);

  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await groundControl(page).click();
  await expect(groundControl(page)).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await expect(page.getByText("Tree crowns ready", { exact: true })).toBeVisible();
  expect(await coloredPoints(page, "ground")).toBe(0);
  expect(await cameraState(page)).toEqual(camera);
});

test("scene objects expose source metadata and preview positions can be restored", async ({ page }) => {
  await installSurvey(page, { withAssets: true, withSampling: true });
  await focusSurvey(page);
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await groundControl(page).click();
  await expect(groundControl(page)).toBeChecked();
  await page.getByRole("menuitemcheckbox", { name: /^(Conductor )?lines$/i }).click();
  await page.getByRole("menuitemcheckbox", { name: /^(Measured )?poles$/i }).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "ground")).toBeGreaterThan(100);
  const canvas = page.getByTestId("twin-scene");
  const viewport = (await canvas.boundingBox())!;
  const centerX = viewport.x + viewport.width / 2;
  const centerY = viewport.y + viewport.height / 2;
  await page.mouse.click(centerX, centerY);
  const cloud = page.getByRole("complementary", { name: "Golden recipe12 fixture" });
  await expect(cloud.getByText("Deterministic survey fixture")).toBeVisible();
  await expect(cloud.getByText("Scene scan points", { exact: true })).toBeVisible();
  await expect(cloud.getByText(String(pointCount), { exact: true })).toBeVisible();
  await expect(cloud.getByText("1,000", { exact: true })).toBeVisible();
  await expect(cloud.locator("[data-slot=card]")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await cloud.getByRole("button", { name: "Move", exact: true }).click();
  const cameraBefore = await canvas.getAttribute("data-camera-state");
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX + 30, centerY - 12, { steps: 5 });
  await page.mouse.up();
  await expect(cloud.getByText(/Preview offset/)).toBeVisible();
  expect(await canvas.getAttribute("data-camera-state")).toBe(cameraBefore);
  await cloud.getByRole("button", { name: "Reset position", exact: true }).click();
  await expect(cloud.getByText("Imported position")).toBeVisible();
  await page.mouse.click(centerX - viewport.width / 3, viewport.y + viewport.height / 5);
  await expect(cloud).toBeHidden();

  const objects = page.getByRole("button", { name: "Scene objects", exact: true });
  await objects.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("combobox", { name: "Search scene objects" }).fill("survey-pole-west");
  await expect(page.getByRole("option", { name: /survey-pole-west/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const pole = page.getByRole("complementary", { name: "survey-pole-west" });
  await expect(pole.getByText("browser-test-survey")).toBeVisible();
  await pole.getByRole("button", { name: "Move", exact: true }).click();
  const up = pole.getByRole("spinbutton", { name: "Up offset (m)" });
  await up.fill("2.5");
  await up.press("Enter");
  await expect(pole.getByText(/Up 2.5 m/)).toBeVisible();
  await pole.getByRole("button", { name: "Close scene properties" }).click();
  await objects.click();
  await page.getByRole("button", { name: "Reset all positions", exact: true }).click();
  await page.getByRole("option", { name: /survey-pole-west/ }).click();
  await expect(pole.getByText("Imported position")).toBeVisible();
});

test("failed point requests stop until explicit survey retry and then recover", async ({ page }) => {
  const { requests, recover } = await installSurvey(page, { failTiles: true });
  await focusSurvey(page);
  await expect.poll(async () => (await surveyState(page)).phase).toBe("error");
  const failedRequests = requests.filter(path => path.endsWith(".pnts")).length;
  // Two animation frames exercise idle renderer updates without a wall-clock sleep.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(requests.filter(path => path.endsWith(".pnts")).length).toBe(failedRequests);
  recover();
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await page.getByRole("menuitem", { name: "Retry survey", exact: true }).click();
  await expect.poll(async () => (await surveyState(page)).phase).toBe("ready");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  expect(requests.filter(path => path.endsWith(".pnts")).length).toBeGreaterThan(failedRequests);
});


test("region changes dispose survey points and retain the native canvas", async ({ page }) => {
  await installSurvey(page);
  const other = { ...fixtures.region, region_id: "empty-region", name: "Empty region" };
  await page.route("**/api/digital-twin/access", route => route.fulfill({ json: {
    subject_id: "survey-operator", display_name: "Survey operator", organization: { id: "test", name: "Test operations" },
    roles: ["administrator"], capabilities: ["digital-twin", "administration"],
    regions: [fixtures.region, other].map(region => ({ id: region.region_id, name: region.name })),
    most_recently_used_region_id: "golden-co", saved_start_location: "digital-twin",
  } }));
  await page.route(/\/api\/v1\/regions(?:\?|$)/, route => route.fulfill({ json: { items: [fixtures.region, other], next_cursor: null } }));
  await page.route("**/api/v1/regions/empty-region/point-cloud-datasets", route => route.fulfill({ json: { active_dataset_id: null, items: [] } }));
  await focusSurvey(page);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  const canvas = page.getByTestId("twin-scene");
  await canvas.evaluate(element => { element.dataset.regionIdentity = "original"; });
  await page.getByRole("button", { name: /Change assigned region/ }).click();
  await page.getByRole("menuitemradio", { name: /Empty region/ }).click();
  await expect.poll(async () => (await surveyState(page)).residentPoints).toBe(0);
  await expect.poll(async () => (await surveyState(page)).phase).toBe("disabled");
  await expect.poll(() => coloredPoints(page, "crowns")).toBe(0);
  await expect(canvas).toHaveAttribute("data-region-identity", "original");
});
