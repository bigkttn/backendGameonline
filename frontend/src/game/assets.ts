import { Container, Graphics, Rectangle, Text } from 'pixi.js';
import type { PlayerPresence, WorkStatus } from '../types/protocol';
import {
  type Direction,
  type FurnitureItem,
  FURNITURE_ITEMS,
  MAP_HEIGHT,
  MAP_WIDTH,
  OFFICE_ZONES,
  PROXIMITY_RADIUS,
  TILE_SIZE,
  WALL_SEGMENTS,
} from './officeMap';
import type { SquashState } from './juice';

const STATUS_COLORS: Record<WorkStatus, number> = {
  working: 0x059669,
  lunch: 0xf59e0b,
  meeting: 0xa855f7,
  away: 0x64748b,
  clocked_out: 0xdc2626,
  offline: 0x475569,
};

export function parseHexColor(input: string | undefined, fallback = 0x6366f1): number {
  if (!input) return fallback;
  const cleaned = input.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return fallback;
  return parseInt(cleaned, 16);
}

export function renderOfficeMap(
  floorLayer: Container,
  furnitureLayer: Container,
  zoneOverlayLayer: Container
): void {
  const floorGfx = new Graphics();

  // Base slate canvas
  floorGfx.rect(0, 0, MAP_WIDTH, MAP_HEIGHT).fill({ color: 0x0f172a });

  // Zone floors
  // Reception
  floorGfx.rect(24, 620, 496, 396).fill({ color: 0x162033 });
  // Work zone
  floorGfx.rect(24, 24, 956, 596).fill({ color: 0x131c2e });
  // Meeting A
  floorGfx.rect(980, 24, 596, 296).fill({ color: 0x1a1932 });
  // Meeting B
  floorGfx.rect(980, 320, 596, 300).fill({ color: 0x132235 });
  // Lounge warm wood floor
  floorGfx.rect(520, 620, 1056, 396).fill({ color: 0x261d18 });

  // Lounge wood plank pattern
  for (let y = 620; y < 1016; y += 22) {
    const shade = (Math.floor(y / 22) % 2 === 0) ? 0x2d221c : 0x221a15;
    floorGfx.rect(520, y, 1056, 20).fill({ color: shade, alpha: 0.65 });
    floorGfx.moveTo(520, y).lineTo(1576, y).stroke({ width: 1, color: 0x17110d, alpha: 0.5 });
  }

  // Subtle 32px tile grid over non-wood office areas
  for (let x = 24; x <= 1576; x += TILE_SIZE) {
    const maxY = x < 520 ? 1016 : 620;
    floorGfx.moveTo(x, 24).lineTo(x, maxY).stroke({ width: 1, color: 0x94a3b8, alpha: 0.05 });
  }
  for (let y = 24; y <= 1016; y += TILE_SIZE) {
    const maxX = y >= 620 ? 520 : 1576;
    floorGfx.moveTo(24, y).lineTo(maxX, y).stroke({ width: 1, color: 0x94a3b8, alpha: 0.05 });
  }

  // Decorative rugs
  // Reception welcome rug
  floorGfx
    .roundRect(140, 780, 200, 120, 18)
    .fill({ color: 0x312e81, alpha: 0.55 })
    .stroke({ width: 2, color: 0x6366f1, alpha: 0.45 });
  floorGfx
    .roundRect(156, 796, 168, 88, 12)
    .stroke({ width: 1, color: 0x818cf8, alpha: 0.35 });

  // Engineering pod rug
  floorGfx
    .roundRect(84, 118, 288, 268, 16)
    .fill({ color: 0x1e293b, alpha: 0.72 })
    .stroke({ width: 1.5, color: 0x3b82f6, alpha: 0.28 });

  // Design pod rug
  floorGfx
    .roundRect(492, 118, 288, 268, 16)
    .fill({ color: 0x1e293b, alpha: 0.72 })
    .stroke({ width: 1.5, color: 0x6366f1, alpha: 0.28 });

  // Collaboration island rug
  floorGfx
    .roundRect(492, 434, 288, 126, 16)
    .fill({ color: 0x1e293b, alpha: 0.72 })
    .stroke({ width: 1.5, color: 0x10b981, alpha: 0.26 });

  // Meeting A violet rug
  floorGfx
    .roundRect(1148, 88, 308, 164, 20)
    .fill({ color: 0x3b0764, alpha: 0.38 })
    .stroke({ width: 2, color: 0xa855f7, alpha: 0.35 });

  // Meeting B cyan rug
  floorGfx
    .roundRect(1158, 394, 260, 168, 20)
    .fill({ color: 0x083344, alpha: 0.42 })
    .stroke({ width: 2, color: 0x06b6d4, alpha: 0.35 });

  // Lounge cafe rug & warm lighting pools
  floorGfx
    .roundRect(634, 892, 248, 96, 16)
    .fill({ color: 0x78350f, alpha: 0.35 })
    .stroke({ width: 1.5, color: 0xf59e0b, alpha: 0.35 });
  floorGfx.circle(738, 786, 90).fill({ color: 0xf59e0b, alpha: 0.05 });
  floorGfx.circle(1074, 786, 90).fill({ color: 0xf59e0b, alpha: 0.05 });
  floorGfx.circle(1420, 720, 120).fill({ color: 0xfbbf24, alpha: 0.06 });

  // Doorway floor threshold strips
  const thresholds = [
    { x: 176, y: 612, w: 168, h: 16 }, // Reception <-> Work Zone (wide 170px corridor)
    { x: 512, y: 762, w: 16, h: 136 }, // Reception <-> Lounge
    { x: 682, y: 612, w: 136, h: 16 }, // Work Zone <-> Lounge
    { x: 972, y: 122, w: 16, h: 116 }, // Work Zone <-> Meeting A
    { x: 972, y: 412, w: 16, h: 116 }, // Work Zone <-> Meeting B
    { x: 1222, y: 612, w: 116, h: 16 }, // Meeting B <-> Lounge
  ];
  for (const t of thresholds) {
    floorGfx.rect(t.x, t.y, t.w, t.h).fill({ color: 0x334155, alpha: 0.55 });
  }

  floorLayer.addChild(floorGfx);

  // Walls
  const wallGfx = new Graphics();
  for (const wall of WALL_SEGMENTS) {
    const { x, y, width, height } = wall.rect;
    if (wall.isGlass) {
      // Drop shadow
      wallGfx.rect(x + 2, y + 3, width, height).fill({ color: 0x020617, alpha: 0.35 });
      // Glass partition
      wallGfx
        .rect(x, y, width, height)
        .fill({ color: 0x38bdf8, alpha: 0.22 })
        .stroke({ width: 1.5, color: 0x7dd3fc, alpha: 0.55 });
    } else {
      wallGfx.rect(x + 2, y + 4, width, height).fill({ color: 0x020617, alpha: 0.45 });
      wallGfx
        .rect(x, y, width, height)
        .fill({ color: 0x334155 })
        .stroke({ width: 1, color: 0x475569 });
      // Subtle top bevel highlight
      wallGfx.rect(x + 1, y + 1, Math.max(0, width - 2), 3).fill({ color: 0x64748b, alpha: 0.45 });
    }
  }
  furnitureLayer.addChild(wallGfx);

  // Furniture items
  const furnGfx = new Graphics();
  for (const item of FURNITURE_ITEMS) {
    drawFurniture(furnGfx, item);
  }
  // Lounge beanbags (matching 3D beanbag.glb placements)
  for (const [bx, by] of [
    [930, 932],
    [1188, 782],
  ]) {
    furnGfx.circle(bx + 2, by + 3, 18).fill({ color: 0x020617, alpha: 0.35 });
    furnGfx
      .circle(bx, by, 17)
      .fill({ color: 0x6366f1, alpha: 0.78 })
      .stroke({ width: 1.5, color: 0xa5b4fc, alpha: 0.65 });
    furnGfx.circle(bx - 3, by - 3, 7).fill({ color: 0x818cf8, alpha: 0.4 });
  }
  furnitureLayer.addChild(furnGfx);

  // Zone Labels in zoneOverlayLayer
  for (const zone of OFFICE_ZONES) {
    const badge = new Container();
    const labelText = new Text({
      text: zone.shortLabel,
      style: {
        fontFamily: 'Outfit, "Noto Sans Thai", sans-serif',
        fontSize: 12,
        fontWeight: '600',
        fill: '#E2E8F0',
      },
    });
    const padX = 12;
    const w = labelText.width + padX * 2 + 10;
    const h = 24;

    const pill = new Graphics();
    pill
      .roundRect(0, 0, w, h, 8)
      .fill({ color: 0x0f172a, alpha: 0.72 })
      .stroke({ width: 1, color: zone.accentColor, alpha: 0.55 });
    pill.circle(12, h / 2, 4).fill({ color: zone.accentColor });
    badge.addChild(pill);

    labelText.position.set(22, 4);
    badge.addChild(labelText);

    badge.position.set(zone.bounds.x + 16, zone.bounds.y + 12);
    zoneOverlayLayer.addChild(badge);
  }

  // Reception Welcome Emblem text
  const welcomeText = new Text({
    text: 'WorkSpace Town',
    style: {
      fontFamily: 'Outfit, sans-serif',
      fontSize: 13,
      fontWeight: '700',
      fill: '#A5B4FC',
      letterSpacing: 1.5,
    },
  });
  welcomeText.anchor.set(0.5);
  welcomeText.alpha = 0.65;
  welcomeText.position.set(240, 840);
  floorLayer.addChild(welcomeText);
}

