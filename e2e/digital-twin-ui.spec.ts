import { expect, test, type Page } from "./test";
import fixtures from "../tests/fixtures/digital-twin-engine.api-fixtures.json";
import { pointToTileFraction } from "@mapbox/tilebelt";

/** These response examples are exported from the Engine's current Pydantic models. */
async function installNativeEngine(page: Page, options: { denyAccess?: boolean; failFirstRun?: boolean } = {}) {
  // Native workflow tests never depend on external imagery credentials/services.
  const dem = await imageryTile(page, "rgb(128, 0, 0)");
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => route.fulfill({ status: 200, contentType: "image/png", body: dem }));
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 401, body: "Test provider unavailable" }));
  const scenarios: typeof fixtures.scenario[] = [];
  const runRequests: { body: unknown; key: string | undefined }[] = [];
  const cancelledRun = { ...fixtures.run_cancelled, run_id: fixtures.run_started.run_id };
  let cancelled = false;
  let submitted = false;
  await page.route("**/api/digital-twin/access", route => route.fulfill(options.denyAccess ? { status: 403, json: {} } : { json: {
    subject_id: "test-operator", display_name: "Test operator", organization: { id: "test", name: "Test operations" },
    roles: ["administrator"], capabilities: ["digital-twin", "administration"],
    regions: [{ id: fixtures.region.region_id, name: fixtures.region.name }],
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
    else if (path.endsWith("/map-layers") || path.endsWith("/station-observations") || path.endsWith("/point-cloud-datasets")) json = { items: [] };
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

async function setImageryToken(page: Page, token: string) {
  await page.evaluate(value => {
    const runtime = { ...Reflect.get(window, "__GEOLIBRE_RUNTIME_ENV__"), VITE_MAPBOX_ACCESS_TOKEN: value, MAPBOX_ACCESS_TOKEN: value };
    Reflect.set(window, "__GEOLIBRE_RUNTIME_ENV__", runtime);
    window.dispatchEvent(new CustomEvent("geolibre:runtime-env-change", { detail: runtime }));
  }, token);
}

async function imageryTile(page: Page, solidColor?: string): Promise<Buffer> {
  const encoded = await page.evaluate(uniform => {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 256;
    const context = tile.getContext("2d")!;
    for (const [x, y, color] of [[0, 0, "#ff0000"], [128, 0, "#00ff00"], [0, 128, "#0000ff"], [128, 128, "#ffff00"]] as const) {
      context.fillStyle = uniform ?? color;
      context.fillRect(x, y, 128, 128);
    }
    return tile.toDataURL("image/png").split(",")[1];
  }, solidColor);
  return Buffer.from(encoded, "base64");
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
    // Sample the actual framebuffer each animation frame, including moving
    // frames. Screenshots taken after the camera settles miss depth flicker.
    for (let frame = 0; frame < 150; frame++) {
      if (frame < 120) surface.dispatchEvent(new WheelEvent("wheel", { deltaY: 4, bubbles: true, cancelable: true }));
      await new Promise<void>(resolve => requestAnimationFrame(() => {
        gl.readPixels(Math.floor(surface.width / 2), Math.floor(surface.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (pixel[0] < 220 || pixel[1] > 30 || pixel[2] > 30) missing++;
        resolve();
      }));
    }
    return { before, after: radius(), missing };
  });
  expect(result.missing, "ground flashed through loaded imagery during wheel zoom").toBe(0);
  expect(result.after / result.before, "trackpad zoom should cover several detail levels in one gesture").toBeGreaterThan(3);
  expect(result.after / result.before).toBeLessThan(8);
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

test("Surface toolbar switches satellite and map without moving or replacing the camera", async ({ page }) => {
  await installNativeEngine(page);
  const satellite = await imageryTile(page, "#ff0000");
  const streets = await imageryTile(page, "#0000ff");
  let mapRequests = 0;
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ contentType: "image/png", body: satellite }));
  await page.route("https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/**", route => {
    mapRequests++;
    return route.fulfill({ contentType: "image/png", body: streets });
  });
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const toolbar = page.getByRole("navigation", { name: "Map controls", exact: true });
  const surface = toolbar.getByRole("button", { name: "Map surface", exact: true });
  await expect(surface).toBeVisible();
  await expect(page.getByRole("button", { name: "Imagery settings", exact: true })).toHaveCount(0);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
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
  const pixel = await canvas.evaluate(async element => {
    const canvas = element as HTMLCanvasElement;
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) throw new Error("WebGL unavailable");
    const sample = new Uint8Array(4);
    await new Promise<void>(resolve => requestAnimationFrame(() => {
      gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
      resolve();
    }));
    return [...sample];
  });
  expect(pixel[2]).toBeGreaterThan(220);
  expect(pixel[0]).toBeLessThan(30);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.getByRole("button", { name: "Switch to dark mode", exact: true }).click();
  await surface.click();
  await expect(page.getByRole("menu")).toHaveClass(/dark/);
  await page.getByRole("menuitemradio", { name: "Satellite imagery", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  await expect(page.getByRole("link", { name: "© Maxar", exact: true })).toBeVisible();
  await expect(canvas).toHaveAttribute("data-basemap-identity", "original");
});

test("Babylon viewport restores map gestures without loading domain assets", async ({ page }) => {
  await installNativeEngine(page);
  const forbiddenRequests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/\/api\/v1\/.*\/(?:assets(?:\.geojson)?|point-cloud-datasets|map-layers)(?:[/?]|$)|tileset\.json|\.pnts(?:\?|$)|tiles\.mapterhorn\.com/.test(url)) forbiddenRequests.push(url);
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
  await canvas.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state()).bearing).not.toBe(initial.bearing);
  await page.getByRole("button", { name: "Reset north", exact: true }).click();
  await expect.poll(async () => Math.abs((await state()).bearing + Math.PI / 2)).toBeLessThan(0.001);
  await page.getByRole("button", { name: "Plan view", exact: true }).click();
  await expect.poll(async () => (await state()).mode).toBe("plan");
  const beforePan = JSON.stringify((await state()).target);
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => JSON.stringify((await state()).target)).not.toBe(beforePan);
  await page.getByRole("button", { name: "3D view", exact: true }).click();
  await expect.poll(async () => (await state()).mode).toBe("3d");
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


test("native physics objects collide, can be picked up, and fall when released", async ({ page }) => {
  await installNativeEngine(page);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const png = await imageryTile(page, "#506050");
  await page.route("https://api.mapbox.com/v4/mapbox.satellite/**", route => route.fulfill({ status: 200, contentType: "image/png", body: png }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  const canvas = page.getByTestId("twin-scene");
  await setImageryToken(page, "imagery-test");
  await page.getByRole("button", { name: "Drop objects", exact: true }).click();
  const state = async () => JSON.parse(await canvas.getAttribute("data-physics-state") ?? "{}");
  await expect.poll(async () => (await state()).phase).toBe("running");
  await expect.poll(async () => (await state()).objectCollision).toBe(true);
  await expect.poll(async () => (await state()).groundContacts?.sort(), { timeout: 30_000 }).toEqual(["box", "sphere"]);
  await expect.poll(async () => (await state()).box.y).toBeLessThan(3.2);
  const rectangle = (await canvas.boundingBox())!;
  const originalCamera = JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}");
  for (const name of ["box", "sphere"] as const) {
    const before = (await state())[name];
    const x = rectangle.x + before.screen.x;
    const y = rectangle.y + before.screen.y;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect.poll(async () => (await state()).dragging).toBe(name);
    await page.mouse.move(x + (name === "box" ? -80 : 60), y - 90, { steps: 12 });
    await expect.poll(async () => (await state())[name].y).toBeGreaterThan(before.y + 4);
    const heldHeight = (await state())[name].y;
    // A second render confirms gravity does not pull a held body away from the cursor.
    await canvas.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect((await state())[name].y).toBeCloseTo(heldHeight, 1);
    expect(JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}")).toEqual(originalCamera);
    await page.mouse.up();
    await expect.poll(async () => (await state()).dragging).toBeNull();
    await expect.poll(async () => (await state())[name].y).toBeLessThan(heldHeight - 3);
    expect((await state())[name].y).toBeGreaterThan(0);
  }
  await canvas.evaluate(element => element.setAttribute("data-physics-test-identity", "original"));
  await page.getByRole("button", { name: "Drop objects", exact: true }).click();
  await expect.poll(async () => (await state()).box?.y ?? 0).toBeGreaterThan(4);
  await page.getByRole("button", { name: "Clear objects", exact: true }).click();
  await expect.poll(async () => (await state()).phase).toBe("idle");
  await expect(canvas).toHaveAttribute("data-physics-test-identity", "original");
  expect(errors).toEqual([]);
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
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 200, contentType: "image/png", body: imagery }));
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
  // Physics must be anchored to the elevated surface after rebasing, too.
  await page.getByRole("button", { name: "Drop objects", exact: true }).click();
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-physics-state") ?? "{}").groundContacts?.sort(), { timeout: 30_000 }).toEqual(["box", "sphere"]);
  await expect.poll(async () => (await camera()).target.elevation).toBe(1730);
});

