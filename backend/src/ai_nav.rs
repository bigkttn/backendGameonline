use std::cmp::Ordering;
use std::collections::BinaryHeap;

pub const MAP_WIDTH: f64 = 1600.0;
pub const MAP_HEIGHT: f64 = 1040.0;
pub const TILE_SIZE: f64 = 32.0;
pub const PLAYER_RADIUS: f64 = 14.0;
pub const GRID_WIDTH: usize = 50;
pub const GRID_HEIGHT: usize = 32;

#[derive(Debug, Clone, Copy)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub const fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }
}

/// Exact WALL_SEGMENTS copied from `frontend/src/game/officeMap.ts`.
pub const WALL_SEGMENTS: &[Rect] = &[
    // Outer perimeter walls
    Rect::new(0.0, 0.0, MAP_WIDTH, 24.0),
    Rect::new(0.0, MAP_HEIGHT - 24.0, MAP_WIDTH, 24.0),
    Rect::new(0.0, 0.0, 24.0, MAP_HEIGHT),
    Rect::new(MAP_WIDTH - 24.0, 0.0, 24.0, MAP_HEIGHT),
    // Reception <-> Work Zone horizontal wall (wide 170px straight doorway at x: 175..345)
    Rect::new(24.0, 612.0, 151.0, 16.0),
    Rect::new(345.0, 612.0, 175.0, 16.0),
    // Reception <-> Lounge vertical wall (doorway at y: 760..900)
    Rect::new(512.0, 620.0, 16.0, 140.0),
    Rect::new(512.0, 900.0, 16.0, 116.0),
    // Work Zone <-> Lounge horizontal wall (doorway at x: 680..820)
    Rect::new(520.0, 612.0, 160.0, 16.0),
    Rect::new(820.0, 612.0, 160.0, 16.0),
    // Meeting B <-> Lounge horizontal glass wall (doorway at x: 1220..1340)
    Rect::new(980.0, 612.0, 240.0, 16.0),
    Rect::new(1340.0, 612.0, 236.0, 16.0),
    // Work Zone <-> Meeting A & B vertical glass wall
    Rect::new(972.0, 24.0, 16.0, 96.0),
    Rect::new(972.0, 240.0, 16.0, 170.0),
    Rect::new(972.0, 530.0, 16.0, 90.0),
    // Meeting A <-> Meeting B full horizontal divider wall (no center gap; solid backing for whiteboard)
    Rect::new(980.0, 312.0, 200.0, 16.0),
    Rect::new(1180.0, 312.0, 200.0, 16.0),
    Rect::new(1380.0, 312.0, 196.0, 16.0),
];

/// Exact solid FURNITURE_ITEMS rectangles copied from `frontend/src/game/officeMap.ts`.
pub const SOLID_FURNITURE: &[Rect] = &[
    // Reception
    Rect::new(344.0, 944.0, 152.0, 48.0), // rec-desk
    Rect::new(392.0, 660.0, 48.0, 48.0),  // rec-kiosk
    Rect::new(48.0, 790.0, 48.0, 132.0),  // rec-sofa
    Rect::new(112.0, 826.0, 36.0, 60.0),  // rec-table
    Rect::new(44.0, 644.0, 34.0, 34.0),   // rec-plant-1
    Rect::new(46.0, 956.0, 34.0, 34.0),   // rec-plant-2
    // Work Zone
    Rect::new(136.0, 36.0, 176.0, 36.0),  // wz-shelf-1
    Rect::new(544.0, 36.0, 176.0, 36.0),  // wz-shelf-2
    Rect::new(896.0, 44.0, 44.0, 44.0),   // wz-cooler
    Rect::new(116.0, 148.0, 224.0, 56.0), // wz-pod-1
    Rect::new(116.0, 292.0, 224.0, 56.0), // wz-pod-2
    Rect::new(524.0, 148.0, 224.0, 56.0), // wz-pod-3
    Rect::new(524.0, 292.0, 224.0, 56.0), // wz-pod-4
    Rect::new(524.0, 468.0, 224.0, 56.0), // wz-pod-5
    Rect::new(46.0, 46.0, 34.0, 34.0),    // wz-plant-1
    Rect::new(46.0, 552.0, 34.0, 34.0),   // wz-plant-2
    Rect::new(912.0, 552.0, 34.0, 34.0),  // wz-plant-3
    // Meeting A
    Rect::new(1200.0, 24.0, 180.0, 16.0),  // ma-board
    Rect::new(1200.0, 128.0, 204.0, 84.0), // ma-table
    Rect::new(1522.0, 44.0, 34.0, 34.0),   // ma-plant-1
    Rect::new(1522.0, 266.0, 34.0, 34.0),  // ma-plant-2
    // Meeting B
    Rect::new(1200.0, 328.0, 160.0, 16.0), // mb-board
    Rect::new(1210.0, 434.0, 156.0, 88.0), // mb-table
    Rect::new(1476.0, 396.0, 52.0, 144.0), // mb-sofa
    Rect::new(1522.0, 568.0, 34.0, 34.0),  // mb-plant
    // Lounge & Cafe
    Rect::new(1324.0, 676.0, 208.0, 56.0), // lg-bar
    Rect::new(700.0, 748.0, 76.0, 76.0),   // lg-table-1
    Rect::new(1036.0, 748.0, 76.0, 76.0),  // lg-table-2
    Rect::new(668.0, 924.0, 180.0, 50.0),  // lg-sofa
    Rect::new(1300.0, 868.0, 172.0, 88.0), // lg-rec
    Rect::new(556.0, 652.0, 34.0, 34.0),   // lg-plant-1
    Rect::new(1520.0, 956.0, 34.0, 34.0),  // lg-plant-2
    Rect::new(1170.0, 956.0, 34.0, 34.0),  // lg-plant-3
];