function drawFurniture(g: Graphics, item: FurnitureItem): void {
  const { x, y, width, height } = item.rect;

  // Soft floor drop shadow
  g.roundRect(x + 3, y + 5, width, height, 6).fill({ color: 0x020617, alpha: 0.4 });

  switch (item.kind) {
    case 'reception_desk': {
      g.roundRect(x, y, width, height, 10)
        .fill({ color: 0x1e293b })
        .stroke({ width: 2, color: 0x6366f1, alpha: 0.7 });
      g.roundRect(x + 6, y + 6, width - 12, height - 18, 6).fill({ color: 0x334155 });
      // Terminal monitor
      g.roundRect(x + width / 2 - 22, y + 10, 44, 14, 3)
        .fill({ color: 0x0f172a })
        .stroke({ width: 1, color: 0x38bdf8 });
      g.rect(x + width / 2 - 16, y + 13, 32, 6).fill({ color: 0x38bdf8, alpha: 0.7 });
      break;
    }
    case 'kiosk': {
      g.roundRect(x, y, width, height, 10)
        .fill({ color: 0x1e293b })
        .stroke({ width: 1.5, color: 0x10b981, alpha: 0.8 });
      g.roundRect(x + 8, y + 8, width - 16, height - 16, 4).fill({ color: 0x064e3b });
      g.circle(x + width / 2, y + height / 2, 7).fill({ color: 0x10b981, alpha: 0.85 });
      break;
    }
    case 'sofa': {
      g.roundRect(x, y, width, height, 10)
        .fill({ color: 0x334155 })
        .stroke({ width: 1.5, color: 0x475569 });
      if (width > height) {
        g.roundRect(x + 8, y + 8, width - 16, height - 16, 6).fill({ color: 0x475569 });
      } else {
        g.roundRect(x + 8, y + 8, width - 16, height - 16, 6).fill({ color: 0x475569 });
      }
      break;
    }
    case 'coffee_table': {
      g.roundRect(x, y, width, height, 8)
        .fill({ color: 0x5c4033 })
        .stroke({ width: 1.5, color: 0x7c5846 });
      g.circle(x + width / 2, y + height / 2 - 6, 5).fill({ color: 0xf8fafc, alpha: 0.85 });
      break;
    }
    case 'desk_pod': {
      // Draw ergonomic chairs slightly behind & in front (non-colliding!)
      const chairXs = [x + 54, x + width - 54];
      for (const cx of chairXs) {
        // Upper chairs
        g.circle(cx, y - 10, 12).fill({ color: 0x1e293b }).stroke({ width: 1.5, color: 0x475569 });
        g.roundRect(cx - 10, y - 22, 20, 7, 3).fill({ color: 0x334155 });
        // Lower chairs
        g.circle(cx, y + height + 10, 12).fill({ color: 0x1e293b }).stroke({ width: 1.5, color: 0x475569 });
        g.roundRect(cx - 10, y + height + 15, 20, 7, 3).fill({ color: 0x334155 });
      }

      // Main desk slab
      g.roundRect(x, y, width, height, 8)
        .fill({ color: 0x263145 })
        .stroke({ width: 1.5, color: 0x475569 });
      // Center divider strip
      g.rect(x + 6, y + height / 2 - 1, width - 12, 2).fill({ color: 0x6366f1, alpha: 0.35 });

      // Dual monitors for each station
      for (const cx of chairXs) {
        // Top station monitor + keyboard
        g.roundRect(cx - 24, y + 14, 22, 7, 2).fill({ color: 0x0f172a }).stroke({ width: 1, color: 0x38bdf8, alpha: 0.8 });
        g.roundRect(cx + 2, y + 14, 22, 7, 2).fill({ color: 0x0f172a }).stroke({ width: 1, color: 0x818cf8, alpha: 0.8 });
        g.roundRect(cx - 14, y + 4, 28, 7, 2).fill({ color: 0x475569 });
        // Bottom station monitor + keyboard
        g.roundRect(cx - 24, y + height - 21, 22, 7, 2).fill({ color: 0x0f172a }).stroke({ width: 1, color: 0x38bdf8, alpha: 0.8 });
        g.roundRect(cx + 2, y + height - 21, 22, 7, 2).fill({ color: 0x0f172a }).stroke({ width: 1, color: 0x10b981, alpha: 0.8 });
        g.roundRect(cx - 14, y + height - 11, 28, 7, 2).fill({ color: 0x475569 });
      }
      break;
    }
    case 'bookshelf': {
      g.roundRect(x, y, width, height, 6)
        .fill({ color: 0x3b2f2f })
        .stroke({ width: 1.5, color: 0x5c4747 });
      const bookColors = [0x6366f1, 0x10b981, 0xf59e0b, 0x3b82f6, 0xec4899, 0x94a3b8];
      for (let bx = x + 8; bx < x + width - 14; bx += 12) {
        const c = bookColors[Math.floor((bx - x) / 12) % bookColors.length];
        g.rect(bx, y + 6, 8, height - 12).fill({ color: c, alpha: 0.85 });
      }
      break;
    }
    case 'conference_table': {
      // 6 chairs around table
      const cols = [x + 40, x + width / 2, x + width - 40];
      for (const cx of cols) {
        g.circle(cx, y - 14, 12).fill({ color: 0x2e1065 }).stroke({ width: 1.5, color: 0xa855f7, alpha: 0.7 });
        g.circle(cx, y + height + 14, 12).fill({ color: 0x2e1065 }).stroke({ width: 1.5, color: 0xa855f7, alpha: 0.7 });
      }
      g.roundRect(x, y, width, height, 22)
        .fill({ color: 0x1e293b })
        .stroke({ width: 2, color: 0xa855f7, alpha: 0.6 });
      g.roundRect(x + 14, y + 12, width - 28, height - 24, 14).fill({ color: 0x283548 });
      // Speakerphone puck
      g.circle(x + width / 2, y + height / 2, 10).fill({ color: 0x0f172a }).stroke({ width: 1.5, color: 0xa855f7 });
      g.circle(x + width / 2, y + height / 2, 3).fill({ color: 0x10b981 });
      break;
    }
    case 'standup_table': {
      const stools = [
        [x + 44, y - 14],
        [x + width - 44, y - 14],
        [x + 44, y + height + 14],
        [x + width - 44, y + height + 14],
      ];
      for (const [sx, sy] of stools) {
        g.circle(sx, sy, 11).fill({ color: 0x083344 }).stroke({ width: 1.5, color: 0x06b6d4, alpha: 0.75 });
      }
      g.roundRect(x, y, width, height, 28)
        .fill({ color: 0x1e293b })
        .stroke({ width: 2, color: 0x06b6d4, alpha: 0.6 });
      g.roundRect(x + 28, y + 24, 34, 22, 3).fill({ color: 0x0f172a }).stroke({ width: 1, color: 0x38bdf8 });
      g.roundRect(x + width - 62, y + height - 46, 34, 22, 3).fill({ color: 0x0f172a }).stroke({ width: 1, color: 0x38bdf8 });
      break;
    }
    case 'whiteboard': {
      g.roundRect(x, y, width, height, 4)
        .fill({ color: 0xe2e8f0 })
        .stroke({ width: 1.5, color: 0x94a3b8 });
      g.rect(x + 14, y + 5, 36, 4).fill({ color: 0x6366f1 });
      g.rect(x + 62, y + 5, 48, 4).fill({ color: 0x10b981 });
      g.rect(x + 122, y + 5, 24, 6).fill({ color: 0xf59e0b });
      break;
    }
    case 'coffee_bar': {
      g.roundRect(x, y, width, height, 10)
        .fill({ color: 0x4a3428 })
        .stroke({ width: 2, color: 0xf59e0b, alpha: 0.65 });
      // Espresso machine
      g.roundRect(x + 20, y + 10, 48, 32, 6)
        .fill({ color: 0x1e293b })
        .stroke({ width: 1.5, color: 0x94a3b8 });
      g.circle(x + 36, y + 24, 5).fill({ color: 0xef4444 });
      g.circle(x + 52, y + 24, 5).fill({ color: 0x10b981 });
      // Pastry display
      g.roundRect(x + 92, y + 12, 56, 30, 5)
        .fill({ color: 0x38bdf8, alpha: 0.25 })
        .stroke({ width: 1, color: 0xbae6fd, alpha: 0.6 });
      g.circle(x + 108, y + 27, 6).fill({ color: 0xfbbf24 });
      g.circle(x + 128, y + 27, 6).fill({ color: 0xfb923c });
      // Bar stools in front
      for (const sx of [x + 42, x + 104, x + 166]) {
        g.circle(sx, y + height + 14, 10).fill({ color: 0x78350f }).stroke({ width: 1.5, color: 0xf59e0b });
      }
      break;
    }
    case 'cafe_table': {
      const chairs = [
        [x + width / 2, y - 13],
        [x + width / 2, y + height + 13],
        [x - 13, y + height / 2],
        [x + width + 13, y + height / 2],
      ];
      for (const [cx, cy] of chairs) {
        g.circle(cx, cy, 10).fill({ color: 0x5c3d2e }).stroke({ width: 1.2, color: 0xb45309 });
      }
      g.roundRect(x, y, width, height, 18)
        .fill({ color: 0x6d4c3d })
        .stroke({ width: 1.5, color: 0x9c715b });
      // Coffee cups
      g.circle(x + 24, y + 26, 5).fill({ color: 0xf8fafc });
      g.circle(x + 24, y + 26, 3).fill({ color: 0x451a03 });
      g.circle(x + width - 24, y + height - 24, 5).fill({ color: 0xf8fafc });
      g.circle(x + width - 24, y + height - 24, 3).fill({ color: 0x451a03 });
      break;
    }
    case 'recreation_table': {
      // Ping-pong table
      g.roundRect(x, y, width, height, 6)
        .fill({ color: 0x065f46 })
        .stroke({ width: 2, color: 0xd1fae5, alpha: 0.75 });
      g.rect(x + width / 2 - 1.5, y + 2, 3, height - 4).fill({ color: 0xf8fafc, alpha: 0.9 });
      g.moveTo(x + 4, y + height / 2)
        .lineTo(x + width - 4, y + height / 2)
        .stroke({ width: 1, color: 0xffffff, alpha: 0.35 });
      break;
    }
    case 'plant': {
      const cx = x + width / 2;
      const cy = y + height / 2;
      g.circle(cx, cy, width * 0.42).fill({ color: 0x78350f }).stroke({ width: 1.5, color: 0x92400e });
      g.circle(cx - 5, cy - 4, 8).fill({ color: 0x15803d });
      g.circle(cx + 6, cy - 3, 7).fill({ color: 0x16a34a });
      g.circle(cx, cy + 5, 8).fill({ color: 0x22c55e, alpha: 0.9 });
      g.circle(cx, cy - 1, 6).fill({ color: 0x4ade80, alpha: 0.85 });
      break;
    }
    case 'water_cooler': {
      g.roundRect(x, y, width, height, 8)
        .fill({ color: 0xe2e8f0 })
        .stroke({ width: 1.5, color: 0x94a3b8 });
      g.circle(x + width / 2, y + height / 2, 12).fill({ color: 0x38bdf8, alpha: 0.85 });
      g.circle(x + width / 2 - 3, y + height / 2 - 3, 4).fill({ color: 0xe0f2fe, alpha: 0.8 });
      break;
    }
  }
}

