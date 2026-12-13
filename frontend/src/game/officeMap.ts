export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ZoneMeta {
  id: 'reception' | 'work_zone' | 'meeting_a' | 'meeting_b' | 'lounge';
  label: string;
  shortLabel: string;
  bounds: Rect;
  spawnPoint: Point;
  voiceRoomId: string | null;
  accentColor: number;
}

export type FurnitureKind =
  | 'reception_desk'
  | 'kiosk'
  | 'sofa'
  | 'coffee_table'
  | 'desk_pod'
  | 'bookshelf'
  | 'conference_table'
  | 'standup_table'
  | 'whiteboard'
  | 'coffee_bar'
  | 'cafe_table'
  | 'recreation_table'
  | 'plant'
  | 'water_cooler';

export interface FurnitureItem {
  id: string;
  kind: FurnitureKind;
  rect: Rect;
  solid: boolean;
  facing?: Direction;
  label?: string;
}

export interface WallSegment {
  rect: Rect;
  isGlass?: boolean;
}

export const MAP_WIDTH = 1600;
export const MAP_HEIGHT = 1040;
export const TILE_SIZE = 32;
export const PLAYER_RADIUS = 14;
export const PROXIMITY_RADIUS = 220;

export const OFFICE_ZONES: ZoneMeta[] = [
  {
    id: 'reception',
    label: 'โซนต้อนรับ (Lobby)',
    shortLabel: 'โซนต้อนรับ',
    bounds: { x: 24, y: 620, width: 496, height: 396 },
    spawnPoint: { x: 240, y: 840 },
    voiceRoomId: null,
    accentColor: 0x6366f1,
  },
  {
    id: 'work_zone',
    label: 'โซนทำงานหลัก (Work Zone)',
    shortLabel: 'โซนทำงาน',
    bounds: { x: 24, y: 24, width: 956, height: 596 },
    spawnPoint: { x: 460, y: 340 },
    voiceRoomId: null,
    accentColor: 0x3b82f6,
  },
  {
    id: 'meeting_a',
    label: 'ห้องประชุม A',
    shortLabel: 'ห้องประชุม A',
    bounds: { x: 980, y: 24, width: 596, height: 296 },
    spawnPoint: { x: 1120, y: 170 },
    voiceRoomId: 'meeting_a',
    accentColor: 0xa855f7,
  },
  {
    id: 'meeting_b',
    label: 'ห้องประชุม B',
    shortLabel: 'ห้องประชุม B',
    bounds: { x: 980, y: 320, width: 596, height: 300 },
    spawnPoint: { x: 1120, y: 470 },
    voiceRoomId: 'meeting_b',
    accentColor: 0x06b6d4,
  },
  {
    id: 'lounge',
    label: 'โซนพักผ่อน & คาเฟ่',
    shortLabel: 'คาเฟ่ & พักผ่อน',
    bounds: { x: 520, y: 620, width: 1056, height: 396 },
    spawnPoint: { x: 910, y: 820 },
    voiceRoomId: 'lounge',
    accentColor: 0xf59e0b,
  },
];

export const WALL_SEGMENTS: WallSegment[] = [
  // Outer perimeter walls
  { rect: { x: 0, y: 0, width: MAP_WIDTH, height: 24 } },
  { rect: { x: 0, y: MAP_HEIGHT - 24, width: MAP_WIDTH, height: 24 } },
  { rect: { x: 0, y: 0, width: 24, height: MAP_HEIGHT } },
  { rect: { x: MAP_WIDTH - 24, y: 0, width: 24, height: MAP_HEIGHT } },

  // Reception <-> Work Zone horizontal wall (wide 170px straight doorway at x: 175..345)
  { rect: { x: 24, y: 612, width: 151, height: 16 } },
  { rect: { x: 345, y: 612, width: 175, height: 16 } },

  // Reception <-> Lounge vertical wall (doorway at y: 760..900)
  { rect: { x: 512, y: 620, width: 16, height: 140 } },
  { rect: { x: 512, y: 900, width: 16, height: 116 } },

  // Work Zone <-> Lounge horizontal wall (doorway at x: 680..820)
  { rect: { x: 520, y: 612, width: 160, height: 16 } },
  { rect: { x: 820, y: 612, width: 160, height: 16 } },

  // Meeting B <-> Lounge horizontal glass wall (doorway at x: 1220..1340)
  { rect: { x: 980, y: 612, width: 240, height: 16 }, isGlass: true },
  { rect: { x: 1340, y: 612, width: 236, height: 16 }, isGlass: true },

  // Work Zone <-> Meeting A & B vertical glass wall
  // Doorway to Meeting A at y: 120..240; Doorway to Meeting B at y: 410..530
  { rect: { x: 972, y: 24, width: 16, height: 96 }, isGlass: true },
  { rect: { x: 972, y: 240, width: 16, height: 170 }, isGlass: true },
  { rect: { x: 972, y: 530, width: 16, height: 90 }, isGlass: true },

  // Meeting A <-> Meeting B full horizontal divider wall (no center gap; solid backing for whiteboard)
  { rect: { x: 980, y: 312, width: 200, height: 16 }, isGlass: true },
  { rect: { x: 1180, y: 312, width: 200, height: 16 }, isGlass: false },
  { rect: { x: 1380, y: 312, width: 196, height: 16 }, isGlass: true },
];

