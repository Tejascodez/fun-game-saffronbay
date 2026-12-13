import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Assets } from '../core/Assets';
import { buildCarModel } from '../vehicles/CarPaint';
import type { VehicleStats } from '../vehicles/VehicleStats';

/** Turntable speed (rad/s) and the resting angle that shows the front three-quarter. */
const SPIN = 0.18;
const START_ANGLE = -0.62;

/** Seeded random so the skyline is the same every visit. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * The garage's 3D backdrop: a night city behind a wet-asphalt plaza with the selected
 * vehicle on a slow turntable. Also renders the white-card thumbnails for the side list.
 */
export class GarageScene {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(44, 1, 0.1, 900);
  private assets = new Assets();
  private turntable = new THREE.Group();
  private hero: THREE.Object3D | null = null;
  private heroToken = 0;
  private dropIn = 1;
  private angle = START_ANGLE;
  private dragging = false;
  private idleTimer = 0;
  private target = new THREE.Vector3(0, 0.6, 0);
  private distance = 7;
  private focus = { left: 0, right: 0 };
  private raf = 0;
  private last = performance.now();
  private disposed = false;
  private mirror!: Reflector;

  // Thumbnail studio
  private thumbRenderer: THREE.WebGLRenderer;
  private thumbScene = new THREE.Scene();
  private thumbCam = new THREE.PerspectiveCamera(26, 16 / 10, 0.1, 100);

