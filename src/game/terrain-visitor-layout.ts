// Inactive Room 1 visitor geometry. Missing C.1 furniture/queue metadata captured
// from schema 26 at bdcbbd9; existing frozen floor, stands and cashier are reused.
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { resolveTerrainRoom1 } from './terrain-room1-adapter.ts';
import { footprint } from './navigation.ts';
import type { Point } from './navigation.ts';

export const ROOM1_VISITOR_LAYOUT_V1 = freeze({
  door: { x: 3.8, z: -5.3 }, cashier: { x: 5.3, z: -1.6, width: 1.8, depth: 0.8 },
  cash: { x: 6.85, z: -1.6, width: 0.9, depth: 0.9, pickupRadius: 1.1 },
  posts: [{ x: 2.5999999999999996, z: -5.85, width: 0.28, depth: 0.28 }, { x: 5, z: -5.85, width: 0.28, depth: 0.28 }],
  bench: { x: -5.8, z: -3.8, width: 2.3, depth: 0.8 },
  plants: [{ x: -6.6, z: 4.5, width: 1, depth: 1 }, { x: 6.5, z: -4.5, width: 1, depth: 1 }],
  portal: { x: 5.4, z: 3.7 }, radius: 0.3,
  queue: [{ x: 5.3, z: -2.65 }, { x: 6.3, z: -2.65 }, { x: 7.3, z: -2.65 },
    { x: 7.3, z: -3.55 }, { x: 6.3, z: -3.55 }, { x: 5.3, z: -3.55 }],
});
export const visitorDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
export const terrainQueuePoint = (index: number) => ROOM1_VISITOR_LAYOUT_V1.queue[index] ?? ROOM1_VISITOR_LAYOUT_V1.queue[0];
export function terrainVisitorLayout(view: NonNullable<ReturnType<typeof resolveTerrainRoom1>>) {
  const layout = view.layout(), f = ROOM1_VISITOR_LAYOUT_V1, edge = footprint(layout.floor);
  return freeze({ ...layout, key: `true:${layout.spots.map(s => s.id).join(',')}:true:${layout.purchases.map(p => p.id).join(',')}`,
    bounds: { minX: edge.minX + f.radius, maxX: edge.maxX - f.radius, minZ: edge.minZ + f.radius, maxZ: edge.maxZ - f.radius },
    obstacles: [...layout.stands.filter(s => s.id !== 'walchia').map(footprint), footprint(layout.reserved),
      footprint(f.bench), ...f.plants.map(footprint), footprint(f.cashier), footprint(f.cash), ...f.posts.map(footprint)] });
}
type Layout = ReturnType<typeof terrainVisitorLayout>;
export function terrainVisitorWalkable(p: Point, layout: Layout) {
  const { radius, portal } = ROOM1_VISITOR_LAYOUT_V1, b = layout.bounds, station = ROOM1_PLAY_V1.cashier;
  return Number.isFinite(p.x) && Number.isFinite(p.z)
    && p.x >= b.minX + radius && p.x <= b.maxX - radius && p.z >= b.minZ + radius && p.z <= b.maxZ - radius
    && !layout.obstacles.some(r => Math.hypot(p.x - Math.max(r.minX, Math.min(p.x, r.maxX)), p.z - Math.max(r.minZ, Math.min(p.z, r.maxZ))) < radius)
    && visitorDistance(p, portal) > 1.15 && visitorDistance(p, station) > station.radius + 0.3
    && layout.spots.every(s => visitorDistance(p, s) > 1.05) && layout.purchases.every(s => visitorDistance(p, s) > 0.95);
}
// Same bounded half-unit BFS and segment compaction as historical visitorPath,
// parameterized here solely by native frozen layout (no legacy save projection).
export function terrainVisitorPath(from: Point, target: Point, layout: Layout): Point[] {
  const clear = (a: Point, b: Point) => {
    const steps = Math.ceil(visitorDistance(a, b) / 0.02);
    for (let i = 1; i <= steps; i++) if (!terrainVisitorWalkable({ x: a.x + (b.x - a.x) * i / steps, z: a.z + (b.z - a.z) * i / steps }, layout)) return false;
    return true;
  };
  if (clear(from, target)) return [{ ...target }];
  const nodes: Point[] = [];
  for (let x = Math.ceil(layout.bounds.minX * 2) / 2; x <= layout.bounds.maxX; x += 0.5)
    for (let z = -5; z <= 5; z += 0.5) if (terrainVisitorWalkable({ x, z }, layout)) nodes.push({ x, z });
  const closest = (p: Point) => nodes.map((n, i) => ({ i, d: visitorDistance(n, p) })).sort((a, b) => a.d - b.d).find(n => clear(p, nodes[n.i]))?.i;
  const start = closest(from), end = closest(target);
  if (start === undefined || end === undefined) return [];
  const lookup = new Map(nodes.map((p, i) => [`${p.x},${p.z}`, i])), queue = [start], previous = new Map([[start, -1]]);
  for (let i = 0; i < queue.length && !previous.has(end); i++) {
    const p = nodes[queue[i]];
    for (const [dx, dz] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) {
      const next = lookup.get(`${p.x + dx},${p.z + dz}`);
      if (next !== undefined && !previous.has(next) && clear(p, nodes[next])) { previous.set(next, queue[i]); queue.push(next); }
    }
  }
  if (!previous.has(end)) return [];
  const path = [{ ...target }]; let index = end;
  while (index !== -1) { path.unshift(nodes[index]); index = previous.get(index)!; }
  const compact: Point[] = []; let p = from;
  while (path.length) {
    let last = path.length - 1; while (last > 0 && !clear(p, path[last])) last--;
    p = path[last]; compact.push(p); path.splice(0, last + 1);
  }
  return compact;
}
export function terrainViewingPositions(id: string, layout: Layout, random: () => number): Point[] {
  const stand = ROOM1_PLAY_V1.stands.find(s => s.id === id); if (!stand) return [];
  const points: Point[] = [];
  for (const side of [-1, 1]) for (const fraction of [-0.6, 0, 0.6]) {
    const jitter = () => (random() - 0.5) * 0.2;
    points.push({ x: stand.x + fraction * stand.width / 2 + jitter(), z: stand.z + side * (stand.depth / 2 + 0.8) });
    points.push({ x: stand.x + side * (stand.width / 2 + 0.8), z: stand.z + fraction * stand.depth / 2 + jitter() });
  }
  return points.filter(p => terrainVisitorWalkable(p, layout));
}
