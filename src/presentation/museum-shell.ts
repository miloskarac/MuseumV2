// Shared static hall geometry. No save, ownership, movement or scene lifecycle.
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Shapes } from './shapes';
export function buildMuseumShell(scene: Scene, shape: Shapes,
  palette: Record<'tealDark' | 'grout' | 'cream' | 'teal' | 'brass' | 'rim' | 'panel' | 'wood' | 'terracotta' | 'dark', StandardMaterial>
    & { tiles: StandardMaterial[]; greens: StandardMaterial[] },
  floor: { x: number; width: number; depth: number },
  decor: { door: { x: number; width: number }; bench: { x: number; z: number; width: number; depth: number };
    plants: readonly { x: number; z: number }[] }, onMesh: (mesh: Mesh) => void) {
  const { tealDark, grout, cream, teal, brass, rim, panel, wood, terracotta, dark, tiles, greens } = palette;
  const { door: FUTURE_ROOM_DOOR, bench: BENCH, plants: PLANTS } = decor;
      const { width, depth, x: centerX } = floor;
      const left = centerX - width / 2;
      shape.box('floor-foundation', [width + 0.3, 0.35, depth + 0.3], [centerX, -0.22, 0], tealDark);
      shape.box('floor-grout', [width, 0.08, depth], [centerX, -0.035, 0], grout);
      for (let x = 0; x < width; x++) {
        for (let z = 0; z < depth; z++) {
          shape.box('floor-tile', [0.978, 0.035, 0.978], [x + left + 0.5, 0.018, z - depth / 2 + 0.5], tiles[(x * 3 + z * 7) % tiles.length]);
        }
      }
      // Only the far walls are tall, leaving the player's route visible.
      shape.box('back-wall', [width + 0.3, 2.3, 0.25], [centerX, 1.1, 6.05], cream);
      shape.box('side-wall', [0.25, 2.3, depth + 0.3], [left - 0.05, 1.1, 0], cream);
      shape.box('back-skirting', [width, 0.4, 0.13], [centerX, 0.2, 5.85], teal);
      shape.box('side-skirting', [0.13, 0.4, 12], [left + 0.15, 0.2, 0], teal);
      shape.box('back-trim', [width, 0.05, 0.18], [centerX, 0.43, 5.85], brass);
      shape.box('side-trim', [0.18, 0.05, 12], [left + 0.15, 0.43, 0], brass);
      shape.beveledBox('back-wall-cap', [width + 0.3, 0.14, 0.3], [centerX, 2.24, 6.05], rim);
      shape.beveledBox('side-wall-cap', [0.3, 0.14, 12.3], [left - 0.05, 2.24, 0], rim);
      for (const [index, x] of [-14.9, -10.8, -6.7, -2.6, 1.5].entries()) {
        if (x - 1.35 < left) continue;
        if (Math.abs(x - FUTURE_ROOM_DOOR.x) < 1.35 + FUTURE_ROOM_DOOR.width / 2) continue;
        shape.beveledBox('wall-panel', [2.7, 1.12, 0.1], [x, 1.35, 5.88], rim);
        shape.box('panel-inset', [2.48, 0.9, 0.04], [x, 1.35, 5.81], panel);
        // Decorative shell/leaf motifs, not labeled specimens or extra exhibits.
        if (index === 1) {
          const spiral: [number, number, number][] = [];
          for (let i = 0; i <= 48; i++) {
            const angle = i / 48 * Math.PI * 4.5;
            const radius = 0.025 + i / 48 * 0.32;
            spiral.push([x + Math.cos(angle) * radius, 1.35 + Math.sin(angle) * radius, 5.765]);
          }
          shape.tube('shell-relief', spiral, 0.04, rim);
        } else {
          shape.tube('leaf-relief-stem', [[x - 0.65, 1.09, 5.765], [x + 0.65, 1.63, 5.765]], 0.035, rim);
          for (let i = 0; i < 5; i++) {
            const dx = -0.43 + i * 0.21;
            const y = 1.18 + i * 0.085;
            for (const side of [-1, 1]) {
              shape.tube('leaf-relief', [[x + dx, y, 5.765], [x + dx - 0.13, y + side * 0.18, 5.765]], 0.04, rim);
            }
          }
        }
      }

      shape.box('bench-underframe', [BENCH.width - 0.16, 0.12, BENCH.depth - 0.1], [BENCH.x, 0.47, BENCH.z], tealDark);
      for (let i = 0; i < 3; i++) {
        shape.beveledBox('bench-slat', [BENCH.width, 0.15, BENCH.depth / 3 - 0.025], [BENCH.x, 0.56, BENCH.z + (i - 1) * BENCH.depth / 3], wood);
      }
      for (const side of [-1, 1]) {
        shape.box('bench-leg', [0.15, 0.5, 0.55], [BENCH.x + side * 0.85, 0.26, BENCH.z], tealDark);
      }
      for (const plant of PLANTS) {
        shape.cylinder('plant-pot', 0.6, 0.65, 0.9, [plant.x, 0.34, plant.z], terracotta);
        shape.cylinder('pot-rim', 0.12, 0.91, 0.94, [plant.x, 0.61, plant.z], rim);
        shape.cylinder('pot-soil', 0.05, 0.77, 0.77, [plant.x, 0.65, plant.z], dark);
        for (let i = 0; i < 5; i++) {
          const angle = i * Math.PI * 2 / 5;
          const leaf = MeshBuilder.CreateSphere('leaf', { diameterX: 0.24, diameterY: 0.95, diameterZ: 0.4, segments: 3 }, scene);
          leaf.position.set(plant.x + Math.cos(angle) * 0.23, 1.04, plant.z + Math.sin(angle) * 0.23);
          leaf.material = greens[i % greens.length];
          leaf.isPickable = false;
          leaf.receiveShadows = true;
          leaf.convertToFlatShadedMesh();
          onMesh(leaf);
          leaf.rotation.z = -Math.cos(angle) * 0.42;
          leaf.rotation.x = Math.sin(angle) * 0.42;
        }
      }
}
