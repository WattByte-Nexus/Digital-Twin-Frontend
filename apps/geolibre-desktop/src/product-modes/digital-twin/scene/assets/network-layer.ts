import "@babylonjs/core/Meshes/instancedMesh";
import { createPoleHead, createPoleShaft } from "./power-pole";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateGreasedLine } from "@babylonjs/core/Meshes/Builders/greasedLineBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { GreasedLineMeshMaterialType } from "@babylonjs/core/Materials/GreasedLine/greasedLineMaterialInterfaces";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { createTwinCamera } from "../camera";
import type { DigitalTwinPowerLineAsset } from "../../../../lib/digital-twin-assets";
import { assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, type TwinSceneOffset, type TwinSceneObjectId } from "../object-position";
import { NETWORK_RENDERING_GROUP, SURVEY_RENDERING_GROUP } from "../rendering-groups";
import type { TerrainSurface } from "../terrain/terrain";
import { EMPTY_NETWORK_ASSETS, hasMeasuredCrown, inventoryTreeModel, networkAssetGeometryKey, networkPoint, previewConductorPaths, treeEnvelope, type TwinNetworkAsset } from "./network-geometry";
import { createTreeTrunk } from "./tree-trunk";
import { createGroundShadows } from "./ground-shadows";
import { unitBoxEdges } from "./inspection-layer";
import type { RiskReview } from "./risk-review";
import { createMeasurementLayer } from "./measurement-layer";

export interface TwinAssetVisibility { trees: boolean; treeBounds: boolean; poles: boolean; lines: boolean }
type TreeSurface = Pick<TerrainSurface, "sample" | "revision">;

