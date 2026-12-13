import * as THREE from "three";
import { PROXIMITY_RADIUS } from "../game/officeMap";
import type { PlayerPresence, WorkStatus } from "../types/protocol";
import { loadGltfClone } from "./gltfCache";
import { WORLD_SCALE } from "./officeScene3d";

const ACCESSORY_GLB_PATHS: Record<string, string> = {
  headphones: "/models/accessories/headphones_pro.glb",
  cap: "/models/accessories/cap_pro.glb",
  crown: "/models/accessories/crown.glb",
  cat_ears: "/models/accessories/cat_ears.glb",
  vr_headset: "/models/accessories/vr_headset.glb",
  wizard_hat: "/models/accessories/wizard_hat.glb",
  halo: "/models/accessories/halo.glb",
  sunglasses: "/models/accessories/sunglasses.glb",
  backpack: "/models/accessories/backpack.glb",
};

const STATUS_HEX: Record<WorkStatus, string> = {
  working: "#10b981",
  lunch: "#f59e0b",
  meeting: "#a855f7",
  away: "#64748b",
  clocked_out: "#ef4444",
  offline: "#475569",
};

function parseColor(hex: string | undefined, fallback = 0x6366f1): number {
  if (!hex) return fallback;
  const clean = hex.replace("#", "").trim();
  const parsed = Number.parseInt(clean, 16);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function drawNameplateTexture(
  displayName: string,
  status: WorkStatus,
  micOn: boolean,
  screenSharing: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext("2d")!;

  const name = (displayName || "Member").slice(0, 18);
  const badgeColor = STATUS_HEX[status] ?? STATUS_HEX.away;

  ctx.clearRect(0, 0, 512, 112);

  // Measure text to fit pill snugly
  ctx.font = '700 34px "Noto Sans Thai", "Work Sans", sans-serif';
  const textW = ctx.measureText(name).width;
  const extraIcons = (micOn ? 38 : 0) + (screenSharing ? 38 : 0);
  const pillW = Math.min(488, Math.max(180, textW + 96 + extraIcons));
  const pillX = (512 - pillW) / 2;

  ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
  ctx.beginPath();
  ctx.roundRect(pillX, 18, pillW, 76, 38);
  ctx.fill();

  ctx.strokeStyle = micOn ? "#10b981" : "rgba(148, 163, 184, 0.45)";
  ctx.lineWidth = micOn ? 5 : 3;
  ctx.stroke();

  // Status dot
  ctx.fillStyle = badgeColor;
  ctx.beginPath();
  ctx.arc(pillX + 36, 56, 12, 0, Math.PI * 2);
  ctx.fill();

  // Name text
  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(name, pillX + 62, 57);

  // Mic / Screen indicator dots at right end
  let rx = pillX + pillW - 32;
  if (screenSharing) {
    ctx.fillStyle = "#6366f1";
    ctx.beginPath();
    ctx.roundRect(rx - 14, 42, 28, 22, 5);
    ctx.fill();
    ctx.fillStyle = "#e0e7ff";
    ctx.fillRect(rx - 9, 46, 18, 12);
    rx -= 38;
  }
  if (micOn) {
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.arc(rx, 56, 11, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Avatar3D {
  public readonly root = new THREE.Group();
  public readonly bodyPivot = new THREE.Group();
  public readonly hitMesh: THREE.Mesh;

  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly accessoryGroup = new THREE.Group();

  private readonly torsoMat: THREE.MeshStandardMaterial;
  private readonly statusRingMat: THREE.MeshBasicMaterial;
  private readonly statusRingMesh: THREE.Mesh;
  private readonly screenBadgeGroup = new THREE.Group();
  private readonly nameplateSprite: THREE.Sprite;
  private readonly proximityRing: THREE.Mesh | null = null;

  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private nameplateTex: THREE.CanvasTexture | null = null;
  private nameplateKey = "";
  private currentAccessory = "";
  private accessorySeq = 0;
  private disposed = false;

  private walkPhase = 0;
  private sitting = false;
  private squashTimer = 0;
  private squashAmp = 0;
  private currentYaw = 0;

  constructor(player: PlayerPresence, isSelf: boolean) {
    this.root.name = `Avatar_${player.user_id}`;
    this.root.userData.userId = player.user_id;

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geos.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.mats.push(m);
      return m;
    };

    // Invisible click hit-cylinder for reliable raycast clicking
    this.hitMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.55, 0.55, 1.9, 10)),
      trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    );
    this.hitMesh.position.y = 0.95;
    this.hitMesh.userData.userId = player.user_id;
    this.root.add(this.hitMesh);

    // Self proximity voice ring on floor
    if (isSelf) {
      const r = PROXIMITY_RADIUS * WORLD_SCALE;
      const proxMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x6366f1,
          transparent: true,
          opacity: 0.24,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const proxMesh = new THREE.Mesh(trackGeo(new THREE.RingGeometry(r - 0.08, r, 64)), proxMat);
      proxMesh.rotation.x = -Math.PI / 2;
      proxMesh.position.y = 0.03;
      this.proximityRing = proxMesh;
      this.root.add(proxMesh);
    }

    // Status halo ring under feet
    this.statusRingMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: parseColor(STATUS_HEX[player.work_status]),
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.statusRingMesh = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(0.46, 0.58, 32)),
      this.statusRingMat
    );
    this.statusRingMesh.rotation.x = -Math.PI / 2;
    this.statusRingMesh.position.y = 0.035;
    this.root.add(this.statusRingMesh);

    // Character articulated body
    this.root.add(this.bodyPivot);

    const pantsMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8, metalness: 0.05 })
    );
    const shoeMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6, metalness: 0.1 })
    );
    this.torsoMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: parseColor(player.avatar_color),
        roughness: 0.62,
        metalness: 0.05,
      })
    );
    const skinMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf4cfa8, roughness: 0.72, metalness: 0.02 })
    );
    const hairMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e1b2e, roughness: 0.82, metalness: 0.05 })
    );
    const eyeMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.1 })
    );

    // Legs
    const legGeo = trackGeo(new THREE.CapsuleGeometry(0.11, 0.26, 6, 10));
    const shoeGeo = trackGeo(new THREE.BoxGeometry(0.2, 0.12, 0.3));

    this.leftLegPivot.position.set(-0.15, 0.48, 0);
    const leftLeg = new THREE.Mesh(legGeo, pantsMat);
    leftLeg.position.y = -0.22;
    leftLeg.castShadow = true;
    const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
    leftShoe.position.set(0, -0.42, 0.05);
    leftShoe.castShadow = true;
    this.leftLegPivot.add(leftLeg, leftShoe);

    this.rightLegPivot.position.set(0.15, 0.48, 0);
    const rightLeg = new THREE.Mesh(legGeo, pantsMat);
    rightLeg.position.y = -0.22;
    rightLeg.castShadow = true;
    const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
    rightShoe.position.set(0, -0.42, 0.05);
    rightShoe.castShadow = true;
    this.rightLegPivot.add(rightLeg, rightShoe);

    // Torso (hoodie)
    const torso = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.29, 0.32, 8, 14)),
      this.torsoMat
    );
    torso.position.y = 0.82;
    torso.castShadow = true;
    torso.receiveShadow = true;

    // Arms
    const armGeo = trackGeo(new THREE.CapsuleGeometry(0.095, 0.28, 6, 10));
    const handGeo = trackGeo(new THREE.SphereGeometry(0.095, 10, 10));

    this.leftArmPivot.position.set(-0.37, 0.98, 0);
    const leftArm = new THREE.Mesh(armGeo, this.torsoMat);
    leftArm.position.y = -0.2;
    leftArm.castShadow = true;
    const leftHand = new THREE.Mesh(handGeo, skinMat);
    leftHand.position.y = -0.39;
    this.leftArmPivot.add(leftArm, leftHand);

    this.rightArmPivot.position.set(0.37, 0.98, 0);
    const rightArm = new THREE.Mesh(armGeo, this.torsoMat);
    rightArm.position.y = -0.2;
    rightArm.castShadow = true;
    const rightHand = new THREE.Mesh(handGeo, skinMat);
    rightHand.position.y = -0.39;
    this.rightArmPivot.add(rightArm, rightHand);

    // Head + eyes + hair cap
    this.headGroup.position.set(0, 1.38, 0);
    const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.28, 16, 14)), skinMat);
    head.castShadow = true;
    head.receiveShadow = true;

    const hairCap = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.295, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)),
      hairMat
    );
    hairCap.position.y = 0.02;
    hairCap.castShadow = true;

    const eyeGeo = trackGeo(new THREE.SphereGeometry(0.036, 8, 8));
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.1, 0.02, 0.255);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.1, 0.02, 0.255);

    this.headGroup.add(head, hairCap, leftEye, rightEye, this.accessoryGroup);

    this.bodyPivot.add(
      this.leftLegPivot,
      this.rightLegPivot,
      torso,
      this.leftArmPivot,
      this.rightArmPivot,
      this.headGroup
    );

    // Floating screen-share badge
    const badgeBack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.46, 0.32, 0.06)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x6366f1,
          emissive: 0x4f46e5,
          emissiveIntensity: 0.9,
        })
      )
    );
    this.screenBadgeGroup.add(badgeBack);
    this.screenBadgeGroup.position.set(0.55, 1.65, 0);
    this.screenBadgeGroup.visible = player.screen_sharing;
    this.root.add(this.screenBadgeGroup);

    // Billboard Nameplate Sprite
    const nameplateMat = trackMat(
      new THREE.SpriteMaterial({
        transparent: true,
        depthWrite: false,
      })
    );
    this.nameplateSprite = new THREE.Sprite(nameplateMat);
    this.nameplateSprite.position.set(0, 2.08, 0);
    this.nameplateSprite.scale.set(2.35, 0.52, 1);
    this.root.add(this.nameplateSprite);

    this.updateAppearance(player);
  }

  public updateAppearance(player: PlayerPresence): void {
    this.torsoMat.color.setHex(parseColor(player.avatar_color));
    this.statusRingMat.color.setHex(parseColor(STATUS_HEX[player.work_status]));
    this.screenBadgeGroup.visible = player.screen_sharing;

    if (this.currentAccessory !== player.avatar_accessory) {
      this.currentAccessory = player.avatar_accessory;
      this.rebuildAccessory(player.avatar_accessory);
    }

    const nextKey = `${player.display_name}|${player.work_status}|${player.mic_on}|${player.screen_sharing}`;
    if (nextKey !== this.nameplateKey) {
      this.nameplateKey = nextKey;
      const prevTex = this.nameplateTex;
      this.nameplateTex = drawNameplateTexture(
        player.display_name,
        player.work_status,
        player.mic_on,
        player.screen_sharing
      );
      (this.nameplateSprite.material as THREE.SpriteMaterial).map = this.nameplateTex;
      (this.nameplateSprite.material as THREE.SpriteMaterial).needsUpdate = true;
      prevTex?.dispose();
    }
  }

  private clearAccessoryGroup(): void {
    while (this.accessoryGroup.children.length > 0) {
      const child = this.accessoryGroup.children.pop()!;
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !obj.userData.isSharedGltf) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
    }
  }

  private rebuildAccessory(acc: string): void {
    const seq = ++this.accessorySeq;
    this.clearAccessoryGroup();
    if (!acc || acc === "none") return;

    const glbUrl = ACCESSORY_GLB_PATHS[acc];
    if (glbUrl) {
      void loadGltfClone(glbUrl).then((clone) => {
        if (this.disposed || seq !== this.accessorySeq) return;
        if (clone) {
          clone.position.set(0, 0, 0);
          clone.rotation.set(0, 0, 0);
          clone.scale.set(1, 1, 1);
          this.accessoryGroup.add(clone);
        } else {
          this.buildProceduralAccessory(acc);
        }
      });
      return;
    }

    this.buildProceduralAccessory(acc);
  }

  private buildProceduralAccessory(acc: string): void {
    if (acc === "headphones") {
      const bandMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.5 });
      const cupMat = new THREE.MeshStandardMaterial({
        color: 0x6366f1,
        emissive: 0x3730a3,
        emissiveIntensity: 0.35,
        roughness: 0.35,
      });
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 8, 20, Math.PI), bandMat);
      band.position.y = 0.03;
      const leftCup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 12), cupMat);
      leftCup.rotation.z = Math.PI / 2;
      leftCup.position.set(-0.3, 0.0, 0);
      const rightCup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 12), cupMat);
      rightCup.rotation.z = Math.PI / 2;
      rightCup.position.set(0.3, 0.0, 0);
      this.accessoryGroup.add(band, leftCup, rightCup);
    } else if (acc === "glasses" || acc === "sunglasses") {
      const isSun = acc === "sunglasses";
      const frameMat = new THREE.MeshStandardMaterial({
        color: isSun ? 0xfacc15 : 0x0f172a,
        roughness: 0.3,
        metalness: 0.65,
      });
      const leftLens = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.014, 6, 14), frameMat);
      leftLens.position.set(-0.1, 0.02, 0.275);
      const rightLens = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.014, 6, 14), frameMat);
      rightLens.position.set(0.1, 0.02, 0.275);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.018), frameMat);
      bridge.position.set(0, 0.03, 0.28);
      this.accessoryGroup.add(leftLens, rightLens, bridge);
      if (isSun) {
        const tintMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.2 });
        const tintGeo = new THREE.CircleGeometry(0.068, 12);
        const lTint = new THREE.Mesh(tintGeo, tintMat);
        lTint.position.set(-0.1, 0.02, 0.276);
        const rTint = new THREE.Mesh(tintGeo.clone(), tintMat);
        rTint.position.set(0.1, 0.02, 0.276);
        this.accessoryGroup.add(lTint, rTint);
      }
    } else if (acc === "cap") {
      const capMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.65 });
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.31, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.45),
        capMat
      );
      dome.position.y = 0.06;
      const brim = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.24), capMat);
      brim.position.set(0, 0.14, 0.26);
      this.accessoryGroup.add(dome, brim);
    } else if (acc === "coffee") {
      const cupMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 });
      const sleeveMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 });
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.18, 10), cupMat);
      cup.position.set(0.45, -0.58, 0.24);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.074, 0.08, 10), sleeveMat);
      sleeve.position.set(0.45, -0.58, 0.24);
      this.accessoryGroup.add(cup, sleeve);
    } else if (acc === "crown") {
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.25, metalness: 0.85 });
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.16, 6, 1, true), goldMat);
      crown.position.y = 0.32;
      this.accessoryGroup.add(crown);
    } else if (acc === "cat_ears") {
      const earMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
      const earGeo = new THREE.ConeGeometry(0.09, 0.2, 4);
      const lEar = new THREE.Mesh(earGeo, earMat);
      lEar.position.set(-0.18, 0.31, 0);
      lEar.rotation.z = 0.28;
      const rEar = new THREE.Mesh(earGeo.clone(), earMat);
      rEar.position.set(0.18, 0.31, 0);
      rEar.rotation.z = -0.28;
      this.accessoryGroup.add(lEar, rEar);
    } else if (acc === "vr_headset") {
      const visorMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 });
      const glowMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 0.9 });
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.18), visorMat);
      visor.position.set(0, 0.02, 0.24);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.02), glowMat);
      strip.position.set(0, 0.02, 0.335);
      this.accessoryGroup.add(visor, strip);
    } else if (acc === "wizard_hat") {
      const hatMat = new THREE.MeshStandardMaterial({ color: 0x4338ca, roughness: 0.7 });
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 16), hatMat);
      brim.position.y = 0.22;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.48, 14), hatMat);
      cone.position.y = 0.46;
      this.accessoryGroup.add(brim, cone);
    } else if (acc === "halo") {
      const haloMat = new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xfacc15,
        emissiveIntensity: 0.85,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.028, 10, 24), haloMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.42;
      this.accessoryGroup.add(ring);
    } else if (acc === "backpack") {
      const packMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 });
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.24), packMat);
      pack.position.set(0, -0.52, -0.28);
      this.accessoryGroup.add(pack);
    }
  }

  public setFacingAngle(targetYaw: number, dt: number): void {
    let diff = targetYaw - this.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const t = 1 - Math.exp(-14 * dt);
    this.currentYaw += diff * t;
    this.bodyPivot.rotation.y = this.currentYaw;
  }

  public setSitting(sitting: boolean): void {
    this.sitting = sitting;
  }

  public setNameplateVisible(visible: boolean): void {
    this.nameplateSprite.visible = visible;
  }

  public triggerSquash(amplitude = 0.24): void {
    this.squashTimer = 0.28;
    this.squashAmp = amplitude;
  }

  public animate(
    dt: number,
    moving: boolean,
    reducedMotion: boolean,
    micOn: boolean,
    elapsed: number
  ): void {
    // Walk swing & bob
    if (moving && !reducedMotion) {
      this.walkPhase += dt * 11.5;
      const swing = Math.sin(this.walkPhase) * 0.62;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.75;
      this.rightArmPivot.rotation.x = swing * 0.75;
      this.bodyPivot.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.09;
    } else if (this.sitting) {
      const relax = reducedMotion ? 1 : 1 - Math.exp(-14 * dt);
      const legTarget = -Math.PI / 2;
      const armTarget = -0.45;
      this.leftLegPivot.rotation.x += (legTarget - this.leftLegPivot.rotation.x) * relax;
      this.rightLegPivot.rotation.x += (legTarget - this.rightLegPivot.rotation.x) * relax;
      this.leftArmPivot.rotation.x += (armTarget - this.leftArmPivot.rotation.x) * relax;
      this.rightArmPivot.rotation.x += (armTarget - this.rightArmPivot.rotation.x) * relax;
      this.bodyPivot.position.y += (-0.22 - this.bodyPivot.position.y) * relax;
    } else {
      const relax = reducedMotion ? 1 : 1 - Math.exp(-14 * dt);
      this.leftLegPivot.rotation.x *= 1 - relax;
      this.rightLegPivot.rotation.x *= 1 - relax;
      this.leftArmPivot.rotation.x *= 1 - relax;
      this.rightArmPivot.rotation.x *= 1 - relax;
      const idleBob = reducedMotion ? 0 : Math.sin(elapsed * 2.2) * 0.02;
      this.bodyPivot.position.y += (idleBob - this.bodyPivot.position.y) * relax;
    }

    // Squash & stretch spring
    if (this.squashTimer > 0 && !reducedMotion) {
      this.squashTimer = Math.max(0, this.squashTimer - dt);
      const p = this.squashTimer / 0.28;
      const wave = Math.sin(p * Math.PI * 2) * p * this.squashAmp;
      this.bodyPivot.scale.set(1 - wave * 0.55, 1 + wave, 1 - wave * 0.55);
    } else {
      this.bodyPivot.scale.set(1, 1, 1);
    }

    // Mic pulse halo
    if (micOn && !reducedMotion) {
      const pulse = 1 + Math.sin(elapsed * 7.5) * 0.14;
      this.statusRingMesh.scale.set(pulse, pulse, 1);
    } else {
      this.statusRingMesh.scale.set(1, 1, 1);
    }

    // Screen share badge gentle float
    if (this.screenBadgeGroup.visible) {
      this.screenBadgeGroup.position.y = 1.65 + (reducedMotion ? 0 : Math.sin(elapsed * 3.5) * 0.06);
      this.screenBadgeGroup.rotation.y = elapsed * (reducedMotion ? 0 : 1.1);
    }

    if (this.proximityRing) {
      this.proximityRing.rotation.z = reducedMotion ? 0 : elapsed * 0.12;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.accessorySeq++;
    this.nameplateTex?.dispose();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.clearAccessoryGroup();
  }
}
