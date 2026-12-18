import { imageryTile, setImageryToken } from "./twin-raster-fixture";
import { expect, test, type Page } from "@playwright/test";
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
    // Both views contain identical white highlights alongside saturated samples.
    const rgb = index % 4 === 0 ? [255, 255, 255] : crowns ? [0, 255, 255] : [255, 0, 255];
    Buffer.from(rgb).copy(buffer, 28 + json.length + pointCount * 12 + index * 3);
  }
  return buffer;
}

async function installSurvey(page: Page, options: { failTiles?: boolean; withAssets?: boolean; withSampling?: boolean; manifestGate?: Promise<unknown>; surveyGroundElevation?: number } = {}) {
  const requests: string[] = [];
  let failed = options.failTiles ?? false;
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 401, body: "Imagery unavailable in survey test" }));
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ status: 404 }));
  await page.route("**/api/digital-twin/access", route => route.fulfill({ json: {
    subject_id: "survey-operator", display_name: "Survey operator", organization: { id: "test", name: "Test operations" },
    roles: ["TENANT_USER"], capabilities: ["digital-twin"], account_id: "account-product", access_state: "active", plan: null, permissions: ["region:read", "region:write", "assets:write", "surveys:submit"],
    regions: [{ id: "golden-co", name: "Golden", actions: ["region:read", "region:write", "assets:write", "surveys:submit"] }], most_recently_used_region_id: "golden-co", saved_start_location: "digital-twin",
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
    const extras = {
      displaySampling: options.withSampling && path.includes("/full/")
        ? { voxelSizeMeters: 0.6, retainedPointCount: pointCount }
        : undefined,
      surveyGround: options.surveyGroundElevation === undefined ? undefined : {
        bounds: [-105.252, 39.748, -105.248, 39.752],
        columns: 5,
        rows: 5,
        elevationsMeters: Array<number>(25).fill(options.surveyGroundElevation),
      },
    };
    await route.fulfill({ json: { asset: { version: "1.0", tilesetVersion: "recipe12", extras }, geometricError: 0, root: {
      boundingVolume: { box: [...ecef(longitude, latitude, manifestCenterElevation), 100, 0, 0, 0, 100, 0, 0, 0, 100] }, geometricError: 0, refine: "REPLACE",
      content: { uri: "points.pnts" }, extras: { pointCount },
    } } });
  });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  return { requests, descriptor, recover: () => { failed = false; } };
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

async function centeredScenePixels(page: Page) {
  const viewport = (await page.getByTestId("twin-scene").boundingBox())!;
  return page.screenshot({ animations: "disabled", clip: {
    x: viewport.x + viewport.width / 2 - 80,
    y: viewport.y + viewport.height / 2 - 80,
    width: 160,
    height: 160,
  } });
}

async function changedScenePixels(page: Page, before: Buffer) {
  const after = await centeredScenePixels(page);
  return page.evaluate(async encoded => {
    const images = await Promise.all(encoded.map(async data => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    }));
    const [a, b] = images;
    let changed = 0;
    for (let index = 0; index < a.length; index += 4) {
      if ([0, 1, 2].some(channel => Math.abs(a[index + channel] - b[index + channel]) >= 20)) changed++;
    }
    return changed;
  }, [before.toString("base64"), after.toString("base64")]);
}

async function centerAssetWithoutInspector(page: Page, id: string, title: string) {
  await page.getByRole("button", { name: "Scene objects", exact: true }).click();
  await page.getByRole("combobox", { name: "Search scene objects" }).fill(id);
  await page.getByRole("option").filter({ hasText: title }).click();
  const inspector = page.getByRole("complementary", { name: title, exact: true });
  await inspector.getByRole("button", { name: "Close scene properties" }).click();
  await expect(inspector).toBeHidden();
}

const groundControl = (page: Page) => page.getByRole("menuitemcheckbox", { name: "Include ground scan", exact: true });

test("a published survey frames once and preserves the chosen basemap", async ({ page }) => {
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
  await expect(page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Full extent", exact: true }).click();
  await page.getByRole("button", { name: "Isolate", exact: true }).click();
  await expect(page.getByRole("button", { name: "Show map", exact: true })).toBeVisible();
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
  await expect(page.getByRole("menuitemradio", { name: "No basemap", exact: true })).toBeChecked();
});

test("the crown view suppresses white glare and the full RGB scan preserves the same white samples", async ({ page }) => {
  await installSurvey(page);
  await focusSurvey(page);
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.getByRole("button", { name: "Isolate", exact: true }).click();
  const whitePixels = () => page.getByTestId("twin-scene").evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    const gl = canvas.getContext("webgl2")!;
    return new Promise<number>(resolve => requestAnimationFrame(() => {
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let white = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 220) white++;
      }
      resolve(white);
    }));
  });
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await expect.poll(whitePixels).toBe(0);
  await page.getByRole("button", { name: "Map layers" }).click();
  await groundControl(page).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "ground")).toBeGreaterThan(100);
  await expect.poll(whitePixels).toBeGreaterThan(100);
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
  await expect(page.getByRole("menuitemcheckbox", { name: "Terrain", exact: true })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => phase("data-terrain-state")).toBe("ready");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await groundControl(page).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => coloredPoints(page, "ground")).toBeGreaterThan(100);
});

