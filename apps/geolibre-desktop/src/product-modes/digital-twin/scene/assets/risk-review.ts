import Flatbush from "flatbush";
import { TwinLocalFrame } from "../camera";
import { assetSceneId, type TwinSceneObjectId, type TwinSceneOffset } from "../object-position";
import { boxGapSquared, closestPair, crownGeometry, infrastructureBounds, infrastructureGeometry } from "./asset-relationships";
import { hasMeasuredCrown, type TwinNetworkAsset, type TwinSegmentedTreeAsset } from "./network-geometry";

export interface RiskReview {
  spanCount: number;
  crownCount: number;
  spans: {
    span: Extract<TwinNetworkAsset, { kind: "power_line" }>;
    tree: TwinSegmentedTreeAsset;
    distanceM: number;
  }[];
  spanIds: Set<TwinSceneObjectId>;
  treeIds: Set<TwinSceneObjectId>;
}

/** Screen displayed spans against surveyed crown boxes. The radius is a
 * user-selected review filter, never an engineering clearance requirement. */
export function reviewCrownGaps(
  assets: readonly TwinNetworkAsset[],
  offsets: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>,
  radiusM: number,
): RiskReview {
  const trees = assets.filter(hasMeasuredCrown);
  const spans = assets.filter(asset => asset.kind === "power_line");
  const review: RiskReview = {
    spanCount: spans.length, crownCount: trees.length, spans: [], spanIds: new Set(), treeIds: new Set(),
  };
  if (!trees.length || !spans.length) return review;

  const origin = trees[0].location;
  const frame = new TwinLocalFrame({ longitude: origin.lon, latitude: origin.lat });
  const index = new Flatbush(trees.length);
  const boxes = trees.map(tree => {
    const box = crownGeometry(frame, tree, offsets);
    index.add(box.low.x, box.low.z, box.high.x, box.high.z);
    return box;
  });
  index.finish();
  const limit = radiusM ** 2;
  for (const span of spans) {
    const geometry = infrastructureGeometry(frame, span, offsets);
    const bounds = infrastructureBounds(geometry);
    if (!bounds) continue;
    const { low, high } = bounds;
    let nearest: RiskReview["spans"][number] | undefined;
    for (const i of index.search(low.x - radiusM, low.z - radiusM, high.x + radiusM, high.z + radiusM)) {
      if (boxGapSquared(boxes[i], bounds) > limit) continue;
      const pair = closestPair(boxes[i], geometry);
      if (!pair || pair.distanceSquared > limit) continue;
      const tree = trees[i];
      review.treeIds.add(assetSceneId(tree.assetId));
      const distanceM = Math.sqrt(pair.distanceSquared);
      if (!nearest || distanceM < nearest.distanceM || (distanceM === nearest.distanceM && tree.assetId.localeCompare(nearest.tree.assetId) < 0)) {
        nearest = { span, tree, distanceM };
      }
    }
    if (nearest) {
      review.spans.push(nearest);
      review.spanIds.add(assetSceneId(span.assetId));
    }
  }
  review.spans.sort((a, b) => a.distanceM - b.distanceM || a.span.assetId.localeCompare(b.span.assetId));
  return review;
}
