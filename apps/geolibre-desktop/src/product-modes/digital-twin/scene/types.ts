export interface TwinCoordinate { longitude: number; latitude: number; elevation?: number }
export interface TwinBounds { west: number; south: number; east: number; north: number }

export interface TwinSceneSelection {
  id: import("./object-position").TwinSceneObjectId;
  importedPoint: TwinCoordinate;
}

/** Camera and lifecycle actions owned by the digital twin viewport. */
export interface TwinSceneController {
  focusBounds(bounds: TwinBounds, elevation?: number): void;
  focusLocation(coordinate: TwinCoordinate): void;
  resetView(coordinate: TwinCoordinate): void;
  zoomBy(factor: number): void;
  setViewMode(mode: "3d" | "plan"): void;
  resetNorth(): void;
  getCenter(): TwinCoordinate;
  resize(): void;
  setActive(active: boolean): void;
}

export interface TwinSceneProps {
  regionId: string;
  bounds?: TwinBounds;
  theme: "light" | "dark";
  viewMode: "3d" | "plan";
  networkAssets?: readonly import("./assets/network-geometry").TwinNetworkAsset[];
  objectOffsets?: ReadonlyMap<import("./object-position").TwinSceneObjectId, import("./object-position").TwinSceneOffset>;
  selectedObject?: TwinSceneSelection | null;
  measurement?: import("./assets/measurement-layer").TwinNetworkMeasurement | null;
  moveSelectedObject?: boolean;
  onObjectSelect?(selection: TwinSceneSelection | null): void;
  onAssetHover?(id: import("./object-position").TwinSceneObjectId | null): void;
  onObjectMove?(id: import("./object-position").TwinSceneObjectId, offset: import("./object-position").TwinSceneOffset): void;
  onObjectMoveCancel?(): void;
  surveyVisibility?: import("@geolibre/ui").DigitalTwinSurveyVisibility;
  pointCloudDataset?: import("../../../lib/digital-twin-point-cloud").DigitalTwinReadyPointCloudDataset | null;
  onInitialSurveyFrame?(): void;
  pointCloudRetryGeneration?: number;
  onPointCloudStatus?(status: import("./point-cloud/point-cloud-layer").PointCloudStatus): void;
  assetPhase?: "unassigned" | "loading" | "ready" | "error";
  onReady(controller: TwinSceneController | null): void;
  onError(error: Error): void;
  imagerySource?: ImagerySource | null;
  basemap?: import("./imagery/source").TwinBasemap;
  referenceSource?: ImagerySource | null;
  referenceSettings?: import("@geolibre/ui").DigitalTwinReferenceSettings;
  referenceRetryGeneration?: number;
  onReferenceStatus?(status: ImageryStatus): void;
  onImageryStatus?(status: ImageryStatus): void;
  imageryRetryGeneration?: number;
  terrainEnabled?: boolean;
  terrainRetryGeneration?: number;
  onTerrainStatus?(status: ImageryStatus): void;
  physicsTestGeneration?: number;
  onPhysicsTestStatus?(status: "idle" | "loading" | "running" | "error"): void;
  className?: string;
}
import type { ImagerySource, ImageryStatus } from "./imagery/types";
