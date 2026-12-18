import { imageryTile, setImageryToken } from "./twin-raster-fixture";
import { expect, test, type Locator, type Page } from "@playwright/test";
import fixtures from "../tests/fixtures/digital-twin-engine.api-fixtures.json";
import { pointToTileFraction } from "@mapbox/tilebelt";
import referenceFixture from "../tests/fixtures/twin-reference-tile.json";
import networkFixture from "../tests/fixtures/twin-network-assets.json";

/** These response examples are exported from the Engine's current Pydantic models. */
async function installNativeEngine(page: Page, options: { denyAccess?: boolean; failFirstRun?: boolean } = {}) {
  // Native workflow tests never depend on external imagery credentials/services.
  const dem = await imageryTile(page, "rgb(128, 0, 0)");
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ status: 200, contentType: "image/png", body: dem }));
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 401, body: "Test provider unavailable" }));
  await page.route("https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/**", route => route.fulfill({ contentType: "application/x-protobuf", body: Buffer.alloc(0) }));
  const scenarios: typeof fixtures.scenario[] = [];
  const runRequests: { body: unknown; key: string | undefined }[] = [];
  const cancelledRun = { ...fixtures.run_cancelled, run_id: fixtures.run_started.run_id };
  let cancelled = false;
  let submitted = false;
  await page.route("**/api/digital-twin/access", route => route.fulfill(options.denyAccess ? { status: 403, json: {} } : { json: {
    subject_id: "test-operator", display_name: "Test operator", organization: { id: "test", name: "Test operations" },
    roles: ["TENANT_USER"], capabilities: ["digital-twin"],
    account_id: "account-product", access_state: "active", plan: null, permissions: ["region:read", "scenarios:create", "runs:submit", "runs:cancel"],
    regions: [{ id: fixtures.region.region_id, name: fixtures.region.name, actions: ["region:read", "scenarios:create", "runs:submit", "runs:cancel"] }],
    most_recently_used_region_id: fixtures.region.region_id, saved_start_location: "digital-twin",
  } }));
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/, "");
    const method = request.method();
    const regionPath = `/regions/${fixtures.region.region_id}`;
    let json: unknown;
    let status = 200;
    if (path === "/health/live") json = { status: "live" };
    else if (path === "/health/ready") json = { status: "ready" };
    else if (path === "/regions") json = fixtures.region_page;
    else if (path === regionPath) json = fixtures.region;
    else if (path === `${regionPath}/readiness`) json = { ...fixtures.region_readiness, region_id: fixtures.region.region_id, ready_to_simulate: true, configured: true, grid_hydrated: true, reason_codes: [] };
    else if (path === `${regionPath}/weather-datasets`) json = fixtures.weather_page;
    else if (path.endsWith("/point-cloud-datasets")) json = { items: [], active_dataset_id: null };
    else if (path.endsWith("/map-layers") || path.endsWith("/station-observations")) json = { items: [] };
    else if (path.endsWith("/assets")) json = [];
    else if (path.endsWith("/assets.geojson") || path.endsWith("result.geojson")) json = { type: "FeatureCollection", features: [] };
    else if (path === "/data-sources") json = [];
    else if (path === "/scenarios" && method === "POST") {
      const body = request.postDataJSON();
      const scenario = { ...fixtures.scenario, name: body.name, duration_hours: body.duration_hours, scenario_id: `saved-${scenarios.length + 1}` };
      scenarios.push(scenario); json = scenario; status = 201;
    } else if (path === "/scenarios") json = { items: scenarios, next_cursor: null };
    else if (path.startsWith("/scenarios/")) json = scenarios.find(scenario => path.endsWith(scenario.scenario_id));
    else if (path === "/simulation-runs" && method === "POST") {
      runRequests.push({ body: request.postDataJSON(), key: request.headers()["idempotency-key"] });
      if (options.failFirstRun && runRequests.length === 1) { status = 503; json = { code: "temporarily_unavailable", detail: "Temporary worker outage. Retry the same intent.", retryable: true }; }
      else { submitted = true; status = 202; json = { run_id: fixtures.run_started.run_id, simulation_id: fixtures.run_started.simulation_id, status: "queued", status_url: `/api/v1/simulation-runs/${fixtures.run_started.run_id}`, result_url: `/api/v1/simulation-runs/${fixtures.run_started.run_id}/result.geojson`, scenario_id: scenarios[0]?.scenario_id }; }
    } else if (path.endsWith("/cancel")) { cancelled = true; status = 202; json = cancelledRun; }
    else if (path.endsWith("/events")) { await route.fulfill({ status: 503, json: { detail: "Stream disconnected for recovery test." } }); return; }
    else if (path === "/simulation-runs") json = { items: submitted ? [cancelled ? cancelledRun : fixtures.run_started] : [], next_cursor: null };
    else if (path.startsWith("/simulation-runs/")) json = cancelled ? cancelledRun : fixtures.run_started;
    else { await route.fulfill({ status: 404, json: { detail: `Unmocked native operation: ${method} ${path}` } }); return; }
    await route.fulfill({ status, json });
  });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  return { scenarios, runRequests };
}

async function openScenarios(page: Page) {
  await page.goto(`/regions/${fixtures.region.region_id}/scenarios`);
  await expect(page.getByRole("heading", { name: "Scenarios", exact: true })).toBeVisible();
  await expect(page.locator(".dt-demo")).toHaveCount(0);
}

async function centerPixel(page: Page) {
  const canvas = page.getByTestId("twin-scene");
  const screenshot = await canvas.screenshot();
  return page.evaluate(async encoded => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const sample = document.createElement("canvas");
    sample.width = image.width; sample.height = image.height;
    const context = sample.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return [...context.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data].slice(0, 3);
  }, screenshot.toString("base64"));
}

