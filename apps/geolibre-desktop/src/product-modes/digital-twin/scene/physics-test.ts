import HavokPhysics from "@babylonjs/havok";
import havokWasmUrl from "@babylonjs/havok/lib/esm/HavokPhysics.wasm?url";
import "@babylonjs/core/Physics/joinedPhysicsEngineComponent";
import "@babylonjs/core/Physics/v2/physicsEngineComponent";
import "@babylonjs/core/Culling/ray";
import { HavokPlugin } from "@babylonjs/core/Physics/v2/Plugins/havokPlugin";
import { PhysicsAggregate } from "@babylonjs/core/Physics/v2/physicsAggregate";
import { PhysicsShapeType, PhysicsMotionType, PhysicsPrestepType } from "@babylonjs/core/Physics/v2/IPhysicsEnginePlugin";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { TwinLocalFrame } from "./camera";
import type { TerrainSurface } from "./terrain/terrain";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointerDragBehavior } from "@babylonjs/core/Behaviors/Meshes/pointerDragBehavior";
import { PointerEventTypes } from "@babylonjs/core/Events/pointerEvents";
import type { Scene } from "@babylonjs/core/scene";
import { tokenColor } from "./reference-grid";

let havok: ReturnType<typeof HavokPhysics> | undefined;
export function loadTestPhysics() {
  havok ??= HavokPhysics({ locateFile: () => havokWasmUrl }).catch(error => {
    havok = undefined;
    throw error;
  });
  return havok;
}

