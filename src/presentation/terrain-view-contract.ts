// Inactive presentation metadata captured at 8ebe848. No live catalog imports.
// Future contracts may supply other identities/layouts; this is not a registry
// of planned content and grants no ownership, travel or purchase entitlement.
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { ROOM1_VISITOR_LAYOUT_V1 } from '../game/terrain-visitor-layout.ts';
import { ROOM1_TRAVEL_V1 } from '../game/terrain-travel.ts';
import { ROOM1_COMPLETION_V1 } from '../game/terrain-site-completion.ts';
import type { Point, Bounds } from '../game/navigation.ts';

export type ViewRect = Readonly<Point & { width: number; depth: number }>;
export type ViewRepresentation = Readonly<{ kind: string; assetKey: string }>;
export interface MuseumRoomViewContract {
  readonly id: string;
  readonly title: string;
  readonly floor: ViewRect;
  readonly stands: readonly (ViewRect & { readonly exhibitId: string; readonly purchaseId: string;
    readonly reserved: boolean; readonly representation: ViewRepresentation })[];
  readonly interactions: readonly (Readonly<Point> & { readonly exhibitId: string; readonly buttonId: string; readonly radius: number })[];
  readonly doors: readonly (Readonly<Point> & { readonly id: string; readonly width: number;
    readonly destinationRoomId: string | null; readonly locked: boolean })[];
  readonly arrival: Readonly<Point>;
  readonly initialPlayer: Readonly<Point>;
  readonly entrance: Readonly<Point & { width: number }>;
  readonly visitorDoor: Readonly<Point>;
  readonly portal: Readonly<Point & { radius: number }>;
  readonly cashier: ViewRect;
  readonly cashierStation: Readonly<Point & { radius: number }>;
  readonly cash: ViewRect & { readonly pickupRadius: number };
  readonly posts: readonly ViewRect[];
  readonly bench: ViewRect;
  readonly plants: readonly ViewRect[];
  readonly queue: readonly Readonly<Point>[];
  readonly playerRadius: number;
  readonly camera: Readonly<{ halfHeight: number; halfWidth: number }>;
}
export interface SiteMapViewContract {
  readonly id: string;
  readonly title: string;
  readonly period: string;
  readonly difficulty: string;
  readonly palette: Readonly<{ grass: string; trail: string; earth: string; leaf: string }>;
  readonly plot: Readonly<Point>;
  readonly entrance: Readonly<Point>;
}
export interface TerrainPresentationContract {
  readonly reference: Readonly<{ id: string; revision: number }>;
  readonly museumRooms: readonly MuseumRoomViewContract[];
  readonly sites: readonly SiteMapViewContract[];
  readonly campObstacles: readonly Readonly<Bounds>[];
  readonly purchaseLabels: readonly Readonly<{ id: string; title: string; hint: string }>[];
  readonly cleaning: Readonly<{ columns: number; rows: number; brushRadius: number; completion: number }>;
}

const furniture = ROOM1_VISITOR_LAYOUT_V1;
export const ROOM1_PRESENTATION_V1: TerrainPresentationContract = freeze({
  reference: ROOM1_PLAY_V1.reference,
  museumRooms: [{ id: 'permian-room-1', title: 'Рани перм', floor: ROOM1_PLAY_V1.floor,
    stands: ROOM1_PLAY_V1.stands.map(s => ({ ...s, exhibitId: s.id, purchaseId: `stand-${s.id}`,
      reserved: s.id === 'walchia', representation: { kind: s.size === 'large' ? 'skeleton' : 'slab', assetKey: s.id } })),
    interactions: ROOM1_PLAY_V1.spots.map(s => ({ ...s, exhibitId: s.id, radius: 0.85 })),
    doors: [{ id: 'future-room-door', x: -15.5, z: 5.84, width: 1.8, destinationRoomId: null, locked: true }],
    arrival: ROOM1_TRAVEL_V1.museumArrival, initialPlayer: { x: 2.5, z: -2.4 },
    entrance: { x: 3.8, z: -5.85, width: 2.4 }, visitorDoor: furniture.door,
    portal: { ...furniture.portal, radius: 0.85 }, cashier: furniture.cashier, cashierStation: ROOM1_PLAY_V1.cashier,
    cash: furniture.cash, posts: furniture.posts, bench: furniture.bench, plants: furniture.plants,
    queue: furniture.queue, playerRadius: furniture.radius, camera: { halfHeight: 11.6, halfWidth: 17.1 } }],
  sites: [
    { id: 'courtyard-dig', title: 'Зелена пољана', period: 'Перм', difficulty: 'Један слој земље',
      palette: { grass: '#a5bd83', trail: '#dfcfa7', earth: '#b99068', leaf: '#6e985a' },
      plot: { x: -4.5, z: 1.6 }, entrance: ROOM1_COMPLETION_V1.entrances['courtyard-dig'] },
    { id: 'eryops-dig', title: 'Окерни брег', period: 'Перм', difficulty: 'Два слоја земље',
      palette: { grass: '#b8b57d', trail: '#e7c59b', earth: '#bf895e', leaf: '#87935b' },
      plot: { x: 0, z: 0.6 }, entrance: ROOM1_COMPLETION_V1.entrances['eryops-dig'] },
  ],
  campObstacles: ROOM1_COMPLETION_V1.campObstacles,
  purchaseLabels: [
    { id: 'stand-dimetrodon', title: 'Постоље за велики фосил', hint: 'Овде можеш да слажеш делове са првог налазишта.' },
    { id: 'stand-trilobite', title: 'Постоље за малу плочу', hint: 'Овде можеш да поставиш фосил на плочи.' },
    { id: 'stand-eryops', title: 'Постоље за ериопса', hint: 'Овде можеш да слажеш делове са другог налазишта.' },
    { id: 'stand-walchia', title: 'Постоље за валхију', hint: 'Место за гранчицу из другог налазишта.' },
  ],
  cleaning: { columns: 24, rows: 14, brushRadius: 1.7, completion: 0.9 },
});