export class AvatarVisual {
  public readonly container = new Container();
  public readonly bodyContainer = new Container();
  public readonly emoteAnchor = new Container();
  public readonly squash: SquashState = { scaleX: 1, scaleY: 1, velX: 0, velY: 0 };

  private proximityRing: Graphics;
  private speakingRing: Graphics;
  private shadow: Graphics;
  private characterGfx: Graphics;
  private statusDot: Graphics;
  private badgeGfx: Graphics;
  private namePillBg: Graphics;
  private nameText: Text;

  private player: PlayerPresence;
  private isSelf: boolean;
  private walkPhase = 0;
  private sitting = false;
  private lastDrawnDir: Direction = 'down';
  private lastColor = '';
  private lastAccessory = '';
  private lastStatus: WorkStatus = 'away';
  private lastMic = false;
  private lastScreen = false;
  private lastName = '';

  constructor(player: PlayerPresence, isSelf: boolean) {
    this.player = { ...player };
    this.isSelf = isSelf;

    this.container.eventMode = 'static';
    this.container.cursor = 'pointer';
    // Restrict click hit-test to the avatar + name pill so clicks inside the 220px proximity ring walk normally!
    this.container.hitArea = new Rectangle(-26, -38, 52, 76);

    this.proximityRing = new Graphics();
    this.proximityRing.eventMode = 'none';
    this.proximityRing.visible = isSelf;
    if (isSelf) {
      this.proximityRing
        .circle(0, 0, PROXIMITY_RADIUS)
        .fill({ color: 0x6366f1, alpha: 0.03 })
        .stroke({ width: 1.5, color: 0x818cf8, alpha: 0.22 });
    }
    this.container.addChild(this.proximityRing);

    this.speakingRing = new Graphics();
    this.speakingRing.eventMode = 'none';
    this.container.addChild(this.speakingRing);

    this.shadow = new Graphics();
    this.shadow.ellipse(0, 12, 14, 6).fill({ color: 0x020617, alpha: 0.45 });
    this.container.addChild(this.shadow);

    this.characterGfx = new Graphics();
    this.bodyContainer.addChild(this.characterGfx);

    this.statusDot = new Graphics();
    this.bodyContainer.addChild(this.statusDot);

    this.container.addChild(this.bodyContainer);

    // Name pill & media badges
    this.namePillBg = new Graphics();
    this.container.addChild(this.namePillBg);

    this.nameText = new Text({
      text: player.display_name || player.username,
      style: {
        fontFamily: 'Outfit, "Noto Sans Thai", sans-serif',
        fontSize: 11,
        fontWeight: '600',
        fill: '#F8FAFC',
      },
    });
    this.nameText.anchor.set(0.5, 0.5);
    this.container.addChild(this.nameText);

    this.badgeGfx = new Graphics();
    this.container.addChild(this.badgeGfx);

    this.container.addChild(this.emoteAnchor);

    this.syncAppearance(true);
  }

