import * as THREE from "three";

interface Particle3D {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface FloatingEmote3D {
  sprite: THREE.Sprite;
  texture: THREE.CanvasTexture;
  material: THREE.SpriteMaterial;
  life: number;
  maxLife: number;
  startY: number;
}

const EMOTE_THEME: Record<string, { bg: string; border: string; label: string }> = {
  wave: { bg: "#312e81", border: "#818cf8", label: "HI!" },
  coffee: { bg: "#78350f", border: "#fbbf24", label: "CAFE" },
  check: { bg: "#064e3b", border: "#34d399", label: "OK!" },
  idea: { bg: "#4c1d95", border: "#c084fc", label: "IDEA" },
  clap: { bg: "#1e3a8a", border: "#60a5fa", label: "GG!" },
};

function createEmoteTexture(emote: string): THREE.CanvasTexture {
  const theme = EMOTE_THEME[emote] ?? EMOTE_THEME.wave;
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = 192;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, 192, 192);
  ctx.fillStyle = theme.bg;
  ctx.beginPath();
  ctx.arc(96, 96, 72, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 10;
  ctx.stroke();

  ctx.fillStyle = "#f8fafc";
  ctx.font = '800 42px "Outfit", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(theme.label, 96, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class JuiceManager3D {
  public readonly root = new THREE.Group();
  private particles: Particle3D[] = [];
  private emotes: FloatingEmote3D[] = [];
  private reducedMotion = false;

  private readonly particleGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
  private readonly dustGeo = new THREE.SphereGeometry(0.08, 6, 6);
  private readonly pathDotGeo = new THREE.SphereGeometry(0.09, 8, 8);
  private readonly pathDotMat: THREE.MeshBasicMaterial;
  private readonly pathGroup = new THREE.Group();

  private readonly destRing: THREE.Mesh;
  private readonly destMat: THREE.MeshBasicMaterial;
  private destTimer = 0;

  private readonly interactRing: THREE.Mesh;
  private readonly interactMat: THREE.MeshBasicMaterial;
  private interactTimer = 0;

  constructor() {
    this.root.name = "JuiceFX3D";
    this.destMat = new THREE.MeshBasicMaterial({
      color: 0x818cf8,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.destRing = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.42, 28), this.destMat);
    this.destRing.rotation.x = -Math.PI / 2;
    this.destRing.position.y = 0.04;
    this.destRing.visible = false;
    this.root.add(this.destRing);

    this.interactMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.interactRing = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.6, 32), this.interactMat);
    this.interactRing.rotation.x = -Math.PI / 2;
    this.interactRing.position.y = 0.042;
    this.interactRing.visible = false;
    this.root.add(this.interactRing);

    this.pathDotMat = new THREE.MeshBasicMaterial({
      color: 0xa5b4fc,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.root.add(this.pathGroup);
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
  }

  public showDestination(wx: number, wz: number): void {
    this.destRing.position.set(wx, 0.045, wz);
    this.destRing.visible = true;
    this.destTimer = 0;
  }

  public hideDestination(): void {
    this.destRing.visible = false;
    this.clearPath();
  }

  public showPath(fromWx: number, fromWz: number, waypoints: Array<{ x: number; z: number }>): void {
    this.clearPath();
    if (waypoints.length === 0) return;

    let px = fromWx;
    let pz = fromWz;
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      const dist = Math.hypot(wp.x - px, wp.z - pz);
      const count = Math.max(1, Math.floor(dist / 0.85));
      for (let s = 1; s <= count; s++) {
        const t = s / count;
        const dot = new THREE.Mesh(this.pathDotGeo, this.pathDotMat);
        dot.position.set(px + (wp.x - px) * t, 0.08, pz + (wp.z - pz) * t);
        this.pathGroup.add(dot);
      }
      px = wp.x;
      pz = wp.z;
    }
  }

  public clearPath(): void {
    while (this.pathGroup.children.length > 0) {
      this.pathGroup.remove(this.pathGroup.children[0]);
    }
  }

  public showInteractRing(wx: number, wz: number): void {
    this.interactRing.position.set(wx, 0.042, wz);
    this.interactRing.visible = true;
  }

  public hideInteractRing(): void {
    this.interactRing.visible = false;
  }