test("published survey ground drives terrain height below the modeled canopy", async ({ page }) => {
  const groundElevation = 1735;
  await installSurvey(page, { withAssets: true, surveyGroundElevation: groundElevation });
  const aerial = await imageryTile(page, "#707070");
  // Regional Terrarium elevation is 1775 m, above the imported crown.
  const dem = await imageryTile(page, "rgb(134, 239, 0)");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: aerial }));
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ contentType: "image/png", body: dem }));
  await page.goto("/regions/golden-co/live");
  await setImageryToken(page, "imagery-test");
  await expect.poll(async () => (await surveyState(page)).center?.elevation).toBeCloseTo(manifestCenterElevation, 3);
  const surface = page.getByRole("button", { name: "Map surface", exact: true });
  const scene = page.getByTestId("twin-scene");
  const phase = async (attribute: string) => JSON.parse(await scene.getAttribute(attribute) ?? "{}").phase;
  await surface.click();
  await page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true }).click();
  await surface.click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Terrain", exact: true })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => phase("data-terrain-state")).toBe("ready");
  await expect.poll(() => phase("data-imagery-state")).toBe("ready");
  await expect.poll(async () => (await cameraState(page)).target?.elevation).toBeCloseTo(groundElevation, 3);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);

  await page.getByRole("button", { name: "Scene objects", exact: true }).click();
  await page.getByRole("combobox", { name: "Search scene objects" }).fill("survey-tree-1");
  await page.getByRole("option", { name: /Tree 1/ }).click();
  const tree = page.getByRole("complementary", { name: "Tree 1", exact: true });
  await expect(tree.getByText("Crown height", { exact: true })).toBeVisible();
  await expect(tree.getByText("Modeled to ground", { exact: true })).toBeVisible();
  await expect.poll(async () => (await cameraState(page)).target?.elevation).toBeCloseTo(groundElevation, 3);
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
  await expect(cloud).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(cloud.getByRole("button", { name: "Reset position", exact: true })).toHaveCount(0);
  await cloud.getByRole("button", { name: "Move", exact: true }).click();
  const cameraBefore = await canvas.getAttribute("data-camera-state");
  const dockedViewport = (await canvas.boundingBox())!;
  const dragCenterX = dockedViewport.x + dockedViewport.width / 2;
  const dragCenterY = dockedViewport.y + dockedViewport.height / 2;
  await page.mouse.move(dragCenterX, dragCenterY);
  await page.mouse.down();
  await page.mouse.move(dragCenterX + 30, dragCenterY - 12, { steps: 5 });
  await page.mouse.up();
  await expect(cloud.getByText(/Preview offset/)).toBeVisible();
  expect(await canvas.getAttribute("data-camera-state")).toBe(cameraBefore);
  await cloud.getByRole("button", { name: "Reset position", exact: true }).click();
  await expect(cloud.getByText("Imported position")).toBeVisible();
  await page.mouse.click(dockedViewport.x + 100, dockedViewport.y + dockedViewport.height / 5);
  await expect(cloud).toBeHidden();

  const objects = page.getByRole("button", { name: "Scene objects", exact: true });
  await objects.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("combobox", { name: "Search scene objects" }).fill("survey-pole-west");
  await expect(page.getByRole("option", { name: /survey-pole-west/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const pole = page.getByRole("complementary", { name: "survey-pole-west" });
  await pole.getByRole("tab", { name: "Lineage", exact: true }).click();
  await expect(pole.getByRole("tabpanel", { name: "Lineage", exact: true })).toBeVisible();
  await expect(pole.getByText("browser-test-survey")).toBeInViewport();
  await pole.getByRole("button", { name: "Move", exact: true }).click();
  const up = pole.getByRole("spinbutton", { name: "Up offset (m)" });
  await up.fill("2.5");
  await up.press("Enter");
  await expect(pole.getByText(/Up 2.5 m/)).toBeVisible();
  await pole.getByRole("button", { name: "Close scene properties" }).click();
  await objects.click();
  await page.getByRole("button", { name: "Reset all positions", exact: true }).click();
  await page.getByRole("option", { name: /survey-pole-west/ }).click();
  await expect(pole.getByRole("button", { name: "Reset position", exact: true })).toHaveCount(0);
});

test("Data opens a different region’s survey in Live and ends the preview locally", async ({ page }) => {
  const { descriptor } = await installSurvey(page);
  const other = { ...fixtures.region, region_id: "other", name: "Other region" };
  await page.route("**/api/digital-twin/access", route => route.fulfill({ json: {
    subject_id: "survey-operator", display_name: "Survey operator", organization: { id: "test", name: "Test operations" },
    roles: ["TENANT_USER"], capabilities: ["digital-twin"], account_id: "account-product", access_state: "active", plan: null, permissions: ["region:read", "region:write", "assets:write", "surveys:submit"],
    regions: [{ id: "golden-co", name: "Golden", actions: ["region:read", "region:write", "assets:write", "surveys:submit"] }, { id: "other", name: other.name, actions: ["region:read", "region:write", "assets:write", "surveys:submit"] }],
    most_recently_used_region_id: "other", saved_start_location: "digital-twin",
  } }));
  await page.route(/\/api\/v1\/regions(?:\?|$)/, route => route.fulfill({ json: { items: [fixtures.region, other], next_cursor: null } }));
  await page.route("**/api/v1/regions/other", route => route.fulfill({ json: other }));
  await page.route("**/point-cloud-datasets/golden-lidar", route => route.fulfill({ json: descriptor }));
  await page.goto("/regions/other/assets");
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByRole("combobox", { name: "Administration region" }).click();
  await page.getByRole("option", { name: new RegExp(fixtures.region.name) }).click();
  await page.getByRole("tab", { name: "Datasets & surveys" }).click();
  await page.getByRole("button", { name: "View selected dataset" }).click();
  await expect(page).toHaveURL(/regions\/golden-co\/live$/);
  await expect(page.getByText(/Golden recipe12 fixture · Survey preview/)).toBeVisible();
  await expect(page.getByText("Version recipe12 · Crowns only")).toBeVisible();
  await expect.poll(async () => (await surveyState(page)).loaded).toBeGreaterThan(0);
  await page.getByRole("button", { name: "End preview" }).click();
  await expect(page.getByText(/Survey preview/)).toHaveCount(0);
  await expect.poll(async () => (await surveyState(page)).loaded).toBeGreaterThan(0);
});

test("Live links conductor physics to the corresponding asset", async ({ page }) => {
  await installSurvey(page, { withAssets: true });
  await focusSurvey(page);
  await page.getByRole("button", { name: "Open live physics calculations" }).click();
  await expect(page.getByText("Live conductor physics")).toBeVisible();
  await page.getByRole("button", { name: "Measured span", exact: true }).click();
  await expect(page).toHaveURL(/assets.*survey-span/);
});

test("the inspector identifies older calculations and failures without leaving the selected line", async ({ page }) => {
  await installSurvey(page, { withAssets: true });
  const lineage = {
    tick: 9, line_snapshot: 3, weather_version: "2025-01-01T00:00:00Z", weather_source_ref: "weather-1",
    feature_contract_version: "power-line-v1", model_version: "model-1", model_checksum: "a".repeat(64),
    cached_from_tick: null, routing_reason: null, solver_version: "solver-2", surrogate_confidence: null,
  };
  const results = surveyAssets.map(asset => {
    if (asset.kind !== "power_line") return asset;
    const latest_physics = asset.asset_id === "survey-span" ? {
      ...lineage, status: "succeeded", source: "fem", wind_speed_mps: 18.4, midspan_displacement_m: 1.2,
      max_displacement_m: 1.5, max_displacement_position_m: 22.5,
      collision_envelope_m: { min_x: 0, max_x: 45, min_y: -1.51, max_y: 1.51 },
    } : { ...lineage, status: "failed", source: "failed", failure_kind: "non_convergent" };
    return { ...asset, latest_physics };
  });
  await page.route("**/api/v1/regions/golden-co/assets", route => route.fulfill({ json: results }));
  await focusSurvey(page);
  const inspect = async (id: string) => {
    await page.getByRole("button", { name: "Scene objects" }).click();
    await page.getByRole("combobox", { name: "Search scene objects" }).fill(id);
    await page.getByRole("option", { name: /Measured/ }).click();
  };
  await inspect("survey-span");
  const span = page.getByRole("complementary", { name: "Measured span" });
  await expect(span.getByText("Completed · Older weather")).toBeVisible();
  await expect(span.getByText("1.500 m")).toBeVisible();
  await inspect("survey-fragment");
  await expect(page.getByText("Did not converge")).toBeVisible();
  await expect(page.getByText("1.500 m")).toHaveCount(0);
  await expect(page.getByTestId("twin-scene")).toBeInViewport();
});

test("visualization and raw points preserve the selected span, camera and loaded survey", async ({ page }) => {
  const { requests } = await installSurvey(page, { withAssets: true });
  await focusSurvey(page);
  const canvas = page.getByTestId("twin-scene");
  const original = await canvas.elementHandle();
  const picker = page.getByRole("button", { name: /^Visualization mode,/ });
  const switchTo = async (name: string) => {
    await picker.click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
    await expect(canvas).toHaveAttribute("data-visualization", name.toLowerCase());
  };
  await expect.poll(async () => (await surveyState(page)).loaded).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Scene objects", exact: true }).click();
  await page.getByRole("combobox", { name: "Search scene objects" }).fill("survey-span");
  await page.getByRole("option", { name: /Measured span/ }).click();
  const inspector = page.getByRole("complementary", { name: "Measured span", exact: true });
  const controls = inspector.getByRole("region", { name: "Gap inspection" });
  await expect(controls).toBeVisible();
  // Selecting the span schedules a frame. Wait for the camera to leave the survey overview.
  await expect.poll(async () => (await cameraState(page)).target?.elevation).toBeLessThan(elevation);
  const before = await cameraState(page);
  const profile = inspector.getByRole("region", { name: "Conductor elevation profile" });
  await profile.getByRole("slider").press("Home");
  await expect(profile).toContainText("0 m along");
  await profile.getByRole("slider").press("End");
  await expect(profile.getByRole("slider")).toHaveAttribute("aria-valuenow", "64");
  await expect.poll(() => cameraState(page)).toEqual(before);
  const tileCount = requests.length;
  await switchTo("Engineering");
  await picker.click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["Realistic", "Engineering", "Risk"]);
  await expect(page.getByRole("menuitemcheckbox", { name: "Raw LiDAR points" })).toHaveText("Raw LiDAR points");
  await page.getByRole("menuitemcheckbox", { name: "Raw LiDAR points" }).click();
  await expect(canvas).toHaveAttribute("data-point-style", "raw");
  await switchTo("Risk");
  await expect(canvas).toHaveAttribute("data-review-spans", "0");
  await expect(controls.getByRole("radio", { name: "Clearance" })).toBeChecked();
  await controls.getByRole("radio", { name: "Fall arc" }).click();
  await expect(controls.getByRole("radio", { name: "Fall arc" })).toBeChecked();
  await switchTo("Realistic");
  await expect(canvas).toHaveAttribute("data-measured-assets", "asset:survey-span asset:survey-tree-1");
  await expect(inspector).toBeVisible();
  await expect.poll(() => cameraState(page)).toEqual(before);
  expect(await original!.evaluate(element => element.isConnected)).toBe(true);
  expect(requests).toHaveLength(tileCount);
});

