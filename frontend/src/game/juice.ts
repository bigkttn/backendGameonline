import { Container, Graphics, Text } from 'pixi.js';
import type { Point } from './officeMap';

interface Particle {
  gfx: Graphics;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  gravity: number;
  spin: number;
}

interface FloatingEmote {
  container: Container;
  parent: Container;
  life: number;
  maxLife: number;
  startY: number;
}

export interface SquashState {
  scaleX: number;
  scaleY: number;
  velX: number;
  velY: number;
}

const EMOTE_PALETTE: Record<string, { bg: number; border: number; accent: number; label: string }> = {
  wave: { bg: 0x1e293b, border: 0x818cf8, accent: 0xfbbf24, label: 'สวัสดี!' },
  coffee: { bg: 0x29201b, border: 0xf59e0b, accent: 0xfde68a, label: 'กาแฟ' },
  check: { bg: 0x064e3b, border: 0x10b981, accent: 0x6ee7b7, label: 'OK!' },
  idea: { bg: 0x312e81, border: 0xa855f7, accent: 0xfef08a, label: 'ไอเดีย!' },
  clap: { bg: 0x1e1b4b, border: 0x6366f1, accent: 0xfca5a5, label: 'สุดยอด!' },
};

const ATTENDANCE_COLORS: Record<string, number[]> = {
  clock_in: [0x10b981, 0x34d399, 0x6366f1, 0xf8fafc],
  lunch_start: [0xf59e0b, 0xfbbf24, 0xfde68a, 0xfb923c],
  lunch_end: [0x3b82f6, 0x10b981, 0x818cf8, 0xf8fafc],
  clock_out: [0x818cf8, 0xa855f7, 0xf472b6, 0x94a3b8],
};

export class JuiceManager {
  private fxLayer: Container;
  private particles: Particle[] = [];
  private emotes: FloatingEmote[] = [];
  private reducedMotion = false;

  private destRing: Graphics;
  private destPulse = 0;
  private destVisible = false;

  private pathDotsGfx: Graphics;
  private interactRing: Graphics;
  private interactPulse = 0;
  private interactVisible = false;

