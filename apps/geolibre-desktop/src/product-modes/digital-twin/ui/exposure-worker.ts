import type { FeatureCollection } from "geojson";
import { exposedAssets } from "./run-exposure";

let inventory: FeatureCollection;
self.onmessage = ({ data }: MessageEvent<{ inventory: FeatureCollection } | { id: number; result: FeatureCollection }>) => {
  if ("inventory" in data) {
    inventory = data.inventory;
    return;
  }
  try {
    self.postMessage({ id: data.id, count: exposedAssets(data.result, inventory).length });
  } catch {
    self.postMessage({ id: data.id, count: null });
  }
};
