import { Tiles3DLoader } from "@loaders.gl/3d-tiles";

export interface DecodedPoints { offsets: Float32Array; colors: Float32Array; rtc: number[]; points: number; bytes: number }
/** Decode the Engine's PNTS profile through loaders.gl; reject unsupported attributes. */
export async function decodePointTile(buffer: ArrayBuffer, expectedPoints: number): Promise<DecodedPoints> {
  if (buffer.byteLength > 32 * 1024 ** 2) throw new Error("Point tile exceeds the transfer budget.");
  const parsed = await Tiles3DLoader.parse(buffer, { "3d-tiles": { isTileset: false, loadGLTF: false } });
  if (!("attributes" in parsed)) throw new Error("Expected PNTS content.");
  const positions = parsed.attributes?.positions;
  const color = parsed.attributes?.colors;
  const rtc = parsed.rtcCenter;
  if (parsed.type !== "pnts" || parsed.isQuantized || !positions || !rtc || rtc.length !== 3 || !rtc.every(Number.isFinite)
    || !color || !("value" in color) || color.size !== 3 || positions.length !== expectedPoints * 3 || color.value.length !== expectedPoints * 3) throw new Error("Unsupported PNTS position/RGB profile.");
  const offsets = new Float32Array(positions);
  const colors = new Float32Array(expectedPoints * 4);
  for (let i=0; i<expectedPoints; i++) {
    if (!Number.isFinite(offsets[i*3]) || !Number.isFinite(offsets[i*3+1]) || !Number.isFinite(offsets[i*3+2])) throw new Error("Nonfinite point position.");
    colors[i*4] = color.value[i*3]/255;
    colors[i*4+1] = color.value[i*3+1]/255;
    colors[i*4+2] = color.value[i*3+2]/255;
    colors[i*4+3] = 1;
  }
  // Retained ECEF offsets + CPU/GPU position and color buffers. Driver/object
  // overhead and at most six bounded transfer/parse temporaries are additional.
  return { offsets, colors, rtc: Array.from(rtc), points: expectedPoints, bytes: expectedPoints * 68 };
}
