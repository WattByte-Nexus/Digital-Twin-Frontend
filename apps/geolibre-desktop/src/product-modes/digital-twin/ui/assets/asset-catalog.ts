import type { DigitalTwinAsset } from "../../../../lib/digital-twin-assets";

export interface CatalogAsset {
  asset: DigitalTwinAsset;
  regionName: string;
}

export function assetName(asset: DigitalTwinAsset): string {
  if (asset.kind === "power_line") return asset.name?.trim() || asset.assetId;
  if (asset.kind === "tree" && asset.species?.trim()) {
    return asset.species.replaceAll("_", " ");
  }
  return asset.assetId;
}

export function mergeCatalog(
  previous: CatalogAsset[],
  regions: readonly { id: string; name: string }[],
  results: PromiseSettledResult<DigitalTwinAsset[]>[]
): CatalogAsset[] {
  return regions.flatMap((region, index) => {
    const result = results[index];
    const assets =
      result?.status === "fulfilled"
        ? result.value
        : previous
            .filter(({ asset }) => asset.regionId === region.id)
            .map(({ asset }) => asset);
    return assets.map((asset) => ({ asset, regionName: region.name }));
  });
}

export function kindLabel(kind: DigitalTwinAsset["kind"]): string {
  return kind === "power_line"
    ? "Power line"
    : kind === "power_pole"
    ? "Power pole"
    : "Tree";
}

export function matchesAssetQuery(
  asset: DigitalTwinAsset,
  regionName: string,
  normalized: string
) {
  return (
    !normalized ||
    [assetName(asset), asset.assetId, regionName, kindLabel(asset.kind)].some(
      (value) => value.toLowerCase().includes(normalized)
    )
  );
}

export function assetKey(asset: DigitalTwinAsset) {
  return JSON.stringify([asset.regionId, asset.assetId]);
}