test("satellite tiles align with geography and stream through camera changes", async ({ page }) => {
  await installNativeEngine(page);
  const png = await imageryTile(page);
  const requests: { x: number; y: number; z: number }[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("access_token") !== "imagery-test") {
      await route.fulfill({ status: 401 });
      return;
    }
    const match = url.pathname.match(/\/(\d+)\/(\d+)\/(\d+)\.jpg90$/)!;
    requests.push({ z: Number(match[1]), x: Number(match[2]), y: Number(match[3]) });
    await route.fulfill({ status: 200, contentType: "image/png", body: png });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  const canvas = page.getByTestId("twin-scene");
  await expect(page.getByRole("button", { name: "Plan view", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Plan view", exact: true }).click();
  await page.getByRole("button", { name: "Reset north", exact: true }).click();
  await setImageryToken(page, "imagery-test");
  const imagery = async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}");
  await expect.poll(async () => (await imagery()).phase).toBe("ready");
  await expect.poll(async () => (await imagery()).pending).toBe(0);
  expect(requests.length).toBeGreaterThan(0);
  expect((await imagery()).loaded).toBeLessThanOrEqual(128);
  await expect(page.getByRole("link", { name: /mapbox/i }).first()).toBeVisible();

  // The target is at the screen center in north-up plan view. The four-color
  // XYZ fixture catches flipped latitude/UV axes and misplaced geographic tiles.
  const camera = JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}");
  const zoom = Math.max(...requests.map(tile => tile.z));
  const [fractionX, fractionY] = pointToTileFraction(camera.target.longitude, camera.target.latitude, zoom);
  const east = fractionX % 1 >= 0.5;
  const south = fractionY % 1 >= 0.5;
  const expected = south ? east ? [255, 255, 0] : [0, 0, 255] : east ? [0, 255, 0] : [255, 0, 0];
  const pixel = await centerPixel(page);
  expected.forEach((value, index) => expect(Math.abs(pixel[index] - value)).toBeLessThan(35));
  await page.screenshot({ path: "/tmp/babylon-imagery-plan.png", animations: "disabled" });

  const beforeZoom = requests.length;
  for (let step = 0; step < 4; step++) await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(() => requests.length).toBeGreaterThan(beforeZoom);
  await expect.poll(async () => (await imagery()).phase).toBe("ready");
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "3D view", exact: true }).click();
  await page.setViewportSize({ width: 900, height: 700 });
  await expect.poll(async () => (await imagery()).phase).toBe("ready");
  await page.getByRole("button", { name: "Switch to dark mode", exact: true }).click();
  await page.screenshot({ path: "/tmp/babylon-imagery-dark.png", animations: "disabled" });
  await canvas.evaluate(element => { element.dataset.streamingIdentity = "original"; });
  await page.getByRole("button", { name: "Scenarios: Bounded what-if studies", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Scenarios", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Live: Monitoring and alert inbox", exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-streaming-identity", "original");
  await expect.poll(async () => (await imagery()).phase).toBe("ready");
  expect(errors).toEqual([]);
});

for (const view of ["Plan view", "3D view"]) test(`zooming out in ${view} keeps imagery visible while coarser tiles are delayed`, async ({ page }) => {
  await installNativeEngine(page);
  // A uniform tile remains saturated even when old detail is minified.
  const png = await imageryTile(page, "#ff0000");
  let delay = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", async route => {
    if (delay) await gate;
    await route.fulfill({ contentType: "image/png", body: png });
  });
  try {
    await page.goto(`/regions/${fixtures.region.region_id}/live`);
    const canvas = page.getByTestId("twin-scene");
    await page.getByRole("button", { name: view, exact: true }).click();
    await setImageryToken(page, "imagery-test");
    await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
    delay = true;
    for (let step = 0; step < 10; step++) {
      await page.getByRole("button", { name: "Zoom out", exact: true }).click();
      const screenshot = await canvas.screenshot();
      const pixel = await page.evaluate(async encoded => {
        const image = new Image();
        image.src = `data:image/png;base64,${encoded}`;
        await image.decode();
        const sample = document.createElement("canvas");
        sample.width = image.width; sample.height = image.height;
        const context = sample.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return [...context.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data].slice(0, 3);
      }, screenshot.toString("base64"));
      expect(Math.max(...pixel) - Math.min(...pixel), `imagery disappeared at zoom-out step ${step + 1}`).toBeGreaterThan(150);
    }
    release();
    await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  } finally { release(); }
});