  constructor(fxLayer: Container) {
    this.fxLayer = fxLayer;
    this.pathDotsGfx = new Graphics();
    this.fxLayer.addChild(this.pathDotsGfx);

    this.interactRing = new Graphics();
    this.interactRing.visible = false;
    this.fxLayer.addChild(this.interactRing);

    this.destRing = new Graphics();
    this.destRing.visible = false;
    this.fxLayer.addChild(this.destRing);
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      for (const p of this.particles) {
        p.gfx.destroy();
      }
      this.particles = [];
    }
  }

  public isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public showDestinationMarker(x: number, y: number): void {
    this.destRing.position.set(x, y);
    this.destPulse = 0;
    this.destVisible = true;
    this.destRing.visible = true;
    this.redrawDestinationRing(1);
  }

  public hideDestinationMarker(): void {
    this.destVisible = false;
    this.destRing.visible = false;
    this.pathDotsGfx.clear();
  }

  public showPath(fromX: number, fromY: number, waypoints: Point[]): void {
    this.pathDotsGfx.clear();
    if (waypoints.length === 0) return;

    let prevX = fromX;
    let prevY = fromY;
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      const segDist = Math.hypot(wp.x - prevX, wp.y - prevY);
      const steps = Math.max(1, Math.floor(segDist / 28));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const dx = prevX + (wp.x - prevX) * t;
        const dy = prevY + (wp.y - prevY) * t;
        this.pathDotsGfx.circle(dx, dy, 2.5).fill({ color: 0x818cf8, alpha: 0.45 });
      }
      prevX = wp.x;
      prevY = wp.y;
    }
  }

  public showInteractHighlight(x: number, y: number): void {
    this.interactRing.position.set(x, y);
    this.interactVisible = true;
    this.interactRing.visible = true;
    this.redrawInteractRing(1);
  }

  public hideInteractHighlight(): void {
    this.interactVisible = false;
    this.interactRing.visible = false;
  }

  public spawnFootstepDust(x: number, y: number): void {
    if (this.reducedMotion) return;
    const gfx = new Graphics();
    gfx.circle(0, 0, 2.5 + Math.random() * 1.5).fill({ color: 0xcbd5e1, alpha: 0.35 });
    gfx.position.set(x + (Math.random() - 0.5) * 10, y + 10);
    this.fxLayer.addChild(gfx);
    this.particles.push({
      gfx,
      vx: (Math.random() - 0.5) * 18,
      vy: -12 - Math.random() * 14,
      life: 0.32,
      maxLife: 0.32,
      gravity: 0,
      spin: 0,
    });
  }

  public triggerAttendanceBurst(x: number, y: number, eventType: string): void {
    if (this.reducedMotion) return;

    const colors = ATTENDANCE_COLORS[eventType] ?? ATTENDANCE_COLORS.clock_in;
    const count = 18;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const speed = 75 + Math.random() * 110;
      const color = colors[i % colors.length];
      const size = 3 + Math.random() * 3.5;

      const gfx = new Graphics();
      if (i % 2 === 0) {
        gfx.circle(0, 0, size).fill({ color });
      } else {
        gfx.roundRect(-size, -size * 0.6, size * 2, size * 1.2, 1.5).fill({ color });
      }
      gfx.position.set(x, y - 10);
      this.fxLayer.addChild(gfx);

      this.particles.push({
        gfx,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 65,
        life: 0.75 + Math.random() * 0.25,
        maxLife: 0.9,
        gravity: 220,
        spin: (Math.random() - 0.5) * 10,
      });
    }
  }

  public spawnEmote(emoteAnchor: Container, emote: string): void {
    // Clear existing emotes on this anchor to keep stack tidy
    this.emotes = this.emotes.filter((item) => {
      if (item.parent === emoteAnchor) {
        item.container.destroy({ children: true });
        return false;
      }
      return true;
    });

    const bubble = new Container();
    const spec = EMOTE_PALETTE[emote] ?? {
      bg: 0x1e293b,
      border: 0x6366f1,
      accent: 0xf8fafc,
      label: emote.slice(0, 10),
    };

    const pillW = 68;
    const pillH = 28;
    const bg = new Graphics();
    bg.roundRect(-pillW / 2, -pillH, pillW, pillH, 12)
      .fill({ color: spec.bg, alpha: 0.96 })
      .stroke({ width: 1.5, color: spec.border, alpha: 0.95 });
    // Little pointer triangle
    bg.poly([-5, 0, 5, 0, 0, 6]).fill({ color: spec.bg, alpha: 0.96 });
    bubble.addChild(bg);

    // Crisp vector icon on the left side of the pill
    const icon = drawEmoteIcon(emote, spec.accent);
    icon.position.set(-pillW / 2 + 15, -pillH / 2);
    bubble.addChild(icon);

    const text = new Text({
      text: spec.label,
      style: {
        fontFamily: 'Outfit, "Noto Sans Thai", sans-serif',
        fontSize: 11,
        fontWeight: '600',
        fill: '#F8FAFC',
      },
    });
    text.anchor.set(0, 0.5);
    text.position.set(-pillW / 2 + 26, -pillH / 2);
    bubble.addChild(text);

    bubble.position.set(0, -44);
    emoteAnchor.addChild(bubble);

    this.emotes.push({
      container: bubble,
      parent: emoteAnchor,
      life: 2.2,
      maxLife: 2.2,
      startY: -44,
    });
  }

  public triggerSquash(squash: SquashState, amount = 0.24): void {
    if (this.reducedMotion) return;
    squash.scaleX = 1 + amount;
    squash.scaleY = 1 - amount * 0.8;
    squash.velX = 0;
    squash.velY = 0;
  }

  public updateSquash(squash: SquashState, dt: number): void {
    if (this.reducedMotion) {
      squash.scaleX = 1;
      squash.scaleY = 1;
      return;
    }
    const stiffness = 190;
    const damping = 14;
    const fx = (1 - squash.scaleX) * stiffness - squash.velX * damping;
    const fy = (1 - squash.scaleY) * stiffness - squash.velY * damping;
    squash.velX += fx * dt;
    squash.velY += fy * dt;
    squash.scaleX += squash.velX * dt;
    squash.scaleY += squash.velY * dt;
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.1);

    // Update destination ring pulse
    if (this.destVisible) {
      this.destPulse += safeDt * 4.5;
      const scale = this.reducedMotion ? 1 : 0.85 + Math.sin(this.destPulse) * 0.18;
      this.redrawDestinationRing(scale);
    }

    if (this.interactVisible) {
      this.interactPulse += safeDt * 3.5;
      const scale = this.reducedMotion ? 1 : 0.94 + Math.sin(this.interactPulse) * 0.1;
      this.redrawInteractRing(scale);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= safeDt;
      if (p.life <= 0) {
        p.gfx.destroy();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * safeDt;
      p.gfx.x += p.vx * safeDt;
      p.gfx.y += p.vy * safeDt;
      p.gfx.rotation += p.spin * safeDt;
      p.gfx.alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
    }

    // Update floating emotes
    for (let i = this.emotes.length - 1; i >= 0; i--) {
      const e = this.emotes[i];
      e.life -= safeDt;
      if (e.life <= 0 || e.container.destroyed) {
        if (!e.container.destroyed) {
          e.container.destroy({ children: true });
        }
        this.emotes.splice(i, 1);
        continue;
      }
      const progress = 1 - e.life / e.maxLife;
      if (!this.reducedMotion) {
        const popScale = progress < 0.12 ? 0.6 + (progress / 0.12) * 0.48 : 1;
        e.container.scale.set(popScale);
        e.container.y = e.startY - progress * 14;
      }
      e.container.alpha = e.life < 0.35 ? e.life / 0.35 : 1;
    }
  }

  public destroy(): void {
    for (const p of this.particles) {
      p.gfx.destroy();
    }
    this.particles = [];
    for (const e of this.emotes) {
      if (!e.container.destroyed) {
        e.container.destroy({ children: true });
      }
    }
    this.emotes = [];
  }

  private redrawDestinationRing(scale: number): void {
    this.destRing.clear();
    this.destRing
      .circle(0, 0, 12 * scale)
      .stroke({ width: 2, color: 0x818cf8, alpha: 0.85 });
    this.destRing.circle(0, 0, 3.5).fill({ color: 0x6366f1, alpha: 0.95 });
  }

  private redrawInteractRing(scale: number): void {
    this.interactRing.clear();
    this.interactRing
      .circle(0, 0, 18 * scale)
      .fill({ color: 0x10b981, alpha: 0.1 })
      .stroke({ width: 2, color: 0x34d399, alpha: 0.82 });
  }
}

