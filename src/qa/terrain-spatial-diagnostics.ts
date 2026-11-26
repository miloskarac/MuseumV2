// Read-only, QA-only observations. Never feeds positions or commands into play.
import { resolveRoom1TerrainGeometry } from '../game/terrain-room1-adapter.ts';
import { createTerrainRuntimeContext } from '../app/terrain-runtime.ts';
import type { TerrainRuntime } from '../app/terrain-runtime.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';
import { PLAYER_RADIUS, WALK_SPEED, isWalkable } from '../game/navigation.ts';
import { TERRAIN_SETTLING_V1 } from '../game/terrain-movement.ts';

export function inspectTerrainSpatial(save: TerrainGameSave, runtime: TerrainRuntime) {
  const { position, supportY, swing } = runtime.player;
  const context = createTerrainRuntimeContext(save), geometry = resolveRoom1TerrainGeometry(save)?.geometry;
  const block = swing?.target.block, surfaceY = block && geometry?.surfaceHeight(block.columnId);
  const feetY = position.y - TERRAIN_SETTLING_V1.footOffset;
  const targetCell = block && resolveRoom1TerrainGeometry(save)?.site.cells.find(c => c.id === block.columnId);
  const half = geometry ? resolveRoom1TerrainGeometry(save)!.site.grid.tileSize / 2 : 0;
  // Closest point on the authoritative block top used by footprint reach.
  const contactPoint = targetCell && surfaceY != null ? {
    x: Math.max(targetCell.x - half, Math.min(position.x, targetCell.x + half)),
    y: surfaceY, z: Math.max(targetCell.z - half, Math.min(position.z, targetCell.z + half)),
  } : null;
  const obstacles = context.obstacles.map((bounds, index) => {
    const distance = Math.hypot(position.x - Math.max(bounds.minX, Math.min(position.x, bounds.maxX)),
      position.z - Math.max(bounds.minZ, Math.min(position.z, bounds.maxZ)));
    return { index, bounds, distance, clearance: distance - PLAYER_RADIUS };
  });
  return { position, supportY, feetY, radius: PLAYER_RADIUS, support: geometry?.support(position),
    captured: swing?.target ?? null, surfaceY: surfaceY ?? null,
    swingElapsed: swing?.elapsed ?? null, contacted: swing?.contacted ?? null,
    contactPoint, contactDistance3d: contactPoint ? Math.hypot(contactPoint.x - position.x, contactPoint.y - feetY, contactPoint.z - position.z) : null,
    horizontalDistance: block ? geometry?.horizontalDistance(block.columnId, position) : null,
    supportReach: block ? geometry?.withinReach(block.columnId, position) : null,
    actualFeetReach: block ? geometry?.withinReach(block.columnId, position, feetY) : null,
    playerContactReach: block ? geometry!.withinPlayerReach(block.columnId, position)
      && geometry!.withinPlayerReach(block.columnId, position, feetY) : null,
    // These rectangles belong to museum/camp navigation. Pit movement uses
    // its own five walls; never mislabel the unused camp array as pit collision.
    collisionModel: context.movement ? 'pit-walls-and-ladder' : save.room,
    obstacles: context.movement ? null : obstacles,
    bounds: context.movement ? { ...context.bounds, minZ: context.movement.geometry.pitBounds.minZ } : context.bounds,
    probes: Object.fromEntries([['left', -1, 0], ['right', 1, 0], ['back', 0, -1], ['front', 0, 1]].map(([name, x, z]) => {
      const point = { x: position.x + Number(x) * WALK_SPEED * .05, z: position.z + Number(z) * WALK_SPEED * .05 };
      return [name, { point, walkable: context.movement?.walkable(point)
        ?? isWalkable(point, save.room, context.obstacles, context.bounds) }];
    })) };
}
