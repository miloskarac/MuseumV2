// Inactive, snapshot-based geometry shared by support, reach and presentation.
import { createSiteTerrain, validSiteTerrainState, resolveTerrainColumn, terrainColumnSurfaceHeight, terrainLayerGeometry, terrainSiteDepth } from './terrain.ts';
import type { SiteTerrainState } from './terrain.ts';
import type { Point } from './navigation.ts';

export type TerrainLayout = Readonly<{
  id: string;
  grid: Readonly<{ x: number; z: number; columns: number; rows: number; tileSize: number }>;
  interaction: Readonly<Point>;
  cells: readonly Readonly<Point & { id: string; row: number; column: number }>[];
}>;
export type TerrainAppearance = 'flat' | 'room1-two-hit-v1';
export const TERRAIN_SUPPORT_V1 = Object.freeze({ radius: 0.3, ladderHalfWidth: 0.6, ladderRun: 0.75,
  horizontalReach: 0.65, verticalScale: 1.1, verticalEpsilon: 1e-6 });
export const finiteTerrainPoint = (p: Point) => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);

export function createTerrainGeometry(state: SiteTerrainState, layout: TerrainLayout, appearance: TerrainAppearance) {
  if (!validSiteTerrainState(state)) return null;
  const terrain = createSiteTerrain(state?.contract, state?.columns);
  if (!terrain || !layout || layout.id !== terrain.contract.siteId || !layout.grid || !finiteTerrainPoint(layout.grid)
    || !finiteTerrainPoint(layout.interaction) || !Array.isArray(layout.cells)
    || !['flat', 'room1-two-hit-v1'].includes(appearance)) return null;
  const { x, z, columns, rows, tileSize } = layout.grid;
  if (!Number.isSafeInteger(columns) || columns < 1 || !Number.isSafeInteger(rows) || rows < 1
    || !Number.isFinite(tileSize) || tileSize <= 0 || columns * rows !== terrain.contract.columnIds.length
    || layout.cells.length !== terrain.contract.columnIds.length) return null;
  const edge = { minX: x - columns * tileSize / 2, maxX: x + columns * tileSize / 2,
    minZ: z - rows * tileSize / 2, maxZ: z + rows * tileSize / 2 };
  if (!Object.values(edge).every(Number.isFinite) || edge.minX >= edge.maxX || edge.minZ >= edge.maxZ
    || layout.interaction.x - TERRAIN_SUPPORT_V1.ladderHalfWidth < edge.minX
    || layout.interaction.x + TERRAIN_SUPPORT_V1.ladderHalfWidth > edge.maxX) return null;
  const slots = new Set<string>(), ids = new Set<string>();
  for (const cell of layout.cells) {
    if (!cell || !finiteTerrainPoint(cell) || !terrain.contract.columnIds.includes(cell.id) || ids.has(cell.id)
      || !Number.isSafeInteger(cell.row) || cell.row < 0 || cell.row >= rows
      || !Number.isSafeInteger(cell.column) || cell.column < 0 || cell.column >= columns
      || slots.has(`${cell.row}/${cell.column}`)
      || Math.abs(cell.x - (edge.minX + (cell.column + 0.5) * tileSize)) > 1e-9
      || Math.abs(cell.z - (edge.minZ + (cell.row + 0.5) * tileSize)) > 1e-9) return null;
    ids.add(cell.id); slots.add(`${cell.row}/${cell.column}`);
  }
  // A named appearance contract must never interpret future resistance as hits.
  if (appearance === 'room1-two-hit-v1' && terrain.contract.layers.some(l => l.durability !== 2 || l.materialId !== 'legacy-soil')) return null;
  const cells = layout.cells.map(c => Object.freeze({ ...c })), ladderX = layout.interaction.x;
  const depth = Object.freeze(terrainSiteDepth(terrain));
  if (appearance === 'room1-two-hit-v1' && !Number.isFinite(depth.totalDepth * depth.layerCount)) return null;
  const column = (id: string) => {
    const value = resolveTerrainColumn(terrain, id);
    if (!value) return null;
    const physicalY = terrainColumnSurfaceHeight(terrain, id)!;
    const cleared = value.completedLayers === depth.layerCount;
    const dent = !cleared && appearance === 'room1-two-hit-v1' ? Math.min(1, Math.floor(value.damage + 1e-9)) * 0.1 : 0;
    // Keep the historical multiplication order for Room 1 compatibility.
    const surfaceY = appearance === 'flat' ? physicalY : cleared ? depth.floorY
      : depth.floorY * (value.completedLayers + dent) / depth.layerCount;
    return { ...value, cleared, physicalY, surfaceY, dentDepth: physicalY - surfaceY };
  };
  const surfaceHeight = (id: string) => column(id)?.surfaceY ?? null;
  const support = (position: Point) => {
    if (!finiteTerrainPoint(position)) return null;
    // Preserve the legacy center-distance comparison, including floating-point
    // behavior at the rim; edge subtraction can classify that boundary differently.
    if (Math.abs(position.x - x) >= columns * tileSize / 2 || position.z <= edge.minZ || position.z >= edge.maxZ)
      return { height: 0, soilY: 0, ladderY: null, rim: true, columnIds: [] as string[] };
    const half = tileSize / 2 + TERRAIN_SUPPORT_V1.radius;
    const overlapping = cells.filter(c => Math.abs(c.x - position.x) < half && Math.abs(c.z - position.z) < half);
    const soilY = Math.max(depth.floorY, ...overlapping.map(c => surfaceHeight(c.id)!));
    const ladderY = Math.abs(position.x - ladderX) < TERRAIN_SUPPORT_V1.ladderHalfWidth
      ? depth.floorY * Math.min(1, (edge.maxZ - position.z) / TERRAIN_SUPPORT_V1.ladderRun) : null;
    return { height: Math.max(soilY, ladderY ?? depth.floorY), soilY, ladderY, rim: false, columnIds: overlapping.map(c => c.id) };
  };
  const groundHeight = (p: Point) => support(p)?.height ?? null;
  const horizontalDistance = (id: string, p: Point) => {
    const cell = cells.find(c => c.id === id);
    return !cell || !finiteTerrainPoint(p) ? Infinity : Math.hypot(Math.max(0, Math.abs(p.x - cell.x) - tileSize / 2),
      Math.max(0, Math.abs(p.z - cell.z) - tileSize / 2));
  };
  const withinReach = (id: string, p: Point, feetY = groundHeight(p)) => {
    const y = surfaceHeight(id);
    return y !== null && feetY !== null && Number.isFinite(feetY) && horizontalDistance(id, p) <= TERRAIN_SUPPORT_V1.horizontalReach
      && Math.abs(y - feetY) <= terrain.contract.layerHeight * TERRAIN_SUPPORT_V1.verticalScale + TERRAIN_SUPPORT_V1.verticalEpsilon;
  };
  // Player contact spends one reach budget across both axes. The historical
  // independent caps allowed a full horizontal reach AND a full step downward.
  // Keep those same intercepts: level edge reach and close downward reach.
  const withinPlayerReach = (id: string, p: Point, feetY = groundHeight(p)) => {
    if (!withinReach(id, p, feetY)) return false;
    // A subsurface layer must be approached from inside the pit. At the ladder
    // lip the distance can be nearly zero while the player is still on the rim;
    // an ellipse alone therefore permits damaging a lower layer from outside.
    // Use physical completed-layer geometry, not the cosmetic first-hit dent.
    if (support(p)!.rim && column(id)!.physicalY < depth.topY) return false;
    const verticalReach = terrain.contract.layerHeight * TERRAIN_SUPPORT_V1.verticalScale + TERRAIN_SUPPORT_V1.verticalEpsilon;
    return Math.hypot(horizontalDistance(id, p) / TERRAIN_SUPPORT_V1.horizontalReach,
      (surfaceHeight(id)! - feetY!) / verticalReach) <= 1;
  };
  const neighbors = (id: string) => {
    const cell = cells.find(c => c.id === id);
    return !cell ? null : cells.filter(c => Math.abs(c.row - cell.row) + Math.abs(c.column - cell.column) === 1)
      .map(c => ({ columnId: c.id, surfaceDelta: surfaceHeight(c.id)! - surfaceHeight(id)!,
        physicalDelta: terrainColumnSurfaceHeight(terrain, c.id)! - terrainColumnSurfaceHeight(terrain, id)! }));
  };
  return Object.freeze({ terrain, depth, pitBounds: Object.freeze(edge), ladderX, column, surfaceHeight, support, groundHeight,
    horizontalDistance, withinReach, withinPlayerReach, neighbors, layer: (index: number) => terrainLayerGeometry(terrain.contract, index) });
}
export type TerrainGeometry = NonNullable<ReturnType<typeof createTerrainGeometry>>;