  public updateData(player: PlayerPresence): void {
    this.player = { ...player };
    this.syncAppearance(false);
  }

  public setSitting(sitting: boolean): void {
    if (this.sitting === sitting) return;
    this.sitting = sitting;
    this.redrawCharacter(this.player.dir, 0);
  }

  public updateMotion(dir: Direction, moving: boolean, dt: number, elapsed: number, reducedMotion: boolean): void {
    const dirChanged = dir !== this.lastDrawnDir;
    this.player.dir = dir;
    this.player.moving = moving;

    if (moving && !reducedMotion) {
      this.walkPhase += dt * 13;
      const bob = Math.abs(Math.sin(this.walkPhase)) * 3.2;
      this.bodyContainer.y = -bob;
      this.redrawCharacter(dir, Math.sin(this.walkPhase) * 3.5);
    } else {
      this.walkPhase = 0;
      this.bodyContainer.y = this.sitting ? 3 : 0;
      if (dirChanged) {
        this.redrawCharacter(dir, 0);
      }
    }

    this.bodyContainer.scale.set(this.squash.scaleX, this.squash.scaleY);

    // Speaking / screen share ring pulse
    this.speakingRing.clear();
    if (this.player.mic_on || this.player.screen_sharing) {
      const pulse = reducedMotion ? 1 : 1 + Math.sin(elapsed * 5.2) * 0.14;
      const color = this.player.screen_sharing ? 0x818cf8 : 0x10b981;
      this.speakingRing
        .ellipse(0, 11, 19 * pulse, 9 * pulse)
        .stroke({ width: 2, color, alpha: 0.78 });
      if (this.player.screen_sharing) {
        this.speakingRing
          .ellipse(0, 11, 24 * pulse, 12 * pulse)
          .stroke({ width: 1.2, color: 0x38bdf8, alpha: 0.42 });
      }
    }
  }