/** Shared measured pole/tree geometry and a conductor batch; rebuild only on catalog/rebase. */
export function createNetworkLayer(scene: Scene, navigation: ReturnType<typeof createTwinCamera>) {
  const template = createPoleShaft(scene);
  template.isVisible = false;
  template.isPickable = false;
  template.renderingGroupId = NETWORK_RENDERING_GROUP;
  const material = new StandardMaterial("network-poles-material", scene);
  material.specularColor.setAll(0);
  template.material = material;
  const poleHeadTemplate = createPoleHead(scene);
  poleHeadTemplate.isVisible = false;
  poleHeadTemplate.isPickable = false;
  poleHeadTemplate.renderingGroupId = NETWORK_RENDERING_GROUP;
  poleHeadTemplate.material = material;
  const treeTemplate = CreateSphere("network-tree-envelope-template", { diameter: 1, segments: 8 }, scene);
  treeTemplate.isVisible = false;
  treeTemplate.isPickable = false;
  treeTemplate.renderingGroupId = SURVEY_RENDERING_GROUP;
  const treeMaterial = new StandardMaterial("network-tree-envelopes-material", scene);
  treeMaterial.disableLighting = true;
  treeMaterial.alpha = 0.38;
  treeTemplate.material = treeMaterial;
  function createBoundsTemplate(name: string) {
    const bounds = CreateLineSystem(name, { lines: unitBoxEdges(), useVertexAlpha: false }, scene);
    bounds.isVisible = false;
    bounds.isPickable = false;
    bounds.renderingGroupId = SURVEY_RENDERING_GROUP;
    return bounds;
  }
  const boundsTemplate = createBoundsTemplate("network-tree-bounds-template");
  let reviewBounds: LinesMesh | undefined;
  const trunkTemplate = createTreeTrunk(scene);
  trunkTemplate.isVisible = false;
  trunkTemplate.isPickable = false;
  trunkTemplate.renderingGroupId = SURVEY_RENDERING_GROUP;
  const trunkMaterial = new StandardMaterial("network-tree-trunks-material", scene);
  trunkMaterial.specularColor.setAll(0);
  trunkTemplate.material = trunkMaterial;
  const trees: {
    id: TwinSceneObjectId; crown: InstancedMesh; bounds?: InstancedMesh; highlight?: InstancedMesh; trunk: InstancedMesh; grounded: boolean; centerHeight?: number;
  }[] = [];
  const groundControls: Vector3[] = [];
  let visibility: TwinAssetVisibility = { trees: true, treeBounds: false, poles: true, lines: true };
  let assets: readonly TwinNetworkAsset[] = EMPTY_NETWORK_ASSETS;
  let geometryKey = "";
  let capturedTreePrefix: string | undefined;
  let frame = navigation.getFrame();
  let dirty = false;
  let poles: InstancedMesh[] = [];
  const poleHeads = new Map<string, InstancedMesh>();
  let lines: LinesMesh | undefined;
  let visibleLines: ReturnType<typeof CreateGreasedLine> | undefined;
  let lineColor: Color3 | undefined;
  let selectedId: TwinSceneObjectId | undefined;
  let selectedStroke: ReturnType<typeof CreateGreasedLine> | undefined;
  let outlineColor: Color3 | undefined;
  let disposed = false;
  let offsets = EMPTY_SCENE_OFFSETS;
  let surface: TreeSurface | undefined;
  let surfaceRevision: number | undefined;
  const instances = new Map<InstancedMesh, { id: TwinSceneObjectId; origin?: Vector3; kind: "tree" | "power_pole" }>();
  const assetKinds = new Map<TwinSceneObjectId, TwinNetworkAsset["kind"]>();
  const conductors: { id: TwinSceneObjectId; asset: DigitalTwinPowerLineAsset; placed: Vector3[][] }[] = [];
  const segmentOwners: TwinSceneObjectId[] = [];
  const measurement = createMeasurementLayer(scene, navigation, isVisible, groundAt);
  const shadows = createGroundShadows(scene, groundAt);
  let review: RiskReview | undefined;
  let reviewColor: Color3 | undefined;
  let reviewStroke: ReturnType<typeof CreateGreasedLine> | undefined;
  let strokeWidth = 2.6;

  function displayBounds() {
    for (const tree of trees) {
      if (!tree.bounds) continue;
      // A user can display all crown boxes while reviewing only a subset.
      const marked = review?.treeIds.has(tree.id);
      tree.bounds.setEnabled(visibility.treeBounds && !marked);
      if (marked && reviewBounds && !tree.highlight) {
        tree.highlight = reviewBounds.createInstance(`review-crown:${tree.id}`);
        tree.highlight.isPickable = false;
        tree.highlight.parent = tree.crown;
      } else if (!marked && tree.highlight) {
        tree.highlight.dispose();
        tree.highlight = undefined;
      }
    }
  }

  function highlightReview() {
    reviewStroke?.dispose(false, true);
    reviewStroke = undefined;
    if (!review?.spanIds.size) return;
    const { spanIds } = review;
    const paths = conductors.flatMap(group => spanIds.has(group.id) ? group.placed : []);
    if (!paths.length) return;
    reviewStroke = CreateGreasedLine("review-conductors", { points: paths }, {
      color: reviewColor, materialType: GreasedLineMeshMaterialType.MATERIAL_TYPE_SIMPLE, sizeAttenuation: true,
      width: 5 / scene.getEngine().getHardwareScalingLevel(),
    }, scene);
    reviewStroke.renderingGroupId = NETWORK_RENDERING_GROUP;
    reviewStroke.isPickable = false;
    reviewStroke.setEnabled(visibility.lines);
    if (reviewStroke.material) reviewStroke.material.zOffset = -2;
  }

  function highlightSpan() {
    selectedStroke?.dispose(false, true);
    selectedStroke = undefined;
    const group = selectedId && conductors.find(conductor => conductor.id === selectedId);
    if (!group || !group.placed.length) return;
    // The conductor batch has a negative depth bias, so its measured
    // centerline stays visible above this wider selection stroke.
    selectedStroke = CreateGreasedLine("selected-conductor-outline", { points: group.placed, updatable: true }, {
      color: outlineColor, materialType: GreasedLineMeshMaterialType.MATERIAL_TYPE_SIMPLE, sizeAttenuation: true,
      width: 7 / scene.getEngine().getHardwareScalingLevel(),
    }, scene);
    selectedStroke.isPickable = false;
    selectedStroke.renderingGroupId = NETWORK_RENDERING_GROUP;
    selectedStroke.setEnabled(visibility.lines);
  }

  function isVisible(id: TwinSceneObjectId) {
    const kind = assetKinds.get(id);
    return kind === "tree" ? visibility.trees : kind === "power_pole" ? visibility.poles : kind === "power_line" && visibility.lines;
  }

  // Align each crossarm across its longest connected run. At a junction
  // the longer span provides a stable bearing regardless of catalog order.
  function alignPoleHeads() {
    const lengths = new Map<string, number>();
    for (const { asset, placed } of conductors) {
      if (!asset.supportIds || !placed.length) continue;
      const path = placed[0];
      const end = path[path.length - 1];
      const dx = end.x - path[0].x, dz = end.z - path[0].z;
      const lengthSquared = dx * dx + dz * dz;
      for (const id of asset.supportIds) {
        const head = poleHeads.get(id);
        if (!head || lengthSquared <= (lengths.get(id) ?? 0)) continue;
        lengths.set(id, lengthSquared);
        head.rotation.y = Math.atan2(dx, dz);
      }
    }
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
    const groundChanged = force || revision !== surfaceRevision || next.get("survey") !== offsets.get("survey");
    if (!groundChanged && next === offsets) return;
    surfaceRevision = revision;
    for (const tree of trees) {
      if (!groundChanged && offsets.get(tree.id) === next.get(tree.id)) continue;
      const { crown, trunk } = tree;
      const ground = groundAt(crown.position) ?? (tree.centerHeight !== undefined ? 0 : undefined);
      if (tree.centerHeight !== undefined && ground !== undefined) {
        crown.position.y = ground + tree.centerHeight + (next.get(tree.id)?.up ?? 0);
      }
      // Retain picking and optional bounds while the survey supplies the visible crown.
      const captured = capturedTreePrefix && crown.metadata.segmentation
        && crown.metadata.sourceRef?.startsWith(capturedTreePrefix) && !next.has(tree.id) && !next.has("survey");
      crown.isVisible = !captured;
      const attachment = captured ? crown.position.y : crown.position.y - crown.scaling.y * 0.35;
      tree.grounded = ground !== undefined && ground < attachment;
      if (ground !== undefined && tree.grounded) {
        trunk.position.set(crown.position.x, (attachment + ground) / 2, crown.position.z);
        trunk.scaling.y = attachment - ground;
      }
      trunk.setEnabled(visibility.trees && tree.grounded);
    }
    shadows.update(poles, trees);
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
        if (conductor.id === selectedId) selectedStroke?.setPoints(conductor.placed);
        conductorsMoved = true;
      }
    }
    if (lines && conductorsMoved) {
      const paths = conductors.flatMap(group => group.placed);
      CreateLineSystem("network-conductors", { instance: lines, lines: paths });
      visibleLines?.setPoints(paths);
      alignPoleHeads();
    }
    placeTrunks(next, force);
    offsets = next;
  }

  function clear() {
    reviewStroke?.dispose(false, true);
    reviewStroke = undefined;
    selectedStroke?.dispose(false, true);
    selectedStroke = undefined;
    for (const { crown, trunk } of trees) {
      crown.dispose();
      trunk.dispose();
    }
    trees.length = 0;
    groundControls.length = 0;
    for (const pole of poles) pole.dispose();
    poles = [];
    for (const head of poleHeads.values()) head.dispose();
    poleHeads.clear();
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
        const model = hasMeasuredCrown(asset) ? undefined : inventoryTreeModel(asset);
        const envelope = hasMeasuredCrown(asset) ? treeEnvelope(frame, asset) : {
          center: frame.toWorld({ longitude: asset.location.lon, latitude: asset.location.lat }),
          size: new Vector3(model!.diameter, model!.crownHeight, model!.diameter),
        };
        const tree = treeTemplate.createInstance(`network-tree:${asset.assetId}`);
        tree.isPickable = true;
        tree.metadata = { assetId: asset.assetId, regionId: asset.regionId, kind: asset.kind,
          sourceRef: asset.sourceRef, representation: model ? "inventory-model" : "measured-envelope", segmentation: asset.segmentation };
        instances.set(tree, { id, origin: envelope.center, kind: asset.kind });
        tree.scaling.set(Math.abs(envelope.size.x), Math.abs(envelope.size.y), Math.abs(envelope.size.z));
        tree.setEnabled(visibility.trees);
        const bounds = model ? undefined : boundsTemplate.createInstance(`network-tree-bounds:${asset.assetId}`);
        if (bounds) {
          bounds.parent = tree;
          bounds.isPickable = false;
          bounds.setEnabled(visibility.treeBounds);
        }
        const trunk = trunkTemplate.createInstance(`network-tree-trunk:${asset.assetId}`);
        const radius = Math.max(0.08, Math.min(0.35, Math.min(tree.scaling.x, tree.scaling.z) * 0.045));
        trunk.scaling.set(radius, 1, radius);
        // Stable orientation through rebases, previews and catalog refreshes.
        trunk.rotation.y = (asset.location.lon * 10000 + asset.location.lat * 17000) % (2 * Math.PI);
        trunk.isPickable = true;
        trunk.metadata = tree.metadata;
        instances.set(trunk, { id, kind: asset.kind });
        trees.push({ id, crown: tree, bounds, trunk, grounded: false, centerHeight: model?.centerHeight });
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
      const marker = poleHeadTemplate.createInstance(`network-pole-head:${asset.assetId}`);
      marker.isPickable = true;
      marker.setEnabled(visibility.poles);
      instances.set(marker, { id, origin: top, kind: asset.kind });
      poleHeads.set(asset.assetId, marker);
    }
    if (conductors.length) {
      const paths = conductors.flatMap(group => group.placed);
      lines = CreateLineSystem("network-conductors", { lines: paths, updatable: true, useVertexAlpha: false }, scene);
      lines.isPickable = true;
      lines.isVisible = false;
      lines.setEnabled(visibility.lines);
      visibleLines = CreateGreasedLine("network-conductor-strokes", { points: paths, updatable: true }, {
        color: lineColor, materialType: GreasedLineMeshMaterialType.MATERIAL_TYPE_SIMPLE, sizeAttenuation: true,
        width: strokeWidth / scene.getEngine().getHardwareScalingLevel(),
      }, scene);
      visibleLines.isPickable = false;
      visibleLines.renderingGroupId = NETWORK_RENDERING_GROUP;
      if (visibleLines.material) visibleLines.material.zOffset = -1;
      visibleLines.setEnabled(visibility.lines);
      highlightSpan();
    }
    place(offsets, true);
    alignPoleHeads();
    displayBounds();
    highlightReview();
    measurement.update();
  }

  return {
    isVisible,
    treeCenter(id: TwinSceneObjectId) {
      const tree = trees.find(item => item.id === id);
      if (!tree) return;
      const { east, up, north } = offsets.get(id) ?? IMPORTED_POSITION;
      return frame.toCoordinate(tree.crown.position.subtract(new Vector3(east, up, north)));
    },
    setCapturedSurvey(survey: { datasetId: string; version: string } | null) {
      const prefix = survey ? `point-cloud:${survey.datasetId}:${survey.version}:tree:` : undefined;
      if (capturedTreePrefix === prefix) return;
      capturedTreePrefix = prefix;
      placeTrunks(offsets, true);
    },
    setShadowsVisible: shadows.setVisible,
    setMeasurement: measurement.setMeasurement,
    setReview(next: RiskReview | undefined, color: Color3) {
      review = next;
      reviewColor = color;
      if (next?.treeIds.size) {
        reviewBounds ??= createBoundsTemplate("review-crown-template");
        reviewBounds.color = color;
      }
      displayBounds();
      if (!next?.treeIds.size) {
        reviewBounds?.dispose();
        reviewBounds = undefined;
      }
      highlightReview();
    },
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
      shadows.setVisibility(next);
      displayBounds();
      reviewStroke?.setEnabled(next.lines);
      for (const { crown, trunk, grounded } of trees) {
        crown.setEnabled(next.trees);
        trunk.setEnabled(next.trees && grounded);
      }
      for (const pole of poles) pole.setEnabled(next.poles);
      for (const head of poleHeads.values()) head.setEnabled(next.poles);
      lines?.setEnabled(next.lines);
      visibleLines?.setEnabled(next.lines);
      selectedStroke?.setEnabled(next.lines);
      measurement.update();
    },
    setSelected(id?: TwinSceneObjectId) {
      if (selectedId === id) return;
      selectedId = id;
      highlightSpan();
    },
    setColors(poleColor: Color3, conductorColor: Color3, treeColor: Color3 = poleColor, trunkColor: Color3 = treeColor, selectionColor: Color3 = poleColor, width = 2.6) {
      strokeWidth = width;
      if (visibleLines?.greasedLineMaterial) visibleLines.greasedLineMaterial.width = width / scene.getEngine().getHardwareScalingLevel();
      outlineColor = selectionColor;
      if (selectedStroke?.greasedLineMaterial) selectedStroke.greasedLineMaterial.color = selectionColor;
      treeMaterial.emissiveColor.copyFrom(treeColor);
      boundsTemplate.color.copyFrom(treeColor);
      trunkMaterial.diffuseColor.copyFrom(trunkColor);
      trunkColor.scaleToRef(0.42, trunkMaterial.emissiveColor);
      material.diffuseColor.copyFrom(poleColor);
      poleColor.scaleToRef(0.44, material.emissiveColor);
      lineColor = conductorColor.clone();
      if (visibleLines?.greasedLineMaterial) visibleLines.greasedLineMaterial.color = lineColor;
    },
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      shadows.dispose();
      measurement.dispose();
      clear();
      reviewBounds?.dispose();
      boundsTemplate.dispose();
      trunkTemplate.dispose();
      trunkMaterial.dispose();
      treeTemplate.dispose();
      treeMaterial.dispose();
      poleHeadTemplate.dispose();
      template.dispose();
      material.dispose();
      assets = EMPTY_NETWORK_ASSETS;
    },
  };
}
