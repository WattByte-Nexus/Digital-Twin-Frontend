import type { DigitalTwinReadyPointCloudDataset } from "../../../lib/digital-twin-point-cloud";

export interface TwinPointCloudDataset extends DigitalTwinReadyPointCloudDataset {
  includeGroundScan: boolean;
}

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

export interface TwinCameraPose {
  center: TwinCoordinate;
  mode: "3d" | "plan";
  radius: number;
  alpha: number;
  beta: number;
}

export interface TwinViewport extends TwinSceneController {
  groundElevation(longitude: number, latitude: number): number | undefined;
  pose(): TwinCameraPose;
  restorePose(pose: TwinCameraPose): void;
  treeCenter(id: import("./object-position").TwinSceneObjectId): TwinCoordinate | undefined;
  overlay: import("./ground-overlay").GroundOverlay;
}

export type TwinVisualizationMode = "realistic" | "engineering" | "risk";

export interface TwinSceneProps {
  visualizationMode?: TwinVisualizationMode;
  rawPoints?: boolean;
  riskReview?: import("./assets/risk-review").RiskReview;
  regionId: string;
  bounds?: TwinBounds;
  theme: "light" | "dark";
  viewMode: "3d" | "plan";
  weather?: import("@geolibre/ui").WeatherSettingsValue;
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
  pointCloudDataset?: TwinPointCloudDataset | null;
  onInitialSurveyFrame?(): void;
  pointCloudRetryGeneration?: number;
  onPointCloudStatus?(status: import("./point-cloud/point-cloud-layer").PointCloudStatus): void;
  assetPhase?: "unassigned" | "loading" | "ready" | "error";
  onReady(controller: TwinViewport | null): void;
  onError(error: Error): void;
  raster?: import("../../../lib/digital-twin-earth-engine").DigitalTwinEarthEngineLayer;
  rasterOpacity?: number;
  onRasterLegend?(gradient: string): void;
  onRasterStatus?(phase: ImageryStatus["phase"]): void;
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
