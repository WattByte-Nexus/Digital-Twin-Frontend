import type { PointTile } from "./geometry";

/** Select a bounded frontier, reserving another half of residency for covering parents. */
export function selectPointTiles(root: PointTile, visible: (tile: PointTile) => boolean, score: (tile: PointTile) => number, maxPoints = 1_000_000, maxTiles = 64, residentPoints = 2_000_000, residentTiles = 128) {
  if (!visible(root)) return [];
  const frontier = [root];
  for (;;) {
    const candidates = frontier.filter(tile => tile.children.length && score(tile) > 2).sort((a,b) => score(b)-score(a));
    let refined = false;
    for (const tile of candidates) {
      const children = tile.children.filter(visible);
      if (!children.length) continue;
      const points = frontier.reduce((sum, node) => sum + node.points, 0) - tile.points + children.reduce((sum, node) => sum + node.points, 0);
      if (points > maxPoints || frontier.length - 1 + children.length > maxTiles) continue;
      const hypothetical = frontier.filter(node => node !== tile).concat(children);
      const ancestors = new Set<PointTile>();
      for (const leaf of hypothetical) for (let node: PointTile | undefined = leaf; node; node = node.parent) if (node.url) ancestors.add(node);
      if (ancestors.size > residentTiles || [...ancestors].reduce((sum,node) => sum + node.points,0) > residentPoints) continue;
      frontier.splice(frontier.indexOf(tile), 1, ...children);
      refined = true;
      break;
    }
    if (!refined) return frontier;
  }
}

/** Replace a parent only when every required visible branch has ready coverage. */
export function coveringTiles(root: PointTile, frontier: ReadonlySet<PointTile>, ready: (tile: PointTile) => boolean): PointTile[] {
  const relevant = new Set<PointTile>();
  for (const leaf of frontier) for (let node: PointTile | undefined = leaf; node; node = node.parent) relevant.add(node);
  function walk(tile: PointTile): { relevant: boolean; covered: boolean; tiles: PointTile[] } {
    if (!relevant.has(tile)) return { relevant: false, covered: true, tiles: [] };
    if (frontier.has(tile)) return { relevant: true, covered: !tile.url || ready(tile), tiles: tile.url && ready(tile) ? [tile] : [] };
    const children = tile.children.map(walk).filter(child => child.relevant);
    if (!children.length) return { relevant: false, covered: true, tiles: [] };
    if (children.every(child => child.covered)) return { relevant: true, covered: true, tiles: children.flatMap(child => child.tiles) };
    if (tile.url && ready(tile)) return { relevant: true, covered: true, tiles: [tile] };
    return { relevant: true, covered: false, tiles: children.flatMap(child => child.tiles) };
  }
  return walk(root).tiles;
}
