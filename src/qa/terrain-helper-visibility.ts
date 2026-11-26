// Read-only QA evidence, never a second pose or simulation authority.
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Pick } from '@babylonjs/core/Culling/ray.core';
import type { Scene } from '@babylonjs/core/scene';

export function inspectQaHelperMesh(scene: Scene | null) {
  const root = scene?.getTransformNodeByName('digging-helper'), camera = scene?.activeCamera;
  if (!scene || scene.isDisposed || !root || !camera) return null;
  const engine = scene.getEngine(), width = engine.getRenderWidth(), height = engine.getRenderHeight();
  const viewport = camera.viewport.toGlobal(width, height);
  const meshes = root.getChildMeshes().filter(m => m.isEnabled() && m.isVisible && m.visibility > 0 && (m.material?.alpha ?? 1) > 0);
  const samples = meshes.filter(m => ['helper-head', 'helper-jacket', 'helper-crown'].includes(m.name)).map(mesh => {
    mesh.computeWorldMatrix(true);
    const p = Vector3.Project(mesh.getBoundingInfo().boundingBox.centerWorld, Matrix.Identity(), scene.getTransformMatrix(), viewport);
    const inFrame = [p.x, p.y, p.z].every(Number.isFinite) && p.x >= 0 && p.x < width && p.y >= 0 && p.y < height && p.z >= 0 && p.z <= 1;
    // Babylon picking consumes hardware-scaled coordinates. Sample the actual
    // model, including occluders, rather than equating state with visibility.
    const scale = engine.getHardwareScalingLevel();
    const hit = inFrame ? Pick(scene, p.x * scale, p.y * scale,
      m => m.isEnabled() && m.isVisible && m.visibility > 0 && (m.material?.alpha ?? 1) > 0) : null;
    return { name: mesh.name, x: p.x, y: p.y, inFrame, firstHit: hit?.pickedMesh?.name ?? null,
      unobstructed: !!hit?.pickedMesh?.isDescendantOf(root) };
  });
  return { sceneId: scene.uid, nodeId: root.uniqueId, enabled: root.isEnabled(), disposed: root.isDisposed(),
    position: { x: root.position.x, y: root.position.y, z: root.position.z }, meshCount: meshes.length,
    inFrame: samples.some(p => p.inFrame), unobstructedSamples: samples.filter(p => p.unobstructed).length,
    samples, renderSize: { width, height } };
}