test("risk review ranks nearby crowns and opens their clearance by keyboard", async ({ page }) => {
  await installSurvey(page, { withAssets: true });
  await page.route("**/api/v1/regions/golden-co/assets", route => route.fulfill({ json: [
    ...networkAssets,
    { ...surveyAssets.at(-1), location: { lon: longitude, lat: latitude },
      segmentation: { bounds: [-105.25001, 39.74999, 1704, -105.24999, 39.75001, 1706], point_count: 20 } },
  ] }));
  await focusSurvey(page);
  const canvas = page.getByTestId("twin-scene");
  await page.getByRole("button", { name: /^Visualization mode,/ }).press("Enter");
  await page.getByRole("menuitemradio", { name: "Risk" }).press("Enter");
  await page.getByRole("button", { name: /^Risk review,/ }).press("Enter");
  const panel = page.getByRole("dialog", { name: "Risk review" });
  await expect(panel).toBeVisible();
  const slider = panel.getByRole("slider");
  await slider.press("Home");
  await expect(canvas).toHaveAttribute("data-review-spans", "0");
  await slider.press("End");
  await expect(canvas).toHaveAttribute("data-review-spans", "2");
  await panel.getByRole("button", { name: "Preview removal of Tree 1" }).first().click();
  await expect(canvas).toHaveAttribute("data-review-spans", "0");
  await expect(panel).toContainText("2 → 0 spans in range");
  await panel.getByRole("button", { name: "Undo last" }).click();
  await expect(canvas).toHaveAttribute("data-review-spans", "2");
  await expect(panel.getByRole("button", { name: /^Inspect / }).first()).toHaveAccessibleName(/^Inspect Measured wire fragment, Tree 1/);
  await panel.getByRole("button", { name: /^Inspect Measured span, Tree 1/ }).press("Enter");
  await expect(panel).toBeHidden();
  await expect(canvas).toHaveAttribute("data-measured-assets", "asset:survey-span asset:survey-tree-1");
  const controls = page.getByRole("region", { name: "Gap inspection" });
  await expect(controls.getByRole("radio", { name: "Clearance" })).toBeChecked();
  await expect(controls.getByRole("slider")).toHaveAttribute("aria-valuenow", "15");
  await controls.getByRole("slider").press("Home");
  await expect(canvas).toHaveAttribute("data-review-spans", "0");
  await expect(page.getByRole("button", { name: /^Risk review,/ })).toContainText("0 spans");
});