  public spawnFootstepDust(wx: number, wz: number): void {
    if (this.reducedMotion) return;
    const mat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.dustGeo, mat);
    mesh.position.set(wx + (Math.random() - 0.5) * 0.28, 0.08, wz + (Math.random() - 0.5) * 0.28);
    this.root.add(mesh);
    this.particles.push({
      mesh,
      vx: (Math.random() - 0.5) * 0.5,
      vy: 0.45 + Math.random() * 0.35,
      vz: (Math.random() - 0.5) * 0.5,
      life: 0.36,
      maxLife: 0.36,
    });
  }

  public spawnInteractBurst(wx: number, wz: number, kind: string): void {
    if (this.reducedMotion) return;
    const palette =
      kind === "coffee"
        ? [0xf59e0b, 0xfde68a, 0xffffff]
        : kind === "kiosk"
          ? [0x10b981, 0x34d399, 0x6366f1]
          : [0x818cf8, 0x38bdf8, 0x34d399];

    for (let i = 0; i < 10; i++) {
      const color = palette[i % palette.length];
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.set(wx, 0.9, wz);
      const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.35;
      const speed = 1.0 + Math.random() * 1.1;
      this.root.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: 1.9 + Math.random() * 1.4,
        vz: Math.sin(angle) * speed,
        life: 0.65 + Math.random() * 0.2,
        maxLife: 0.85,
      });
    }
  }

  public spawnEmote(wx: number, wz: number, emote: string): void {
    const tex = createEmoteTexture(emote);
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(wx, 2.55, wz);
    sprite.scale.set(0.95, 0.95, 1);
    this.root.add(sprite);

    this.emotes.push({
      sprite,
      texture: tex,
      material: mat,
      life: 1.45,
      maxLife: 1.45,
      startY: 2.55,
    });
  }

  public spawnAttendanceBurst(wx: number, wz: number, eventType: string): void {
    if (this.reducedMotion) return;

    const palette =
      eventType === "clock_in" || eventType === "lunch_end"
        ? [0x10b981, 0x34d399, 0x6366f1]
        : eventType === "lunch_start"
          ? [0xf59e0b, 0xfbbf24, 0xfef08a]
          : [0x6366f1, 0x818cf8, 0xf87171];

    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: palette[i % palette.length],
        emissive: palette[i % palette.length],
        emissiveIntensity: 0.7,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.position.set(wx, 1.15, wz);
      const angle = (Math.PI * 2 * i) / 16 + Math.random() * 0.3;
      const speed = 1.6 + Math.random() * 1.9;
      this.root.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: 2.6 + Math.random() * 2.2,
        vz: Math.sin(angle) * speed,
        life: 0.85 + Math.random() * 0.25,
        maxLife: 1.0,
      });
    }
  }

  public update(dt: number): void {
    // Animate destination ring
    if (this.destRing.visible) {
      this.destTimer += dt * 4;
      const s = this.reducedMotion ? 1 : 0.9 + Math.sin(this.destTimer) * 0.16;
      this.destRing.scale.set(s, s, 1);
    }

    if (this.interactRing.visible) {
      this.interactTimer += dt * 3.2;
      const s = this.reducedMotion ? 1 : 0.94 + Math.sin(this.interactTimer) * 0.12;
      this.interactRing.scale.set(s, s, 1);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.root.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= 7.8 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.08, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += dt * 5;
      p.mesh.rotation.y += dt * 4;
      const ratio = Math.max(0, p.life / p.maxLife);
      (p.mesh.material as THREE.MeshBasicMaterial | THREE.MeshStandardMaterial).opacity = ratio;
      p.mesh.scale.setScalar(0.5 + ratio * 0.6);
    }

    // Update floating emotes
    for (let i = this.emotes.length - 1; i >= 0; i--) {
      const e = this.emotes[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.root.remove(e.sprite);
        e.texture.dispose();
        e.material.dispose();
        this.emotes.splice(i, 1);
        continue;
      }
      const progress = 1 - e.life / e.maxLife;
      e.sprite.position.y = e.startY + (this.reducedMotion ? 0.3 : progress * 1.15);
      e.material.opacity = progress < 0.7 ? 1 : Math.max(0, (1 - progress) / 0.3);
      const pop = progress < 0.15 && !this.reducedMotion ? 0.7 + (progress / 0.15) * 0.4 : 1.0;
      e.sprite.scale.set(0.95 * pop, 0.95 * pop, 1);
    }
  }

  public dispose(): void {
    this.clearPath();
    this.particleGeo.dispose();
    this.dustGeo.dispose();
    this.pathDotGeo.dispose();
    this.pathDotMat.dispose();
    this.destRing.geometry.dispose();
    this.destMat.dispose();
    this.interactRing.geometry.dispose();
    this.interactMat.dispose();
    for (const p of this.particles) {
      this.root.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.particles = [];
    for (const e of this.emotes) {
      this.root.remove(e.sprite);
      e.texture.dispose();
      e.material.dispose();
    }
    this.emotes = [];
  }
}