pub fn circle_intersects_rect(cx: f64, cy: f64, radius: f64, r: &Rect) -> bool {
    let nearest_x = cx.clamp(r.x, r.x + r.width);
    let nearest_y = cy.clamp(r.y, r.y + r.height);
    let dx = cx - nearest_x;
    let dy = cy - nearest_y;
    dx * dx + dy * dy < radius * radius
}

pub fn collides_at(x: f64, y: f64, radius: f64) -> bool {
    if x - radius < 24.0
        || x + radius > MAP_WIDTH - 24.0
        || y - radius < 24.0
        || y + radius > MAP_HEIGHT - 24.0
    {
        return true;
    }
    WALL_SEGMENTS
        .iter()
        .chain(SOLID_FURNITURE.iter())
        .any(|r| circle_intersects_rect(x, y, radius, r))
}

pub fn zone_at(x: f64, y: f64) -> &'static str {
    let zones: [(&str, Rect); 5] = [
        ("reception", Rect::new(24.0, 620.0, 496.0, 396.0)),
        ("work_zone", Rect::new(24.0, 24.0, 956.0, 596.0)),
        ("meeting_a", Rect::new(980.0, 24.0, 596.0, 296.0)),
        ("meeting_b", Rect::new(980.0, 320.0, 596.0, 300.0)),
        ("lounge", Rect::new(520.0, 620.0, 1056.0, 396.0)),
    ];

    for (id, b) in &zones {
        if x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height {
            return id;
        }
    }

    let mut best = "reception";
    let mut best_d = f64::INFINITY;
    for (id, b) in &zones {
        let cx = b.x + b.width * 0.5;
        let cy = b.y + b.height * 0.5;
        let d = (x - cx).powi(2) + (y - cy).powi(2);
        if d < best_d {
            best_d = d;
            best = id;
        }
    }
    best
}

#[derive(Debug, Clone)]
pub struct OfficeNavGrid {
    pub walkable: Vec<bool>,
    pub components: Vec<u32>,
}

#[derive(Debug, Clone, Copy)]
struct OpenNode {
    f: f64,
    idx: usize,
}

impl PartialEq for OpenNode {
    fn eq(&self, other: &Self) -> bool {
        self.idx == other.idx && (self.f - other.f).abs() < 1e-12
    }
}

impl Eq for OpenNode {}

impl Ord for OpenNode {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .f
            .partial_cmp(&self.f)
            .unwrap_or(Ordering::Equal)
            .then_with(|| self.idx.cmp(&other.idx))
    }
}