for (const motion of ["reduce", "no-preference"] as const) test(`wheel zoom stays responsive and does not flash the ground (${motion})`, async ({ page }) => {
  await installNativeEngine(page);
  await page.emulateMedia({ reducedMotion: motion });
  const png = await imageryTile(page, "#ff0000");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: png }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  const result = await canvas.evaluate(async element => {
    const surface = element as HTMLCanvasElement;
    const gl = surface.getContext("webgl2") ?? surface.getContext("webgl");
    if (!gl) throw new Error("WebGL is unavailable");
    const radius = () => JSON.parse(surface.dataset.cameraState!).radius as number;
    const before = radius();
    let missing = 0;
    const pixel = new Uint8Array(4);
    // An idle WebGL canvas retains the composited image but discards its
    // drawing buffer. Sample every submitted frame and require a draw for
    // every wheel input. Independently verify the settled compositor below.
    const clear = gl.clear;
    let submitted = false;
    gl.clear = mask => { submitted = true; clear.call(gl, mask); };
    for (let frame = 0; frame < 150; frame++) {
      if (frame < 120) surface.dispatchEvent(new WheelEvent("wheel", { deltaY: 4, bubbles: true, cancelable: true }));
      await new Promise<void>(resolve => requestAnimationFrame(() => {
        if (!submitted) {
          if (frame < 120) missing++;
          resolve();
          return;
        }
        submitted = false;
        gl.readPixels(Math.floor(surface.width / 2), Math.floor(surface.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (pixel[0] < 220 || pixel[1] > 30 || pixel[2] > 30) missing++;
        resolve();
      }));
    }
    gl.clear = clear;
    return { before, after: radius(), missing };
  });
  expect(result.missing, "ground flashed through loaded imagery during wheel zoom").toBe(0);
  expect(result.after / result.before, "trackpad zoom should cover several detail levels in one gesture").toBeGreaterThan(3);
  expect(result.after / result.before).toBeLessThan(8);
  const settled = await centerPixel(page);
  expect(settled[0]).toBeGreaterThan(220);
  expect(Math.max(...settled.slice(1))).toBeLessThan(30);
});

test("imagery configuration and provider failures recover without replacing the canvas", async ({ page }) => {
  await installNativeEngine(page);
  const png = await imageryTile(page);
  let denied = true;
  let requestCount = 0;
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", async route => {
    requestCount++;
    await route.fulfill(denied ? { status: 401, body: "Denied" } : { contentType: "image/png", body: png });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  const canvas = page.getByTestId("twin-scene");
  await expect(canvas).toBeVisible();
  await canvas.evaluate(element => { element.dataset.imageryIdentity = "original"; });
  await setImageryToken(page, "");
  await expect(page.getByTestId("imagery-status")).toHaveAttribute("data-phase", "unconfigured");
  await setImageryToken(page, "imagery-test");
  await page.getByRole("button", { name: "Map surface", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Retry map", exact: true })).toBeVisible();
  expect(requestCount).toBeLessThanOrEqual(12); // At most two source lifecycles, six in flight each.
  denied = false;
  await page.getByRole("menuitem", { name: "Retry map", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  await expect(canvas).toHaveAttribute("data-imagery-identity", "original");
  await expect(page.getByRole("button", { name: "Zoom in", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Map surface", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "No basemap", exact: true }).click();
  await expect(page.getByTestId("imagery-status")).toHaveAttribute("data-phase", "disabled");
  await expect(page.getByRole("link", { name: "Mapbox", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Map surface", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  await expect(canvas).toHaveAttribute("data-imagery-identity", "original");
});

test("live map controls and provider credits fit desktop, tablet and phone layouts", async ({ page }) => {
  await installNativeEngine(page);
  const satellite = await imageryTile(page);
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: satellite }));
  await page.route("**/api/v1/regions/*/assets", route => route.fulfill({ json: networkFixture }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const toolbar = page.getByRole("navigation", { name: "Map controls" });
  const attribution = page.getByRole("group", { name: "Map attribution" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const bounds = async (locator: Locator) => {
    await expect(locator).toBeInViewport({ ratio: 1 });
    return (await locator.boundingBox())!;
  };
  await expect(button("Open live physics calculations")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const [width, height] of [[1440, 900], [900, 700], [430, 932], [390, 844], [360, 740]]) {
    await page.setViewportSize({ width, height });
    await expect(toolbar).toBeInViewport({ ratio: 1 });
    await expect.poll(() => toolbar.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
    for (const name of ["Map surface", "Map layers", "Scene objects", "Widgets", "3D view", "Plan view", "Collapse map controls"]) {
      await expect(toolbar.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
    }
    const widgets = await bounds(button("Widgets"));
    const threeD = await bounds(button("3D view"));
    const plan = await bounds(button("Plan view"));
    expect(threeD.x).toBeGreaterThanOrEqual(widgets.x + widgets.width);
    expect(plan.x).toBeCloseTo(threeD.x + threeD.width, 0);
    expect(threeD.y).toBe(widgets.y);
    expect(plan.y).toBe(widgets.y);

    const canvas = await bounds(page.getByTestId("twin-scene"));
    const right = canvas.x + canvas.width;
    const bottom = canvas.y + canvas.height;
    expect(bottom).toBeCloseTo(height, 0);
    const weather = await bounds(button("Open weather settings"));
    expect(weather).toMatchObject({ width: 44, height: 44 });
    const inset = right - weather.x - weather.width;
    expect(inset).toBeGreaterThanOrEqual(0);
    expect(inset).toBeLessThanOrEqual(24);
    expect(weather.y - canvas.y).toBeCloseTo(inset, 0);
    const north = await bounds(button("Reset north"));
    expect(north.x - canvas.x).toBeCloseTo(inset, 0);
    expect(north.y).toBeCloseTo(weather.y, 0);
    let previousBottom = canvas.y;
    for (const name of ["Reset north", "Zoom in", "Zoom out", "Zoom to selected region", "Camera tools and saved views"]) {
      const control = await bounds(button(name));
      expect(control, name).toMatchObject({ x: north.x, width: 44, height: 44 });
      expect(control.y, name).toBeGreaterThanOrEqual(previousBottom);
      previousBottom = control.y + control.height;
    }

    for (const name of ["Mapbox", "© Mapbox", "© OpenStreetMap", "© Maxar", "Improve this map", "AWS Terrain Tiles"]) {
      await expect(attribution.getByRole("link", { name, exact: true })).toBeInViewport({ ratio: 1 });
    }
    const credits = await bounds(attribution);
    expect(credits.x).toBeGreaterThanOrEqual(canvas.x);
    expect(credits.x + credits.width).toBeCloseTo(right, 0);
    expect(credits.y + credits.height).toBeCloseTo(bottom, 0);
    if (width >= 900) expect(credits.width).toBeLessThan(canvas.width);
    expect(credits.height).toBeLessThanOrEqual(width < 512 ? 48 : 28);
    const overlays = [
      credits,
      await bounds(page.getByRole("complementary", { name: "Survey scene key" })),
      await bounds(page.getByRole("button", { name: /^Monitoring status:/ })),
      await bounds(button("Open live physics calculations")),
    ];
    for (const [index, a] of overlays.entries()) {
      for (const b of overlays.slice(index + 1)) {
        const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlaps, `Map overlays overlap at ${width}px: ${JSON.stringify([a, b])}`).toBe(false);
      }
    }
  }
});

test("Surface toolbar switches satellite and map without moving or replacing the camera", async ({ page }) => {
  await installNativeEngine(page);
  const satellite = await imageryTile(page, "#ff0000");
  let mapRequests = 0;
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: satellite }));
  await page.route("https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/**", route => {
    mapRequests++;
    return route.fulfill({ contentType: "image/png", body: Buffer.alloc(0) });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const toolbar = page.getByRole("navigation", { name: "Map controls", exact: true });
  const surface = toolbar.getByRole("button", { name: "Map surface", exact: true });
  await expect(surface).toBeVisible();
  await expect(page.getByRole("button", { name: "Imagery settings", exact: true })).toHaveCount(0);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  const attribution = page.getByRole("group", { name: "Map attribution" });
  await expect(attribution.getByRole("link", { name: "© Maxar", exact: true })).toBeVisible();
  await canvas.evaluate(element => { element.dataset.basemapIdentity = "original"; });
  const camera = await canvas.getAttribute("data-camera-state");
  await surface.click();
  await expect(page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Map", exact: true }).click();
  await expect.poll(() => mapRequests).toBeGreaterThan(0);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  await expect(canvas).toHaveAttribute("data-basemap-identity", "original");
  await expect(canvas).toHaveAttribute("data-camera-state", camera!);
  await expect(page.getByRole("link", { name: "© Maxar", exact: true })).toHaveCount(0);
  const pixel = await centerPixel(page);
  expect(pixel[0]).toBeGreaterThan(220);
  expect(pixel[1]).toBeGreaterThan(220);
  expect(pixel[2]).toBeGreaterThan(210);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.getByRole("button", { name: "Switch to dark mode", exact: true }).click();
  await surface.click();
  await expect(page.getByRole("menu")).toHaveClass(/dark/);
  await page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  await expect(page.getByRole("link", { name: "© Maxar", exact: true })).toBeVisible();
  await expect(canvas).toHaveAttribute("data-basemap-identity", "original");
});

test("reference labels and details toggle independently without fetching or resetting the camera", async ({ page }) => {
  await installNativeEngine(page);
  let requests = 0;
  await page.route("https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/**", route => {
    requests++;
    return route.fulfill({ contentType: "application/x-protobuf", body: Buffer.from(referenceFixture) });
  });
  const raster = await imageryTile(page, "#706c58");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: raster }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  await page.getByRole("button", { name: "Plan view", exact: true }).click();
  const canvas = page.getByTestId("twin-scene");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-reference-state") ?? "{}").phase).toBe("ready");
  const camera = await canvas.getAttribute("data-camera-state");
  const requestCount = requests;
  await expect(page.getByRole("button", { name: "Drop objects", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Map labels", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Map detail", exact: true })).toHaveCount(0);
  const controls = [
    ["Labels", "placeLabels", "City & place names"], ["Labels", "roadLabels", "Road names & route numbers"],
    ["Labels", "poiLabels", "Points of interest"], ["Labels", "waterLabels", "Water names"],
    ["Detail", "roads", "Roads & paths"], ["Detail", "water", "Water features"],
    ["Detail", "buildings", "Buildings"], ["Detail", "parks", "Parks & green space"],
    ["Detail", "boundaries", "Administrative boundaries"],
  ];
  const toggle = async (_menu: string, label: string) => {
    await page.getByRole("button", { name: "Map layers", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: label, exact: true }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
  };
  for (const [menu, key, label] of controls) {
    const before = JSON.parse(await canvas.getAttribute("data-reference-settings") ?? "{}");
    await toggle(menu, label);
    await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-reference-settings") ?? "{}")).toEqual({ ...before, [key]: !before[key] });
    await toggle(menu, label);
  }
  // Remove every category and then turn road lettering on without its road strokes.
  for (const [menu, key, label] of controls) if (JSON.parse(await canvas.getAttribute("data-reference-settings") ?? "{}")[key]) await toggle(menu, label);
  const sample = () => page.getByTestId("twin-labels").evaluate(element => {
    const target = element as HTMLCanvasElement;
    const pixels = target.getContext("2d")!.getImageData(0, 0, target.width, target.height).data;
    let bright = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 3] > 180) bright++;
    return bright;
  });
  await expect.poll(sample).toBe(0);
  await toggle("Labels", "Road names & route numbers");
  await expect.poll(sample).toBeGreaterThan(0);
  await expect(canvas).toHaveAttribute("data-camera-state", camera!);
  expect(requests).toBe(requestCount);
  await page.getByRole("button", { name: "Map surface" }).click();
  await page.getByRole("menuitemradio", { name: "Map", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-reference-state") ?? "{}").phase).toBe("ready");
  await page.getByRole("button", { name: "Map layers", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Road names & route numbers" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemcheckbox", { name: "City & place names" })).toHaveAttribute("aria-checked", "false");
});

test("map reset works without region bounds and preserves plan view", async ({ page }) => {
  await installNativeEngine(page);
  await page.route(/\/api\/v1\/regions(?:\?|$)/, route => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  const canvas = page.getByTestId("twin-scene");
  const reset = page.getByRole("button", { name: "Reset map view", exact: true });
  await expect(reset).toBeEnabled();
  const north = page.getByRole("button", { name: "Reset north", exact: true });
  expect(await reset.boundingBox()).toMatchObject({ x: (await north.boundingBox())!.x, width: 44, height: 44 });
  const state = () => canvas.evaluate(element => JSON.parse(element.dataset.cameraState!));
  await reset.click();
  await expect.poll(async () => (await state()).radius).toBe(1000);
  const initial = await state();
  expect(initial.target.longitude).toBeCloseTo(-105.2211);
  expect(initial.target.latitude).toBeCloseTo(39.7555);
  expect(initial.bearing).toBeCloseTo(-Math.PI / 2);
  for (const mode of ["3d", "plan"]) {
    if (mode === "plan") await page.getByRole("button", { name: "Plan view", exact: true }).click();
    await canvas.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(async () => (await state()).radius).toBeLessThan(1000);
    await reset.click();
    await expect.poll(state).toEqual({ ...initial, mode });
  }
});

test("regional poles and lines render, refresh, survive errors and clear on empty catalogs", async ({ page }) => {
  await installNativeEngine(page);
  const dem = await imageryTile(page, "rgb(134, 164, 0)"); // 1700 metres, matching surveyed pole bases.
  const imagery = await imageryTile(page, "#707070");
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ contentType: "image/png", body: dem }));
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: imagery }));
  let response: "assets" | "empty" | "error" = "assets";
  let requests = 0;
  await page.route("**/api/v1/regions/golden-co/assets", route => {
    requests++;
    return route.fulfill(response === "error" ? { status: 503, json: { detail: "Temporary outage" } } : { json: response === "assets" ? networkFixture : [] });
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const state = () => canvas.evaluate(element => JSON.parse(element.dataset.networkState!));
  const cameraState = () => canvas.evaluate(element => JSON.parse(element.dataset.cameraState!));
  const { west, east, south, north } = fixtures.region.bounds;
  const regionCenter = { longitude: (west + east) / 2, latitude: (south + north) / 2 };
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "ready", poles: 2, lines: 2 }));
  await expect.poll(async () => (await cameraState()).target).toMatchObject(regionCenter);
  await canvas.focus();
  let radius = (await cameraState()).radius;
  while (radius > 130) {
    await page.keyboard.press("+");
    await expect.poll(async () => (await cameraState()).radius).toBeLessThan(radius);
    radius = (await cameraState()).radius;
  }
  expect(radius).toBeGreaterThanOrEqual(100);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-terrain-state") ?? "{}").phase).toBe("ready");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  await expect.poll(async () => (await cameraState()).target).toMatchObject({ ...regionCenter, elevation: 1700 });
  const camera = await canvas.getAttribute("data-camera-state");
  const withAssets = await canvas.screenshot();
  await page.screenshot({ path: "/tmp/babylon-network-assets.png", animations: "disabled" });
  const refresh = async () => {
    const before = requests;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(() => requests).toBeGreaterThan(before);
  };
  response = "error";
  await refresh();
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "error", poles: 2, lines: 2 }));
  await expect(page.getByRole("button", { name: /Asset refresh failed/ })).toBeVisible();
  response = "empty";
  await refresh();
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "ready", poles: 0, lines: 0 }));
  await expect.poll(async () => {
    const withoutAssets = await canvas.screenshot();
    return page.evaluate(async encoded => {
      const images = await Promise.all(encoded.map(async data => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const buffer = document.createElement("canvas");
        buffer.width = image.width; buffer.height = image.height;
        const context = buffer.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      }));
      const [a, b] = images;
      let changed = 0;
      for (let y = 100; y < a.height - 100; y++) for (let x = 100; x < a.width - 100; x++) {
        const i = (y * a.width + x) * 4;
        if ([0, 1, 2].some(channel => Math.abs(a.data[i + channel] - b.data[i + channel]) > 40)) changed++;
      }
      return changed;
    }, [withAssets.toString("base64"), withoutAssets.toString("base64")]);
  }, { message: "API assets must draw real geometry, not only report counters" }).toBeGreaterThan(100);
  response = "assets";
  await refresh();
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "ready", poles: 2, lines: 2 }));
  await expect(canvas).toHaveAttribute("data-camera-state", camera!);
  await page.getByRole("button", { name: "Plan view", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}").mode).toBe("plan");
  await page.getByRole("button", { name: "Switch to dark mode", exact: true }).click();
  await expect(canvas).toHaveClass(/dark/);
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "ready", poles: 2, lines: 2 }));
  expect(errors).toEqual([]);
});

