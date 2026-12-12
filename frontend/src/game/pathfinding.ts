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

export const INTERACTIVE_SPOTS: InteractableSpot[] = [
  {
    id: 'rec-kiosk',
    kind: 'kiosk',
    label: 'ตู้ลงเวลา WFH',
    actionLabel: 'เช็กอิน / ลงเวลา',
    seatX: 400,
    seatY: 744,
    facing: 'up',
    emote: 'check',
  },
  {
    id: 'rec-sofa',
    kind: 'sofa',
    label: 'โซฟาต้อนรับ',
    actionLabel: 'นั่งพักโซฟา',
    seatX: 112,
    seatY: 802,
    facing: 'right',
    emote: 'wave',
  },
  {
    id: 'wz-pod-1',
    kind: 'desk',
    label: 'โต๊ะทำงาน Dev 1',
    actionLabel: 'นั่งทำงานที่โต๊ะ',
    seatX: 164,
    seatY: 224,
    facing: 'up',
    emote: 'idea',
  },
  {
    id: 'wz-pod-2',
    kind: 'desk',
    label: 'โต๊ะทำงาน Dev 2',
    actionLabel: 'นั่งทำงานที่โต๊ะ',
    seatX: 292,
    seatY: 224,
    facing: 'up',
    emote: 'idea',
  },
  {
    id: 'wz-pod-3',
    kind: 'desk',
    label: 'โต๊ะทำงาน Design 1',
    actionLabel: 'นั่งทำงานที่โต๊ะ',
    seatX: 572,
    seatY: 224,
    facing: 'up',
    emote: 'idea',
  },
  {
    id: 'wz-pod-4',
    kind: 'desk',
    label: 'โต๊ะทำงาน Design 2',
    actionLabel: 'นั่งทำงานที่โต๊ะ',
    seatX: 700,
    seatY: 224,
    facing: 'up',
    emote: 'idea',
  },
  {
    id: 'wz-pod-5',
    kind: 'desk',
    label: 'โต๊ะทำงาน Collab',
    actionLabel: 'นั่งทำงานที่โต๊ะ',
    seatX: 572,
    seatY: 448,
    facing: 'down',
    emote: 'idea',
  },
  {
    id: 'ma-table',
    kind: 'meeting',
    label: 'ห้องประชุม A',
    actionLabel: 'นั่งร่วมประชุม',
    seatX: 1302,
    seatY: 230,
    facing: 'up',
    emote: 'clap',
  },
  {
    id: 'mb-table',
    kind: 'meeting',
    label: 'ห้องประชุม B',
    actionLabel: 'นั่งร่วมประชุม',
    seatX: 1288,
    seatY: 540,
    facing: 'up',
    emote: 'clap',
  },
  {
    id: 'lg-bar',
    kind: 'coffee',
    label: 'บาร์กาแฟ',
    actionLabel: 'ชงกาแฟพักเบรก',
    seatX: 1428,
    seatY: 752,
    facing: 'up',
    emote: 'coffee',
  },
  {
    id: 'lg-sofa',
    kind: 'sofa',
    label: 'โซฟาคาเฟ่',
    actionLabel: 'นั่งพักโซฟา',
    seatX: 758,
    seatY: 904,
    facing: 'up',
    emote: 'wave',
  },
  {
    id: 'lg-rec',
    kind: 'pingpong',
    label: 'โต๊ะปิงปอง',
    actionLabel: 'เล่นปิงปอง',
    seatX: 1280,
    seatY: 912,
    facing: 'right',
    emote: 'clap',
  },
];

export function findNearestInteractable(
  x: number,
  y: number,
  maxDist = 84
): InteractableSpot | null {
  let best: InteractableSpot | null = null;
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