  private syncAppearance(force: boolean): void {
    const needsCharRedraw =
      force ||
      this.lastColor !== this.player.avatar_color ||
      this.lastAccessory !== this.player.avatar_accessory ||
      this.lastDrawnDir !== this.player.dir;

    if (needsCharRedraw) {
      this.lastColor = this.player.avatar_color;
      this.lastAccessory = this.player.avatar_accessory;
      this.redrawCharacter(this.player.dir, 0);
    }

    if (force || this.lastStatus !== this.player.work_status) {
      this.lastStatus = this.player.work_status;
      this.statusDot.clear();
      const statusColor = STATUS_COLORS[this.player.work_status] ?? STATUS_COLORS.away;
      this.statusDot
        .circle(11, -24, 5)
        .fill({ color: statusColor })
        .stroke({ width: 1.8, color: 0x0f172a });
    }

    const displayName = this.player.display_name || this.player.username;
    if (
      force ||
      this.lastName !== displayName ||
      this.lastMic !== this.player.mic_on ||
      this.lastScreen !== this.player.screen_sharing
    ) {
      this.lastName = displayName;
      this.lastMic = this.player.mic_on;
      this.lastScreen = this.player.screen_sharing;

      this.nameText.text = displayName;
      const extraRight = (this.player.mic_on ? 14 : 0) + (this.player.screen_sharing ? 16 : 0);
      const pillW = Math.max(46, this.nameText.width + 16 + extraRight);
      const pillH = 20;
      const pillY = 18;

      this.namePillBg.clear();
      this.namePillBg
        .roundRect(-pillW / 2, pillY, pillW, pillH, 9)
        .fill({ color: 0x0f172a, alpha: 0.88 })
        .stroke({
          width: this.isSelf ? 1.5 : 1,
          color: this.isSelf ? 0x6366f1 : 0x334155,
          alpha: 0.95,
        });

      this.nameText.position.set(-extraRight / 2, pillY + pillH / 2);

      this.badgeGfx.clear();
      let iconX = pillW / 2 - 10;
      if (this.player.screen_sharing) {
        // Screen icon
        this.badgeGfx
          .roundRect(iconX - 5, pillY + 5, 10, 7, 1.5)
          .fill({ color: 0x818cf8 });
        this.badgeGfx.rect(iconX - 2, pillY + 13, 4, 2).fill({ color: 0x818cf8 });
        iconX -= 14;
      }
      if (this.player.mic_on) {
        // Mic capsule icon
        this.badgeGfx
          .roundRect(iconX - 2.5, pillY + 5, 5, 7, 2.5)
          .fill({ color: 0x10b981 });
        this.badgeGfx.rect(iconX - 0.8, pillY + 12, 1.6, 3).fill({ color: 0x10b981 });
      }
    }
  }

