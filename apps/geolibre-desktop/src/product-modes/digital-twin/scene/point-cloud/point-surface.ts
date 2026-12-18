import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { TwinPointCloudDataset, TwinVisualizationMode } from "../types";

export function setPointPresentation(material: ShaderMaterial, mode: TwinVisualizationMode, raw: boolean) {
  material.setFloat("rawPoints", raw ? 1 : 0);
  material.setFloat("engineering", mode === "engineering" ? 1 : 0);
  material.setFloat("risk", mode === "risk" ? 1 : 0);
}

export function createPointSurface(scene: Scene, dataset: TwinPointCloudDataset) {
  const material = new ShaderMaterial("survey-point-material", scene, {
    vertexSource: `
      precision highp float;
      attribute vec3 position;
      attribute vec4 color;
      uniform mat4 worldViewProjection;
      uniform mat4 projection;
      uniform float renderHeight;
      uniform float pixelRatio;
      uniform float crownView;
      uniform float minimumSpacing;
      uniform float maxDiameter;
      uniform mediump float rawPoints;
      uniform float engineering;
      uniform float risk;
      varying mediump vec3 scanColor;
      varying mediump float flattening;

      void main() {
        gl_Position = worldViewProjection * vec4(position, 1.0);
        if (rawPoints > 0.5) {
          gl_PointSize = 2.0 * pixelRatio;
          scanColor = color.rgb;
          flattening = 0.0;
          return;
        }

        // The worker packs horizontal spacing and depth into the unused alpha.
        float spacing = floor(color.a) * 0.001;
        float depth = fract(color.a) * 2.0;
        float pixelsPerMeter = 0.5 * renderHeight * projection[1][1] / max(0.1, gl_Position.w);
        // Soften the catalog floor to retain density differences within crowns.
        float diameter = min(3.0, mix(spacing, max(minimumSpacing, spacing), 0.6) * 2.1);
        float size = clamp(diameter * pixelsPerMeter, 1.6 * pixelRatio, maxDiameter * pixelRatio);
        gl_PointSize = mix(size, min(size, 3.0 * pixelRatio), engineering);
        // Keep distant points round so a subpixel ellipse cannot disappear.
        flattening = crownView * (1.0 - engineering) * smoothstep(2.0, 5.0, size / pixelRatio);

        // Compress bright neutral returns, preserving saturated survey colors.
        // Lift the sunlit canopy slightly and shade points beneath its surface.
        float neutral = min(min(color.r, color.g), color.b);
        float highlight = max(neutral - 0.21, 0.0);
        vec3 foliage = color.rgb - highlight * vec3(0.84, 0.74, 0.95);
        foliage *= mix(1.09, 0.84, depth);
        scanColor = mix(color.rgb, foliage, crownView);
        float luminance = dot(scanColor, vec3(0.213, 0.715, 0.072));
        vec3 muted = vec3(luminance * 0.72 + 0.07);
        scanColor = mix(scanColor, muted, 0.38 * engineering + 0.84 * risk);
      }
    `,
    fragmentSource: `
      precision mediump float;
      uniform mediump float rawPoints;
      varying mediump vec3 scanColor;
      varying mediump float flattening;

      void main() {
        vec2 delta = gl_PointCoord * 2.0 - 1.0;
        delta.y *= 1.0 + 0.25 * flattening;
        float radiusSquared = dot(delta, delta);
        if (radiusSquared > 1.0) discard;
        // Opaque depth writes keep overlapping samples ordered without halos.
        float rim = smoothstep(0.45, 1.0, radiusSquared);
        gl_FragColor = vec4(scanColor * (1.0 - 0.08 * rim * (1.0 - rawPoints)), 1.0);
      }
    `,
  }, {
    attributes: ["position", "color"],
    uniforms: [
      "worldViewProjection", "projection", "renderHeight", "pixelRatio", "crownView",
      "minimumSpacing", "maxDiameter", "rawPoints", "engineering", "risk",
    ],
  });
  material.setFloat("crownView", dataset.includeGroundScan ? 0 : 1);
  // A coarse catalog spacing can overstate spacing inside a dense crown.
  material.setFloat("minimumSpacing", Math.max(0.08, dataset.minimumSpacingMeters * 0.5));
  setPointPresentation(material, "realistic", false);
  material.pointsCloud = true;
  material.backFaceCulling = false;
  return material;
}
