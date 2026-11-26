// Inactive Babylon adapter. Only published C.4C.1 views enter this module.
// The caller owns scheduling/navigation/storage; this adapter owns its Scenes.
import { Engine } from '@babylonjs/core/Engines/engine';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Camera } from '@babylonjs/core/Cameras/camera';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { shapes } from './shapes.ts';
import { buildMuseumExterior } from './museum-exterior.ts';
import { buildMuseumShell } from './museum-shell.ts';
import { buildAssembledVisual } from './assembled-exhibit.ts';
import { buildSlabVisual } from './slab-exhibit.ts';
import { buildCashier, buildVisitors } from './visitors.ts';
import { buildOutdoorVisual } from './outdoors.ts';
import { buildStorageVisual } from './storage.ts';
import { buildExcavation } from './excavation.ts';
import { buildDigVisual } from './dig-animation.ts';
import type { DigVisual } from './dig-animation.ts';
import { buildNativeHelperVisual } from './helper.ts';
import { FOSSIL_PROFILES } from './fossil-profiles.ts';
import { SKELETONS } from './skeletons.ts';
import { buildNativeTerrainSurface, buildNativeFinds, nativeSoilColor } from './terrain-scene-excavation.ts';
import { createTerrainCommittedEffectCursor } from './terrain-presentation.ts';
import type { createTerrainPresentationReader } from './terrain-presentation.ts';
import type { TerrainPublication } from '../app/terrain-coordinator.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { resolveTerrainGameplay } from '../game/terrain-progression.ts';
import { cameraOffset } from '../content/view.ts';

export type NativeSceneFrame = Extract<ReturnType<ReturnType<typeof createTerrainPresentationReader>['read']>, { kind: 'ready' }>;
export type NativeSceneRuntime = NonNullable<NativeSceneFrame['transient']>;
export type NativeSceneStamp = NativeSceneFrame['publication'];
export type NativeSceneResult = { kind: 'applied' | 'unchanged' } | { kind: 'rejected'; reason: string };
export type NativeSceneOptions = { labels?: boolean; shadows?: boolean };
const rejected = (reason: string): NativeSceneResult => ({ kind: 'rejected', reason });
const sameStamp = (a: NativeSceneStamp, b: NativeSceneStamp) => a.session === b.session && a.generation === b.generation && a.revision === b.revision;

function supported(frame: NativeSceneFrame) {
  if (!frame || frame.kind !== 'ready' || !resolveTerrainGameplay(frame.view?.contract)
    || frame.view.session !== frame.publication?.session || !Number.isSafeInteger(frame.publication.generation)
    || frame.publication.generation < 1 || !Number.isSafeInteger(frame.publication.revision) || frame.publication.revision < 0) return false;
  const v = frame.view;
  if (v.museum.layouts.some(l => l.id !== 'permian-room-1') || v.museum.layouts.length !== 1
    || v.sites.some(s => !ROOM1_PLAY_V1.sites.some(c => c.id === s.id))
    || !v.sites.some(s => s.id === v.location.activeSiteId)) return false;
  return v.museum.exhibits.every(e => e.representation.kind === 'skeleton' ? Object.hasOwn(SKELETONS, e.id)
    : e.representation.kind === 'slab' && ['trilobite', 'walchia'].includes(e.id))
    && v.fossils.finds.every(f => Object.hasOwn(FOSSIL_PROFILES, f.definition.groupId))
    && (v.location.room !== 'excavation' || !!v.sites.find(s => s.id === v.location.activeSiteId)?.terrain);
}

