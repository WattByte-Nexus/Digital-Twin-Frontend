import assert from "node:assert/strict";
import { it } from "node:test";
import type { DigitalTwinPowerPoleAsset } from "../apps/geolibre-desktop/src/lib/digital-twin-assets";
import {
  assetKey,
  assetName,
  matchesAssetQuery,
  mergeCatalog,
} from "../apps/geolibre-desktop/src/product-modes/digital-twin/ui/assets/asset-catalog";

const pole: DigitalTwinPowerPoleAsset = {
  kind: "power_pole",
  regionId: "north",
  assetId: "P-123",
  sourceRef: "survey",
  base: { lat: 39, lon: -105, elevationM: 1800 },
  top: { lat: 39, lon: -105, elevationM: 1810 },
  radiusM: 0.15,
};

it("searches unnamed poles by ID, type or region and distinguishes shared IDs", () => {
  assert.equal(assetName(pole), pole.assetId);
  assert.notEqual(assetKey(pole), assetKey({ ...pole, regionId: "south" }));
  for (const query of ["pole", "p-123", "north", ""]) {
    assert.ok(matchesAssetQuery(pole, "North", query));
  }
  assert.equal(matchesAssetQuery(pole, "North", "tree"), false);
});

it("keeps only failed regions' last known rows and replaces them on recovery", () => {
  const regions = [
    { id: "north", name: "North" },
    { id: "south", name: "South" },
  ];
  const previous = [
    { asset: pole, regionName: "North" },
    { asset: { ...pole, regionId: "south" }, regionName: "South" },
    { asset: { ...pole, regionId: "removed" }, regionName: "Removed" },
  ];
  const partial = mergeCatalog(previous, regions, [
    { status: "rejected", reason: new Error("offline") },
    { status: "fulfilled", value: [] },
  ]);
  assert.deepEqual(partial, [previous[0]]);
  const updated = { ...pole, radiusM: 0.2 };
  assert.deepEqual(
    mergeCatalog(partial, regions, [
      { status: "fulfilled", value: [updated] },
      { status: "fulfilled", value: [] },
    ]),
    [{ asset: updated, regionName: "North" }]
  );
});
