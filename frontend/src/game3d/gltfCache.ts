import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const loader = new GLTFLoader();
const templateCache = new Map<string, Promise<THREE.Group | null>>();

function loadTemplate(url: string): Promise<THREE.Group | null> {
  const existing = templateCache.get(url);
  if (existing) return existing;

  const promise = loader
    .loadAsync(url)
    .then((gltf) => {
      const root = gltf.scene;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          obj.userData.isSharedGltf = true;
        }
      });
      return root;
    })
    .catch((err) => {
      console.warn(`[gltfCache] Failed to load ${url}, using fallback:`, err);
      return null;
    });

  templateCache.set(url, promise);
  return promise;
}

/**
 * Loads a `.glb` model from cache and returns an independent scene-graph clone.
 * Shared geometries/materials are marked `userData.isSharedGltf = true` so callers
 * do not dispose cached buffers used by other avatars/props.
 */
export async function loadGltfClone(url: string): Promise<THREE.Group | null> {
  const template = await loadTemplate(url);
  if (!template) return null;

  const clone = template.clone(true);
  clone.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.userData.isSharedGltf = true;
    }
  });
  return clone;
}