test("terrain failures remain bounded and retry without replacing satellite imagery", async ({ page }) => {
  await installNativeEngine(page);
  const dem = await imageryTile(page, "rgb(132, 0, 0)");
  const imagery = await imageryTile(page, "#607050");
  let fail = true;
  let requests = 0;
  await page.route("https://s3.amazonaws.com/elevation-tiles-prod/**", route => {
    requests++;
    return route.fulfill(fail ? { status: 503 } : { status: 200, contentType: "image/png", body: dem });
  });
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 200, contentType: "image/png", body: imagery }));
  await page.goto(`/regions/${fixtures.region.region_id}/live`);
  await setImageryToken(page, "imagery-test");
  const canvas = page.getByTestId("twin-scene");
  const terrain = async () => JSON.parse(await canvas.getAttribute("data-terrain-state") ?? "{}");
  await expect.poll(async () => (await terrain()).phase).toBe("error");
  expect(requests).toBeLessThanOrEqual(8);
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-imagery-state") ?? "{}").phase).toBe("ready");
  fail = false;
  await page.getByRole("button", { name: "Map surface" }).click();
  await page.getByRole("menuitem", { name: "Retry terrain" }).click();
  await expect.poll(async () => (await terrain()).phase).toBe("ready");
  await expect.poll(async () => JSON.parse(await canvas.getAttribute("data-camera-state") ?? "{}").target.elevation).toBe(1024);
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
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(encoded, "base64") }));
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
  await page.route("https://api.mapbox.com/**", route => route.fulfill({ contentType: "image/png", body: png }));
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
      ["data-terrain-state", "data-imagery-state"].map(attribute => JSON.parse(element.getAttribute(attribute) ?? "{}").phase),
    )).toEqual(["ready", "ready"]);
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
      for (const attribute of ["data-imagery-state", "data-terrain-state"]) {
        const status = JSON.parse(await canvas.getAttribute(attribute) ?? "{}");
        expect(status.failed).toBe(0);
        expect(status.loaded).toBeLessThanOrEqual(128);
        expect(status.pending).toBe(0);
      }
      const live = await resources();
      expect(live.textures).toBeLessThanOrEqual(baseline.textures + 128);
      // Positions, normals, UVs, indices, and a possible per-mesh uniform buffer.
      expect(live.buffers).toBeLessThanOrEqual(baseline.buffers + 128 * 5);
    }
    await surface("No basemap");
    await expect.poll(resources).toEqual(baseline);
  }
  await surface("Satellite imagery");
  await ready();
  await expect(canvas).toHaveAttribute("data-stability-identity", "original");
  expect(errors).toEqual([]);
});