  private redrawCharacter(dir: Direction, stride: number): void {
    this.lastDrawnDir = dir;
    const g = this.characterGfx;
    g.clear();

    const bodyColor = parseHexColor(this.player.avatar_color, 0x6366f1);

    // Feet (tucked slightly when sitting)
    if (this.sitting) {
      g.ellipse(-5, 7, 4.4, 2.8).fill({ color: 0x1e293b });
      g.ellipse(5, 7, 4.4, 2.8).fill({ color: 0x1e293b });
    } else {
      g.ellipse(-5, 10 + stride * 0.6, 4.2, 2.8).fill({ color: 0x1e293b });
      g.ellipse(5, 10 - stride * 0.6, 4.2, 2.8).fill({ color: 0x1e293b });
    }

    // Backpack goes behind torso when facing down/side, or on back when facing up
    if (this.player.avatar_accessory === 'backpack' && dir !== 'up') {
      g.roundRect(-9, -6, 18, 15, 4).fill({ color: 0x334155 }).stroke({ width: 1, color: 0x64748b });
    }

    // Torso / shirt
    g.roundRect(-11, -8, 22, 19, 8)
      .fill({ color: bodyColor })
      .stroke({ width: 1.5, color: 0x0f172a, alpha: 0.85 });

    // Collar / subtle shirt highlight
    g.roundRect(-7, -6, 14, 5, 3).fill({ color: 0xffffff, alpha: 0.14 });

    if (this.player.avatar_accessory === 'backpack' && dir === 'up') {
      g.roundRect(-8, -5, 16, 14, 4).fill({ color: 0x334155 }).stroke({ width: 1.2, color: 0x94a3b8 });
      g.roundRect(-5, 0, 10, 6, 2).fill({ color: 0x475569 });
    }

    // Hands
    const handOffsetX = dir === 'left' ? -2 : dir === 'right' ? 2 : 0;
    g.circle(-12 + handOffsetX, 2 - stride * 0.35, 3.2).fill({ color: 0xfde6d8 });
    g.circle(12 + handOffsetX, 2 + stride * 0.35, 3.2).fill({ color: 0xfde6d8 });

    // Head
    const headY = -16;
    g.circle(0, headY, 10.5)
      .fill({ color: 0xfde6d8 })
      .stroke({ width: 1.5, color: 0x0f172a, alpha: 0.8 });

    // Hair / face based on direction
    if (dir === 'up') {
      g.circle(0, headY - 1, 10).fill({ color: 0x1e293b });
    } else {
      // Hair crown
      g.arc(0, headY - 2, 10.2, Math.PI, 0).fill({ color: 0x1e293b });

      // Directional eyes
      const eyeShiftX = dir === 'left' ? -3.2 : dir === 'right' ? 3.2 : 0;
      const eyeY = headY + 1;
      g.circle(-3.5 + eyeShiftX, eyeY, 1.6).fill({ color: 0x0f172a });
      g.circle(3.5 + eyeShiftX, eyeY, 1.6).fill({ color: 0x0f172a });
    }

    // Accessories
    this.drawAccessory(g, dir, headY);
  }