test("related assets link supports and compare gaps only when a preview changes them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installSurvey(page, { withAssets: true });
  await focusSurvey(page);
  const canvas = page.getByTestId("twin-scene");
  const span = page.getByRole("complementary", { name: "Measured span", exact: true });
  const tree = page.getByRole("complementary", { name: "Tree 1", exact: true });
  const westPole = page.getByRole("complementary", { name: "survey-pole-west", exact: true });

  await page.getByRole("button", { name: "Scene objects", exact: true }).click();
  await page.getByRole("combobox", { name: "Search scene objects" }).fill("survey-span");
  await page.getByRole("option", { name: /Measured span/ }).click();
  await expect(span).toHaveCSS("width", "376px");
  await expect(span.getByText("Calculation", { exact: true })).toBeVisible();
  await expect(span.getByText("Pending", { exact: true })).toBeVisible();
  await expect(span.getByText("Visual estimate", { exact: true })).toBeVisible();
  const resize = span.getByRole("separator", { name: "Resize scene inspector" });
  await resize.press("End");
  await expect(span).toHaveCSS("width", "480px");
  expect((await canvas.boundingBox())!.width).toBeGreaterThanOrEqual(640);
  await resize.press("Home");
  await expect(span).toHaveCSS("width", "320px");
  const divider = (await resize.boundingBox())!;
  const dividerX = divider.x + divider.width / 2;
  const dividerY = divider.y + divider.height / 2;
  await page.mouse.move(dividerX, dividerY);
  await page.mouse.down();
  await page.mouse.move(dividerX - 56, dividerY, { steps: 4 });
  await page.mouse.up();
  await expect(span).toHaveCSS("width", "376px");
  await span.getByRole("button", { name: "Collapse scene inspector" }).click();
  await expect(span).toHaveCSS("width", "44px");
  const expand = span.getByRole("button", { name: "Expand scene inspector" });
  await expect(expand).toBeFocused();
  await expand.press("Enter");
  await expect(span).toHaveCSS("width", "376px");
  const summary = span.getByRole("tab", { name: "Summary", exact: true });
  await expect(summary).toHaveAttribute("aria-selected", "true");
  await expect(span.getByRole("heading", { name: "Network connections" })).toBeHidden();
  await summary.press("ArrowRight");
  await expect(span.getByRole("tab", { name: "Evidence", exact: true })).toBeFocused();
  await expect(span.getByRole("tabpanel", { name: "Evidence", exact: true })).toBeVisible();
  await expect(span.getByRole("tabpanel", { name: "Summary", exact: true })).toBeHidden();
  await expect(span.getByText("Supporting pole", { exact: true })).toHaveCount(2);
  await expect(span.getByRole("button", { name: "Inspect survey-pole-east", exact: true })).toBeVisible();
  await span.getByRole("button", { name: "Inspect survey-pole-west", exact: true }).press("Enter");
  await expect(westPole.getByRole("heading", { name: "survey-pole-west", exact: true })).toBeFocused();
  await expect.poll(async () => (await cameraState(page)).target?.longitude).toBeCloseTo(-105.2504, 5);
  await westPole.getByRole("button", { name: "Move", exact: true }).click();
  await expect(westPole.getByText("Attached conductor ends follow the pole.")).toBeVisible();
  await westPole.getByRole("tab", { name: "Evidence", exact: true }).click();
  await expect(westPole.getByRole("button", { name: /^Measure/ })).toHaveCount(0);
  await expect(westPole.getByText("Attached span", { exact: true })).toBeVisible();
  await westPole.getByRole("button", { name: "Inspect Measured span", exact: true }).click();
  const spanRelated = span.getByRole("tab", { name: "Evidence", exact: true });
  await spanRelated.click();
  await expect(span.getByText("Gap estimates use crown bounds. Wire gaps follow the displayed curve.")).toBeVisible();

  const inspectTree = span.getByRole("button", { name: "Inspect Tree 1", exact: true });
  const gap = "42.13 m";
  await expect(inspectTree).toHaveAccessibleDescription(`${gap} gap`);
  await expect(span.getByRole("button", { name: /^Measure/ })).toHaveCount(0);
  const pairIds = "asset:survey-span asset:survey-tree-1";
  await expect(canvas).toHaveAttribute("data-measured-assets", pairIds);
  await expect.poll(async () => (await cameraState(page)).target?.longitude).toBeCloseTo(-105.24999, 6);

  await span.getByRole("button", { name: "Move", exact: true }).click();
  const up = span.getByRole("spinbutton", { name: "Up offset (m)" });
  await up.fill("10");
  await up.press("Enter");
  await spanRelated.click();
  await expect(inspectTree).toHaveAccessibleDescription(/m preview · 42\.13 m imported/);
  await expect(canvas).toHaveAttribute("data-measured-assets", pairIds);
  await span.getByRole("button", { name: "Reset position", exact: true }).click();
  await expect(span.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  await spanRelated.click();
  await expect(inspectTree).toHaveAccessibleDescription(`${gap} gap`);

  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  const trees = page.getByRole("menuitemcheckbox", { name: "Trees", exact: true });
  await trees.click();
  await expect(trees).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(canvas).not.toHaveAttribute("data-measured-assets", /.+/);
  await inspectTree.click();
  const treeRelated = tree.getByRole("tab", { name: "Evidence", exact: true });
  await treeRelated.click();
  await expect(tree.getByRole("heading", { name: "Nearby assets", exact: true })).toBeVisible();
  const inspectEastPole = tree.getByRole("button", { name: "Inspect survey-pole-east", exact: true });
  await expect(inspectEastPole).toBeVisible();
  await expect(tree.getByRole("button", { name: "Inspect Measured span", exact: true })).toBeVisible();
  await expect.poll(async () => (await cameraState(page)).target?.longitude).toBeCloseTo(-105.24968, 6);

  await tree.getByRole("button", { name: "Move", exact: true }).click();
  await expect(tree.getByText("The crown model moves. Survey points stay where they were captured.")).toBeVisible();
  const east = tree.getByRole("spinbutton", { name: "East offset (m)" });
  await east.fill("-62");
  await east.press("Enter");
  await treeRelated.click();
  const inspectWestPole = tree.getByRole("button", { name: "Inspect survey-pole-west", exact: true });
  await expect(inspectWestPole).toBeVisible();
  await expect(inspectEastPole).toHaveAccessibleDescription(/preview.*imported/);
  await expect(canvas).toHaveAttribute("data-measured-assets", "asset:survey-tree-1 asset:survey-pole-east");
  await tree.getByRole("button", { name: "Reset position", exact: true }).click();
  await treeRelated.click();
  await expect(inspectWestPole).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 725 });
  const tabs = tree.getByRole("tablist", { name: "Inspector sections" });
  await expect(tabs).toBeInViewport();
  await expect(tabs.getByRole("tab")).toHaveText(["Summary", "Evidence", "Lineage"]);
});