impl PartialOrd for OpenNode {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Default for OfficeNavGrid {
    fn default() -> Self {
        Self::new()
    }
}

impl OfficeNavGrid {
    pub fn new() -> Self {
        let total = GRID_WIDTH * GRID_HEIGHT;
        let mut walkable = vec![false; total];

        for gy in 0..GRID_HEIGHT {
            for gx in 0..GRID_WIDTH {
                let wx = gx as f64 * TILE_SIZE + TILE_SIZE * 0.5;
                let wy = gy as f64 * TILE_SIZE + TILE_SIZE * 0.5;
                walkable[gy * GRID_WIDTH + gx] = !collides_at(wx, wy, PLAYER_RADIUS);
            }
        }

        // Flood-fill connected component IDs (0 = unwalkable, >= 1 = component id)
        let mut components = vec![0u32; total];
        let mut next_comp = 1u32;
        let mut queue = Vec::new();

        for start_idx in 0..total {
            if !walkable[start_idx] || components[start_idx] != 0 {
                continue;
            }
            components[start_idx] = next_comp;
            queue.push(start_idx);

            while let Some(idx) = queue.pop() {
                let gx = idx % GRID_WIDTH;
                let gy = idx / GRID_WIDTH;

                let dirs: [(isize, isize); 8] = [
                    (1, 0),
                    (-1, 0),
                    (0, 1),
                    (0, -1),
                    (1, 1),
                    (1, -1),
                    (-1, 1),
                    (-1, -1),
                ];

                for (dx, dy) in dirs {
                    let nx = gx as isize + dx;
                    let ny = gy as isize + dy;
                    if nx < 0 || ny < 0 || nx >= GRID_WIDTH as isize || ny >= GRID_HEIGHT as isize
                    {
                        continue;
                    }
                    let nxu = nx as usize;
                    let nyu = ny as usize;
                    let nidx = nyu * GRID_WIDTH + nxu;
                    if !walkable[nidx] || components[nidx] != 0 {
                        continue;
                    }
                    // No diagonal corner cutting
                    if dx != 0 && dy != 0 {
                        let ortho_x = gy * GRID_WIDTH + nxu;
                        let ortho_y = nyu * GRID_WIDTH + gx;
                        if !walkable[ortho_x] || !walkable[ortho_y] {
                            continue;
                        }
                    }
                    components[nidx] = next_comp;
                    queue.push(nidx);
                }
            }

            next_comp += 1;
        }

        Self {
            walkable,
            components,
        }
    }

    #[inline]
    pub fn index(gx: usize, gy: usize) -> usize {
        gy * GRID_WIDTH + gx
    }

    #[inline]
    pub fn is_walkable(&self, gx: usize, gy: usize) -> bool {
        gx < GRID_WIDTH && gy < GRID_HEIGHT && self.walkable[Self::index(gx, gy)]
    }

    #[inline]
    pub fn component_of(&self, gx: usize, gy: usize) -> u32 {
        if gx < GRID_WIDTH && gy < GRID_HEIGHT {
            self.components[Self::index(gx, gy)]
        } else {
            0
        }
    }

    pub fn world_to_cell(wx: f64, wy: f64) -> (usize, usize) {
        let gx = (wx / TILE_SIZE).floor().clamp(0.0, (GRID_WIDTH - 1) as f64) as usize;
        let gy = (wy / TILE_SIZE).floor().clamp(0.0, (GRID_HEIGHT - 1) as f64) as usize;
        (gx, gy)
    }

    pub fn cell_to_world(gx: usize, gy: usize) -> (f64, f64) {
        (
            gx as f64 * TILE_SIZE + TILE_SIZE * 0.5,
            gy as f64 * TILE_SIZE + TILE_SIZE * 0.5,
        )
    }

    pub fn nearest_walkable_cell(&self, gx: usize, gy: usize) -> Option<(usize, usize)> {
        if self.is_walkable(gx, gy) {
            return Some((gx, gy));
        }
        let mut best: Option<((usize, usize), usize)> = None;
        for r in 1..=8isize {
            for dy in -r..=r {
                for dx in -r..=r {
                    let nx = gx as isize + dx;
                    let ny = gy as isize + dy;
                    if nx < 0 || ny < 0 || nx >= GRID_WIDTH as isize || ny >= GRID_HEIGHT as isize
                    {
                        continue;
                    }
                    let nxu = nx as usize;
                    let nyu = ny as usize;
                    if self.is_walkable(nxu, nyu) {
                        let d2 = (dx * dx + dy * dy) as usize;
                        if best.map(|(_, bd)| d2 < bd).unwrap_or(true) {
                            best = Some(((nxu, nyu), d2));
                        }
                    }
                }
            }
            if let Some((cell, _)) = best {
                return Some(cell);
            }
        }
        None
    }

