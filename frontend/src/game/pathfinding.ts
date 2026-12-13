import type { InteractableSpot } from '../types/protocol';
import {
  collidesAt,
  MAP_HEIGHT,
  MAP_WIDTH,
  PLAYER_RADIUS,
  type Point,
  resolveWalkTarget,
  TILE_SIZE,
} from './officeMap';

export const GRID_COLS = Math.floor(MAP_WIDTH / TILE_SIZE); // 50
export const GRID_ROWS = Math.floor(MAP_HEIGHT / TILE_SIZE); // 32

export interface OfficeInteractableSpot extends InteractableSpot {
  approachX: number;
  approachY: number;
}

export const INTERACTIVE_SPOTS: OfficeInteractableSpot[] = [
  // --- Reception ---
  {
    id: 'rec-kiosk',
    kind: 'kiosk',
    label: 'ตู้ลงเวลา WFH',
    actionLabel: 'เช็กอิน / ลงเวลา',
    seatX: 416,
    seatY: 734,
    approachX: 416,
    approachY: 734,
    facing: 'up',
    emote: 'check',
  },
  {
    id: 'rec-desk',
    kind: 'kiosk',
    label: 'เคาน์เตอร์ต้อนรับ',
    actionLabel: 'ติดต่อเคาน์เตอร์',
    seatX: 420,
    seatY: 918,
    approachX: 420,
    approachY: 918,
    facing: 'down',
    emote: 'wave',
  },
  {
    id: 'rec-sofa-n',
    kind: 'sofa',
    label: 'โซฟาต้อนรับ',
    actionLabel: 'นั่งพักโซฟา',
    seatX: 76,
    seatY: 814,
    approachX: 112,
    approachY: 798,
    facing: 'right',
    emote: 'wave',
  },
  {
    id: 'rec-sofa-s',
    kind: 'sofa',
    label: 'โซฟาต้อนรับ',
    actionLabel: 'นั่งพักโซฟา',
    seatX: 76,
    seatY: 896,
    approachX: 112,
    approachY: 912,
    facing: 'right',
    emote: 'wave',
  },

  // --- Work Zone: 5 desk pods x 4 chairs = 20 desk seats ---
  // Pod 1 (x=116, y=148, w=224, h=56)
  { id: 'wz-pod-1-nl', kind: 'desk', label: 'โต๊ะทำงาน Dev 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 170, seatY: 130, approachX: 170, approachY: 130, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-1-nr', kind: 'desk', label: 'โต๊ะทำงาน Dev 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 286, seatY: 130, approachX: 286, approachY: 130, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-1-sl', kind: 'desk', label: 'โต๊ะทำงาน Dev 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 170, seatY: 222, approachX: 170, approachY: 222, facing: 'up', emote: 'idea' },
  { id: 'wz-pod-1-sr', kind: 'desk', label: 'โต๊ะทำงาน Dev 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 286, seatY: 222, approachX: 286, approachY: 222, facing: 'up', emote: 'idea' },

  // Pod 2 (x=116, y=292, w=224, h=56)
  { id: 'wz-pod-2-nl', kind: 'desk', label: 'โต๊ะทำงาน Dev 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 170, seatY: 274, approachX: 170, approachY: 274, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-2-nr', kind: 'desk', label: 'โต๊ะทำงาน Dev 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 286, seatY: 274, approachX: 286, approachY: 274, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-2-sl', kind: 'desk', label: 'โต๊ะทำงาน Dev 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 170, seatY: 366, approachX: 170, approachY: 366, facing: 'up', emote: 'idea' },
  { id: 'wz-pod-2-sr', kind: 'desk', label: 'โต๊ะทำงาน Dev 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 286, seatY: 366, approachX: 286, approachY: 366, facing: 'up', emote: 'idea' },

  // Pod 3 (x=524, y=148, w=224, h=56)
  { id: 'wz-pod-3-nl', kind: 'desk', label: 'โต๊ะทำงาน Design 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 578, seatY: 130, approachX: 578, approachY: 130, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-3-nr', kind: 'desk', label: 'โต๊ะทำงาน Design 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 694, seatY: 130, approachX: 694, approachY: 130, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-3-sl', kind: 'desk', label: 'โต๊ะทำงาน Design 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 578, seatY: 222, approachX: 578, approachY: 222, facing: 'up', emote: 'idea' },
  { id: 'wz-pod-3-sr', kind: 'desk', label: 'โต๊ะทำงาน Design 1', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 694, seatY: 222, approachX: 694, approachY: 222, facing: 'up', emote: 'idea' },

  // Pod 4 (x=524, y=292, w=224, h=56)
  { id: 'wz-pod-4-nl', kind: 'desk', label: 'โต๊ะทำงาน Design 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 578, seatY: 274, approachX: 578, approachY: 274, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-4-nr', kind: 'desk', label: 'โต๊ะทำงาน Design 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 694, seatY: 274, approachX: 694, approachY: 274, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-4-sl', kind: 'desk', label: 'โต๊ะทำงาน Design 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 578, seatY: 366, approachX: 578, approachY: 366, facing: 'up', emote: 'idea' },
  { id: 'wz-pod-4-sr', kind: 'desk', label: 'โต๊ะทำงาน Design 2', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 694, seatY: 366, approachX: 694, approachY: 366, facing: 'up', emote: 'idea' },

  // Pod 5 (x=524, y=468, w=224, h=56)
  { id: 'wz-pod-5-nl', kind: 'desk', label: 'โต๊ะทำงาน Collab', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 578, seatY: 450, approachX: 578, approachY: 450, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-5-nr', kind: 'desk', label: 'โต๊ะทำงาน Collab', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 694, seatY: 450, approachX: 694, approachY: 450, facing: 'down', emote: 'idea' },
  { id: 'wz-pod-5-sl', kind: 'desk', label: 'โต๊ะทำงาน Collab', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 578, seatY: 542, approachX: 578, approachY: 542, facing: 'up', emote: 'idea' },
  { id: 'wz-pod-5-sr', kind: 'desk', label: 'โต๊ะทำงาน Collab', actionLabel: 'นั่งทำงานที่โต๊ะ', seatX: 694, seatY: 542, approachX: 694, approachY: 542, facing: 'up', emote: 'idea' },

  // --- Meeting A (x=1200, y=128, w=204, h=84): 6 chairs ---
  { id: 'ma-table-nl', kind: 'meeting', label: 'ห้องประชุม A', actionLabel: 'นั่งร่วมประชุม', seatX: 1240, seatY: 110, approachX: 1240, approachY: 110, facing: 'down', emote: 'clap' },
  { id: 'ma-table-nc', kind: 'meeting', label: 'ห้องประชุม A', actionLabel: 'นั่งร่วมประชุม', seatX: 1302, seatY: 110, approachX: 1302, approachY: 110, facing: 'down', emote: 'clap' },
  { id: 'ma-table-nr', kind: 'meeting', label: 'ห้องประชุม A', actionLabel: 'นั่งร่วมประชุม', seatX: 1364, seatY: 110, approachX: 1364, approachY: 110, facing: 'down', emote: 'clap' },
  { id: 'ma-table-sl', kind: 'meeting', label: 'ห้องประชุม A', actionLabel: 'นั่งร่วมประชุม', seatX: 1240, seatY: 230, approachX: 1240, approachY: 230, facing: 'up', emote: 'clap' },
  { id: 'ma-table-sc', kind: 'meeting', label: 'ห้องประชุม A', actionLabel: 'นั่งร่วมประชุม', seatX: 1302, seatY: 230, approachX: 1302, approachY: 230, facing: 'up', emote: 'clap' },
  { id: 'ma-table-sr', kind: 'meeting', label: 'ห้องประชุม A', actionLabel: 'นั่งร่วมประชุม', seatX: 1364, seatY: 230, approachX: 1364, approachY: 230, facing: 'up', emote: 'clap' },

  // --- Meeting B (x=1210, y=434, w=156, h=88): 4 table chairs + 2 sofa seats ---
  { id: 'mb-table-nl', kind: 'meeting', label: 'ห้องประชุม B', actionLabel: 'นั่งร่วมประชุม', seatX: 1254, seatY: 416, approachX: 1254, approachY: 416, facing: 'down', emote: 'clap' },
  { id: 'mb-table-nr', kind: 'meeting', label: 'ห้องประชุม B', actionLabel: 'นั่งร่วมประชุม', seatX: 1322, seatY: 416, approachX: 1322, approachY: 416, facing: 'down', emote: 'clap' },
  { id: 'mb-table-sl', kind: 'meeting', label: 'ห้องประชุม B', actionLabel: 'นั่งร่วมประชุม', seatX: 1254, seatY: 540, approachX: 1254, approachY: 540, facing: 'up', emote: 'clap' },
  { id: 'mb-table-sr', kind: 'meeting', label: 'ห้องประชุม B', actionLabel: 'นั่งร่วมประชุม', seatX: 1322, seatY: 540, approachX: 1322, approachY: 540, facing: 'up', emote: 'clap' },
  { id: 'mb-sofa-n', kind: 'sofa', label: 'โซฟาห้องประชุม B', actionLabel: 'นั่งพักโซฟา', seatX: 1498, seatY: 438, approachX: 1456, approachY: 438, facing: 'left', emote: 'wave' },
  { id: 'mb-sofa-s', kind: 'sofa', label: 'โซฟาห้องประชุม B', actionLabel: 'นั่งพักโซฟา', seatX: 1498, seatY: 498, approachX: 1456, approachY: 498, facing: 'left', emote: 'wave' },

  // --- Lounge & Cafe ---
  // Coffee Bar (x=1324, y=676, w=208, h=56): 3 bar stools
  { id: 'lg-bar-1', kind: 'coffee', label: 'บาร์กาแฟ', actionLabel: 'ชงกาแฟพักเบรก', seatX: 1366, seatY: 746, approachX: 1366, approachY: 754, facing: 'up', emote: 'coffee' },
  { id: 'lg-bar-2', kind: 'coffee', label: 'บาร์กาแฟ', actionLabel: 'ชงกาแฟพักเบรก', seatX: 1428, seatY: 746, approachX: 1428, approachY: 754, facing: 'up', emote: 'coffee' },
  { id: 'lg-bar-3', kind: 'coffee', label: 'บาร์กาแฟ', actionLabel: 'ชงกาแฟพักเบรก', seatX: 1490, seatY: 746, approachX: 1490, approachY: 754, facing: 'up', emote: 'coffee' },

  // Cafe Table 1 (x=700, y=748, w=76, h=76): 4 stools
  { id: 'lg-t1-n', kind: 'sofa', label: 'โต๊ะคาเฟ่ 1', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 738, seatY: 736, approachX: 738, approachY: 730, facing: 'down', emote: 'coffee' },
  { id: 'lg-t1-s', kind: 'sofa', label: 'โต๊ะคาเฟ่ 1', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 738, seatY: 836, approachX: 738, approachY: 842, facing: 'up', emote: 'coffee' },
  { id: 'lg-t1-w', kind: 'sofa', label: 'โต๊ะคาเฟ่ 1', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 688, seatY: 786, approachX: 682, approachY: 786, facing: 'right', emote: 'coffee' },
  { id: 'lg-t1-e', kind: 'sofa', label: 'โต๊ะคาเฟ่ 1', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 788, seatY: 786, approachX: 794, approachY: 786, facing: 'left', emote: 'coffee' },

  // Cafe Table 2 (x=1036, y=748, w=76, h=76): 4 stools
  { id: 'lg-t2-n', kind: 'sofa', label: 'โต๊ะคาเฟ่ 2', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 1074, seatY: 736, approachX: 1074, approachY: 730, facing: 'down', emote: 'coffee' },
  { id: 'lg-t2-s', kind: 'sofa', label: 'โต๊ะคาเฟ่ 2', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 1074, seatY: 836, approachX: 1074, approachY: 842, facing: 'up', emote: 'coffee' },
  { id: 'lg-t2-w', kind: 'sofa', label: 'โต๊ะคาเฟ่ 2', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 1024, seatY: 786, approachX: 1018, approachY: 786, facing: 'right', emote: 'coffee' },
  { id: 'lg-t2-e', kind: 'sofa', label: 'โต๊ะคาเฟ่ 2', actionLabel: 'นั่งโต๊ะคาเฟ่', seatX: 1124, seatY: 786, approachX: 1130, approachY: 786, facing: 'left', emote: 'coffee' },

  // Lounge Sofa (x=668, y=924, w=180, h=50): cushion center y=946
  { id: 'lg-sofa-l', kind: 'sofa', label: 'โซฟาคาเฟ่', actionLabel: 'นั่งพักโซฟา', seatX: 714, seatY: 946, approachX: 714, approachY: 904, facing: 'up', emote: 'wave' },
  { id: 'lg-sofa-r', kind: 'sofa', label: 'โซฟาคาเฟ่', actionLabel: 'นั่งพักโซฟา', seatX: 802, seatY: 946, approachX: 802, approachY: 904, facing: 'up', emote: 'wave' },

  // Lounge Beanbags
  { id: 'lg-beanbag-1', kind: 'sofa', label: 'บีนแบ็กคาเฟ่', actionLabel: 'นั่งพักบีนแบ็ก', seatX: 930, seatY: 932, approachX: 930, approachY: 896, facing: 'up', emote: 'wave' },
  { id: 'lg-beanbag-2', kind: 'sofa', label: 'บีนแบ็กคาเฟ่', actionLabel: 'นั่งพักบีนแบ็ก', seatX: 1188, seatY: 782, approachX: 1152, approachY: 782, facing: 'left', emote: 'coffee' },

  // Ping-Pong Table (x=1300, y=868, w=172, h=88)
  { id: 'lg-rec-l', kind: 'pingpong', label: 'โต๊ะปิงปอง', actionLabel: 'เล่นปิงปอง', seatX: 1280, seatY: 912, approachX: 1280, approachY: 912, facing: 'right', emote: 'clap' },
  { id: 'lg-rec-r', kind: 'pingpong', label: 'โต๊ะปิงปอง', actionLabel: 'เล่นปิงปอง', seatX: 1492, seatY: 912, approachX: 1492, approachY: 912, facing: 'left', emote: 'clap' },
];

export function findNearestInteractable(
  x: number,
  y: number,
  maxDist = 104
): OfficeInteractableSpot | null {
  let best: OfficeInteractableSpot | null = null;
  let bestDistSq = maxDist * maxDist;

  for (let i = 0; i < INTERACTIVE_SPOTS.length; i++) {
    const spot = INTERACTIVE_SPOTS[i];
    const dSeatSq = (spot.seatX - x) ** 2 + (spot.seatY - y) ** 2;
    const dAppSq = (spot.approachX - x) ** 2 + (spot.approachY - y) ** 2;
    const distSq = Math.min(dSeatSq, dAppSq);
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = spot;
    }
  }
  return best;
}

export function findInteractableAtPoint(
  x: number,
  y: number,
  maxDist = 38
): OfficeInteractableSpot | null {
  let best: OfficeInteractableSpot | null = null;
  let bestDistSq = maxDist * maxDist;

  for (let i = 0; i < INTERACTIVE_SPOTS.length; i++) {
    const spot = INTERACTIVE_SPOTS[i];
    const dx = spot.seatX - x;
    const dy = spot.seatY - y;
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = spot;
    }
  }
  return best;
}

export function isWalkablePoint(x: number, y: number): boolean {
  return !collidesAt(x, y, PLAYER_RADIUS);
}

// --- Walkability grid + connected components ---

const TOTAL_CELLS = GRID_COLS * GRID_ROWS;
const walkable = new Uint8Array(TOTAL_CELLS);
const componentIds = new Int32Array(TOTAL_CELLS);

function cellIndex(gx: number, gy: number): number {
  return gy * GRID_COLS + gx;
}

function cellCenterX(gx: number): number {
  return gx * TILE_SIZE + TILE_SIZE / 2;
}

function cellCenterY(gy: number): number {
  return gy * TILE_SIZE + TILE_SIZE / 2;
}

function toGridX(x: number): number {
  return Math.max(0, Math.min(GRID_COLS - 1, Math.floor(x / TILE_SIZE)));
}

function toGridY(y: number): number {
  return Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(y / TILE_SIZE)));
}

function initNavGrid(): void {
  for (let gy = 0; gy < GRID_ROWS; gy++) {
    const cy = cellCenterY(gy);
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const cx = cellCenterX(gx);
      const idx = cellIndex(gx, gy);
      walkable[idx] = collidesAt(cx, cy, PLAYER_RADIUS) ? 0 : 1;
      componentIds[idx] = -1;
    }
  }

  // Flood-fill 4-way/8-way (corner-safe) connected components
  let currentComp = 0;
  const queue = new Int32Array(TOTAL_CELLS);

  for (let startIdx = 0; startIdx < TOTAL_CELLS; startIdx++) {
    if (walkable[startIdx] === 0 || componentIds[startIdx] !== -1) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    componentIds[startIdx] = currentComp;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % GRID_COLS;
      const cy = (cur / GRID_COLS) | 0;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= GRID_COLS || ny < 0 || ny >= GRID_ROWS) continue;
          const nIdx = cellIndex(nx, ny);
          if (walkable[nIdx] === 0 || componentIds[nIdx] !== -1) continue;
          // No diagonal corner cutting
          if (dx !== 0 && dy !== 0) {
            if (walkable[cellIndex(cx + dx, cy)] === 0 || walkable[cellIndex(cx, cy + dy)] === 0) {
              continue;
            }
          }
          componentIds[nIdx] = currentComp;
          queue[tail++] = nIdx;
        }
      }
    }
    currentComp++;
  }
}

