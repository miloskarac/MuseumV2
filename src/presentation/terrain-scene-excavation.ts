import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Shapes } from './shapes.ts';
import { FOSSIL_PROFILES, drawFossilProfile } from './fossil-profiles.ts';
import type { TerrainPresentationView } from './terrain-views.ts';

export type NativeSiteView = TerrainPresentationView['sites'][number];
export type NativeFindView = TerrainPresentationView['fossils']['finds'][number];
export type NativeMaterial = (name: string, hex: string, sheen?: number) => StandardMaterial;
const colors = ['#dec091', '#b78a61', '#886649', '#665345'];
// Historical appearance only; never a material/durability or maximum-depth rule.
export const nativeSoilColor = (layer: number) => colors[Math.floor(Math.max(0, layer) / 2) % colors.length];
export const terrainMeshKey = (siteId: string, columnId: string, layer: number) => `${siteId}/${columnId}/${layer}`;

export function buildNativeTerrainSurface(shape: Shapes, material: NativeMaterial,
  initial: Pick<NativeSiteView, 'id' | 'grid' | 'cells' | 'terrain'>) {
  if (!initial.terrain) throw Error('Unmaterialized terrain cannot be rendered as a pit');
  const meshes = new Map<string, Mesh>();
  const soil = colors.map((hex, i) => material(`native-soil-${i}`, hex));
  const seams = soil.map((m, i) => { const s = m.clone(`native-seam-${i}`); s.diffuseColor = m.diffuseColor.scale(0.78); return s; });
  for (const column of initial.terrain.columns) {
    const cell = initial.cells.find(c => c.id === column.id)!;
    for (const layer of column.layers) {
      const key = terrainMeshKey(initial.id, column.id, layer.index), color = Math.floor(layer.index / 2) % colors.length;
      const mesh = shape.box(`native-soil:${key}`, [initial.grid.tileSize - 0.022, layer.geometry.height, initial.grid.tileSize - 0.022],
        [cell.x, layer.geometry.centerY, cell.z], soil[color]);
      mesh.metadata = { siteId: initial.id, columnId: column.id, layer: layer.index };
      meshes.set(key, mesh);
      if (cell.row === 0) {
        const seam = shape.box('soil-front-seam', [initial.grid.tileSize - 0.024, 0.018, 0.006],
          [0, -layer.geometry.height / 2 + 0.009, -(initial.grid.tileSize - 0.022) / 2 - 0.003], seams[color]);
        seam.parent = mesh;
      }
    }
  }
  function update(site: Pick<NativeSiteView, 'id' | 'terrain'>) {
    if (site.id !== initial.id || !site.terrain) throw Error('Terrain geometry requires a location rebuild');
    for (const column of site.terrain.columns) for (const layer of column.layers) {
      const mesh = meshes.get(terrainMeshKey(site.id, column.id, layer.index));
      if (!mesh) throw Error('Terrain contract changed without a scene rebuild');
      const height = layer.geometry.height - (layer.index === column.completedLayers ? column.dentDepth : 0);
      mesh.setEnabled(layer.state !== 'removed');
      mesh.scaling.set(1, height / layer.geometry.height, 1);
      mesh.position.y = layer.geometry.bottomY + height / 2;
      mesh.metadata = { ...mesh.metadata, state: layer.state, damage: layer.damage, active: layer.active };
    }
  }
  update(initial);
  return { meshes, update };
}