    #[inline]
    pub fn octile_heuristic(ax: usize, ay: usize, bx: usize, by: usize) -> f64 {
        let dx = ax.abs_diff(bx) as f64;
        let dy = ay.abs_diff(by) as f64;
        (dx + dy) + (std::f64::consts::SQRT_2 - 2.0) * dx.min(dy)
    }

    /// 8-way A* (or Dijkstra when `use_heuristic == false`) with NO diagonal corner cutting.
    /// Fast-fails via connected component ID check.
    pub fn search_grid(
        &self,
        start: (usize, usize),
        goal: (usize, usize),
        use_heuristic: bool,
    ) -> Option<(Vec<(usize, usize)>, f64)> {
        if !self.is_walkable(start.0, start.1) || !self.is_walkable(goal.0, goal.1) {
            return None;
        }
        let start_comp = self.component_of(start.0, start.1);
        let goal_comp = self.component_of(goal.0, goal.1);
        if start_comp == 0 || start_comp != goal_comp {
            return None;
        }

        let start_idx = Self::index(start.0, start.1);
        let goal_idx = Self::index(goal.0, goal.1);
        if start_idx == goal_idx {
            return Some((vec![start], 0.0));
        }

        let total = GRID_WIDTH * GRID_HEIGHT;
        let mut g_score = vec![f64::INFINITY; total];
        let mut came_from = vec![usize::MAX; total];
        let mut closed = vec![false; total];
        let mut open = BinaryHeap::new();

        g_score[start_idx] = 0.0;
        let h0 = if use_heuristic {
            Self::octile_heuristic(start.0, start.1, goal.0, goal.1)
        } else {
            0.0
        };
        open.push(OpenNode {
            f: h0,
            idx: start_idx,
        });

        let dirs: [(isize, isize, f64); 8] = [
            (1, 0, 1.0),
            (-1, 0, 1.0),
            (0, 1, 1.0),
            (0, -1, 1.0),
            (1, 1, std::f64::consts::SQRT_2),
            (1, -1, std::f64::consts::SQRT_2),
            (-1, 1, std::f64::consts::SQRT_2),
            (-1, -1, std::f64::consts::SQRT_2),
        ];

        while let Some(current) = open.pop() {
            if closed[current.idx] {
                continue;
            }
            if current.idx == goal_idx {
                let mut path = Vec::new();
                let mut cur = goal_idx;
                while cur != usize::MAX {
                    path.push((cur % GRID_WIDTH, cur / GRID_WIDTH));
                    if cur == start_idx {
                        break;
                    }
                    cur = came_from[cur];
                }
                path.reverse();
                return Some((path, g_score[goal_idx]));
            }

            closed[current.idx] = true;
            let cx = current.idx % GRID_WIDTH;
            let cy = current.idx / GRID_WIDTH;

            for (dx, dy, step_cost) in dirs {
                let nx = cx as isize + dx;
                let ny = cy as isize + dy;
                if nx < 0 || ny < 0 || nx >= GRID_WIDTH as isize || ny >= GRID_HEIGHT as isize {
                    continue;
                }
                let nxu = nx as usize;
                let nyu = ny as usize;
                let nidx = Self::index(nxu, nyu);
                if closed[nidx] || !self.walkable[nidx] {
                    continue;
                }

                // Prevent diagonal corner cutting
                if dx != 0 && dy != 0 {
                    if !self.walkable[Self::index(nxu, cy)] || !self.walkable[Self::index(cx, nyu)]
                    {
                        continue;
                    }
                }

                let tentative_g = g_score[current.idx] + step_cost;
                if tentative_g + 1e-12 < g_score[nidx] {
                    came_from[nidx] = current.idx;
                    g_score[nidx] = tentative_g;
                    let h = if use_heuristic {
                        Self::octile_heuristic(nxu, nyu, goal.0, goal.1)
                    } else {
                        0.0
                    };
                    open.push(OpenNode {
                        f: tentative_g + h,
                        idx: nidx,
                    });
                }
            }
        }

        None
    }

    pub fn astar_grid(&self, start: (usize, usize), goal: (usize, usize)) -> Option<(Vec<(usize, usize)>, f64)> {
        self.search_grid(start, goal, true)
    }

    pub fn dijkstra_grid(&self, start: (usize, usize), goal: (usize, usize)) -> Option<(Vec<(usize, usize)>, f64)> {
        self.search_grid(start, goal, false)
    }

