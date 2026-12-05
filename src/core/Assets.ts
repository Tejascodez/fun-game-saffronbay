import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

/** Thin wrapper over three.js loaders with shared progress reporting and caching. */
export class Assets {
  readonly manager = new THREE.LoadingManager();
  private gltf = new GLTFLoader(this.manager);
  private hdr = new HDRLoader(this.manager);
  private tex = new THREE.TextureLoader(this.manager);
  private gltfCache = new Map<string, Promise<THREE.Group>>();
  private base = import.meta.env.BASE_URL;

  constructor(onProgress?: (loaded: number, total: number, url: string) => void) {
    if (onProgress) this.manager.onProgress = (url, loaded, total) => onProgress(loaded, total, url);
  }

  url(path: string): string {
    return this.base + path;
  }

  /** Returns a fresh clone each call; the source file is loaded once. */
  async model(path: string): Promise<THREE.Group> {
    let p = this.gltfCache.get(path);
    if (!p) {
      p = this.gltf.loadAsync(this.url(path)).then((g) => g.scene);
      this.gltfCache.set(path, p);
    }
    return (await p).clone(true);
  }

  async hdri(path: string): Promise<THREE.DataTexture> {
    const t = await this.hdr.loadAsync(this.url(path));
    t.mapping = THREE.EquirectangularReflectionMapping;
    return t;
  }

  /** Loads a PBR texture set from Poly Haven-style file names. */
  async pbr(dir: string, name: string, repeat: number, anisotropy: number): Promise<{ map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }> {
    const load = async (suffix: string, srgb: boolean) => {
      const t = await this.tex.loadAsync(this.url(`${dir}/${name}_${suffix}_1k.jpg`));
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat, repeat);
      t.anisotropy = anisotropy;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return t;
    };
    const [map, normalMap, roughnessMap] = await Promise.all([load('diff', true), load('nor_gl', false), load('rough', false)]);
    return { map, normalMap, roughnessMap };
  }
}