initNavGrid();

function findNearestWalkableCell(
  px: number,
  py: number,
  requiredComponent = -1
): { gx: number; gy: number } | null {
  const startGx = toGridX(px);
  const startGy = toGridY(py);
  const startIdx = cellIndex(startGx, startGy);

  if (
    walkable[startIdx] === 1 &&
    (requiredComponent === -1 || componentIds[startIdx] === requiredComponent)
  ) {
    return { gx: startGx, gy: startGy };
  }

  let bestGx = -1;
  let bestGy = -1;
  let bestDistSq = Infinity;

  for (let gy = 0; gy < GRID_ROWS; gy++) {
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const idx = cellIndex(gx, gy);
      if (walkable[idx] === 0) continue;
      if (requiredComponent !== -1 && componentIds[idx] !== requiredComponent) continue;
      const dx = cellCenterX(gx) - px;
      const dy = cellCenterY(gy) - py;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestGx = gx;
        bestGy = gy;
      }
    }
  }

  return bestGx !== -1 ? { gx: bestGx, gy: bestGy } : null;
}

function octileHeuristic(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
}

export function hasLineOfSight(ax: number, ay: number, bx: number, by: number): boolean {
  const dist = Math.hypot(bx - ax, by - ay);
  if (dist < 1) return true;
  const steps = Math.ceil(dist / 6);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    if (collidesAt(px, py, PLAYER_RADIUS)) {
      return false;
    }
  }
  return !collidesAt(bx, by, PLAYER_RADIUS);
}