    /// Find a world-space path from `(start_x, start_y)` to `(goal_x, goal_y)`.
    pub fn find_world_path(
        &self,
        start_x: f64,
        start_y: f64,
        goal_x: f64,
        goal_y: f64,
    ) -> Option<Vec<(f64, f64)>> {
        let s0 = Self::world_to_cell(start_x, start_y);
        let g0 = Self::world_to_cell(goal_x, goal_y);
        let start = self.nearest_walkable_cell(s0.0, s0.1)?;
        let goal = self.nearest_walkable_cell(g0.0, g0.1)?;
        let (cells, _) = self.astar_grid(start, goal)?;

        let mut waypoints: Vec<(f64, f64)> = cells
            .into_iter()
            .skip(1)
            .map(|(gx, gy)| Self::cell_to_world(gx, gy))
            .collect();

        if !collides_at(goal_x, goal_y, PLAYER_RADIUS) {
            if let Some(last) = waypoints.last_mut() {
                *last = (goal_x, goal_y);
            } else {
                waypoints.push((goal_x, goal_y));
            }
        }
        Some(waypoints)
    }

    pub fn all_walkable_cells(&self) -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        for gy in 0..GRID_HEIGHT {
            for gx in 0..GRID_WIDTH {
                if self.is_walkable(gx, gy) {
                    out.push((gx, gy));
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_astar_admissibility_matches_dijkstra() {
        let grid = OfficeNavGrid::new();
        let walkable = grid.all_walkable_cells();
        assert!(walkable.len() > 200, "office grid must have plenty of walkable tiles");

        // Verify all 5 zones are connected and reachable from reception spawn
        let zone_spawns = [
            ("reception", (240.0, 840.0)),
            ("work_zone", (460.0, 340.0)),
            ("meeting_a", (1120.0, 170.0)),
            ("meeting_b", (1120.0, 470.0)),
            ("lounge", (910.0, 820.0)),
        ];
        let rec_cell = OfficeNavGrid::world_to_cell(240.0, 840.0);
        assert!(grid.is_walkable(rec_cell.0, rec_cell.1));

        // Verify north corridor from reception (240, 840) to work_zone (240, 560) is completely open
        for y in (560..=840).step_by(16) {
            assert!(
                !collides_at(240.0, y as f64, PLAYER_RADIUS),
                "reception->work_zone north corridor at y={y} must be clear"
            );
        }
        // Verify Meeting A <-> B horizontal divider wall is solid at y=320 across x=980..1576
        assert!(collides_at(1280.0, 320.0, PLAYER_RADIUS));

        for (zone_name, (wx, wy)) in zone_spawns {
            let cell = OfficeNavGrid::world_to_cell(wx, wy);
            assert!(
                grid.is_walkable(cell.0, cell.1),
                "zone {zone_name} spawn ({wx}, {wy}) should be walkable"
            );
            let astar = grid.astar_grid(rec_cell, cell);
            assert!(
                astar.is_some(),
                "zone {zone_name} should be reachable from reception"
            );
        }

        // 50 seeded deterministic random walkable start/goal pairs: A* cost must match Dijkstra within 1e-4
        let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
        let mut next_usize = |bound: usize| -> usize {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed as usize) % bound
        };

        let mut tested = 0usize;
        while tested < 50 {
            let s = walkable[next_usize(walkable.len())];
            let g = walkable[next_usize(walkable.len())];
            if grid.component_of(s.0, s.1) != grid.component_of(g.0, g.1) {
                continue;
            }
            let (path_a, cost_a) = grid
                .astar_grid(s, g)
                .expect("same-component A* must find path");
            let (_path_d, cost_d) = grid
                .dijkstra_grid(s, g)
                .expect("same-component Dijkstra must find path");
            assert!(
                (cost_a - cost_d).abs() < 1e-4,
                "A* cost {cost_a} != Dijkstra cost {cost_d} for {s:?} -> {g:?}"
            );
            // Verify path has no diagonal corner cutting and every tile is walkable
            for win in path_a.windows(2) {
                let (ax, ay) = win[0];
                let (bx, by) = win[1];
                assert!(grid.is_walkable(bx, by));
                let dx = bx as isize - ax as isize;
                let dy = by as isize - ay as isize;
                assert!(dx.abs() <= 1 && dy.abs() <= 1);
                if dx != 0 && dy != 0 {
                    assert!(
                        grid.is_walkable(bx, ay) && grid.is_walkable(ax, by),
                        "diagonal corner cut detected from ({ax},{ay}) to ({bx},{by})"
                    );
                }
            }
            tested += 1;
        }
    }
}