/** Local native physics experiment with a collider sampled from the visible ground. */
export function createPhysicsTest(scene: Scene, instance: Awaited<ReturnType<typeof HavokPhysics>>, canvas: HTMLCanvasElement, frame: TwinLocalFrame, terrain?: TerrainSurface) {
  const plugin = new HavokPlugin(true, instance);
  scene.enablePhysics(new Vector3(0, -9.81, 0), plugin);
  const groundHeight = (x: number, z: number) => {
    const location = frame.toCoordinate(new Vector3(x, 0, z));
    return (terrain?.sample(location.longitude, location.latitude) ?? frame.origin.elevation ?? 0) - (frame.origin.elevation ?? 0);
  };
  const ground = CreateGround("physics-test-ground", { width: 400, height: 400, subdivisions: 64, updatable: true }, scene);
  const vertices = ground.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < vertices.length; i += 3) vertices[i + 1] = groundHeight(vertices[i], vertices[i + 2]);
  ground.updateVerticesData(VertexBuffer.PositionKind, vertices, true);
  ground.isVisible = false;
  ground.isPickable = false;
  const box = CreateBox("physics-test-box", { size: 6 }, scene);
  box.position.set(0, groundHeight(0, 0) + 6, 0);
  const sphere = CreateSphere("physics-test-sphere", { diameter: 4, segments: 32 }, scene);
  sphere.position.set(0.5, groundHeight(0.5, 0) + 16, 0);
  const light = new HemisphericLight("physics-test-light", new Vector3(-1, 2, -1), scene);
  light.intensity = 1.2;
  const materials = [box, sphere].map(mesh => {
    const material = new StandardMaterial(`${mesh.name}-material`, scene);
    mesh.material = material;
    return material;
  });
  const updateTheme = () => {
    materials.forEach((material, i) => {
      material.diffuseColor = tokenColor(canvas, i === 0 ? "--primary" : "--destructive");
      material.emissiveColor = material.diffuseColor.scale(0.15);
    });
  };
  updateTheme();
  const floorBody = new PhysicsAggregate(ground, PhysicsShapeType.MESH, { mass: 0, friction: 0.6 }, scene);
  const boxBody = new PhysicsAggregate(box, PhysicsShapeType.BOX, { mass: 8, friction: 0.6, restitution: 0.25 }, scene);
  const sphereBody = new PhysicsAggregate(sphere, PhysicsShapeType.SPHERE, { mass: 2, friction: 0.4, restitution: 0.6 }, scene);
  sphereBody.body.setLinearVelocity(new Vector3(1, 0, 0));
  sphereBody.body.setLinearDamping(0.15);
  sphereBody.body.setAngularDamping(0.4);
  let dragging: string | null = null;
  const dragBehaviors = [boxBody, sphereBody].map((aggregate, i) => {
    const mesh = i === 0 ? box : sphere;
    const body = aggregate.body;
    const drag = new PointerDragBehavior();
    drag.dragButtons = [0];
    drag.dragDeltaRatio = 1;
    drag.updateDragPlane = false;
    drag.useObjectOrientationForDragging = false;
    drag.detachCameraControls = true;
    // Keep the entire rotated object above the imagery and inside the test floor.
    drag.validateDrag = target => {
      const halfHeight = mesh.getBoundingInfo().boundingBox.extendSizeWorld.y;
      target.y = Math.max(groundHeight(target.x, target.z) + halfHeight, target.y);
      target.x = Math.max(-190, Math.min(190, target.x));
      target.z = Math.max(-190, Math.min(190, target.z));
      return true;
    };
    drag.onDragStartObservable.add(() => {
      dragging = i === 0 ? "box" : "sphere";
      canvas.style.cursor = "grabbing";
      body.setMotionType(PhysicsMotionType.ANIMATED);
      // ACTION moves a collidable body toward the cursor rather than teleporting it.
      body.setPrestepType(PhysicsPrestepType.ACTION);
      body.setLinearVelocity(Vector3.Zero());
      body.setAngularVelocity(Vector3.Zero());
    });
    drag.onDragEndObservable.add(() => {
      dragging = null;
      canvas.style.cursor = "grab";
      body.setMotionType(PhysicsMotionType.DYNAMIC);
      body.setPrestepType(PhysicsPrestepType.DISABLED);
      body.setLinearVelocity(Vector3.Zero());
      body.setAngularVelocity(Vector3.Zero());
    });
    mesh.addBehavior(drag);
    return drag;
  });
  const release = () => dragBehaviors.forEach(drag => { if (drag.dragging) drag.releaseDrag(); });
  const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") release(); };
  const visibility = () => { if (document.hidden) release(); };
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", visibility);
  canvas.addEventListener("keydown", keydown);
  const pointerObserver = scene.onPointerObservable.add(event => {
    if (event.type !== PointerEventTypes.POINTERMOVE || dragging) return;
    const mesh = event.pickInfo?.pickedMesh;
    canvas.style.cursor = mesh === box || mesh === sphere ? "grab" : "";
  });
  boxBody.body.setCollisionCallbackEnabled(true);
  sphereBody.body.setCollisionCallbackEnabled(true);
  const groundContacts = new Set<string>();
  let objectCollision = false;
  plugin.onCollisionObservable.add(event => {
    const bodies = [event.collider, event.collidedAgainst];
    if (bodies.includes(boxBody.body) && bodies.includes(sphereBody.body)) objectCollision = true;
    if (bodies.includes(floorBody.body)) {
      if (bodies.includes(boxBody.body)) groundContacts.add("box");
      if (bodies.includes(sphereBody.body)) groundContacts.add("sphere");
    }
  });
  const observer = scene.onAfterRenderObservable.add(() => {
    const position = (value: Vector3) => {
      const viewport = scene.activeCamera!.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
      const screen = Vector3.Project(value, Matrix.IdentityReadOnly, scene.getTransformMatrix(), viewport);
      return { x: value.x, y: value.y, z: value.z, screen: { x: screen.x, y: screen.y } };
    };
    canvas.dataset.physicsState = JSON.stringify({
      phase: "running", box: position(box.position), sphere: position(sphere.position),
      dragging, objectCollision, groundContacts: [...groundContacts],
    });
  });
  let disposed = false;
  return {
    updateTheme,
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      [box, sphere].forEach((mesh, i) => mesh.removeBehavior(dragBehaviors[i]));
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", visibility);
      canvas.removeEventListener("keydown", keydown);
      scene.onPointerObservable.remove(pointerObserver);
      canvas.style.cursor = "";
      scene.onAfterRenderObservable.remove(observer);
      [sphereBody, boxBody, floorBody].forEach(body => body.dispose());
      [sphere, box, ground].forEach(mesh => mesh.dispose());
      materials.forEach(material => material.dispose());
      light.dispose();
      scene.disablePhysicsEngine();
      canvas.dataset.physicsState = JSON.stringify({ phase: "idle" });
    },
  };
}