export const FURNITURE_ITEMS: FurnitureItem[] = [
  // Reception (north doorway lane x:175..345 and east doorway y:760..900 kept 100% clear)
  { id: 'rec-desk', kind: 'reception_desk', rect: { x: 344, y: 944, width: 152, height: 48 }, solid: true, facing: 'up', label: 'Check-In' },
  { id: 'rec-kiosk', kind: 'kiosk', rect: { x: 392, y: 660, width: 48, height: 48 }, solid: true },
  { id: 'rec-sofa', kind: 'sofa', rect: { x: 48, y: 790, width: 48, height: 132 }, solid: true, facing: 'right' },
  { id: 'rec-table', kind: 'coffee_table', rect: { x: 112, y: 826, width: 36, height: 60 }, solid: true },
  { id: 'rec-plant-1', kind: 'plant', rect: { x: 44, y: 644, width: 34, height: 34 }, solid: true },
  { id: 'rec-plant-2', kind: 'plant', rect: { x: 46, y: 956, width: 34, height: 34 }, solid: true },

  // Work Zone (4 Dev/Design desk pods + collaboration desk + bookshelves)
  { id: 'wz-shelf-1', kind: 'bookshelf', rect: { x: 136, y: 36, width: 176, height: 36 }, solid: true },
  { id: 'wz-shelf-2', kind: 'bookshelf', rect: { x: 544, y: 36, width: 176, height: 36 }, solid: true },
  { id: 'wz-cooler', kind: 'water_cooler', rect: { x: 896, y: 44, width: 44, height: 44 }, solid: true },

  { id: 'wz-pod-1', kind: 'desk_pod', rect: { x: 116, y: 148, width: 224, height: 56 }, solid: true, facing: 'down' },
  { id: 'wz-pod-2', kind: 'desk_pod', rect: { x: 116, y: 292, width: 224, height: 56 }, solid: true, facing: 'down' },
  { id: 'wz-pod-3', kind: 'desk_pod', rect: { x: 524, y: 148, width: 224, height: 56 }, solid: true, facing: 'down' },
  { id: 'wz-pod-4', kind: 'desk_pod', rect: { x: 524, y: 292, width: 224, height: 56 }, solid: true, facing: 'down' },
  { id: 'wz-pod-5', kind: 'desk_pod', rect: { x: 524, y: 468, width: 224, height: 56 }, solid: true, facing: 'down' },
  { id: 'wz-plant-1', kind: 'plant', rect: { x: 46, y: 46, width: 34, height: 34 }, solid: true },
  { id: 'wz-plant-2', kind: 'plant', rect: { x: 46, y: 552, width: 34, height: 34 }, solid: true },
  { id: 'wz-plant-3', kind: 'plant', rect: { x: 912, y: 552, width: 34, height: 34 }, solid: true },

  // Meeting A
  { id: 'ma-board', kind: 'whiteboard', rect: { x: 1200, y: 24, width: 180, height: 16 }, solid: true },
  { id: 'ma-table', kind: 'conference_table', rect: { x: 1200, y: 128, width: 204, height: 84 }, solid: true },
  { id: 'ma-plant-1', kind: 'plant', rect: { x: 1522, y: 44, width: 34, height: 34 }, solid: true },
  { id: 'ma-plant-2', kind: 'plant', rect: { x: 1522, y: 266, width: 34, height: 34 }, solid: true },

  // Meeting B (whiteboard mounted flush against solid divider wall y=312..328)
  { id: 'mb-board', kind: 'whiteboard', rect: { x: 1200, y: 328, width: 160, height: 16 }, solid: true },
  { id: 'mb-table', kind: 'standup_table', rect: { x: 1210, y: 434, width: 156, height: 88 }, solid: true },
  { id: 'mb-sofa', kind: 'sofa', rect: { x: 1476, y: 396, width: 52, height: 144 }, solid: true, facing: 'left' },
  { id: 'mb-plant', kind: 'plant', rect: { x: 1522, y: 568, width: 34, height: 34 }, solid: true },

  // Lounge & Cafe
  { id: 'lg-bar', kind: 'coffee_bar', rect: { x: 1324, y: 676, width: 208, height: 56 }, solid: true, label: 'Cafe Bar' },
  { id: 'lg-table-1', kind: 'cafe_table', rect: { x: 700, y: 748, width: 76, height: 76 }, solid: true },
  { id: 'lg-table-2', kind: 'cafe_table', rect: { x: 1036, y: 748, width: 76, height: 76 }, solid: true },
  { id: 'lg-sofa', kind: 'sofa', rect: { x: 668, y: 924, width: 180, height: 50 }, solid: true, facing: 'up' },
  { id: 'lg-rec', kind: 'recreation_table', rect: { x: 1300, y: 868, width: 172, height: 88 }, solid: true },
  { id: 'lg-plant-1', kind: 'plant', rect: { x: 556, y: 652, width: 34, height: 34 }, solid: true },
  { id: 'lg-plant-2', kind: 'plant', rect: { x: 1520, y: 956, width: 34, height: 34 }, solid: true },
  { id: 'lg-plant-3', kind: 'plant', rect: { x: 1170, y: 956, width: 34, height: 34 }, solid: true },
];