test("switching regions clears network geometry and ignores a late previous-region response", async ({ page }) => {
  await installNativeEngine(page);
  const other = { ...fixtures.region, region_id: "empty-region", name: "Empty region" };
  await page.route("**/api/digital-twin/access", route => route.fulfill({ json: {
    subject_id: "test-operator", display_name: "Test operator", organization: { id: "test", name: "Test operations" },
    roles: ["TENANT_USER"], capabilities: ["digital-twin"], account_id: "account-product", access_state: "active", plan: null, permissions: ["region:read", "region:write", "assets:write", "surveys:submit"],
    regions: [fixtures.region, other].map(region => ({ id: region.region_id, name: region.name, actions: ["region:read", "region:write", "assets:write", "surveys:submit"] })),
    most_recently_used_region_id: fixtures.region.region_id, saved_start_location: "digital-twin",
  } }));
  await page.route(/\/api\/v1\/regions(?:\?|$)/, route => route.fulfill({ json: { items: [fixtures.region, other], next_cursor: null } }));
  let oldRequests = 0;
  let releaseOld: (() => void) | undefined;
  let oldFinished = false;
  await page.route("**/api/v1/regions/golden-co/assets", async route => {
    oldRequests++;
    if (oldRequests > 1) await new Promise<void>(resolve => { releaseOld = resolve; });
    await route.fulfill({ json: networkFixture }).catch(() => {}); // The cancelled fetch may already be gone.
    if (oldRequests > 1) oldFinished = true;
  });
  let releaseNew: (() => void) | undefined;
  await page.route("**/api/v1/regions/empty-region/assets", async route => {
    await new Promise<void>(resolve => { releaseNew = resolve; });
    await route.fulfill({ json: [] });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  const canvas = page.getByTestId("twin-scene");
  const state = () => canvas.evaluate(element => JSON.parse(element.dataset.networkState!));
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "ready", poles: 2, lines: 2 }));
  await canvas.evaluate(element => { element.dataset.assetPersistence = "original"; });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => Boolean(releaseOld)).toBe(true);
  await page.getByRole("button", { name: /Change assigned region/ }).click();
  await page.getByRole("menuitemradio", { name: /Empty region/ }).click();
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "loading", poles: 0, lines: 0 }));
  await expect.poll(() => Boolean(releaseNew)).toBe(true);
  releaseOld!();
  await expect.poll(() => oldFinished).toBe(true);
  releaseNew!();
  await expect.poll(state).toEqual(expect.objectContaining({ phase: "ready", poles: 0, lines: 0 }));
  await expect(canvas).toHaveAttribute("data-asset-persistence", "original");
});