test("hover highlights a visible asset without selecting it and clears on leave or hide", async ({ page }) => {
  await installSurvey(page, { withAssets: true });
  await focusSurvey(page);
  const canvas = page.getByTestId("twin-scene");
  const layers = page.getByRole("button", { name: "Map layers", exact: true });
  const poles = page.getByRole("menuitemcheckbox", { name: "Measured poles", exact: true });
  const key = page.getByRole("complementary", { name: "Survey scene key", exact: true });
  const title = "survey-pole-west";
  const hoverName = key.getByText(title, { exact: true });
  const inspector = page.getByRole("complementary", { name: title, exact: true });
  await layers.click();
  await page.getByRole("menuitemcheckbox", { name: "Conductor lines", exact: true }).click();
  await page.keyboard.press("Escape");
  await centerAssetWithoutInspector(page, title, title);
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  const viewport = (await canvas.boundingBox())!;
  const x = viewport.x + viewport.width / 2;
  const y = viewport.y + viewport.height / 2;
  const camera = await cameraState(page);

  await layers.hover();
  const withoutHover = await centeredScenePixels(page);
  await page.mouse.move(x, y);
  await expect(hoverName).toBeVisible();
  await expect(canvas).toHaveCSS("cursor", "pointer");
  await expect(inspector).toBeHidden();
  await expect.poll(() => changedScenePixels(page, withoutHover)).toBeGreaterThan(15);
  expect(await cameraState(page)).toEqual(camera);

  await layers.hover();
  await expect(hoverName).toBeHidden();
  await expect(canvas).not.toHaveCSS("cursor", "pointer");
  await expect.poll(() => changedScenePixels(page, withoutHover)).toBeLessThan(8);
  await page.mouse.click(x, y);
  await expect(inspector).toBeVisible();
  await expect(hoverName).toBeHidden();
  await inspector.getByRole("button", { name: "Move", exact: true }).click();
  const dockedViewport = (await canvas.boundingBox())!;
  const dockedX = dockedViewport.x + dockedViewport.width / 2;
  const dockedY = dockedViewport.y + dockedViewport.height / 2;
  await page.mouse.move(dockedX + 18, dockedY);
  await expect(canvas).toHaveCSS("cursor", "grab");
  await page.mouse.down();
  await expect(canvas).toHaveCSS("cursor", "grabbing");
  await expect(hoverName).toBeHidden();
  await page.mouse.move(dockedX + 42, dockedY - 8, { steps: 5 });
  await page.mouse.up();
  await expect(inspector.getByText(/Preview offset/)).toBeVisible();
  expect(await cameraState(page)).toEqual(camera);

  await inspector.getByRole("button", { name: "Close scene properties" }).click();
  await layers.click();
  await poles.click();
  await expect(poles).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.mouse.move(x, y);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(hoverName).toBeHidden();
  await expect(canvas).not.toHaveCSS("cursor", "pointer");
  await expect(inspector).toBeHidden();
});

