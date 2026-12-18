import type { Page } from "./test";

export async function setImageryToken(page: Page, token: string) {
  // Apply the test token after the workspace initializes its runtime settings.
  await page.getByTestId("twin-scene").waitFor({ state: "visible" });
  await page.evaluate(value => {
    const runtime = { ...Reflect.get(window, "__GEOLIBRE_RUNTIME_ENV__"), VITE_MAPBOX_ACCESS_TOKEN: value, MAPBOX_ACCESS_TOKEN: value };
    Reflect.set(window, "__GEOLIBRE_RUNTIME_ENV__", runtime);
    window.dispatchEvent(new CustomEvent("geolibre:runtime-env-change", { detail: runtime }));
  }, token);
}

export async function imageryTile(page: Page, solidColor?: string): Promise<Buffer> {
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