export const COLLIDERS: Rect[] = [
  ...WALL_SEGMENTS.map((w) => w.rect),
  ...FURNITURE_ITEMS.filter((f) => f.solid).map((f) => f.rect),
];

export function getZoneById(zoneId: string): ZoneMeta | undefined {
  return OFFICE_ZONES.find((z) => z.id === zoneId);
}

export function getZoneAt(x: number, y: number): ZoneMeta {
  for (const z of OFFICE_ZONES) {
    if (
      x >= z.bounds.x &&
      x <= z.bounds.x + z.bounds.width &&
      y >= z.bounds.y &&
      y <= z.bounds.y + z.bounds.height
    ) {
      return z;
    }
  }
  // Fallback to closest zone center if on a border
  let closest = OFFICE_ZONES[0];
  let bestDist = Infinity;
  for (const z of OFFICE_ZONES) {
    const cx = z.bounds.x + z.bounds.width / 2;
    const cy = z.bounds.y + z.bounds.height / 2;
    const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
    if (d < bestDist) {
      bestDist = d;
      closest = z;
    }
  }
  return closest;
}

export function circleIntersectsRect(cx: number, cy: number, radius: number, r: Rect): boolean {
  const nearestX = Math.max(r.x, Math.min(cx, r.x + r.width));
  const nearestY = Math.max(r.y, Math.min(cy, r.y + r.height));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

export function collidesAt(x: number, y: number, radius: number = PLAYER_RADIUS, colliders: Rect[] = COLLIDERS): boolean {
  if (x - radius < 24 || x + radius > MAP_WIDTH - 24 || y - radius < 24 || y + radius > MAP_HEIGHT - 24) {
    return true;
  }
  for (let i = 0; i < colliders.length; i++) {
    if (circleIntersectsRect(x, y, radius, colliders[i])) {
      return true;
    }
  }
  return false;
}

export function moveWithCollision(
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius: number = PLAYER_RADIUS,
  colliders: Rect[] = COLLIDERS
): { x: number; y: number; blockedX: boolean; blockedY: boolean } {
  let nextX = Math.max(24 + radius, Math.min(MAP_WIDTH - 24 - radius, x + dx));
  let blockedX = false;
  if (collidesAt(nextX, y, radius, colliders)) {
    nextX = x;
    blockedX = true;
  }

  let nextY = Math.max(24 + radius, Math.min(MAP_HEIGHT - 24 - radius, y + dy));
  let blockedY = false;
  if (collidesAt(nextX, nextY, radius, colliders)) {
    nextY = y;
    blockedY = true;
  }

  return { x: nextX, y: nextY, blockedX, blockedY };
}

/**
 * If a user clicks inside a solid object, nudge the target slightly outward
 * so click-to-walk walks cleanly up to the desk/table instead of getting stuck.
 */
export function resolveWalkTarget(tx: number, ty: number, radius: number = PLAYER_RADIUS): Point {
  const clampedX = Math.max(24 + radius, Math.min(MAP_WIDTH - 24 - radius, tx));
  const clampedY = Math.max(24 + radius, Math.min(MAP_HEIGHT - 24 - radius, ty));
  if (!collidesAt(clampedX, clampedY, radius)) {
    return { x: clampedX, y: clampedY };
  }
  // Search small radial rings for nearest walkable point
  for (let dist = 16; dist <= 96; dist += 16) {
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
      const cx = clampedX + Math.cos(angle) * dist;
      const cy = clampedY + Math.sin(angle) * dist;
      if (!collidesAt(cx, cy, radius)) {
        return { x: cx, y: cy };
      }
    }
  }
  return { x: clampedX, y: clampedY };
}