test("Babylon viewport restores map gestures without requesting unpublished point tiles", async ({ page }) => {
  await installNativeEngine(page);
  const forbiddenRequests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/\/api\/v1\/.*\/(?:assets\.geojson|map-layers)(?:[/?]|$)|tileset\.json|\.pnts(?:\?|$)|tiles\.mapterhorn\.com/.test(url)) forbiddenRequests.push(url);
  });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  const canvas = page.getByTestId("twin-scene");
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("button", { name: "Zoom in", exact: true })).toBeEnabled();
  await expect(page.locator(".maplibregl-canvas")).toHaveCount(0);
  const state = async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}");
  await expect.poll(async () => (await state()).radius).toBeGreaterThan(0);
  const initial = await state();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(async () => (await state()).radius).toBeLessThan(initial.radius);
  const north = page.getByRole("button", { name: "Reset north", exact: true });
  const rotation = () => north.locator("svg").evaluate(icon => getComputedStyle(icon).transform);
  const northUp = await rotation();
  await canvas.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state()).bearing).not.toBe(initial.bearing);
  await expect.poll(rotation).not.toBe(northUp);
  await north.click();
  await expect.poll(async () => Math.abs((await state()).bearing + Math.PI / 2)).toBeLessThan(0.001);
  await expect.poll(rotation).toBe(northUp);
  const plan = page.getByRole("button", { name: "Plan view", exact: true });
  const threeD = page.getByRole("button", { name: "3D view", exact: true });
  await plan.click();
  await expect.poll(async () => (await state()).mode).toBe("plan");
  await expect(plan).toHaveAttribute("aria-pressed", "true");
  await expect(threeD).toHaveAttribute("aria-pressed", "false");
  const beforePan = JSON.stringify((await state()).target);
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => JSON.stringify((await state()).target)).not.toBe(beforePan);
  await threeD.click();
  await expect.poll(async () => (await state()).mode).toBe("3d");
  await expect(threeD).toHaveAttribute("aria-pressed", "true");
  await expect(plan).toHaveAttribute("aria-pressed", "false");
  const rectangle = await canvas.boundingBox();
  if (!rectangle) throw new Error("The scene has no visible layout.");
  const x = rectangle.x + rectangle.width / 2;
  const y = rectangle.y + rectangle.height / 2;
  const beforePanDrag = await state();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => JSON.stringify((await state()).target)).not.toBe(JSON.stringify(beforePanDrag.target));
  expect((await state()).bearing).toBe(beforePanDrag.bearing);
  const beforeWheel = (await state()).radius;
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await state()).radius).toBeLessThan(beforeWheel);
  const beforeRightDrag = await state();
  await page.mouse.down({ button: "right" });
  await page.mouse.move(x + 120, y + 40, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await expect.poll(async () => (await state()).bearing).not.toBe(beforeRightDrag.bearing);
  expect((await state()).target).toEqual(beforeRightDrag.target);
  const beforeCtrlDrag = (await state()).bearing;
  await page.keyboard.down("Control");
  await page.mouse.down();
  await page.mouse.move(x + 180, y + 60, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(async () => (await state()).bearing).not.toBe(beforeCtrlDrag);
  const beforeDoubleClick = (await state()).radius;
  await page.mouse.dblclick(x, y);
  await expect.poll(async () => (await state()).radius).toBeLessThan(beforeDoubleClick);
  await page.setViewportSize({ width: 900, height: 700 });
  await expect.poll(async () => canvas.evaluate(element => Math.abs(element.width - element.clientWidth * Math.min(devicePixelRatio, 2))))
    .toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", { name: "Zoom to selected region", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Zoom to selected region", exact: true }).click();
  await page.screenshot({ path: "/tmp/babylon-viewport-light.png", animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark mode", exact: true }).click();
  await expect(canvas).toHaveClass(/dark/);
  await page.screenshot({ path: "/tmp/babylon-viewport-dark.png", animations: "disabled" });
  await canvas.evaluate(element => { element.dataset.persistenceCheck = "original"; });
  await page.getByRole("button", { name: "Scenarios: Bounded what-if studies", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Scenarios", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Live: Monitoring and alert inbox", exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-persistence-check", "original");
  const beforeReturnZoom = (await state()).radius;
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(async () => (await state()).radius).toBeLessThan(beforeReturnZoom);
  expect(forbiddenRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("native scenario save, reload and run preserve reviewed intent across retry", async ({ page }) => {
  const state = await installNativeEngine(page, { failFirstRun: true });
  await openScenarios(page);
  await expect(page.getByText("No saved scenarios", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New setup", exact: true }).click();
  await page.getByLabel("Scenario name", { exact: true }).fill("Reviewed native scenario");
  await page.getByRole("tab", { name: /weather/i }).click();
  await page.getByRole("combobox", { name: "Base weather version" }).click();
  await page.getByRole("option", { name: new RegExp(fixtures.weather_dataset.version) }).click();
  await page.getByRole("tab", { name: /review/i }).click();
  await page.getByRole("button", { name: "Save scenario without running" }).click();
  await expect(page.getByText("Saved as saved-1", { exact: true })).toBeVisible();
  expect(state.scenarios).toHaveLength(1);
  expect(state.runRequests).toHaveLength(0);
  await page.getByRole("button", { name: "Close run setup" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Reviewed native scenario", exact: true }).click();
  await page.getByLabel("Ignition latitude").fill("39.75");
  await page.getByLabel("Ignition longitude").fill("-105.25");
  await page.getByRole("button", { name: "Add coordinates" }).click();
  await page.getByRole("tab", { name: /review/i }).click();
  await page.getByRole("button", { name: "Run simulation", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Temporary worker outage" })).toBeVisible();
  await page.getByRole("button", { name: "Run simulation", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/runs/${fixtures.run_started.run_id}$`));
  expect(state.runRequests).toHaveLength(2);
  expect(state.runRequests[0]).toEqual(state.runRequests[1]);
  expect(state.runRequests[0].key).toBeTruthy();
  expect(state.runRequests[0].body).toEqual({ scenario_id: "saved-1", ignition_points: [{ type: "Point", coordinates: [-105.25, 39.75] }] });
  expect(state.scenarios).toHaveLength(1);
  await expect(page.getByRole("button", { name: "Cancel run", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel run", exact: true }).click();
  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
});

test("direct run URL recovers its record outside the current catalog", async ({ page }) => {
  await installNativeEngine(page);
  await page.goto(`/regions/${fixtures.region.region_id}/runs/${fixtures.run_started.run_id}`);
  await expect(page.getByRole("button", { name: "Cancel run", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toHaveCount(0);
});

test("Live opens the assigned region while simulation history is pending", async ({ page }) => {
  await installNativeEngine(page);
  let release!: () => void;
  const history = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/v1\/simulation-runs(\?.*)?$/, async route => {
    await history;
    await route.fulfill({ json: { items: [], next_cursor: null } });
  });
  const assets = page.waitForRequest(request =>
    new URL(request.url()).pathname.endsWith(`/regions/${fixtures.region.region_id}/assets`), { timeout: 10_000 });
  try {
    await Promise.all([assets, page.goto(`/regions/${fixtures.region.region_id}/live`)]);
    await expect(page.getByTestId("twin-scene")).toHaveAttribute("data-network-state", /"phase":"ready"/);
  } finally { release(); }
});

test("denied access never mounts the native workspace or reads Engine resources", async ({ page }) => {
  let reads = 0;
  page.on("request", request => { if (request.url().includes("/api/v1/")) reads++; });
  await installNativeEngine(page, { denyAccess: true });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Access unavailable" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Digital Twin navigation" })).toHaveCount(0);
  expect(reads).toBe(0);
});

test("native navigation asks before discarding unsaved setup", async ({ page }) => {
  await installNativeEngine(page);
  await openScenarios(page);
  await page.getByRole("button", { name: "New setup", exact: true }).click();
  await page.getByLabel("Scenario name", { exact: true }).fill("Unsaved local intent");
  await page.getByRole("button", { name: "Data", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Discard local setup changes?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("Scenario name", { exact: true })).toHaveValue("Unsaved local intent");
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await dialog.getByRole("button", { name: "Discard and leave" }).click();
  await expect(page.getByRole("heading", { name: "Data administration" })).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
});


test("terrain decodes elevation, follows the camera, and toggles without replacing the viewport", async ({ page }) => {
  await installNativeEngine(page);
  // Terrarium 134*256 + 194 - 32768 = 1730 m.
  const dem = await imageryTile(page, "rgb(134, 194, 0)");
  const imagery = await imageryTile(page, "#607050");
  let terrainRequests = 0;
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => {
    terrainRequests++;
    return route.fulfill({ status: 200, contentType: "image/png", body: dem });
  });
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ status: 200, contentType: "image/png", body: imagery }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const camera = async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}");
  const terrain = async () => JSON.parse(await canvas.getAttribute("data-terrain-state") ?? "{}");
  await expect.poll(async () => (await terrain()).phase).toBe("ready");
  await expect.poll(async () => (await camera()).target.elevation).toBe(1730);
  const original = await camera();
  expect(terrainRequests).toBeGreaterThan(0);
  expect((await terrain()).loaded).toBeLessThanOrEqual(64);
  await canvas.evaluate(element => element.setAttribute("data-terrain-test-identity", "original"));
  await page.getByRole("button", { name: "Map surface" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Terrain", exact: true }).click();
  await expect.poll(async () => (await terrain()).phase).toBe("disabled");
  await expect.poll(async () => (await camera()).target.elevation).toBe(0);
  expect((await camera()).radius).toBe(original.radius);
  await page.getByRole("button", { name: "Map surface" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Terrain", exact: true }).click();
  await expect.poll(async () => (await terrain()).phase).toBe("ready");
  await expect.poll(async () => (await camera()).target.elevation).toBe(1730);
  await expect(canvas).toHaveAttribute("data-terrain-test-identity", "original");
});

test("terrain failures remain bounded and retry without replacing satellite imagery", async ({ page }) => {
  await installNativeEngine(page);
  const dem = await imageryTile(page, "rgb(132, 0, 0)");
  const imagery = await imageryTile(page, "#607050");
  let fail = true;
  const failedRequests = new Map<string, number>();
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => {
    if (fail) {
      const url = route.request().url();
      failedRequests.set(url, (failedRequests.get(url) ?? 0) + 1);
    }
    return route.fulfill(fail ? { status: 503 } : { status: 200, contentType: "image/png", body: dem });
  });
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ status: 200, contentType: "image/png", body: imagery }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const terrain = async () => JSON.parse(await canvas.getAttribute("data-terrain-state") ?? "{}");
  await expect.poll(async () => (await terrain()).phase).toBe("error");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}").target.longitude).toBe(-105.25);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}").target.latitude).toBe(39.75);
  await expect.poll(async () => (await terrain()).pending).toBe(0);
  // Region discovery may change the initial camera frontier. Bound retries per
  // failed tile, rather than counting distinct tiles across those two views.
  expect(failedRequests.size).toBeGreaterThan(0);
  for (const [url, count] of failedRequests) expect(count, `failed tile retried automatically: ${url}`).toBe(1);
  const before = [...failedRequests];
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect([...failedRequests]).toEqual(before);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  fail = false;
  await page.getByRole("button", { name: "Map surface" }).click();
  await page.getByRole("menuitem", { name: "Retry terrain" }).click();
  await expect.poll(async () => (await terrain()).phase).toBe("ready");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}").target.elevation).toBe(1024);
});


test("uneven terrain covers the foreground while tilted and rotated", async ({ page }) => {
  await installNativeEngine(page);
  const centerY = pointToTileFraction(-105.2211, 39.7555, 0)[1];
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", async route => {
    const match = new URL(route.request().url()).pathname.match(/\/(\d+)\/(\d+)\/(\d+)\.png$/)!;
    const encoded = await page.evaluate(({ z, y, centerY }) => {
      const tile = document.createElement("canvas");
      tile.width = tile.height = 256;
      const context = tile.getContext("2d")!;
      const pixels = context.createImageData(256, 256);
      for (let row = 0; row < 256; row++) {
        const north = (centerY - (y + (row + 0.5) / 256) / 2 ** z) * 40_075_016.686 * Math.cos(39.7555 * Math.PI / 180);
        // A continuous valley: camera target on its floor, foreground slopes
        // hundreds of metres above it and outside the old flat-plane footprint.
        const height = Math.round(1500 + 400 * (1 - Math.exp(-north * north / 180_000))) + 32768;
        for (let column = 0; column < 256; column++) {
          const index = (row * 256 + column) * 4;
          pixels.data[index] = Math.floor(height / 256);
          pixels.data[index + 1] = height % 256;
          pixels.data[index + 3] = 255;
        }
      }
      context.putImageData(pixels, 0, 0);
      return tile.toDataURL("image/png").split(",")[1];
    }, { z: Number(match[1]), y: Number(match[3]), centerY });
    await route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(encoded, "base64") });
  });
  const green = await imageryTile(page, "#00ff00");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ status: 200, contentType: "image/png", body: green }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  for (const movement of ["Shift+ArrowDown", "Shift+ArrowRight", "ArrowUp"]) {
    await canvas.press(movement);
    await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-terrain-state") ?? "{}").phase).toBe("ready");
    await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
    const screenshot = await canvas.screenshot();
    const uncovered = await page.evaluate(async encoded => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const buffer = document.createElement("canvas");
      buffer.width = image.width; buffer.height = image.height;
      const context = buffer.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let uncovered = 0;
      // Bottom-left ground stays clear of the bottom-right status/attribution overlays.
      for (let y = image.height - 100; y < image.height - 10; y += 5) for (let x = 30; x < image.width / 2 - 40; x += 5) {
        const i = (y * image.width + x) * 4;
        if (data[i + 1] < 200 || data[i] > 80 || data[i + 2] > 80) uncovered++;
      }
      return uncovered;
    }, screenshot.toString("base64"));
    expect(uncovered, `visible foreground missing after ${movement}`).toBe(0);
  }
});

test("terrain tile skirts stay hidden beneath flat ground at close tilted views", async ({ page }) => {
  await installNativeEngine(page);
  const encoded = await page.evaluate(() => {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 256;
    const context = tile.getContext("2d")!;
    // Skirts stretch the edge texels. Bright borders make an incorrectly
    // exposed skirt measurably different from the surface it should sit below.
    context.fillStyle = "#00ff00";
    context.fillRect(0, 0, 256, 256);
    context.fillStyle = "#ff0000";
    context.fillRect(2, 2, 252, 252);
    return tile.toDataURL("image/png").split(",")[1];
  });
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(encoded, "base64") }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const waitForTiles = async () => {
    await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  };
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-terrain-state") ?? "{}").phase).toBe("ready");
  await canvas.focus();
  while (JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}").radius > 120) await page.keyboard.press("+");
  await page.keyboard.press("Shift+ArrowDown");
  await waitForTiles();
  const withSkirts = await canvas.screenshot({ path: "/tmp/terrain-skirts-on.png" });
  const camera = await canvas.getAttribute("data-camera-state");
  await page.getByRole("button", { name: "Map surface" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Terrain", exact: true }).click();
  await waitForTiles();
  await expect(canvas).toHaveAttribute("data-camera-state", camera!);
  const withoutSkirts = await canvas.screenshot({ path: "/tmp/terrain-skirts-off.png" });
  const mismatch = await page.evaluate(async images => {
    const pixels = await Promise.all(images.map(async encoded => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    }));
    const [a, b] = pixels;
    let mismatches = 0, samples = 0;
    // Exclude the floating controls and provider attribution, which changes on toggle.
    for (let y = 90; y < a.height - 100; y++) for (let x = 90; x < a.width - 90; x++) {
      const i = (y * a.width + x) * 4;
      samples++;
      if (Math.max(...[0, 1, 2].map(channel => Math.abs(a.data[i + channel] - b.data[i + channel]))) > 60) mismatches++;
    }
    return mismatches / samples;
  }, [withSkirts.toString("base64"), withoutSkirts.toString("base64")]);
  expect(mismatch, "buried terrain skirts must not draw over neighboring ground").toBeLessThan(0.002);
});

test("repeated map navigation and surface changes release GPU resources", async ({ page }) => {
  test.setTimeout(180_000);
  // Count actual live WebGL allocations, including resources no longer reachable
  // from Babylon's scene lists. A missed dispose must not hide behind cache counters.
  await page.addInitScript(() => {
    const textures = new Set<WebGLTexture>();
    const buffers = new Set<WebGLBuffer>();
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      const createTexture = prototype.createTexture;
      const deleteTexture = prototype.deleteTexture;
      const createBuffer = prototype.createBuffer;
      const deleteBuffer = prototype.deleteBuffer;
      prototype.createTexture = function () {
        const resource = createTexture.call(this);
        if (resource) textures.add(resource);
        return resource;
      };
      prototype.deleteTexture = function (resource) {
        if (resource) textures.delete(resource);
        deleteTexture.call(this, resource);
      };
      prototype.createBuffer = function () {
        const resource = createBuffer.call(this);
        if (resource) buffers.add(resource);
        return resource;
      };
      prototype.deleteBuffer = function (resource) {
        if (resource) buffers.delete(resource);
        deleteBuffer.call(this, resource);
      };
    }
    Reflect.set(window, "rendererResources", () => ({ textures: textures.size, buffers: buffers.size }));
  });
  await installNativeEngine(page);
  const png = await imageryTile(page, "#607050");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: png }));
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const resources = () => page.evaluate(() => Reflect.get(window, "rendererResources")() as { textures: number; buffers: number });
  const ready = async () => {
    // Keyboard changes are consumed by the next render before tile selection.
    await canvas.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect.poll(() => canvas.evaluate(element =>
      ["data-terrain-state", "data-imagery-state", "data-reference-state"].map(attribute => JSON.parse(element.getAttribute(attribute) ?? "{}").phase),
    )).toEqual(["ready", "ready", "ready"]);
  };
  const surface = async (name: string) => {
    await page.getByRole("button", { name: "Map surface" }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await ready();
  await surface("No basemap");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("disabled");
  // Let the newly visible reference grid allocate its first-draw uniform buffers.
  await canvas.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const baseline = await resources();
  await canvas.evaluate(element => { element.dataset.stabilityIdentity = "original"; });
  for (let cycle = 0; cycle < 3; cycle++) {
    await surface(cycle % 2 ? "Map" : "Satellite imagery");
    await ready();
    for (let stop = 0; stop < 8; stop++) {
      await canvas.focus();
      for (let step = 0; step < 6; step++) await page.keyboard.press(cycle % 2 ? "ArrowLeft" : "ArrowRight");
      await page.keyboard.press(stop % 2 ? "-" : "+");
      await page.keyboard.press(stop % 2 ? "Shift+ArrowUp" : "Shift+ArrowDown");
      await ready();
      for (const attribute of ["data-imagery-state", "data-terrain-state", "data-reference-state"]) {
        const status = JSON.parse(await canvas.getAttribute(attribute) ?? "{}");
        expect(status.failed).toBe(0);
        expect(status.loaded).toBeLessThanOrEqual(128);
        expect(status.pending).toBe(0);
      }
      const live = await resources();
      expect(live.textures).toBeLessThanOrEqual(baseline.textures + 2 * 128);
      // Positions, normals, UVs, indices, and a possible per-mesh uniform buffer.
      expect(live.buffers).toBeLessThanOrEqual(baseline.buffers + 2 * 128 * 5);
    }
    await surface("No basemap");
    await expect.poll(resources).toEqual(baseline);
  }
  await surface("Satellite imagery");
  await ready();
  await expect(canvas).toHaveAttribute("data-stability-identity", "original");
  expect(errors).toEqual([]);
});

test("ignition placement, drag, pause and undo stay in sync with the scene", async ({ page }) => {
  await installNativeEngine(page);
  await openScenarios(page);
  await page.getByRole("button", { name: "New setup", exact: true }).click();
  await page.getByRole("tab", { name: /ignitions/i }).click();
  const canvas = page.getByTestId("twin-scene");
  await expect(canvas).toHaveAttribute("data-camera-state", /radius/);
  const bounds = (await canvas.boundingBox())!;
  const x = bounds.x + bounds.width * 0.40, y = bounds.y + bounds.height * 0.5;
  await page.mouse.click(x, y);
  const pin = page.getByRole("button", { name: "Ignition source 1", exact: true });
  await expect(pin).toBeVisible();
  const coordinate = page.getByText(/^-?\d+\.\d{5}, -?\d+\.\d{5}$/);
  const before = await coordinate.innerText();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 32, y + 16, { steps: 6 });
  await page.mouse.up();
  await expect(coordinate).not.toHaveText(before);
  await page.getByRole("button", { name: "Pause map placement" }).click();
  await page.mouse.click(x, y);
  await expect(page.getByRole("button", { name: /^Ignition source / })).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(coordinate).toHaveText(before);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(pin).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(pin).toBeVisible();
  await page.getByRole("button", { name: "Collapse run setup" }).click();
  await expect(page.getByRole("button", { name: "Undo ignition" })).toBeInViewport();
  await page.getByRole("button", { name: "Place on map" }).click();
  await expect(page.getByRole("button", { name: "Pause map placement" })).toHaveAttribute("aria-pressed", "true");
  await expect(pin).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Collapse run setup" })).toBeVisible();
});

test("playback redraws the tick footprint and leaves the camera and ignition fixed", async ({ page }) => {
  await installNativeEngine(page);
  const path = `/simulation-runs/${fixtures.run_completed.run_id}`;
  const alternate = { ...fixtures.run_completed, run_id: "alternate" };
  await page.route(/\/api\/v1\/simulation-runs(\?.*)?$/, route => route.fulfill({
    json: { items: [fixtures.run_completed, alternate], next_cursor: null },
  }));
  await page.route("**/api/v1/simulation-runs/alternate", route => route.fulfill({ json: alternate }));
  await page.route("**/api/v1/regions/*/assets.geojson", route => route.fulfill({ json: {
    type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [-105.243, 39.75] } }],
  } }));
  await page.route(`**/api/v1${path}`, route => route.fulfill({ json: fixtures.run_completed }));
  await page.route("**/api/v1/simulation-runs/*/ticks/*/result.geojson", route => {
    const tick = Number(route.request().url().split("/").at(-2));
    const size = tick * 0.005;
    const ring = [[-1,-1], [1,-1], [1,1], [-1,1], [-1,-1]].map(([x,y]) => [-105.25 + x * size, 39.75 + y * size]);
    return route.fulfill({ json: { type: "FeatureCollection", features: [
      { type: "Feature", properties: { tick, active_cell_count: tick }, geometry: { type: "Polygon", coordinates: [ring] } },
    ] } });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/runs/${fixtures.run_completed.run_id}`);
  const area = page.getByLabel("Simulation footprint");
  const pixels = () => area.evaluate(element => {
    const c = element as HTMLCanvasElement;
    return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 3 && v > 0).length;
  });
  await expect(page.getByLabel("Ignition source 1", { exact: true })).toBeVisible();
  await expect.poll(pixels).toBeGreaterThan(1000);
  const finalArea = await pixels();
  await expect(page.getByText("1 asset intersects the selected footprint")).toBeVisible();
  await page.getByRole("combobox", { name: "Compare a run in this region" }).click();
  await page.getByRole("option", { name: /lternate/ }).click();
  await expect(page.getByLabel("Comparison footprint")).toBeVisible();
  const camera = await page.getByTestId("twin-scene").getAttribute("data-camera-state");
  const timeline = page.getByRole("slider", { name: "Simulation playback tick" });
  await expect(timeline).toBeInViewport();
  await timeline.press("Home");
  await expect(page.getByText("0 assets intersect the selected footprint")).toBeVisible();
  await expect(page.getByText(/Solid · tick 1 at 1.00 h/)).toBeVisible();
  await expect.poll(pixels).toBeLessThan(finalArea / 2);
  await expect.poll(pixels).toBeGreaterThan(100);
  await expect(page.getByTestId("twin-scene")).toHaveAttribute("data-camera-state", camera!);
  await page.getByRole("button", { name: /^Live:/ }).click();
  await expect(area).toHaveCount(0);
  await expect(page.getByLabel("Ignition source 1", { exact: true })).toHaveCount(0);
});

test("workspace utilities return to the current view and Help restores focus", async ({ page }) => {
  await installNativeEngine(page);
  await page.goto(`/regions/${fixtures.region.region_id}/runs`);
  await expect(page.getByText("No runs yet")).toBeVisible();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Data administration" })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Appearance", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close settings and return to workspace" }).click();
  await expect(page.getByRole("button", { name: /^Runs:/ })).toBeFocused();
  await expect(page.getByText("No runs yet")).toBeVisible();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  const help = page.getByRole("button", { name: "Help and keyboard shortcuts" });
  await help.focus();
  await page.keyboard.press("Enter");
  const guide = page.getByRole("dialog", { name: "Help and keyboard shortcuts" });
  await expect(guide).toBeVisible();
  await expect(guide).toHaveClass(/dark/);
  await expect(guide.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(help).toBeFocused();
});

test("asset search supports keyboard inspection, scoped retry and map focus", async ({ page }) => {
  await installNativeEngine(page);
  const pole = networkFixture[0];
  await page.route("**/api/v1/regions/*/assets", route => route.fulfill({ json: networkFixture }));
  let details = 0;
  await page.route(`**/assets/${pole.asset_id}`, route => route.fulfill(++details === 1
    ? { status: 503, json: { detail: "Unavailable" } } : { json: pole }));
  await openScenarios(page);
  await page.keyboard.press("/");
  const search = page.getByRole("dialog", { name: "Search Digital Twin" });
  await search.getByRole("combobox").fill("pole");
  await expect(search.getByText(pole.asset_id)).toBeVisible();
  await page.keyboard.press("Enter");
  const query = page.getByRole("searchbox", { name: "Search assets" });
  await expect(query).toHaveValue("pole");
  const row = page.getByRole("button", { name: pole.asset_id });
  await row.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("complementary", { name: /Properties for survey-pole-west/ });
  await expect(panel.getByRole("alert")).toContainText("last known values");
  await panel.getByRole("button", { name: "Retry" }).click();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await panel.getByRole("button", { name: "Close properties" }).click();
  await expect(row).toBeFocused();
  await expect(query).toHaveValue("pole");
  await page.getByRole("button", { name: "Search regions, assets, and runs" }).click();
  await search.getByRole("combobox").fill(pole.asset_id);
  await expect(search.getByText(pole.asset_id, { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(query).toHaveValue(pole.asset_id);
  await panel.getByRole("button", { name: "Show on map" }).click();
  await expect(page.getByRole("button", { name: "Close scene properties" })).toBeVisible();
  await expect(page.getByRole("heading", { name: pole.asset_id })).toBeFocused();
});

test("setup distinguishes region readiness, missing inputs and duplicate points", async ({ page }) => {
  await installNativeEngine(page);
  await openScenarios(page);
  const create = page.getByRole("button", { name: "New setup", exact: true });
  await create.click();
  await expect(page.getByText("Region ready", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close run setup" }).click();
  await expect(create).toBeVisible();
  await create.click();
  await page.getByRole("tab", { name: "Review" }).click();
  await expect(page.getByRole("button", { name: "Save scenario without running" })).toBeInViewport();
  const runButton = page.getByRole("button", { name: "Run simulation", exact: true });
  await expect(runButton).toBeDisabled();
  const footerFits = () => runButton.evaluate(({ parentElement: footer }) =>
    footer !== null && footer.scrollWidth <= footer.clientWidth
  );
  await expect.poll(footerFits).toBe(true);
  await page.getByRole("button", { name: "Name your scenario" }).click();
  await expect(page.getByLabel("Scenario name", { exact: true })).toBeFocused();
  await page.getByRole("tab", { name: "Ignitions" }).click();
  const lat = page.getByLabel("Ignition latitude");
  for (let i = 0; i < 2; i++) {
    await lat.fill("39.75");
    await page.getByLabel("Ignition longitude").fill("-105.25");
    await page.getByRole("button", { name: "Add coordinates" }).click();
    if (!i) {
      await expect(lat).toHaveValue("");
      await expect(lat).toBeFocused();
    }
  }
  const duplicate = page.getByText("Ignition 1 already uses this location.");
  await expect(duplicate).toBeInViewport();
  await expect(page.getByRole("button", { name: /^Ignition source / })).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Place on map" }).click();
  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeFocused();
  await page.getByRole("button", { name: "Ignition source 1", exact: true }).press("Enter");
  await expect(duplicate).toHaveCount(0);
  await expect(page.getByText("39.75000, -105.25000", { exact: true })).toBeVisible();
  await done.click();
  await expect(page.getByRole("button", { name: "Place on map" })).toBeFocused();
  await page.getByRole("tab", { name: "Review" }).click();
  await expect(runButton).toBeInViewport();
  await expect.poll(footerFits).toBe(true);
});

test("monitoring opens live weather details", async ({ page }) => {
  await installNativeEngine(page);
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await page.getByRole("button", { name: /^Monitoring status:/ }).click();
  await page.getByRole("menuitem", { name: "Weather details" }).click();
  await expect(page.getByRole("button", { name: "Close weather settings" })).toBeVisible();
});

test("live weather uses one catalog lookup without waiting for older history", async ({ page }) => {
  await installNativeEngine(page);
  const observation = {
    ...fixtures.weather_page.items[0],
    version: new Date(Date.now() - 60_000).toISOString(),
    fresh_until: new Date(Date.now() + 600_000).toISOString(),
  };
  const requests: string[] = [];
  await page.route("**/weather-datasets?*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    if (url.searchParams.has("cursor")) return route.fulfill({ status: 503 });
    await route.fulfill({ json: { items: [observation], next_cursor: "older" } });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await expect(page.getByRole("button", { name: /^Monitoring status: Current\. Weather data loaded/ })).toBeVisible();
  await page.getByRole("button", { name: /^Monitoring status:/ }).click();
  await page.getByRole("menuitem", { name: "Weather details" }).click();
  const layers = page.waitForRequest("**/weather-datasets/" + observation.dataset_id + "/map-layers");
  await page.getByText("Set live", { exact: true }).click();
  await layers;
  expect(requests).toHaveLength(1);
});