  constructor(private canvas: HTMLCanvasElement) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Only lamps and neon (colour > 1) glow; windows stay crisp.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.3, 1.05);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.buildCity();
    this.scene.add(this.turntable);
    // Reflections on the paint come from the city itself (lit windows, lamps, neon).
    const pmrem = new THREE.PMREMGenerator(r);
    this.mirror.visible = false; // the mirror's own render pass must not run inside the cube capture
    this.scene.environment = pmrem.fromScene(this.scene, 0.02).texture;
    this.mirror.visible = true;
    this.scene.environmentIntensity = 1.4;
    pmrem.dispose();

    this.thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.thumbRenderer.setSize(360, 225, false);
    this.thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
    this.thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.thumbRenderer.setClearColor(0x000000, 0);
    const tp = new THREE.PMREMGenerator(this.thumbRenderer);
    this.thumbScene.environment = tp.fromScene(new RoomEnvironment(), 0.04).texture;
    this.thumbScene.environmentIntensity = 0.55;
    tp.dispose();
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(3, 5, 4);
    this.thumbScene.add(sun, new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.8));

    this.enableDrag();
    window.addEventListener('resize', this.onResize);
    this.onResize();
  }

  // ------------------------------------------------------------------ city
  private buildCity(): void {
    const s = this.scene;
    s.background = new THREE.Color(0x070912);
    s.fog = new THREE.FogExp2(0x0d0e1c, 0.0052);
    const rand = rng(7);

    // Sky: dark at the top, a warm city glow on the horizon.
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(600, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: {},
        vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `varying vec3 vP; void main(){
          float h = normalize(vP).y;
          vec3 top = vec3(0.012, 0.016, 0.04);
          vec3 mid = vec3(0.06, 0.045, 0.11);
          vec3 glow = vec3(0.32, 0.17, 0.12);
          vec3 c = mix(mid, top, smoothstep(0.02, 0.45, h));
          c = mix(c, glow, (1.0 - smoothstep(-0.02, 0.12, h)) * 0.65);
          gl_FragColor = vec4(c, 1.0);
        }`,
      }),
    );
    s.add(sky);

    // Window texture: dark facade, a grid of windows, some lit warm, some cool.
    const win = document.createElement('canvas');
    win.width = 256; win.height = 512;
    const g = win.getContext('2d')!;
    g.fillStyle = '#0a0c13';
    g.fillRect(0, 0, 256, 512);
    // Floors of windows; whole floors are sometimes dark, like offices after hours.
    for (let y = 4; y < 512; y += 8) {
      const floorLit = rand() > 0.25;
      for (let x = 3; x < 256; x += 6) {
        const lit = rand();
        g.fillStyle = floorLit && lit > 0.66 ? (rand() > 0.3 ? '#ffd29a' : '#b8dcff') : lit > 0.55 ? '#2a2620' : '#12151d';
        g.fillRect(x, y, 4, 5);
      }
    }
    const winTex = new THREE.CanvasTexture(win);
    winTex.colorSpace = THREE.SRGBColorSpace;
    winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
    winTex.anisotropy = 4;

    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const addTower = (x: number, z: number, w: number, d: number, h: number) => {
      const t = winTex.clone();
      t.needsUpdate = true;
      // One tile ≈ 64 m wide × 160 m tall: windows about 1.5 m apart, floors 2.5 m.
      t.repeat.set(w / 64, h / 160);
      // Colour > 1 so lit windows bloom gently; the dark facade stays dark.
      const mat = new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(0.95, 0.95, 0.95) });
      const m = new THREE.Mesh(box, mat);
      m.scale.set(w, h, d);
      m.position.set(x, 0, z);
      s.add(m);
      if (rand() > 0.55) {
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.3, 0.2) }));
        beacon.position.set(x, h + 0.6, z);
        s.add(beacon);
      }
    };
    // Three bands of towers: near, mid and far.
    for (const [zMin, zMax, hMin, hMax, n] of [[-120, -95, 20, 60, 16], [-200, -160, 50, 130, 20], [-330, -270, 90, 210, 26]] as const) {
      for (let i = 0; i < n; i++) {
        const span = -zMin * 2.2;
        const x = -span / 2 + (span * (i + rand() * 0.6)) / n;
        addTower(x, zMin + (zMax - zMin) * rand(), 14 + rand() * 18, 14 + rand() * 14, hMin + (hMax - hMin) * rand());
      }
    }
    // A few on the sides so turning the camera never shows empty space.
    for (const sd of [-1, 1]) for (let i = 0; i < 4; i++) addTower(sd * (60 + rand() * 30), -70 + i * 24, 16, 16, 30 + rand() * 50);

    // Elevated highway crossing behind the plaza, with a lit underside strip and lamps.
    const concrete = new THREE.MeshStandardMaterial({ color: 0x2a2d35, roughness: 0.85 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(240, 1.4, 9), concrete);
    deck.position.set(0, 9, -48);
    deck.receiveShadow = true;
    s.add(deck);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(240, 0.12, 0.25), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.4, 1.8) }));
    strip.position.set(0, 8.25, -43.4);
    s.add(strip);
    for (let x = -100; x <= 100; x += 25) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(2.2, 9, 2.6), concrete);
      pier.position.set(x + 12, 4.5, -48);
      s.add(pier);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 6, 8), concrete);
      pole.position.set(x, 12.7, -44);
      s.add(pole);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 0.9), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3, 2.6) }));
      lamp.position.set(x + 0.9, 15.6, -43.9);
      lamp.rotation.z = -0.25;
      s.add(lamp);
    }

    // Plaza street lamps either side of the car, angled heads like big floodlights.
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3e48, roughness: 0.5, metalness: 0.7 });
    for (const sd of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 8, 10), steel);
      pole.position.set(sd * 7.5, 4, -6);
      pole.castShadow = true;
      s.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 0.14), steel);
      arm.position.set(sd * 6.6, 8, -6);
      s.add(arm);
      const head = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 0.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 3.3, 3) }));
      head.position.set(sd * 5.7, 7.9, -6);
      head.rotation.z = sd * 0.3;
      s.add(head);
      const spot = new THREE.SpotLight(0xfff0dc, 22, 26, 0.55, 0.8, 1.8);
      spot.position.set(sd * 5.7, 7.8, -6);
      spot.target.position.set(sd * 1.2, 0, -1);
      s.add(spot, spot.target);
    }

    // Low barrier behind the car with glowing cyan chevrons.
    const chev = document.createElement('canvas');
    chev.width = 256; chev.height = 64;
    const c = chev.getContext('2d')!;
    c.fillStyle = '#10131b';
    c.fillRect(0, 0, 256, 64);
    c.strokeStyle = '#38e1ff';
    c.lineWidth = 7;
    for (let x = 10; x < 256; x += 42) {
      c.beginPath();
      c.moveTo(x, 12); c.lineTo(x + 18, 32); c.lineTo(x, 52);
      c.stroke();
    }
    const chevTex = new THREE.CanvasTexture(chev);
    chevTex.colorSpace = THREE.SRGBColorSpace;
    chevTex.wrapS = THREE.RepeatWrapping;
    chevTex.repeat.set(6, 1);
    for (const sd of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(14, 0.9, 0.4), [
        concrete, concrete, concrete, concrete,
        new THREE.MeshBasicMaterial({ map: chevTex, color: new THREE.Color(1.2, 1.2, 1.2) }), concrete,
      ]);
      wall.position.set(sd * 12, 0.45, -9);
      s.add(wall);
    }

    // Wet asphalt: a mirror under a semi-transparent rough surface gives blurry-ish reflections.
    const mirror = (this.mirror = new Reflector(new THREE.PlaneGeometry(400, 400), {
      textureWidth: 1024, textureHeight: 1024, color: 0x40444e,
    }));
    mirror.rotation.x = -Math.PI / 2;
    s.add(mirror);
    const asphalt = new THREE.TextureLoader().load(this.assets.url('assets/textures/asphalt_02/asphalt_02_diff_1k.jpg'));
    asphalt.colorSpace = THREE.SRGBColorSpace;
    asphalt.wrapS = asphalt.wrapT = THREE.RepeatWrapping;
    asphalt.repeat.set(60, 60);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ map: asphalt, color: 0x1c1e24, roughness: 0.6, metalness: 0.1, transparent: true, opacity: 0.72 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0.002;
    ground.receiveShadow = true;
    s.add(ground);

    // Showroom pool of light under the car.
    const pool = document.createElement('canvas');
    pool.width = pool.height = 256;
    const pg = pool.getContext('2d')!;
    const grad = pg.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,236,205,0.22)');
    grad.addColorStop(1, 'rgba(255,236,205,0)');
    pg.fillStyle = grad;
    pg.fillRect(0, 0, 256, 256);
    const poolMesh = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(pool), transparent: true, depthWrite: false }));
    poolMesh.rotation.x = -Math.PI / 2;
    poolMesh.position.y = 0.004;
    s.add(poolMesh);

    // Lights: dim blue ambience, a key light with shadows, coloured rims for that neon night look.
    s.add(new THREE.HemisphereLight(0x5a6a9a, 0x14100c, 0.5));
    const key = new THREE.DirectionalLight(0xfff2e0, 1.25);
    key.position.set(4, 9, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -4;
    key.shadow.camera.right = key.shadow.camera.top = 4;
    key.shadow.bias = -0.0004;
    s.add(key);
    const rimA = new THREE.DirectionalLight(0x38c8ff, 1.4);
    rimA.position.set(-6, 3, -6);
    const rimB = new THREE.DirectionalLight(0xff5aa8, 0.9);
    rimB.position.set(7, 2.5, -4);
    s.add(rimA, rimB);
  }

  // ------------------------------------------------------------------ hero vehicle
  async showVehicle(stats: VehicleStats, paint: string): Promise<void> {
    const token = ++this.heroToken;
    const model = await buildCarModel(stats, this.assets, paint);
    if (token !== this.heroToken || this.disposed) return;
    model.scale.setScalar(stats.model.scale);
    model.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    if (this.hero) this.turntable.remove(this.hero);
    this.hero = model;
    this.turntable.add(model);

    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    model.position.x -= center.x;
    model.position.z -= center.z;
    this.target.set(0, size.y * 0.42, 0);
    // Fit by length, or height for tall vehicles such as bikes with a rider.
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    // Height fills at most ~35 % of the view, and small vehicles keep a showroom distance so a bike looks bike-sized.
    this.distance = Math.max((Math.max(size.x, size.z) * 0.62) / tanHalf, (size.y * 1.43) / tanHalf, 5.6);
    this.dropIn = 0;
  }

  /** Light-card render of a vehicle for the side list, as a data URL. */
  async thumbnail(stats: VehicleStats, paint: string): Promise<string> {
    const model = await buildCarModel(stats, this.assets, paint);
    model.scale.setScalar(stats.model.scale);
    const holder = new THREE.Group();
    holder.add(model);
    holder.rotation.y = -0.75;
    this.thumbScene.add(holder);
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.thumbCam.fov / 2));
    const dist = Math.max((Math.max(size.x, size.z) * 0.5) / (tanHalf * this.thumbCam.aspect) * 1.05, (size.y * 0.62) / tanHalf);
    this.thumbCam.position.set(center.x, center.y + dist * 0.28, center.z + dist);
    this.thumbCam.lookAt(center);
    this.thumbRenderer.render(this.thumbScene, this.thumbCam);
    const url = this.thumbRenderer.domElement.toDataURL('image/png');
    this.thumbScene.remove(holder);
    disposeTree(holder);
    return url;
  }

  // ------------------------------------------------------------------ view
  /** Screen-space strip (px from the left/right edges) covered by UI, so the car centres in the free space. */
  setFocus(leftPx: number, rightPx: number): void {
    this.focus = { left: leftPx, right: rightPx };
    this.onResize();
  }

  private onResize = (): void => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
    this.camera.aspect = w / h;
    // Shift the projection so the screen centre sits in the middle of the free area.
    const shift = (this.focus.left - this.focus.right) / 2;
    this.camera.setViewOffset(w, h, -shift, -h * 0.04, w, h);
    this.camera.updateProjectionMatrix();
  };

  private enableDrag(): void {
    let lastX = 0;
    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      lastX = e.clientX;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.angle += (e.clientX - lastX) * 0.01;
      lastX = e.clientX;
    });
    const end = () => { this.dragging = false; this.idleTimer = 2.5; };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  start(): void {
    const frame = (now: number) => {
      if (this.disposed) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (!this.dragging) {
        if (this.idleTimer > 0) this.idleTimer -= dt;
        else this.angle += SPIN * dt;
      }
      this.turntable.rotation.y = this.angle;
      // New vehicle settles onto the turntable.
      this.dropIn = Math.min(1, this.dropIn + dt * 3);
      const e = 1 - Math.pow(1 - this.dropIn, 3);
      this.turntable.position.y = (1 - e) * 0.35;

      const d = this.distance;
      this.camera.position.set(0, this.target.y + d * 0.24, d);
      this.camera.lookAt(this.target);
      this.composer.render();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    disposeTree(this.scene);
    this.scene.environment?.dispose();
    this.thumbScene.environment?.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.thumbRenderer.dispose();
    this.thumbRenderer.forceContextLoss();
  }
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}
