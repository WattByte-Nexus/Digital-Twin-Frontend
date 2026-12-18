import { useEffect, useState } from "react";
import { observeDigitalTwinAssets } from "../../../lib/digital-twin-assets";
import { EMPTY_NETWORK_ASSETS, selectTwinNetworkAssets, type TwinNetworkAsset } from "../scene/assets/network-geometry";

export type TwinAssetPhase = "unassigned" | "loading" | "ready" | "error";
interface AssetSnapshot {
  key: string;
  assets: readonly TwinNetworkAsset[];
  phase: TwinAssetPhase;
}

/** Region-scoped, serialized polling; old responses cannot populate a new region. */
export function useTwinSceneAssets(apiUrl: string, regionId: string | undefined, active: boolean) {
  const key = JSON.stringify([apiUrl, regionId]);
  const [snapshot, setSnapshot] = useState<AssetSnapshot | null>(null);
  useEffect(() => {
    if (!regionId || !active) return;
    let stop: (() => void) | undefined;
    const sync = () => {
      stop?.();
      stop = undefined;
      if (document.hidden) return;
      stop = observeDigitalTwinAssets(apiUrl, regionId, assets => {
        const measuredAssets = selectTwinNetworkAssets(assets, regionId);
        setSnapshot({ key, assets: measuredAssets, phase: "ready" });
      }, () => {
        setSnapshot(current => ({ key, phase: "error", assets: current?.key === key ? current.assets : EMPTY_NETWORK_ASSETS }));
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    return () => {
      stop?.();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
    };
  }, [apiUrl, regionId, key, active]);
  if (!regionId) return { assets: EMPTY_NETWORK_ASSETS, phase: "unassigned" as const };
  return snapshot?.key === key ? snapshot : { assets: EMPTY_NETWORK_ASSETS, phase: "loading" as const };
}