function smoothPath(start: Point, rawWaypoints: Point[]): Point[] {
  if (rawWaypoints.length <= 1) return rawWaypoints;

  const full = [start, ...rawWaypoints];
  const smoothed: Point[] = [];
  let anchorIdx = 0;

  while (anchorIdx < full.length - 1) {
    let furthest = anchorIdx + 1;
    for (let j = full.length - 1; j > anchorIdx + 1; j--) {
      if (hasLineOfSight(full[anchorIdx].x, full[anchorIdx].y, full[j].x, full[j].y)) {
        furthest = j;
        break;
      }
    }
    smoothed.push(full[furthest]);
    anchorIdx = furthest;
  }

  return smoothed;
}

export function findOfficePath(
  startX: number,
  startY: number,
  goalX: number,
  goalY: number
): Point[] {
  const resolvedGoal = resolveWalkTarget(goalX, goalY, PLAYER_RADIUS);

  // Fast path: direct line-of-sight
  if (hasLineOfSight(startX, startY, resolvedGoal.x, resolvedGoal.y)) {
    if (Math.hypot(resolvedGoal.x - startX, resolvedGoal.y - startY) <= 4) {
      return [];
    }
    return [resolvedGoal];
  }

  const startCell = findNearestWalkableCell(startX, startY);
  if (!startCell) {
    return [resolvedGoal];
  }

  const startIdx = cellIndex(startCell.gx, startCell.gy);
  const startComp = componentIds[startIdx];
  const goalCell = findNearestWalkableCell(resolvedGoal.x, resolvedGoal.y, startComp);
  if (!goalCell) {
    return [resolvedGoal];
  }

  const goalIdx = cellIndex(goalCell.gx, goalCell.gy);
  if (startIdx === goalIdx) {
    return [resolvedGoal];
  }

  // Admissible 8-way A*
  const gScore = new Float64Array(TOTAL_CELLS);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(TOTAL_CELLS);
  cameFrom.fill(-1);
  const closed = new Uint8Array(TOTAL_CELLS);

  // Simple binary min-heap on [fScore, idx]
  const heapIdx: number[] = [];
  const heapF: number[] = [];

  const pushHeap = (idx: number, f: number): void => {
    heapIdx.push(idx);
    heapF.push(f);
    let i = heapIdx.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapF[parent] <= heapF[i]) break;
      [heapIdx[parent], heapIdx[i]] = [heapIdx[i], heapIdx[parent]];
      [heapF[parent], heapF[i]] = [heapF[i], heapF[parent]];
      i = parent;
    }
  };

  const popHeap = (): number => {
    const top = heapIdx[0];
    const lastIdx = heapIdx.pop()!;
    const lastF = heapF.pop()!;
    if (heapIdx.length > 0) {
      heapIdx[0] = lastIdx;
      heapF[0] = lastF;
      let i = 0;
      const n = heapIdx.length;
      while (true) {
        let smallest = i;
        const left = i * 2 + 1;
        const right = left + 1;
        if (left < n && heapF[left] < heapF[smallest]) smallest = left;
        if (right < n && heapF[right] < heapF[smallest]) smallest = right;
        if (smallest === i) break;
        [heapIdx[i], heapIdx[smallest]] = [heapIdx[smallest], heapIdx[i]];
        [heapF[i], heapF[smallest]] = [heapF[smallest], heapF[i]];
        i = smallest;
      }
    }
    return top;
  };

  gScore[startIdx] = 0;
  pushHeap(startIdx, octileHeuristic(startCell.gx, startCell.gy, goalCell.gx, goalCell.gy));

  let found = false;
  while (heapIdx.length > 0) {
    const cur = popHeap();
    if (cur === goalIdx) {
      found = true;
      break;
    }
    if (closed[cur] === 1) continue;
    closed[cur] = 1;

    const cx = cur % GRID_COLS;
    const cy = (cur / GRID_COLS) | 0;
    const curG = gScore[cur];

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= GRID_COLS || ny < 0 || ny >= GRID_ROWS) continue;
        const nIdx = cellIndex(nx, ny);
        if (walkable[nIdx] === 0 || closed[nIdx] === 1) continue;

        // Prevent diagonal corner cutting
        if (dx !== 0 && dy !== 0) {
          if (walkable[cellIndex(cx + dx, cy)] === 0 || walkable[cellIndex(cx, cy + dy)] === 0) {
            continue;
          }
        }

        const stepCost = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
        const tentativeG = curG + stepCost;
        if (tentativeG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentativeG;
          const f = tentativeG + octileHeuristic(nx, ny, goalCell.gx, goalCell.gy);
          pushHeap(nIdx, f);
        }
      }
    }
  }

  if (!found) {
    return [resolvedGoal];
  }

  const rawPoints: Point[] = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    const gx = trace % GRID_COLS;
    const gy = (trace / GRID_COLS) | 0;
    rawPoints.push({ x: cellCenterX(gx), y: cellCenterY(gy) });
    trace = cameFrom[trace];
  }
  rawPoints.reverse();

  // If the exact resolved goal is visible from the last tile center (or replaces it), refine final endpoint
  if (rawPoints.length > 0) {
    const last = rawPoints[rawPoints.length - 1];
    if (hasLineOfSight(last.x, last.y, resolvedGoal.x, resolvedGoal.y)) {
      rawPoints[rawPoints.length - 1] = resolvedGoal;
    }
  } else {
    rawPoints.push(resolvedGoal);
  }

  return smoothPath({ x: startX, y: startY }, rawPoints);
}