function drawEmoteIcon(emote: string, color: number): Graphics {
  const g = new Graphics();
  switch (emote) {
    case 'wave': {
      // Stylized waving hand / sparkle arc
      g.roundRect(-4, -5, 8, 9, 3).fill({ color });
      g.moveTo(-7, -4).lineTo(-9, -7).stroke({ width: 1.5, color: 0xfef08a });
      g.moveTo(7, -4).lineTo(9, -7).stroke({ width: 1.5, color: 0xfef08a });
      break;
    }
    case 'coffee': {
      // Mug + steam
      g.roundRect(-5, -3, 9, 8, 2).fill({ color });
      g.circle(5, 1, 2.5).stroke({ width: 1.4, color });
      g.moveTo(-2, -6).lineTo(-1, -9).stroke({ width: 1.2, color: 0xf8fafc, alpha: 0.8 });
      g.moveTo(2, -6).lineTo(3, -9).stroke({ width: 1.2, color: 0xf8fafc, alpha: 0.8 });
      break;
    }
    case 'check': {
      g.circle(0, 0, 7).fill({ color: 0x059669 });
      g.moveTo(-3.5, 0.2).lineTo(-1, 3).lineTo(4, -3).stroke({ width: 2, color: 0xf8fafc });
      break;
    }
    case 'idea': {
      g.circle(0, -1, 5.5).fill({ color });
      g.rect(-2.5, 4, 5, 3).fill({ color: 0x94a3b8 });
      break;
    }
    case 'clap': {
      g.ellipse(-2.5, 0, 3.5, 5.5).fill({ color });
      g.ellipse(2.5, -1, 3.5, 5.5).fill({ color: 0xfde68a });
      break;
    }
    default: {
      g.circle(0, 0, 4.5).fill({ color });
      break;
    }
  }
  return g;
}