test("tree bounds render only when opted in and when segmented trees are visible", async ({ page }) => {
  await installSurvey(page, { withAssets: true });
  await focusSurvey(page);
  await centerAssetWithoutInspector(page, "survey-tree-1", "Tree 1");
  await expect.poll(() => coloredPoints(page, "crowns")).toBeGreaterThan(100);
  const layers = page.getByRole("button", { name: "Map layers", exact: true });
  const trees = page.getByRole("menuitemcheckbox", { name: "Trees", exact: true });
  const bounds = page.getByRole("menuitemcheckbox", { name: "Tree bounding boxes", exact: true });
  const camera = await cameraState(page);
  await layers.click();
  await expect(trees).toBeChecked();
  await expect(bounds).not.toBeChecked();
  await page.keyboard.press("Escape");
  const canopy = await centeredScenePixels(page);

  await layers.click();
  await bounds.click();
  await expect(bounds).toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => changedScenePixels(page, canopy)).toBeGreaterThan(40);
  const canopyWithBounds = await centeredScenePixels(page);

  await layers.click();
  await trees.click();
  await expect(trees).not.toBeChecked();
  await expect(bounds).toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => changedScenePixels(page, canopyWithBounds)).toBeGreaterThan(40);
  const treesHidden = await centeredScenePixels(page);

  await layers.click();
  await trees.click();
  await expect(bounds).toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => changedScenePixels(page, canopyWithBounds)).toBeLessThan(8);

  await layers.click();
  await bounds.click();
  await expect(bounds).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect.poll(() => changedScenePixels(page, canopy)).toBeLessThan(8);

  await layers.click();
  await trees.click();
  await page.keyboard.press("Escape");
  await expect.poll(() => changedScenePixels(page, treesHidden)).toBeLessThan(8);
  expect(await cameraState(page)).toEqual(camera);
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
    roles: ["TENANT_USER"], capabilities: ["digital-twin"], account_id: "account-product", access_state: "active", plan: null, permissions: ["region:read", "region:write", "assets:write", "surveys:submit"],
    regions: [fixtures.region, other].map(region => ({ id: region.region_id, name: region.name, actions: ["region:read", "region:write", "assets:write", "surveys:submit"] })),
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