function buildRoom(engine: AbstractEngine, frame: NativeSceneFrame, options: NativeSceneOptions) {
  const view = frame.view, room = view.location.room, layout = view.museum.layouts[0];
  const site = view.sites.find(s => s.id === view.location.activeSiteId)!;
  const scene = new Scene(engine);
  scene.clearColor = Color4.FromHexString('#e4eee9ff'); scene.ambientColor = new Color3(0.13, 0.11, 0.08);
  const offset = cameraOffset(room), cx = room === 'museum' ? layout.floor.x : 0, cz = room === 'museum' ? -2.8 : 0;
  const camera = new FreeCamera('native-fixed-camera', new Vector3(offset.x + cx, offset.y, offset.z + cz), scene);
  camera.setTarget(new Vector3(cx, 0, cz)); camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.1; camera.maxZ = 100; camera.inputs.clear();
  const fill = new HemisphericLight('sky-light', new Vector3(0, 1, 0), scene);
  fill.intensity = 0.76; fill.diffuse = Color3.FromHexString('#f1f8ff'); fill.groundColor = Color3.FromHexString('#e0e5db'); fill.specular = Color3.Black();
  const sun = new DirectionalLight('afternoon-sun', new Vector3(-0.7, -1.6, 0.7), scene);
  sun.position.set(8, 15, -9); sun.intensity = 0.48; sun.diffuse = Color3.FromHexString('#fff8e9');
  const shadows = options.shadows === false ? null : new ShadowGenerator(2048, sun);
  if (shadows) {
    shadows.useBlurExponentialShadowMap = true; shadows.blurKernel = 16; shadows.normalBias = 0.015;
    shadows.bias = 0.0005; shadows.setDarkness(0.12); shadows.usePercentageCloserFiltering = true;
    shadows.filteringQuality = ShadowGenerator.QUALITY_HIGH; sun.autoCalcShadowZBounds = true;
  }
  const onMesh = (mesh: Mesh) => { if (!mesh.name.startsWith('floor')) shadows?.addShadowCaster(mesh); };
  const shape = shapes(scene, onMesh);
  const material = (name: string, hex: string, sheen = 0.04, power = 32) => {
    const m = new StandardMaterial(name, scene); m.diffuseColor = Color3.FromHexString(hex);
    m.specularColor.set(sheen, sheen, sheen); m.specularPower = power; return m;
  };
  const cream = material('plaster', '#fff9e9'), grout = material('tile-grout', '#d2cfba');
  const teal = material('painted-teal', '#379c94', 0.2, 48), tealDark = material('teal-base', '#286c67', 0.1);
  const brass = material('soft-brass', '#d4ad64', 0.32, 64), wood = material('warm-oak', '#c99560', 0.08);
  const dark = material('fossil-recess', '#515e55'), rim = material('pale-limestone', '#e9e7cf', 0.12, 48);
  const panel = material('panel-sage', '#9ebbb0'), terracotta = material('terracotta', '#c18b66');
  const palette = { cream, grout, teal, tealDark, brass, wood, dark, rim, panel, terracotta };
  const group = <T>(id: string, build: () => T) => {
    const root = new TransformNode(id, scene), meshStart = scene.meshes.length, nodeStart = scene.transformNodes.length;
    const value = build();
    for (const mesh of scene.meshes.slice(meshStart)) if (!mesh.parent) mesh.parent = root;
    for (const node of scene.transformNodes.slice(nodeStart)) if (!node.parent) node.parent = root;
    return { root, value };
  };
  const stands = new Map<string, { root: TransformNode; update: (v: NativeSceneFrame['view']) => void }>();
  const markers = new Map<string, TransformNode>(), vacant = new Map<string, TransformNode>();
  let cash: ReturnType<typeof buildCashier> | null = null, visitors: ReturnType<typeof buildVisitors> | null = null;
  let outdoors: ReturnType<typeof buildOutdoorVisual> | null = null;
  let terrain: ReturnType<typeof buildNativeTerrainSurface> | null = null, finds: ReturnType<typeof buildNativeFinds> | null = null;
  let helper: ReturnType<typeof buildNativeHelperVisual> | null = null;
  if (room === 'museum') {
    buildMuseumExterior(shape, material, layout.floor);
    buildMuseumShell(scene, shape, { ...palette,
      tiles: ['#d5d5c6', '#dcdbcd', '#d1d1c1', '#d9d8c8'].map((hex, i) => material(`tile-${i}`, hex, 0.12, 48)),
      greens: ['#639554', '#82ad63', '#a0bd74'].map((hex, i) => material(`leaf-${i}`, hex)) },
    layout.floor, { door: layout.doors[0], bench: layout.bench, plants: layout.plants }, onMesh);
    cash = buildCashier(shape, material); visitors = buildVisitors(scene, shape, material);
    for (const stand of layout.stands) {
      const e = view.museum.exhibits.find(e => e.id === stand.exhibitId)!;
      const marker = ROOM1_PLAY_V1.spots.find(s => s.id === e.id)!;
      const built = group(`native-stand:${e.id}`, () => {
        if (e.representation.kind === 'skeleton') {
          const update = buildAssembledVisual(scene, shape, material, { ...stand, id: e.id as keyof typeof SKELETONS }, e.text.name, marker, 0.85, options.labels);
          return (v: NativeSceneFrame['view']) => { const current = v.museum.exhibits.find(x => x.id === e.id)!;
            update(current.parts.filter(p => p.placed).map(p => p.id), current.displayed); };
        }
        const update = buildSlabVisual(scene, shape, material, { ...stand, id: e.id, title: e.text.name,
          part: e.parts[0].profileKey as keyof typeof FOSSIL_PROFILES, scale: e.id === 'walchia' ? 0.075 : 0.12 }, marker, 0.85, options.labels);
        return (v: NativeSceneFrame['view']) => update(v.museum.exhibits.find(x => x.id === e.id)!.displayed);
      });
      stands.set(e.id, { root: built.root, update: built.value });
      const empty = group(`native-vacant:${e.id}`, () => {
        if (stand.reserved) {
          shape.beveledBox('walchia-reserved-base', [stand.width, 0.18, stand.depth], [stand.x, 0.13, stand.z], tealDark);
          shape.beveledBox('walchia-reserved-top', [stand.width - 0.12, 0.12, stand.depth - 0.12], [stand.x, 0.28, stand.z], panel);
        } else for (const side of [-1, 1]) {
          shape.box('stand-location-edge', [stand.width, 0.015, 0.06], [stand.x, 0.045, stand.z + side * stand.depth / 2], panel);
          shape.box('stand-location-edge', [0.06, 0.015, stand.depth], [stand.x + side * stand.width / 2, 0.045, stand.z], panel);
        }
      }); vacant.set(e.id, empty.root);
      const purchase = group(`native-purchase:${stand.purchaseId}`, () => {
        const gold = material(`purchase-gold:${e.id}`, '#e4b52b', 0.18);
        const token = MeshBuilder.CreateTorus(`purchase-marker-${stand.purchaseId}`, { diameter: 1.45, thickness: 0.12, tessellation: 8 }, scene);
        token.position.set(marker.x, 0.075, marker.z); token.material = gold; token.isPickable = false;
        shape.cylinder(`purchase-coin-${stand.purchaseId}`, 0.12, 0.6, 0.6, [marker.x, 0.65, marker.z], gold).rotation.x = Math.PI / 2;
        shape.box('purchase-plus', [0.3, 0.07, 0.03], [marker.x, 0.65, marker.z - 0.08], cream);
        shape.box('purchase-plus', [0.07, 0.3, 0.03], [marker.x, 0.65, marker.z - 0.08], cream);
      }); markers.set(stand.purchaseId, purchase.root);
    }
    for (const door of layout.doors) {
      shape.beveledBox('future-room-frame', [door.width, 2.05, 0.12], [door.x, 1.1, door.z], rim);
      shape.box('future-room-closed', [door.width - 0.22, 1.86, 0.08], [door.x, 1.06, door.z - 0.09], tealDark);
      shape.box('future-room-rail', [door.width - 0.12, 0.16, 0.14], [door.x, 0.95, door.z - 0.17], wood);
    }
  } else if (room === 'outdoors') {
    outdoors = buildOutdoorVisual(shape, material, palette,
      [{ id: site.id, ...site.map.plot, entrance: site.map.entrance, playable: true }], { id: site.id, ...site.map.palette });
  } else {
    const frozen = ROOM1_PLAY_V1.sites.find(s => s.id === site.id)!;
    buildExcavation(shape, material, palette, { ...frozen, grid: { ...site.grid,
      levels: site.terrain!.depth.layerCount, floorY: site.terrain!.depth.floorY } });
    terrain = buildNativeTerrainSurface(shape, material, site);
    finds = buildNativeFinds(shape, material, site, view.fossils.finds, view.museum.exhibits);
    helper = buildNativeHelperVisual(scene, shape, material);
  }
  if (view.storage.visible) buildStorageVisual(shape, material, view.storage.box, view.storage.approach);
  const portal = layout.portal, markerMaterial = material('travel-marker', '#449b80'); markerMaterial.emissiveColor.set(0.09, 0.18, 0.1);
  const doorZ = 5.38;
  shape.box('door-shadow', [2.2, 2.3, 0.1], [portal.x, 1.2, doorZ + 0.13], tealDark);
  for (const side of [-1, 1]) shape.box('door-post', [0.22, 2.55, 0.3], [portal.x + side * 1.18, 1.27, doorZ], wood);
  shape.box('door-lintel', [2.58, 0.25, 0.35], [portal.x, 2.58, doorZ], wood);
  shape.box('door-threshold', [2.35, 0.06, 0.6], [portal.x, 0.07, doorZ - 0.18], brass);
  const ring = MeshBuilder.CreateTorus('travel-ring', { diameter: portal.radius * 2, thickness: 0.09, tessellation: 64 }, scene);
  ring.position.set(portal.x, 0.075, portal.z); ring.material = markerMaterial; ring.isPickable = false;
  const arrow = shape.tube('travel-arrow', [[portal.x - 0.24, 0.08, portal.z - 0.1], [portal.x, 0.08, portal.z + 0.17], [portal.x + 0.24, 0.08, portal.z - 0.1]], 0.045, markerMaterial);

  const player = new TransformNode('native-player', scene), body = new TransformNode('player-body', scene); body.parent = player;
  const skin = material('skin', '#efbd86'), shirt = material('explorer-jacket', '#dca443');
  const trousers = material('trousers', '#365c62'), shoes = material('shoes', '#544c40');
  const character = shapes(scene, mesh => { mesh.parent = body; onMesh(mesh); });
  character.ball('jacket', [0.55, 0.62, 0.39], [0, 0.82, 0], shirt);
  character.ball('head', [0.43, 0.46, 0.43], [0, 1.34, 0], skin);
  character.cylinder('hat-brim', 0.075, 0.66, 0.66, [0, 1.54, 0], brass);
  character.cylinder('hat-crown', 0.2, 0.43, 0.36, [0, 1.66, 0], shirt);
  character.box('backpack', [0.38, 0.4, 0.18], [0, 0.87, -0.24], terracotta);
  const legs: TransformNode[] = [], arms: Mesh[] = [];
  for (const side of [-1, 1]) {
    arms.push(character.ball('arm', [0.19, 0.48, 0.22], [side * 0.32, 0.8, 0], shirt));
    arms.push(character.ball('hand', [0.17, 0.19, 0.18], [side * 0.32, 0.56, 0.01], skin));
    const leg = new TransformNode('leg', scene); leg.parent = body; leg.position.set(side * 0.15, 0.47, 0);
    const shin = character.ball('trouser-leg', [0.22, 0.4, 0.24], [0, -0.15, 0], trousers); shin.parent = leg;
    const shoe = character.ball('shoe', [0.23, 0.16, 0.34], [0, -0.36, 0.06], shoes); shoe.parent = leg; legs.push(leg);
  }
  const torso = new TransformNode('player-torso', scene); torso.parent = body; torso.position.y = 0.65;
  for (const mesh of body.getChildMeshes(true)) { mesh.parent = torso; mesh.position.y -= 0.65; }
  const animate = buildDigVisual(scene, shape, player, body, torso, arms,
    { wood, skin, shirt, metal: material('shovel-steel', '#82a6a9', 0.24), soil: material('loose-earth', nativeSoilColor(0)) });
  const halo = MeshBuilder.CreateTorus('player-outline', { diameter: 0.82, thickness: 0.035, tessellation: 48 }, scene);
  halo.parent = player; halo.position.y = 0.07; halo.material = brass; halo.isPickable = false;
  player.setEnabled(false);
  const effectMaterial = material('confirmed-effect-gold', '#e4b52b'); effectMaterial.emissiveColor.set(0.4, 0.3, 0.05);
  const effect = MeshBuilder.CreateTorus('native-confirmed-effect', { diameter: 0.9, thickness: 0.08, tessellation: 24 }, scene);
  effect.material = effectMaterial; effect.isPickable = false; effect.setEnabled(false);
  let walkingTime = 0, effectTime = 0;
  function resize() {
    const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
    const half = room === 'museum' ? Math.max(layout.camera.halfHeight, layout.camera.halfWidth / aspect) : Math.max(8.3, 11.5 / aspect);
    camera.orthoTop = half; camera.orthoBottom = -half; camera.orthoLeft = -half * aspect; camera.orthoRight = half * aspect;
  }
  function update(v: NativeSceneFrame['view']) {
    for (const [id, stand] of stands) {
      const owned = v.museum.exhibits.find(e => e.id === id)!.owned;
      stand.root.setEnabled(owned); stand.update(v); vacant.get(id)!.setEnabled(!owned);
    }
    for (const [id, marker] of markers) marker.setEnabled(v.museum.layouts[0].purchases.some(p => p.id === id));
    cash?.(v.visitors.pendingRevenue);
    outdoors?.(v.sites.filter(s => !s.closed && s.travel.some(t => t.destination.kind === 'site-pit' && t.available)).map(s => s.id));
    const active = v.sites.find(s => s.id === v.location.activeSiteId)!;
    terrain?.update(active); finds?.update(v.fossils.finds);
    arrow.setEnabled(!v.museum.exhibits.find(e => e.id === 'dimetrodon')!.displayed);
  }
  function swing(v: NativeSceneFrame['view'], id: string, elapsed: number, identity: string): DigVisual | null {
    const active = v.sites.find(s => s.id === v.location.activeSiteId)!;
    const cell = active.cells.find(c => c.id === id), column = active.terrain?.columns.find(c => c.id === id);
    return !cell || !column ? null : { id: identity, elapsed, x: cell.x, z: cell.z, surfaceY: column.surfaceY,
      soilColor: nativeSoilColor(column.completedLayers), impact: false };
  }
  function runtime(v: NativeSceneFrame['view'], t: NativeSceneRuntime, seconds: number) {
    if (t.player.moving) walkingTime += seconds * 10;
    player.setEnabled(true); player.position.set(t.player.position.x, t.player.position.y, t.player.position.z);
    body.rotation.y = Math.atan2(t.player.direction.x, t.player.direction.z);
    body.position.y = t.player.moving ? Math.abs(Math.sin(walkingTime)) * 0.035 : 0;
    legs.forEach((leg, i) => leg.rotation.x = t.player.moving ? Math.sin(walkingTime + i * Math.PI) * 0.4 : 0);
    const s = t.player.swing;
    animate(s && room === 'excavation' ? swing(v, s.target.block.columnId, s.elapsed,
      `${s.target.block.columnId}/${s.target.block.layer}/${s.target.expected.damage}`) : null);
    const h = t.helpers[0], durable = h && v.helpers.find(x => x.id === h.id);
    const visible = !!h && !!durable && durable.siteId === v.location.activeSiteId && room === 'excavation';
    const hSwing = visible && durable.task && durable.phase === 'digging' && h.pose.swing
      ? swing(v, durable.task.target.columnId, h.pose.swing.elapsed, `helper/${durable.task.id}`) : null;
    helper?.update(visible ? { ...h.pose, carrying: durable.carriedFindIds.length > 0 } : null,
      visible ? v.playerAt(h.pose).support?.height ?? 0 : 0, seconds, hSwing);
    visitors?.(t.visitors.map(p => ({ ...p, direction: { ...p.direction } })), seconds);
    if (effectTime > 0) {
      effectTime = Math.max(0, effectTime - seconds); effect.setEnabled(effectTime > 0);
      effect.scaling.setAll(1 + (0.6 - effectTime) * 1.8); effect.visibility = effectTime / 0.6;
    }
  }
  update(view); resize();
  return { scene, player, resize, update, runtime,
    confirmed(event: NonNullable<ReturnType<ReturnType<typeof createTerrainCommittedEffectCursor>['consume']>>) {
      // Restoration/travel are state rebuilding, never a discovery/reward cue.
      if (event.family === 'travel' || event.family === 'completion') return;
      const details = event.effects;
      if ('settledDeliveries' in details && !details.settledDeliveries.length) return;
      if ('kind' in details && ['arrive', 'depart', 'retire-paid', 'brush'].includes(details.kind)) return;
      effectTime = 0.6; effect.position.copyFrom(player.position); effect.position.y += 0.08;
      effect.visibility = 1; effect.scaling.setAll(1); effect.metadata = { id: event.id, revision: event.revision, family: event.family };
      effect.setEnabled(true);
    } };
}

