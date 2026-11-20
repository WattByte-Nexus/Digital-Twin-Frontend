import "@babylonjs/core/Meshes/instancedMesh";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateGreasedLine } from "@babylonjs/core/Meshes/Builders/greasedLineBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { GreasedLineMeshMaterialType } from "@babylonjs/core/Materials/GreasedLine/greasedLineMaterialInterfaces";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { createTwinCamera } from "../camera";
import type { DigitalTwinPowerLineAsset } from "../../../../lib/digital-twin-assets";
import { assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, type TwinSceneOffset, type TwinSceneObjectId } from "../object-position";
import { SURVEY_RENDERING_GROUP } from "../rendering-groups";
import type { TerrainSurface } from "../terrain/terrain";
import { EMPTY_NETWORK_ASSETS, networkAssetGeometryKey, networkPoint, previewConductorPaths, treeEnvelope, type TwinNetworkAsset } from "./network-geometry";
import { createMeasurementLayer } from "./measurement-layer";

export interface TwinAssetVisibility { trees: boolean; treeBounds: boolean; poles: boolean; lines: boolean }
type TreeSurface = Pick<TerrainSurface, "sample" | "revision">;

function unitBoxEdges() {
  const southwestBottom = new Vector3(-0.5, -0.5, -0.5);
  const southeastBottom = new Vector3(0.5, -0.5, -0.5);
  const northeastBottom = new Vector3(0.5, -0.5, 0.5);
  const northwestBottom = new Vector3(-0.5, -0.5, 0.5);
  const bottom = [southwestBottom, southeastBottom, northeastBottom, northwestBottom];
  const top = bottom.map(point => new Vector3(point.x, 0.5, point.z));
  return [[...bottom, bottom[0]], [...top, top[0]], ...bottom.map((point, index) => [point, top[index]])];
}

