import type { Scene } from "@babylonjs/core/scene";
import type { TwinVisualizationMode } from "./types";

export const SURVEY_RENDERING_GROUP = 1;
export const NETWORK_RENDERING_GROUP = 2;
export const SELECTION_RENDERING_GROUP = 3;

// Buildings always share depth with the hillside. A regional elevation model
// can sit above measured pole tops, so only survey-aligned ground may hide them.
export function setSurveyDepth(scene: Scene, mode: TwinVisualizationMode, hasSurveyGround: boolean) {
  scene.setRenderingAutoClearDepthStencil(SURVEY_RENDERING_GROUP, !hasSurveyGround);
  // Engineering and Risk expose the network through foliage. Realistic keeps physical occlusion.
  scene.setRenderingAutoClearDepthStencil(NETWORK_RENDERING_GROUP, mode !== "realistic");
}
