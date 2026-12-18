import { TwinLocalFrame } from "../camera";
import { decodePointTile } from "./decode";
import { projectPoints } from "./geometry";
import { preparePointFootprints } from "./point-footprint";
import type { TwinCoordinate } from "../types";

// Keep only RTC-relative ECEF offsets here. RGB and projected positions transfer
// to the renderer, whose CPU/GPU buffers are included in the residency budget.
const sources = new Map<number, { offsets: Float32Array; rtc: number[]; points: number; bytes: number }>();
const removed = new Set<number>();
const loading = new Set<number>();
self.onmessage = async (event: MessageEvent<{ command: "load" | "project" | "remove"; request: number; id: number; origin: TwinCoordinate; buffer: ArrayBuffer; points: number }>) => {
  const { command, request, id, origin, buffer, points } = event.data;
  if (command === "remove") { sources.delete(id); if (loading.has(id)) removed.add(id); return; }
  try {
    let colors: Float32Array | undefined;
    if (command === "load") {
      removed.delete(id); loading.add(id);
      const data = await decodePointTile(buffer,points);
      if (removed.has(id)) throw new Error("Point processing cancelled.");
      sources.set(id,{ offsets: data.offsets, rtc: data.rtc, points: data.points, bytes: data.bytes });
      colors = data.colors;
    }
    const source = sources.get(id);
    if (!source) throw new Error("Point source was released.");
    const projected = projectPoints(source.offsets,source.rtc,new TwinLocalFrame(origin));
    if (colors) preparePointFootprints(projected.positions, colors);
    const result = { positions: projected.positions, colors, origin: projected.origin.asArray(), points: source.points, bytes: source.bytes };
    const transfer: Transferable[] = [result.positions.buffer];
    if (colors) transfer.push(colors.buffer);
    self.postMessage({ request,result },{ transfer });
  } catch { sources.delete(id); self.postMessage({ request, error: "Point processing failed." }); }
  finally { loading.delete(id); removed.delete(id); }
};