/** Shared measured pole/tree geometry and a conductor batch; rebuild only on catalog/rebase. */
export function createNetworkLayer(scene: Scene, navigation: ReturnType<typeof createTwinCamera>) {
  const template = CreateCylinder("network-pole-template", { height: 1, diameter: 2, tessellation: 12 }, scene);
  template.isVisible = false;
  template.isPickable = false;
  template.renderingGroupId = SURVEY_RENDERING_GROUP;
  const material = new StandardMaterial("network-poles-material", scene);
  material.disableLighting = true;
  template.material = material;
  const poleMarkerTemplate = CreateSphere("network-pole-head-template", { diameter: 1, segments: 6 }, scene);
  poleMarkerTemplate.isVisible = false;
  poleMarkerTemplate.isPickable = false;
  poleMarkerTemplate.renderingGroupId = SURVEY_RENDERING_GROUP;
  poleMarkerTemplate.material = material;
  const treeTemplate = CreateSphere("network-tree-envelope-template", { diameter: 1, segments: 8 }, scene);
  treeTemplate.isVisible = false;
  treeTemplate.isPickable = false;
  treeTemplate.renderingGroupId = SURVEY_RENDERING_GROUP;
  const treeMaterial = new StandardMaterial("network-tree-envelopes-material", scene);
  treeMaterial.disableLighting = true;
  treeMaterial.alpha = 0.38;
  treeTemplate.material = treeMaterial;
  const boundsTemplate = CreateLineSystem("network-tree-bounds-template", { lines: unitBoxEdges(), useVertexAlpha: false }, scene);
  boundsTemplate.isVisible = false;
  boundsTemplate.isPickable = false;
  boundsTemplate.renderingGroupId = SURVEY_RENDERING_GROUP;
  const trunkTemplate = CreateCylinder("network-tree-trunk-template", {
    height: 1, diameterBottom: 2, diameterTop: 1.2, tessellation: 8,
  }, scene);
  trunkTemplate.isVisible = false;
  trunkTemplate.isPickable = false;
  trunkTemplate.renderingGroupId = SURVEY_RENDERING_GROUP;
  const trunkMaterial = new StandardMaterial("network-tree-trunks-material", scene);
  trunkMaterial.disableLighting = true;
  trunkTemplate.material = trunkMaterial;
  const trees: {
    id: TwinSceneObjectId; crown: InstancedMesh; bounds: InstancedMesh; trunk: InstancedMesh; grounded: boolean;
  }[] = [];
  const groundControls: Vector3[] = [];
  let visibility: TwinAssetVisibility = { trees: true, treeBounds: false, poles: true, lines: true };
  let assets: readonly TwinNetworkAsset[] = EMPTY_NETWORK_ASSETS;
  let geometryKey = "";
  let frame = navigation.getFrame();
  let dirty = false;
  let poles: InstancedMesh[] = [];
  let poleMarkers: InstancedMesh[] = [];
  let poleMarkerSize: number | undefined;
  let lines: LinesMesh | undefined;
  let visibleLines: ReturnType<typeof CreateGreasedLine> | undefined;
  let lineColor: Color3 | undefined;
  let disposed = false;
  let offsets = EMPTY_SCENE_OFFSETS;
  let surface: TreeSurface | undefined;
  let surfaceRevision: number | undefined;
  const instances = new Map<InstancedMesh, { id: TwinSceneObjectId; origin?: Vector3; kind: "tree" | "power_pole" }>();
  const assetKinds = new Map<TwinSceneObjectId, TwinNetworkAsset["kind"]>();
  const conductors: { id: TwinSceneObjectId; asset: DigitalTwinPowerLineAsset; placed: Vector3[][] }[] = [];
  const segmentOwners: TwinSceneObjectId[] = [];
  const measurement = createMeasurementLayer(scene, navigation, isVisible);

  function isVisible(id: TwinSceneObjectId) {
    const kind = assetKinds.get(id);
    return kind === "tree" ? visibility.trees : kind === "power_pole" ? visibility.poles : kind === "power_line" && visibility.lines;
  }

  function sizePoleMarkers() {
    if (!poleMarkers.length) return;
    const { camera } = navigation;
    const height = Math.max(1, scene.getEngine().getRenderHeight() * scene.getEngine().getHardwareScalingLevel());
    const metersPerPixel = camera.mode === Camera.ORTHOGRAPHIC_CAMERA
      ? ((camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1)) / height
      : 2 * camera.radius * Math.tan(camera.fov / 2) / height;
    const size = Math.min(7, Math.max(0.38, 6 * metersPerPixel));
    if (size === poleMarkerSize) return;
    poleMarkerSize = size;
    for (const marker of poleMarkers) marker.scaling.setAll(size);
  }

  function groundAt(position: Vector3) {
    if (surface) {
      const coordinate = frame.toCoordinate(position);
      const elevation = surface.sample(coordinate.longitude, coordinate.latitude);
      if (elevation !== undefined && Number.isFinite(elevation)) return elevation - (frame.origin.elevation ?? 0);
    }
    // Use nearby surveyed pole bases when the displayed surface has no sample.
    let distanceSquared = 100 ** 2;
    let ground: number | undefined;
    for (const base of groundControls) {
      const nextDistance = (base.x - position.x) ** 2 + (base.z - position.z) ** 2;
      if (nextDistance >= distanceSquared) continue;
      distanceSquared = nextDistance;
      ground = base.y;
    }
    return ground;
  }

  function placeTrunks(next: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>, force = false) {
    const revision = surface?.revision;
    const groundChanged = force || revision !== surfaceRevision;
    if (!groundChanged && next === offsets) return;
    surfaceRevision = revision;
    for (const tree of trees) {
      if (!groundChanged && offsets.get(tree.id) === next.get(tree.id)) continue;
      const { crown, trunk } = tree;
      // Overlap the lower crown slightly so the tapered shaft meets the canopy mesh.
      const attachment = crown.position.y - crown.scaling.y * 0.35;
      const ground = groundAt(crown.position);
      tree.grounded = ground !== undefined && ground < attachment;
      if (ground !== undefined && tree.grounded) {
        trunk.position.set(crown.position.x, (attachment + ground) / 2, crown.position.z);
        trunk.scaling.y = attachment - ground;
      }
      trunk.setEnabled(visibility.trees && tree.grounded);
    }
  }

  function place(next: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>, force = false) {
    for (const [mesh, { id, origin }] of instances) {
      if (!origin || (!force && offsets.get(id) === next.get(id))) continue;
      const { east, up, north } = next.get(id) ?? IMPORTED_POSITION;
      mesh.position.set(origin.x + east, origin.y + up, origin.z + north);
    }
    let conductorsMoved = false;
    if (!force && offsets !== next) {
      for (const conductor of conductors) {
        const supportMoved = conductor.asset.supportIds?.some(support => {
          const id = assetSceneId(support);
          return offsets.get(id) !== next.get(id);
        });
        if (!supportMoved && offsets.get(conductor.id) === next.get(conductor.id)) continue;
        conductor.placed = previewConductorPaths(frame, conductor.asset, next);
        conductorsMoved = true;
      }
    }
    if (lines && conductorsMoved) {
      const paths = conductors.flatMap(group => group.placed);
      CreateLineSystem("network-conductors", { instance: lines, lines: paths });
      visibleLines?.setPoints(paths);
    }
    placeTrunks(next, force);
    offsets = next;
  }

  function clear() {
    for (const { crown, trunk } of trees) {
      crown.dispose();
      trunk.dispose();
    }
    trees.length = 0;
    groundControls.length = 0;
    for (const pole of poles) pole.dispose();
    poles = [];
    for (const marker of poleMarkers) marker.dispose();
    poleMarkers = [];
    poleMarkerSize = undefined;
    lines?.dispose(false, true);
    lines = undefined;
    visibleLines?.dispose(false, true);
    visibleLines = undefined;
    instances.clear();
    assetKinds.clear();
    conductors.length = 0;
    segmentOwners.length = 0;
  }

  function update() {
    if (disposed) return;
    if (!dirty && frame === navigation.getFrame()) {
      placeTrunks(offsets);
      sizePoleMarkers();
      measurement.update();
      return;
    }
    frame = navigation.getFrame();
    dirty = false;
    clear();
    for (const asset of assets) {
      const id = assetSceneId(asset.assetId);
      assetKinds.set(id, asset.kind);
      if (asset.kind === "power_line") {
        const placed = previewConductorPaths(frame, asset, offsets);
        conductors.push({ id, asset, placed });
        for (const path of placed) {
          for (let index = 1; index < path.length; index++) segmentOwners.push(id);
        }
        continue;
      }
      if (asset.kind === "tree") {
        const envelope = treeEnvelope(frame, asset);
        const tree = treeTemplate.createInstance(`network-tree:${asset.assetId}`);
        tree.isPickable = true;
        tree.metadata = { assetId: asset.assetId, regionId: asset.regionId, kind: asset.kind,
          sourceRef: asset.sourceRef, representation: "measured-envelope", segmentation: asset.segmentation };
        instances.set(tree, { id, origin: envelope.center, kind: asset.kind });
        tree.scaling.set(Math.abs(envelope.size.x), Math.abs(envelope.size.y), Math.abs(envelope.size.z));
        tree.setEnabled(visibility.trees);
        const bounds = boundsTemplate.createInstance(`network-tree-bounds:${asset.assetId}`);
        bounds.parent = tree;
        bounds.isPickable = false;
        bounds.setEnabled(visibility.treeBounds);
        const trunk = trunkTemplate.createInstance(`network-tree-trunk:${asset.assetId}`);
        const radius = Math.max(0.08, Math.min(0.35, Math.min(tree.scaling.x, tree.scaling.z) * 0.045));
        trunk.scaling.set(radius, 1, radius);
        trunk.isPickable = true;
        trunk.metadata = tree.metadata;
        instances.set(trunk, { id, kind: asset.kind });
        trees.push({ id, crown: tree, bounds, trunk, grounded: false });
        continue;
      }
      const base = networkPoint(frame, asset.base);
      groundControls.push(base);
      const top = networkPoint(frame, asset.top);
      const direction = top.subtract(base);
      const height = direction.length();
      const pole = template.createInstance(`network-pole:${asset.assetId}`);
      pole.isPickable = true;
      pole.metadata = { assetId: asset.assetId, regionId: asset.regionId, kind: asset.kind };
      instances.set(pole, { id, origin: base.add(top).scale(0.5), kind: asset.kind });
      pole.scaling.set(asset.radiusM, height, asset.radiusM);
      pole.rotationQuaternion = Quaternion.Identity();
      Quaternion.FromUnitVectorsToRef(Vector3.UpReadOnly, direction.scale(1 / height), pole.rotationQuaternion);
      pole.setEnabled(visibility.poles);
      poles.push(pole);
      const marker = poleMarkerTemplate.createInstance(`network-pole-head:${asset.assetId}`);
      marker.isPickable = true;
      marker.setEnabled(visibility.poles);
      instances.set(marker, { id, origin: top, kind: asset.kind });
      poleMarkers.push(marker);
    }
    if (conductors.length) {
      const paths = conductors.flatMap(group => group.placed);
      lines = CreateLineSystem("network-conductors", { lines: paths, updatable: true, useVertexAlpha: false }, scene);
      lines.isPickable = true;
      lines.isVisible = false;
      lines.setEnabled(visibility.lines);
      visibleLines = CreateGreasedLine("network-conductor-strokes", { points: paths, updatable: true }, {
        color: lineColor, materialType: GreasedLineMeshMaterialType.MATERIAL_TYPE_SIMPLE, sizeAttenuation: true,
        width: 3 * scene.getEngine().getHardwareScalingLevel() ** -1,
      }, scene);
      visibleLines.isPickable = false;
      visibleLines.renderingGroupId = SURVEY_RENDERING_GROUP;
      if (visibleLines.material) visibleLines.material.zOffset = -1;
      visibleLines.setEnabled(visibility.lines);
    }
    place(offsets, true);
    sizePoleMarkers();
    measurement.update();
  }

  return {
    isVisible,
    setMeasurement: measurement.setMeasurement,
    setMeasurementColor: measurement.setColor,
    setOffsets(next: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>) { place(next); },
    setSurfaceHeight(next: TreeSurface | undefined) {
      if (disposed || next === surface) return;
      surface = next;
      placeTrunks(offsets, true);
    },
    pick(ray: Ray, lineThreshold: number) {
      if (lines) lines.intersectionThreshold = lineThreshold;
      const infrastructure = scene.pickWithRay(ray, mesh =>
        mesh.isEnabled() && (mesh === lines || instances.get(mesh as InstancedMesh)?.kind === "power_pole"));
      const picked = infrastructure?.hit ? infrastructure : scene.pickWithRay(ray, mesh =>
        mesh.isEnabled() && instances.get(mesh as InstancedMesh)?.kind === "tree");
      if (!picked?.hit || !picked.pickedPoint || !picked.pickedMesh) return undefined;
      const id = picked.pickedMesh === lines
        ? segmentOwners[picked.faceId]
        : instances.get(picked.pickedMesh as InstancedMesh)?.id;
      return id ? { id, point: picked.pickedPoint } : undefined;
    },
    setAssets(next: readonly TwinNetworkAsset[]) {
      const nextKey = JSON.stringify(next.map(networkAssetGeometryKey));
      if (nextKey === geometryKey) return;
      assets = next;
      geometryKey = nextKey;
      dirty = true;
      update();
    },
    setVisibility(next: TwinAssetVisibility) {
      if (disposed) return;
      visibility = { ...next };
      for (const { crown, bounds, trunk, grounded } of trees) {
        crown.setEnabled(next.trees);
        bounds.setEnabled(next.treeBounds);
        trunk.setEnabled(next.trees && grounded);
      }
      for (const pole of poles) pole.setEnabled(next.poles);
      for (const marker of poleMarkers) marker.setEnabled(next.poles);
      lines?.setEnabled(next.lines);
      visibleLines?.setEnabled(next.lines);
      measurement.update();
    },
    setColors(poleColor: Color3, conductorColor: Color3, treeColor: Color3 = poleColor, trunkColor: Color3 = treeColor) {
      treeMaterial.emissiveColor.copyFrom(treeColor);
      boundsTemplate.color.copyFrom(treeColor);
      trunkMaterial.emissiveColor.copyFrom(trunkColor);
      material.emissiveColor.copyFrom(poleColor);
      lineColor = conductorColor.clone();
      if (visibleLines?.greasedLineMaterial) visibleLines.greasedLineMaterial.color = lineColor;
    },
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      measurement.dispose();
      clear();
      boundsTemplate.dispose();
      trunkTemplate.dispose();
      trunkMaterial.dispose();
      treeTemplate.dispose();
      treeMaterial.dispose();
      poleMarkerTemplate.dispose();
      template.dispose();
      material.dispose();
      assets = EMPTY_NETWORK_ASSETS;
    },
  };
}
