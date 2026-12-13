import * as THREE from "three";
import {
  FURNITURE_ITEMS,
  MAP_HEIGHT,
  MAP_WIDTH,
  OFFICE_ZONES,
  TILE_SIZE,
  WALL_SEGMENTS,
  type FurnitureItem,
} from "../game/officeMap";
import { loadGltfClone } from "./gltfCache";

export const WORLD_SCALE = 1 / TILE_SIZE; // 32px = 1 meter
export const WORLD_WIDTH = MAP_WIDTH * WORLD_SCALE; // 50m
export const WORLD_DEPTH = MAP_HEIGHT * WORLD_SCALE; // 32.5m

export function mapToWorldX(x: number): number {
  return x * WORLD_SCALE;
}

export function mapToWorldZ(y: number): number {
  return y * WORLD_SCALE;
}

export function worldToMapX(wx: number): number {
  return wx / WORLD_SCALE;
}

export function worldToMapY(wz: number): number {
  return wz / WORLD_SCALE;
}

export interface OfficeScene3DHandle {
  root: THREE.Group;
  floorMesh: THREE.Mesh;
  dispose(): void;
}

function makeTileFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#172235";
  ctx.fillRect(0, 0, 256, 256);

  // Subtle architectural tile grid
  ctx.fillStyle = "#1b283f";
  ctx.fillRect(2, 2, 124, 124);
  ctx.fillRect(130, 130, 124, 124);

  ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 128, 128);
  ctx.strokeRect(128, 0, 128, 128);
  ctx.strokeRect(0, 128, 128, 128);
  ctx.strokeRect(128, 128, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(WORLD_WIDTH / 2, WORLD_DEPTH / 2);
  tex.anisotropy = 4;
  return tex;
}

function makeWoodFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#533825";
  ctx.fillRect(0, 0, 256, 256);

  const plankColors = ["#5b3d28", "#4e3422", "#62432c", "#493020"];
  const plankH = 32;
  for (let row = 0; row < 8; row++) {
    ctx.fillStyle = plankColors[row % plankColors.length];
    ctx.fillRect(0, row * plankH + 1, 256, plankH - 2);
    // Plank seam
    ctx.fillStyle = "rgba(15, 10, 6, 0.35)";
    ctx.fillRect(0, row * plankH, 256, 1.5);
    const joint = ((row * 97) % 200) + 24;
    ctx.fillRect(joint, row * plankH, 2, plankH);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 4);
  tex.anisotropy = 4;
  return tex;
}

function makeWelcomeMatTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#312e81";
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = "#818cf8";
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 484, 228);

  ctx.fillStyle = "#e0e7ff";
  ctx.font = '700 44px "Outfit", "Noto Sans Thai", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("WorkSpace Town", 256, 112);

  ctx.fillStyle = "#a5b4fc";
  ctx.font = '500 22px "Work Sans", "Noto Sans Thai", sans-serif';
  ctx.fillText("VIRTUAL WFH OFFICE", 256, 166);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeWhiteboardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(0, 0, 512, 256);

  // Header bar
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(0, 0, 512, 44);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = '700 22px "Outfit", sans-serif';
  ctx.fillText("SPRINT ROADMAP", 22, 29);

  // Sticky notes & simple chart bars
  const notes = [
    { x: 24, y: 68, color: "#fef08a" },
    { x: 116, y: 68, color: "#bfdbfe" },
    { x: 208, y: 68, color: "#bbf7d0" },
    { x: 24, y: 152, color: "#fbcfe8" },
    { x: 116, y: 152, color: "#ddd6fe" },
  ];
  for (const n of notes) {
    ctx.fillStyle = n.color;
    ctx.fillRect(n.x, n.y, 76, 68);
    ctx.fillStyle = "rgba(15,23,42,0.25)";
    ctx.fillRect(n.x + 10, n.y + 16, 50, 6);
    ctx.fillRect(n.x + 10, n.y + 30, 38, 6);
  }

  // Bar chart on right
  const barColors = ["#6366f1", "#38bdf8", "#10b981", "#f59e0b"];
  const heights = [70, 110, 145, 95];
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = barColors[i];
    ctx.fillRect(326 + i * 40, 224 - heights[i], 26, heights[i]);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildOfficeScene3D(): OfficeScene3DHandle {
  const root = new THREE.Group();
  root.name = "OfficeWorld3D";

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTex: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposableTex.push(t);
    return t;
  };

  // Shared materials
  const tileTex = trackTex(makeTileFloorTexture());
  const woodTex = trackTex(makeWoodFloorTexture());
  const matWelcomeTex = trackTex(makeWelcomeMatTexture());
  const wbTex = trackTex(makeWhiteboardTexture());

  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tileTex,
      roughness: 0.78,
      metalness: 0.08,
    })
  );
  const woodFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.65,
      metalness: 0.05,
    })
  );

  const outerWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x26354d,
      roughness: 0.7,
      metalness: 0.1,
    })
  );
  const innerWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2f415e,
      roughness: 0.68,
      metalness: 0.12,
    })
  );
  const wallTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.45,
      metalness: 0.25,
    })
  );
  const glassFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.65,
    })
  );
  const glassPaneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.24,
      roughness: 0.12,
      metalness: 0.15,
      depthWrite: false,
    })
  );

  const darkWoodMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b2c26, roughness: 0.65, metalness: 0.05 })
  );
  const warmWoodMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x7c5438, roughness: 0.6, metalness: 0.05 })
  );
  const deskTopMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2d3b52, roughness: 0.52, metalness: 0.12 })
  );
  const metalLegMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.75 })
  );
  const chairMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.72, metalness: 0.1 })
  );
  const monitorBezelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.4 })
  );
  const screenGlowCyan = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    })
  );
  const screenGlowIndigo = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x818cf8,
      emissive: 0x4f46e5,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    })
  );
  const screenGlowEmerald = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x059669,
      emissiveIntensity: 1.0,
      roughness: 0.2,
    })
  );
  const sofaMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85, metalness: 0.02 })
  );
  const pillowAccentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x6366f1, roughness: 0.8, metalness: 0.05 })
  );
  const potMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.78, metalness: 0.05 })
  );
  const leafDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.75, metalness: 0.02 })
  );
  const leafLightMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.7, metalness: 0.02 })
  );
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.22, metalness: 0.85 })
  );
  const ceramicWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.05 })
  );
  const pingPongMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.55, metalness: 0.05 })
  );
  const waterJugMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.62,
      roughness: 0.15,
      metalness: 0.1,
    })
  );

  // 1. Base Floor Slab (for raycast & shadows)
  const baseSlabGeo = trackGeo(new THREE.BoxGeometry(WORLD_WIDTH + 1.2, 0.5, WORLD_DEPTH + 1.2));
  const baseSlabMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.9, metalness: 0.05 })
  );
  const baseSlab = new THREE.Mesh(baseSlabGeo, baseSlabMat);
  baseSlab.position.set(WORLD_WIDTH / 2, -0.26, WORLD_DEPTH / 2);
  baseSlab.receiveShadow = true;
  root.add(baseSlab);

  const floorGeo = trackGeo(new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_DEPTH));
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(WORLD_WIDTH / 2, 0, WORLD_DEPTH / 2);
  floorMesh.receiveShadow = true;
  floorMesh.name = "OfficeFloor";
  root.add(floorMesh);

  // 2. Zone Floor Treatments & Floating Signs
  for (const zone of OFFICE_ZONES) {
    const zw = zone.bounds.width * WORLD_SCALE;
    const zd = zone.bounds.height * WORLD_SCALE;
    const zcx = (zone.bounds.x + zone.bounds.width / 2) * WORLD_SCALE;
    const zcz = (zone.bounds.y + zone.bounds.height / 2) * WORLD_SCALE;

    if (zone.id === "lounge") {
      const woodOverlay = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(zw, zd)),
        woodFloorMat
      );
      woodOverlay.rotation.x = -Math.PI / 2;
      woodOverlay.position.set(zcx, 0.012, zcz);
      woodOverlay.receiveShadow = true;
      root.add(woodOverlay);
    } else {
      // Subtle tinted accent floor rug inset
      const rugMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: zone.accentColor,
          transparent: true,
          opacity: 0.12,
          roughness: 0.88,
        })
      );
      const rug = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(zw - 1.0, zd - 1.0)),
        rugMat
      );
      rug.rotation.x = -Math.PI / 2;
      rug.position.set(zcx, 0.008, zcz);
      rug.receiveShadow = true;
      root.add(rug);
    }
  }

  // Welcome mat in Reception
  const welcomeMatMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(5.8, 3.0)),
    trackMat(
      new THREE.MeshStandardMaterial({
        map: matWelcomeTex,
        roughness: 0.85,
      })
    )
  );
  welcomeMatMesh.rotation.x = -Math.PI / 2;
  welcomeMatMesh.position.set(mapToWorldX(240), 0.016, mapToWorldZ(840));
  welcomeMatMesh.receiveShadow = true;
  root.add(welcomeMatMesh);

  // 3. Walls & Glass Partitions
  for (const wall of WALL_SEGMENTS) {
    const w = wall.rect.width * WORLD_SCALE;
    const d = wall.rect.height * WORLD_SCALE;
    const cx = (wall.rect.x + wall.rect.width / 2) * WORLD_SCALE;
    const cz = (wall.rect.y + wall.rect.height / 2) * WORLD_SCALE;

    const isSouthOuter = wall.rect.y >= MAP_HEIGHT - 28 && wall.rect.width > 1000;
    const isOuter =
      wall.rect.x === 0 ||
      wall.rect.y === 0 ||
      wall.rect.x >= MAP_WIDTH - 28 ||
      wall.rect.y >= MAP_HEIGHT - 28;

    if (wall.isGlass) {
      const h = 2.15;
      // Bottom kickplate
      const kick = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.24, d)), glassFrameMat);
      kick.position.set(cx, 0.12, cz);
      kick.castShadow = true;
      kick.receiveShadow = true;
      root.add(kick);

      // Glass panel
      const glass = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(Math.max(w - 0.06, 0.1), h - 0.34, Math.max(d - 0.06, 0.1))),
        glassPaneMat
      );
      glass.position.set(cx, 0.24 + (h - 0.34) / 2, cz);
      root.add(glass);

      // Top rail + subtle LED glow
      const topRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.12, d)), glassFrameMat);
      topRail.position.set(cx, h - 0.06, cz);
      topRail.castShadow = true;
      root.add(topRail);

      // End posts
      const postGeo = trackGeo(new THREE.BoxGeometry(0.16, h, 0.16));
      const postA = new THREE.Mesh(postGeo, glassFrameMat);
      const postB = new THREE.Mesh(postGeo, glassFrameMat);
      if (w >= d) {
        postA.position.set(cx - w / 2 + 0.08, h / 2, cz);
        postB.position.set(cx + w / 2 - 0.08, h / 2, cz);
      } else {
        postA.position.set(cx, h / 2, cz - d / 2 + 0.08);
        postB.position.set(cx, h / 2, cz + d / 2 - 0.08);
      }
      postA.castShadow = true;
      postB.castShadow = true;
      root.add(postA, postB);
    } else {
      // Keep south perimeter wall low (cutaway diorama style) so camera is never blocked
      const h = isSouthOuter ? 0.68 : isOuter ? 2.55 : 2.15;
      const body = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w, h, d)),
        isOuter ? outerWallMat : innerWallMat
      );
      body.position.set(cx, h / 2, cz);
      body.castShadow = true;
      body.receiveShadow = true;
      root.add(body);

      const trim = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04)),
        wallTrimMat
      );
      trim.position.set(cx, h + 0.04, cz);
      trim.receiveShadow = true;
      root.add(trim);
    }
  }

  // 4. 3D Furniture Builders
  const addChair = (parent: THREE.Group, x: number, z: number, yaw: number) => {
    const chair = new THREE.Group();
    chair.position.set(x, 0, z);
    chair.rotation.y = yaw;

    const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.08, 10)), metalLegMat);
    base.position.y = 0.04;
    const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.36, 8)), metalLegMat);
    stem.position.y = 0.24;
    const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.1, 0.54)), chairMat);
    seat.position.y = 0.45;
    seat.castShadow = true;
    seat.receiveShadow = true;
    const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.54, 0.52, 0.1)), chairMat);
    back.position.set(0, 0.74, -0.23);
    back.castShadow = true;

    chair.add(base, stem, seat, back);
    parent.add(chair);
  };

  const addMonitor = (
    parent: THREE.Group,
    x: number,
    y: number,
    z: number,
    yaw: number,
    glowMat: THREE.Material
  ) => {
    const mon = new THREE.Group();
    mon.position.set(x, y, z);
    mon.rotation.y = yaw;

    const stand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.18, 0.14)), metalLegMat);
    stand.position.y = 0.09;
    const bezel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.42, 0.06)), monitorBezelMat);
    bezel.position.y = 0.34;
    bezel.castShadow = true;
    const screen = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.6, 0.34)), glowMat);
    screen.position.set(0, 0.34, 0.032);

    mon.add(stand, bezel, screen);
    parent.add(mon);
  };

  const buildFurniture = (item: FurnitureItem) => {
    const w = item.rect.width * WORLD_SCALE;
    const d = item.rect.height * WORLD_SCALE;
    const cx = (item.rect.x + item.rect.width / 2) * WORLD_SCALE;
    const cz = (item.rect.y + item.rect.height / 2) * WORLD_SCALE;

    const group = new THREE.Group();
    group.position.set(cx, 0, cz);
    group.name = `Furniture_${item.id}`;

    switch (item.kind) {
      case "desk_pod": {
        // Desk tabletop + 4 legs + divider + 4 dual monitors + 4 chairs
        const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.1, d)), deskTopMat);
        top.position.y = 0.76;
        top.castShadow = true;
        top.receiveShadow = true;
        group.add(top);

        const legGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.74, 0.1));
        for (const lx of [-w / 2 + 0.16, w / 2 - 0.16]) {
          for (const lz of [-d / 2 + 0.16, d / 2 - 0.16]) {
            const leg = new THREE.Mesh(legGeo, metalLegMat);
            leg.position.set(lx, 0.37, lz);
            leg.castShadow = true;
            group.add(leg);
          }
        }

        // Center privacy divider
        const divider = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(w - 0.3, 0.36, 0.06)),
          wallTrimMat
        );
        divider.position.set(0, 0.99, 0);
        divider.castShadow = true;
        group.add(divider);

        // 4 workstations (2 north side, 2 south side)
        const offsetsX = [-w * 0.26, w * 0.26];
        for (let i = 0; i < offsetsX.length; i++) {
          const ox = offsetsX[i];
          addMonitor(group, ox, 0.81, -0.26, Math.PI, i % 2 === 0 ? screenGlowCyan : screenGlowIndigo);
          addMonitor(group, ox, 0.81, 0.26, 0, i % 2 === 0 ? screenGlowEmerald : screenGlowCyan);
          addChair(group, ox, -d / 2 - 0.55, 0);
          addChair(group, ox, d / 2 + 0.55, Math.PI);
        }
        break;
      }

      case "reception_desk": {
        if (item.facing === "up") {
          group.rotation.y = Math.PI;
        }
        const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.96, d)), deskTopMat);
        body.position.y = 0.48;
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);

        const counterTop = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(w + 0.12, 0.08, d + 0.1)),
          ceramicWhiteMat
        );
        counterTop.position.y = 0.99;
        counterTop.castShadow = true;
        group.add(counterTop);

        const ledStrip = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(w - 0.4, 0.08, 0.05)),
          screenGlowIndigo
        );
        ledStrip.position.set(0, 0.72, d / 2 + 0.02);
        group.add(ledStrip);

        addMonitor(group, -0.6, 1.03, -0.1, 0, screenGlowCyan);
        addMonitor(group, 0.6, 1.03, -0.1, 0, screenGlowIndigo);
        break;
      }

      case "kiosk": {
        const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w * 0.75, 0.14, d * 0.75)), metalLegMat);
        base.position.y = 0.07;
        base.castShadow = true;
        const pillar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.45, 1.45, 0.28)), monitorBezelMat);
        pillar.position.y = 0.85;
        pillar.castShadow = true;
        const screen = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.38, 0.62)), screenGlowEmerald);
        screen.position.set(0, 1.15, 0.145);
        group.add(base, pillar, screen);
        break;
      }

      case "conference_table":
      case "standup_table": {
        const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.12, d)), darkWoodMat);
        top.position.y = 0.78;
        top.castShadow = true;
        top.receiveShadow = true;
        group.add(top);

        const pedGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.3, 0.74, 12));
        const ped1 = new THREE.Mesh(pedGeo, metalLegMat);
        ped1.position.set(-w * 0.26, 0.37, 0);
        ped1.castShadow = true;
        const ped2 = new THREE.Mesh(pedGeo, metalLegMat);
        ped2.position.set(w * 0.26, 0.37, 0);
        ped2.castShadow = true;
        group.add(ped1, ped2);

        // Speaker puck in middle
        const puck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.24, 0.08, 16)), screenGlowIndigo);
        puck.position.set(0, 0.87, 0);
        group.add(puck);

        // Chairs around table
        const seatCount = item.kind === "conference_table" ? 3 : 2;
        for (let i = 0; i < seatCount; i++) {
          const ox = ((i + 0.5) / seatCount - 0.5) * (w - 0.6);
          addChair(group, ox, -d / 2 - 0.55, 0);
          addChair(group, ox, d / 2 + 0.55, Math.PI);
        }
        break;
      }

      case "whiteboard": {
        const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 1.48, 0.12)), monitorBezelMat);
        frame.position.set(0, 1.32, -d / 2 + 0.06);
        frame.castShadow = true;
        const surface = new THREE.Mesh(
          trackGeo(new THREE.PlaneGeometry(w - 0.18, 1.32)),
          trackMat(new THREE.MeshStandardMaterial({ map: wbTex, roughness: 0.35 }))
        );
        surface.position.set(0, 1.32, -d / 2 + 0.125);
        group.add(frame, surface);
        break;
      }

      case "coffee_bar": {
        const counter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.98, d)), warmWoodMat);
        counter.position.y = 0.49;
        counter.castShadow = true;
        counter.receiveShadow = true;
        group.add(counter);

        const slab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.1, 0.08, d + 0.1)), ceramicWhiteMat);
        slab.position.y = 1.01;
        slab.castShadow = true;
        group.add(slab);

        // Espresso machine
        const espresso = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.68, 0.62)), chromeMat);
        espresso.position.set(-w * 0.22, 1.38, -0.05);
        espresso.castShadow = true;
        group.add(espresso);

        // Glowing amber cafe accent
        const cafeGlow = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.7, 0.12, 0.04)),
          trackMat(
            new THREE.MeshStandardMaterial({
              color: 0xfbbf24,
              emissive: 0xd97706,
              emissiveIntensity: 1.2,
            })
          )
        );
        cafeGlow.position.set(-w * 0.22, 1.56, 0.28);
        group.add(cafeGlow);

        // Mugs
        for (let i = 0; i < 3; i++) {
          const mug = new THREE.Mesh(
            trackGeo(new THREE.CylinderGeometry(0.08, 0.07, 0.16, 10)),
            ceramicWhiteMat
          );
          mug.position.set(0.5 + i * 0.28, 1.13, 0.15);
          group.add(mug);
        }

        // 3 matching bar stools in front of coffee bar
        const barStoolGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.22, 0.54, 12));
        for (const sx of [-w * 0.3, 0, w * 0.3]) {
          const stool = new THREE.Mesh(barStoolGeo, darkWoodMat);
          stool.position.set(sx, 0.27, d / 2 + 0.56);
          stool.castShadow = true;
          group.add(stool);
        }
        break;
      }

      case "cafe_table": {
        const r = Math.min(w, d) * 0.48;
        const top = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(r, r, 0.08, 18)), warmWoodMat);
        top.position.y = 0.76;
        top.castShadow = true;
        top.receiveShadow = true;
        const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 0.74, 10)), metalLegMat);
        leg.position.y = 0.37;
        leg.castShadow = true;
        const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 0.45, 0.06, 14)), metalLegMat);
        base.position.y = 0.03;
        group.add(top, leg, base);

        // 4 round café stools
        const stoolGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.22, 0.46, 12));
        for (const [sx, sz] of [
          [0, -(r + 0.42)],
          [0, r + 0.42],
          [-(r + 0.42), 0],
          [r + 0.42, 0],
        ]) {
          const stool = new THREE.Mesh(stoolGeo, darkWoodMat);
          stool.position.set(sx, 0.23, sz);
          stool.castShadow = true;
          group.add(stool);
        }
        break;
      }

      case "sofa": {
        const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.42, d)), sofaMat);
        seat.position.y = 0.26;
        seat.castShadow = true;
        seat.receiveShadow = true;
        group.add(seat);

        // Backrest aligned with facing
        let back: THREE.Mesh;
        if (item.facing === "right") {
          back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.56, d)), sofaMat);
          back.position.set(-w / 2 + 0.14, 0.64, 0);
        } else if (item.facing === "left") {
          back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.56, d)), sofaMat);
          back.position.set(w / 2 - 0.14, 0.64, 0);
        } else if (item.facing === "up") {
          back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.56, 0.28)), sofaMat);
          back.position.set(0, 0.64, d / 2 - 0.14);
        } else {
          back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.56, 0.28)), sofaMat);
          back.position.set(0, 0.64, -d / 2 + 0.14);
        }
        back.castShadow = true;
        group.add(back);

        // Accent pillow
        const pillow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.3, 0.22)), pillowAccentMat);
        pillow.position.set(0, 0.58, 0);
        pillow.rotation.z = 0.18;
        pillow.castShadow = true;
        group.add(pillow);
        break;
      }

      case "coffee_table": {
        const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.08, d)), warmWoodMat);
        top.position.y = 0.42;
        top.castShadow = true;
        top.receiveShadow = true;
        const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w * 0.78, 0.36, d * 0.78)), metalLegMat);
        base.position.y = 0.2;
        group.add(top, base);
        break;
      }

      case "bookshelf": {
        const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 1.85, d)), darkWoodMat);
        frame.position.y = 0.925;
        frame.castShadow = true;
        frame.receiveShadow = true;
        group.add(frame);

        const bookColors = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0xa855f7, 0x06b6d4];
        for (let row = 0; row < 3; row++) {
          const y = 0.45 + row * 0.52;
          const count = Math.max(4, Math.floor(w * 2.2));
          for (let b = 0; b < count; b++) {
            const bw = (w - 0.35) / count - 0.04;
            const bh = 0.28 + ((b + row) % 3) * 0.05;
            const book = new THREE.Mesh(
              trackGeo(new THREE.BoxGeometry(bw, bh, d * 0.5)),
              trackMat(
                new THREE.MeshStandardMaterial({
                  color: bookColors[(b + row * 2) % bookColors.length],
                  roughness: 0.7,
                })
              )
            );
            book.position.set(-w / 2 + 0.22 + (b + 0.5) * ((w - 0.35) / count), y, d * 0.28);
            group.add(book);
          }
        }
        break;
      }

      case "recreation_table": {
        // 3D Ping-Pong table
        const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.1, d)), pingPongMat);
        top.position.y = 0.78;
        top.castShadow = true;
        top.receiveShadow = true;
        group.add(top);

        const net = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.05, 0.24, d + 0.1)), ceramicWhiteMat);
        net.position.set(0, 0.94, 0);
        net.castShadow = true;
        group.add(net);

        const legGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.76, 0.12));
        for (const lx of [-w / 2 + 0.3, w / 2 - 0.3]) {
          for (const lz of [-d / 2 + 0.3, d / 2 - 0.3]) {
            const leg = new THREE.Mesh(legGeo, metalLegMat);
            leg.position.set(lx, 0.38, lz);
            leg.castShadow = true;
            group.add(leg);
          }
        }
        break;
      }

      case "plant": {
        const pot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.24, 0.5, 10)), potMat);
        pot.position.y = 0.25;
        pot.castShadow = true;
        pot.receiveShadow = true;
        const foliage1 = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.45, 0)), leafDarkMat);
        foliage1.position.set(0, 0.85, 0);
        foliage1.castShadow = true;
        const foliage2 = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.34, 0)), leafLightMat);
        foliage2.position.set(0.16, 1.22, 0.1);
        foliage2.castShadow = true;
        const foliage3 = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.28, 0)), leafLightMat);
        foliage3.position.set(-0.18, 1.12, -0.1);
        foliage3.castShadow = true;
        group.add(pot, foliage1, foliage2, foliage3);
        break;
      }

      case "water_cooler": {
        const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.62, 1.0, 0.62)), ceramicWhiteMat);
        body.position.y = 0.5;
        body.castShadow = true;
        const jug = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.52, 14)), waterJugMat);
        jug.position.y = 1.26;
        jug.castShadow = true;
        group.add(body, jug);
        break;
      }
    }

    root.add(group);
  };

  for (const item of FURNITURE_ITEMS) {
    buildFurniture(item);
  }

  // 5. Load & place Blender .glb decorative props asynchronously (non-blocking)
  let disposed = false;
  const placeProp = (
    url: string,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    scale = 1
  ): void => {
    void loadGltfClone(url).then((prop) => {
      if (disposed || !prop) return;
      prop.position.set(x, y, z);
      prop.rotation.y = rotY;
      prop.scale.setScalar(scale);
      root.add(prop);
    });
  };

  // Potted monstera plants in reception & work zone corners (clear of doorways)
  placeProp("/models/props/potted_monstera.glb", mapToWorldX(476), 0, mapToWorldZ(664), 0.3, 1);
  placeProp("/models/props/potted_monstera.glb", mapToWorldX(864), 0, mapToWorldZ(556), -0.6, 1);

  // Desk lamps on reception counter & engineering/design desks
  placeProp("/models/props/desk_lamp.glb", mapToWorldX(368), 1.03, mapToWorldZ(968), Math.PI - 0.3, 1);
  placeProp("/models/props/desk_lamp.glb", mapToWorldX(138), 0.81, mapToWorldZ(176), 0.6, 1);
  placeProp("/models/props/desk_lamp.glb", mapToWorldX(546), 0.81, mapToWorldZ(176), 0.5, 1);

  // Golden trophy on reception counter
  placeProp("/models/props/trophy.glb", mapToWorldX(472), 1.03, mapToWorldZ(968), Math.PI, 1);

  // Espresso machine on lounge coffee bar counter
  placeProp("/models/props/espresso_machine.glb", mapToWorldX(1484), 1.05, mapToWorldZ(704), 0, 1);

  // Bookshelf globe & stacked books on top of work-zone bookshelves
  placeProp("/models/props/bookshelf_decor.glb", mapToWorldX(224), 1.85, mapToWorldZ(54), 0.2, 1);
  placeProp("/models/props/bookshelf_decor.glb", mapToWorldX(632), 1.85, mapToWorldZ(54), -0.3, 1);

  // Sittable lounge beanbags (matching INTERACTIVE_SPOTS lg-beanbag-1 & lg-beanbag-2)
  placeProp("/models/props/beanbag.glb", mapToWorldX(930), 0, mapToWorldZ(932), Math.PI, 1);
  placeProp("/models/props/beanbag.glb", mapToWorldX(1188), 0, mapToWorldZ(782), -Math.PI / 2, 1);

  return {
    root,
    floorMesh,
    dispose() {
      disposed = true;
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
      for (const t of disposableTex) t.dispose();
    },
  };
}