export function buildNativeFinds(shape: Shapes, material: NativeMaterial, site: NativeSiteView,
  initial: readonly NativeFindView[], exhibits: TerrainPresentationView['museum']['exhibits']) {
  const bone = material('native-find-bone', '#f5edd5'), shade = material('native-find-shade', '#d4c29b');
  const recess = material('native-find-recess', '#53665a');
  const meshes = new Map<string, Mesh[]>();
  for (const find of initial.filter(f => f.siteId === site.id)) {
    const facets = FOSSIL_PROFILES[find.definition.groupId as keyof typeof FOSSIL_PROFILES];
    if (!facets) throw Error(`Unsupported fossil profile: ${find.definition.groupId}`);
    const cells = site.cells.filter(c => find.exposure.coverage.some(p => p.columnId === c.id));
    const left = Math.min(...cells.map(c => c.x)) - site.grid.tileSize / 2;
    const right = Math.max(...cells.map(c => c.x)) + site.grid.tileSize / 2;
    const front = Math.min(...cells.map(c => c.z)) - site.grid.tileSize / 2;
    const back = Math.max(...cells.map(c => c.z)) + site.grid.tileSize / 2;
    const points = facets.flatMap(f => f.points), minX = Math.min(...points.map(p => p[0])), maxX = Math.max(...points.map(p => p[0]));
    const minY = Math.min(...points.map(p => p[1])), maxY = Math.max(...points.map(p => p[1]));
    const normal = Math.min((right - left - 0.18) / (maxX - minX), (back - front - 0.18) / (maxY - minY));
    const rotated = Math.min((right - left - 0.18) / (maxY - minY), (back - front - 0.18) / (maxX - minX));
    const scale = Math.max(normal, rotated), onSlab = exhibits.find(e => e.id === find.exhibitId)!.mode === 'whole';
    meshes.set(find.id, facets.map((facet, index) => shape.facet(`native-find:${find.id}:${index}`, facet.points.map(([x, y]) => {
      const dx = (x - (minX + maxX) / 2) * scale, dz = (y - (minY + maxY) / 2) * scale;
      return rotated > normal ? [dz, -dx] : [dx, dz];
    }), onSlab ? 0.025 : facet.tone === 'bone' ? 0.065 : 0.006,
    [(left + right) / 2, onSlab ? index * 0.001 : facet.tone === 'bone' ? 0 : 0.067, (front + back) / 2],
    { bone, shade, recess }[facet.tone], (x, z) => find.exposure.heightAt(x + (left + right) / 2, z + (front + back) / 2))));
  }
  function update(finds: readonly NativeFindView[]) {
    for (const find of finds) for (const mesh of meshes.get(find.id) ?? []) {
      mesh.setEnabled(find.visibleInPit);
      mesh.metadata = { discoveryId: find.id, siteId: find.siteId, status: find.status,
        cleaningProgress: find.cleaning.progress, custody: find.custody };
    }
  }
  update(initial); return { meshes, update };
}

// Canvas-only artwork seam for the later UI adapter; no brushing or collection
// authority. Uses the same intact profiles and full-tray dirt overlay as C.26.
export function drawNativeCleaning(context: CanvasRenderingContext2D, width: number, height: number,
  find: NativeFindView, cleaning: TerrainPresentationView['fossils']['cleaning']) {
  const key = find.definition.groupId as keyof typeof FOSSIL_PROFILES;
  if (!FOSSIL_PROFILES[key]) return false;
  const { columns, rows } = cleaning;
  context.clearRect(0, 0, width, height); context.fillStyle = '#3d5b50'; context.fillRect(0, 0, width, height);
  context.save(); context.scale(width / columns, height / rows); drawFossilProfile(context, key);
  if (!find.collected) {
    const cleaned = new Set(find.cleaning.mask);
    for (let index = 0; index < columns * rows; index++) if (!cleaned.has(index)) {
      const x = index % columns, y = Math.floor(index / columns);
      context.fillStyle = '#b38e5e'; context.fillRect(x, y, 1.01, 1.01);
      context.fillStyle = index % 3 ? '#c7a779' : '#9e7a50'; context.beginPath();
      context.ellipse(x + 0.25 + index % 3 * 0.19, y + 0.45, 0.07, 0.045, 0, 0, Math.PI * 2); context.fill();
    }
  }
  context.restore(); return true;
}
