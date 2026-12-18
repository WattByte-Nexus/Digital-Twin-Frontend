import { useCallback, useEffect, useState } from "react";
import { observeDigitalTwinPointCloud, stableReadyPointCloudDataset, type DigitalTwinPointCloudResult, type DigitalTwinReadyPointCloudDataset } from "../../../lib/digital-twin-point-cloud";

interface Snapshot {
  key: string;
  result: DigitalTwinPointCloudResult | null;
  dataset: DigitalTwinReadyPointCloudDataset | null;
  error: string | null;
}

/** Authorized region/API identity owns both metadata and published render state. */
export function useTwinPointCloud(apiUrl: string, regionId?: string, active = true) {
  const key = JSON.stringify([apiUrl, regionId]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    if (!regionId || !active) return;
    let stop: (() => void) | undefined;
    const sync = () => {
      stop?.();
      stop = undefined;
      if (document.hidden) return;
      stop = observeDigitalTwinPointCloud(apiUrl, regionId, result => {
        setSnapshot(previous => ({
          key, result, error: null,
          dataset: stableReadyPointCloudDataset(previous?.key === key ? previous.dataset : null, result),
        }));
      }, () => {
        setSnapshot(previous => ({
          key, result: previous?.key === key ? previous.result : null,
          dataset: previous?.key === key ? previous.dataset : null,
          error: "Survey catalog could not load. Retry to reconnect.",
        }));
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
  }, [apiUrl, regionId, key, active, attempt]);
  const current = regionId && snapshot?.key === key ? snapshot : null;
  return { result: current?.result ?? null, dataset: current?.dataset ?? null, error: current?.error ?? null, loading: Boolean(regionId && active && !current), retry };
}
