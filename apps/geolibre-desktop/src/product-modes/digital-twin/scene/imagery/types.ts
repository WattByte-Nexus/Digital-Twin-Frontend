export interface ImagerySource {
  id: string;
  urlTemplate: string;
  tileSize: number;
  minZoom: number;
  maxZoom: number;
  attribution: readonly { label: string; href: string }[];
}

export interface ImageryTile { x: number; y: number; z: number; key: string }

export interface ImageryStatus {
  phase: "disabled" | "loading" | "ready" | "error" | "unsupported";
  loaded: number;
  pending: number;
  failed: number;
  message?: string;
}
