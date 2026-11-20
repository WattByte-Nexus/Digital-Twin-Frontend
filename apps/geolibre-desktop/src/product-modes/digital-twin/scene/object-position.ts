export type TwinSceneObjectId = "survey" | `asset:${string}`;

export interface TwinSceneOffset {
  east: number;
  north: number;
  up: number;
}

export const IMPORTED_POSITION: TwinSceneOffset = { east: 0, north: 0, up: 0 };
export const EMPTY_SCENE_OFFSETS: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset> = new Map();

export const assetSceneId = (assetId: string): TwinSceneObjectId => `asset:${assetId}`;

export function setSceneOffset(
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>,
  id: TwinSceneObjectId,
  value: TwinSceneOffset,
) {
  if (!Object.values(value).every(Number.isFinite)) return offsets;
  const current = offsets.get(id) ?? IMPORTED_POSITION;
  if (current.east === value.east && current.north === value.north && current.up === value.up) {
    return offsets;
  }
  const next = new Map(offsets);
  if (value.east || value.north || value.up) next.set(id, value);
  else next.delete(id);
  return next;
}