export function createNativeTerrainScene(engine: AbstractEngine, options: NativeSceneOptions = {}) {
  let resources: ReturnType<typeof buildRoom> | null = null, current: NativeSceneFrame | null = null, key = '', disposed = false;
  let cursor: ReturnType<typeof createTerrainCommittedEffectCursor> | null = null;
  const retiredSessions = new Set<string>();
  const validPose = (t: NativeSceneRuntime) => [t.player.position.x, t.player.position.y, t.player.position.z,
    t.player.direction.x, t.player.direction.z, ...t.helpers.flatMap(h => [h.pose.x, h.pose.z, h.pose.direction.x, h.pose.direction.z]),
    ...t.visitors.flatMap(v => [v.x, v.z, v.direction.x, v.direction.z])].every(Number.isFinite);
  function applyRuntime(transient: NativeSceneRuntime, stamp: NativeSceneStamp, seconds = 0): NativeSceneResult {
    if (disposed || !current || !resources || !sameStamp(stamp, current.publication)) return rejected('stale-runtime');
    if (!Number.isFinite(seconds) || seconds < 0 || !validPose(transient)) return rejected('invalid-pose');
    resources.runtime(current.view, transient, current.interactionEnabled ? Math.min(seconds, 0.05) : 0);
    return { kind: 'applied' };
  }
  function applyPublished(frame: NativeSceneFrame): NativeSceneResult {
    if (disposed) return rejected('disposed');
    if (!supported(frame)) return rejected('unsupported-contract');
    if (frame.transient && !validPose(frame.transient)) return rejected('invalid-pose');
    const stamp = frame.publication, previous = current?.publication;
    if (retiredSessions.has(stamp.session) || previous && stamp.session === previous.session
      && (stamp.generation < previous.generation || stamp.generation === previous.generation && stamp.revision < previous.revision)) return rejected('stale-publication');
    const nextKey = `${frame.view.location.room}:${frame.view.location.activeSiteId}:${frame.view.location.museumRoomId}`;
    const newSession = !previous || stamp.session !== previous.session || stamp.generation !== previous.generation;
    if (newSession) {
      if (previous && previous.session !== stamp.session) retiredSessions.add(previous.session);
      cursor = createTerrainCommittedEffectCursor(stamp.session, stamp.generation, stamp.revision);
    }
    if (!resources || key !== nextKey || newSession) {
      const next = buildRoom(engine, frame, options); resources?.scene.dispose(); resources = next; key = nextKey;
    } else if (current?.view !== frame.view) resources.update(frame.view);
    current = frame;
    if (frame.transient) return applyRuntime(frame.transient, stamp);
    resources.player.setEnabled(false); return { kind: 'applied' };
  }
  return { applyPublished, applyRuntime,
    get scene() { return resources?.scene ?? null; },
    project(point: { x: number; y: number; z: number }) {
      const scene = resources?.scene, camera = scene?.activeCamera;
      if (disposed || !scene || !camera || ![point.x, point.y, point.z].every(Number.isFinite)) return null;
      const p = Vector3.Project(new Vector3(point.x, point.y, point.z), Matrix.Identity(), scene.getTransformMatrix(),
        camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
      return Object.freeze({ x: p.x, y: p.y, visible: p.z >= 0 && p.z <= 1 });
    },
    consumeConfirmed(publication: TerrainPublication): NativeSceneResult {
      if (disposed || !current || !resources || !cursor || !sameStamp(publication, current.publication)) return rejected('unpublished-effect');
      const event = cursor.consume(publication); if (!event) return { kind: 'unchanged' };
      resources.confirmed(event); return { kind: 'applied' };
    },
    resize() { if (!disposed) resources?.resize(); },
    render() { if (!disposed) resources?.scene.render(); },
    dispose() { if (disposed) return; disposed = true; resources?.scene.dispose(); resources = null; current = null; cursor = null; retiredSessions.clear(); },
  };
}

// Browser ownership convenience. No render loop, input listeners or storage.
export function createNativeTerrainCanvas(canvas: HTMLCanvasElement, options: NativeSceneOptions = {}) {
  const engine = new Engine(canvas, true, { stencil: true });
  engine.setHardwareScalingLevel(1 / Math.min(globalThis.devicePixelRatio || 1, 2));
  const adapter = createNativeTerrainScene(engine, options);
  let disposed = false;
  return { engine, adapter, resize() { if (!disposed) { engine.resize(); adapter.resize(); } },
    dispose() { if (disposed) return; disposed = true; adapter.dispose(); engine.dispose(); } };
}