test("camera tools save and restore a view, export a PNG and leave focus without remounting", async ({ page }) => {
  await installSurvey(page);
  await focusSurvey(page);
  const canvas = page.getByTestId("twin-scene");
  const node = await canvas.elementHandle();
  // Count actual framebuffer clears after the survey settles. The browser
  // still runs RAF callbacks while the WebGL scene is resting.
  await expect.poll(async () => (await surveyState(page)).phase).toBe("ready");
  await expect.poll(() => canvas.evaluate(element => new Promise<number>(resolve => {
    const gl = (element as HTMLCanvasElement).getContext("webgl2")!;
    const clear = gl.clear;
    let draws = 0;
    gl.clear = mask => { draws++; clear.call(gl, mask); };
    window.setTimeout(() => {
      gl.clear = clear;
      resolve(draws);
    }, 350);
  }))).toBe(0);
  const tools = page.getByRole("button", { name: "Camera tools and saved views" });
  const before = await cameraState(page);
  await tools.click();
  await page.getByRole("textbox", { name: "View name" }).fill("Feeder overview");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Ground view", exact: true }).click();
  await expect.poll(async () => (await cameraState(page)).radius).toBe(16);
  await tools.click();
  await page.getByRole("button", { name: "Feeder overview", exact: true }).click();
  await expect.poll(() => cameraState(page)).toEqual(before);
  await canvas.press("f");
  await expect(tools).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Map controls" })).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(tools).toBeVisible();
  await expect(canvas).toBeVisible();
  expect(await node!.evaluate(element => element.isConnected)).toBe(true);
  await tools.click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download scene PNG" }).click();
  expect((await download).suggestedFilename()).toBe("nexus-scene.png");
  await canvas.click({ button: "right" });
  await expect(page.getByRole("button", { name: "Center here" })).toBeVisible();
});

test("Live widgets toggle independently, persist locally and restore without changing the scene", async ({ page }) => {
  await installSurvey(page, { withAssets: true });
  await focusSurvey(page);
  const menu = page.getByRole("button", { name: "Widgets", exact: true });
  const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
  const camera = page.getByRole("button", { name: "Camera tools and saved views" });
  const key = page.getByRole("complementary", { name: "Survey scene key" });
  await expect(key).toBeVisible();
  const before = await cameraState(page);
  await menu.click();
  await page.getByRole("menuitemcheckbox", { name: "Zoom buttons" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Survey legend and isolation" }).press("Space");
  await page.keyboard.press("Escape");
  await expect(zoom).toBeHidden();
  await expect(key).toBeHidden();
  await expect(camera).toBeVisible();
  expect(await cameraState(page)).toEqual(before);
  await page.reload();
  await expect(camera).toBeVisible();
  await expect(zoom).toBeHidden();
  await menu.click();
  await page.getByRole("menuitem", { name: "Restore all widgets" }).click();
  await expect(zoom).toBeVisible();
  await expect(key).toBeVisible();
});