  private drawAccessory(g: Graphics, dir: Direction, headY: number): void {
    const acc = this.player.avatar_accessory || 'none';
    const eyeShiftX = dir === 'left' ? -3.2 : dir === 'right' ? 3.2 : 0;

    switch (acc) {
      case 'glasses': {
        if (dir !== 'up') {
          g.roundRect(-7.5 + eyeShiftX, headY - 1.5, 6, 4.5, 1)
            .stroke({ width: 1.4, color: 0x0f172a });
          g.roundRect(1.5 + eyeShiftX, headY - 1.5, 6, 4.5, 1)
            .stroke({ width: 1.4, color: 0x0f172a });
          g.moveTo(-1.5 + eyeShiftX, headY + 0.5)
            .lineTo(1.5 + eyeShiftX, headY + 0.5)
            .stroke({ width: 1.2, color: 0x0f172a });
        }
        break;
      }
      case 'headphones': {
        g.arc(0, headY - 1, 11.8, Math.PI, 0).stroke({ width: 2.6, color: 0x818cf8 });
        g.roundRect(-13.5, headY - 4, 4, 8, 2).fill({ color: 0x6366f1 }).stroke({ width: 1, color: 0xf8fafc });
        g.roundRect(9.5, headY - 4, 4, 8, 2).fill({ color: 0x6366f1 }).stroke({ width: 1, color: 0xf8fafc });
        break;
      }
      case 'cap': {
        g.arc(0, headY - 3, 10.8, Math.PI, 0).fill({ color: 0xef4444 });
        const brimX = dir === 'left' ? -13 : dir === 'right' ? 3 : -7;
        const brimW = dir === 'left' || dir === 'right' ? 10 : 14;
        g.roundRect(brimX, headY - 4.5, brimW, 3.2, 1.5).fill({ color: 0xb91c1c });
        break;
      }
      case 'coffee': {
        // Coffee mug held in right hand
        g.roundRect(10, -2, 6, 7, 1.5).fill({ color: 0xf8fafc }).stroke({ width: 1, color: 0x78350f });
        g.rect(11, -1, 4, 2).fill({ color: 0x78350f });
        break;
      }
      case 'crown': {
        g.poly([-8, headY - 9, -9, headY - 17, -4, headY - 13, 0, headY - 19, 4, headY - 13, 9, headY - 17, 8, headY - 9])
          .fill({ color: 0xfacc15 })
          .stroke({ width: 1, color: 0x854d0e });
        g.circle(0, headY - 12, 1.6).fill({ color: 0xef4444 });
        break;
      }
      case 'cat_ears': {
        g.arc(0, headY - 2, 10.6, Math.PI, 0).stroke({ width: 2, color: 0x1e293b });
        g.poly([-9, headY - 8, -11, headY - 17, -3, headY - 11]).fill({ color: 0x1e293b });
        g.poly([9, headY - 8, 11, headY - 17, 3, headY - 11]).fill({ color: 0x1e293b });
        g.poly([-8, headY - 9, -9.5, headY - 14.5, -4.5, headY - 10.5]).fill({ color: 0xf472b6 });
        g.poly([8, headY - 9, 9.5, headY - 14.5, 4.5, headY - 10.5]).fill({ color: 0xf472b6 });
        break;
      }
      case 'vr_headset': {
        if (dir !== 'up') {
          g.roundRect(-9.5 + eyeShiftX * 0.7, headY - 3, 19, 7, 3)
            .fill({ color: 0xf1f5f9 })
            .stroke({ width: 1.2, color: 0x334155 });
          g.rect(-7 + eyeShiftX * 0.7, headY - 0.5, 14, 2).fill({ color: 0x22d3ee });
        } else {
          g.rect(-10, headY - 2, 20, 4).fill({ color: 0x6366f1 });
        }
        break;
      }
      case 'wizard_hat': {
        g.ellipse(0, headY - 8, 14, 4).fill({ color: 0x4338ca }).stroke({ width: 1, color: 0x1e1b4b });
        g.poly([-8, headY - 8, 1, headY - 24, 8, headY - 8]).fill({ color: 0x4f46e5 });
        g.rect(-7.5, headY - 11, 15, 2.5).fill({ color: 0xfacc15 });
        break;
      }
      case 'halo': {
        g.ellipse(0, headY - 15, 9.5, 3.2).stroke({ width: 2.4, color: 0xfde047 });
        break;
      }
      case 'sunglasses': {
        if (dir !== 'up') {
          g.roundRect(-8 + eyeShiftX, headY - 2, 6.8, 4.8, 1.5)
            .fill({ color: 0x0f172a })
            .stroke({ width: 1.1, color: 0xfacc15 });
          g.roundRect(1.2 + eyeShiftX, headY - 2, 6.8, 4.8, 1.5)
            .fill({ color: 0x0f172a })
            .stroke({ width: 1.1, color: 0xfacc15 });
          g.moveTo(-1.2 + eyeShiftX, headY)
            .lineTo(1.2 + eyeShiftX, headY)
            .stroke({ width: 1.2, color: 0xfacc15 });
        }
        break;
      }
      case 'backpack': {
        // Rendered around torso in redrawCharacter
        break;
      }
      default:
        break;
    }
  }
}
