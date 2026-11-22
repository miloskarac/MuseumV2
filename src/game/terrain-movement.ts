// Inactive excavation-only adapter. Navigation remains horizontal; support is
// derived independently of dig eligibility. No jump, slope gate or physics state.
import { isWalkable, movePlayer, ROOM_BOUNDS, WALK_SPEED } from './navigation.ts';
import type { Point } from './navigation.ts';
import { finiteTerrainPoint, TERRAIN_SUPPORT_V1 } from './terrain-geometry.ts';
import type { TerrainGeometry } from './terrain-geometry.ts';
import { resolveRoom1TerrainGeometry } from './terrain-room1-adapter.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';

export type TerrainPlayerPose = Point & { y: number };
export const TERRAIN_SETTLING_V1 = Object.freeze({ footOffset: 0.04, descentSpeed: 3.5 });

// Same placement rule as world.placePlayer: rise immediately, settle downward,
// and snap to support when restoring/placing with a zero-duration frame.
export function settleTerrainPlayerY(supportY: number, previousY: number, seconds: number): number | null {
  if (![supportY, previousY, seconds].every(Number.isFinite) || seconds < 0) return null;
  const target = supportY + TERRAIN_SETTLING_V1.footOffset;
  const y = seconds > 0 ? Math.max(target, previousY - seconds * TERRAIN_SETTLING_V1.descentSpeed) : target;
  return Number.isFinite(y) ? y : null;
}

export function createTerrainMovement(geometry: TerrainGeometry, walkRate = 1) {
  if (!geometry || ![1, 1.2].includes(walkRate)) return null;
  const edge = geometry.pitBounds, gap = TERRAIN_SUPPORT_V1.ladderHalfWidth;
  // Same five walls and near-apron bound as navigation.ts, resolved for this grid.
  const bounds = Object.freeze({ ...ROOM_BOUNDS, minZ: edge.minZ });
  const obstacles = [
    { ...edge, maxX: edge.minX + 0.05 }, { ...edge, minX: edge.maxX - 0.05 }, { ...edge, maxZ: edge.minZ + 0.05 },
    { ...edge, minZ: edge.maxZ - 0.05, maxX: geometry.ladderX - gap },
    { ...edge, minZ: edge.maxZ - 0.05, minX: geometry.ladderX + gap },
  ];
  const walkable = (p: Point) => finiteTerrainPoint(p) && isWalkable(p, 'excavation', obstacles, bounds);
  const step = (pose: TerrainPlayerPose, direction: Point, seconds: number) => {
    if (!finiteTerrainPoint(pose) || !Number.isFinite(pose.y) || !walkable(pose) || !finiteTerrainPoint(direction)
      || Math.hypot(direction.x, direction.z) > 1 + 1e-9 || !Number.isFinite(seconds) || seconds < 0) return null;
    const position = movePlayer(pose, direction, seconds, 'excavation', obstacles, bounds, WALK_SPEED * walkRate);
    const supportY = geometry.groundHeight(position)!;
    const y = settleTerrainPlayerY(supportY, pose.y, seconds);
    return y === null ? null : { position: { x: position.x, z: position.z, y }, supportY,
      moving: Math.hypot(position.x - pose.x, position.z - pose.z) > 0.0001 };
  };
  return Object.freeze({ geometry, walkable, step });
}

export function resolvePlayerTerrainMovement(value: unknown) {
  const resolved = resolveRoom1TerrainGeometry(value);
  if (!resolved) return null;
  const save = value as TerrainGameSave, { site, view, geometry } = resolved;
  if (save.room !== 'excavation' || save.world.location.kind !== 'site-pit' || save.world.location.siteId !== site.id
    || !view.siteAccess(site.id).owned || site.requires && !save.closedSites.includes(site.requires)) return null;
  // Recovered/cleared soil never prevents walking toward the exit.
  return createTerrainMovement(geometry, view.effects.walk);
}
