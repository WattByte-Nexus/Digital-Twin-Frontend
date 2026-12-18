/**
 * Estimate projected spacing and depth below the nearest overhead surface.
 * Run once in the worker, before transferring the original RGB and positions.
 * The bounded grid costs at most 128 KiB even for a sparse regional preview.
 */
export function preparePointFootprints(positions: Float32Array, colors: Float32Array) {
  if (!positions.length) return;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    west = Math.min(west, positions[i]);
    east = Math.max(east, positions[i]);
    south = Math.min(south, positions[i + 2]);
    north = Math.max(north, positions[i + 2]);
  }
  const cellSize = Math.max(1.5, (east - west) / 128, (north - south) / 128);
  const columns = Math.max(1, Math.ceil((east - west) / cellSize));
  const rows = Math.max(1, Math.ceil((north - south) / cellSize));
  const counts = new Uint32Array(columns * rows);
  const tops = new Float32Array(columns * rows).fill(-Infinity);
  function cell(i: number) {
    const x = Math.min(columns - 1, Math.floor((positions[i] - west) / cellSize));
    const z = Math.min(rows - 1, Math.floor((positions[i + 2] - south) / cellSize));
    return z * columns + x;
  }
  let occupied = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const index = cell(i);
    if (counts[index]++ === 0) occupied++;
    tops[index] = Math.max(tops[index], positions[i + 1]);
  }

  // Blend a little of the tile density into edge cells to keep isolated
  // returns from growing into large discs beside a densely sampled crown.
  const mean = positions.length / (3 * occupied);
  for (let i = 0, a = 3; i < positions.length; i += 3, a += 4) {
    const index = cell(i);
    const density = 0.8 * counts[index] + 0.2 * mean;
    const spacing = Math.min(1.5, cellSize / Math.sqrt(density));
    const depth = Math.min(1, (tops[index] - positions[i + 1]) / 4);
    // PNTS has only RGB. Store millimetres and half the normalized depth in
    // the integer and fractional parts of the unused float alpha channel.
    colors[a] = Math.round(spacing * 1000) + depth * 0.5;
  }
}
