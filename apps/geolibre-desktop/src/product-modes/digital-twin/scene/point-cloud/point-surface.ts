import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { BoundingBox } from "@babylonjs/core/Culling/boundingBox";

export function createPointSurface(scene: Scene) {
  const material = new ShaderMaterial("survey-point-material", scene, {
    vertexSource: `
      precision highp float;
      attribute vec3 position;
      attribute vec4 color;
      uniform mat4 worldViewProjection;
      uniform mat4 projection;
      uniform float renderHeight;
      uniform float pixelRatio;
      varying vec3 scanColor;

      void main() {
        gl_Position = worldViewProjection * vec4(position, 1.0);
        float pixelsPerMeter = 0.5 * renderHeight * projection[1][1] / max(0.1, gl_Position.w);
        gl_PointSize = clamp(color.a * pixelsPerMeter, 2.6 * pixelRatio, 8.5 * pixelRatio);
        scanColor = color.rgb;
      }
    `,
    fragmentSource: `
      precision mediump float;
      varying vec3 scanColor;

      void main() {
        vec2 fromCenter = gl_PointCoord - vec2(0.5);
        if (dot(fromCenter, fromCenter) > 0.25) discard;
        gl_FragColor = vec4(scanColor, 1.0);
      }
    `,
  }, {
    attributes: ["position", "color"],
    uniforms: ["worldViewProjection", "projection", "renderHeight", "pixelRatio"],
  });
  material.pointsCloud = true;
  material.backFaceCulling = false;
  return material;
}

/** Estimate sample spacing from occupied ground cells so unscanned gaps do not expand every point. */
export function surveyPointDiameter(positions: Float32Array, { minimum, maximum }: BoundingBox, spacingMeters: number) {
  const width = maximum.x - minimum.x;
  const depth = maximum.z - minimum.z;
  const axisCells = 16;
  const cells = new Uint8Array(axisCells * axisCells);
  const points = positions.length / 3;
  const sampleStride = Math.max(1, Math.ceil(points / 4096)) * 3;
  let occupied = 0;
  if (width > 0 && depth > 0) {
    for (let index = 0; index < positions.length; index += sampleStride) {
      const x = Math.min(axisCells - 1, Math.floor((positions[index] - minimum.x) / width * axisCells));
      const z = Math.min(axisCells - 1, Math.floor((positions[index + 2] - minimum.z) / depth * axisCells));
      const cell = z * axisCells + x;
      if (cells[cell]) continue;
      cells[cell] = 1;
      occupied++;
    }
  }
  const occupiedArea = width * depth * occupied / cells.length;
  const projectedSpacing = Math.sqrt(occupiedArea / Math.max(1, points));
  return Math.min(3, Math.max(0.12, spacingMeters || 0, projectedSpacing) * 1.9);
}
