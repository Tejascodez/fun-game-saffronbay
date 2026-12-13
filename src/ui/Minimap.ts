import { type MapData, northMarker, worldToMap } from '../world/MapData';

const WORLD_PX = 2048;
const COLORS = {
  ground: '#2c3826',
  outside: '#1a2117',
  asphalt: '#5d6168',
  curb: '#c0392b',
  centre: 'rgba(255,255,255,0.35)',
  ramp: '#d9a441',
  stand: '#8f9bb0',
  player: '#ff6a1a',
};

/**
 * Square minimap in the bottom-left corner.
 * Collapsed: heading-up, zooms out with speed.
 * Expanded (M, D-pad ↓ or click): grows in place and shows the whole track north-up.
 */
export class Minimap {
  private world: HTMLCanvasElement;
  private wrap: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private zoom = 0.9; // CSS px per metre when collapsed
  private bounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  open = false;
  /** Other cars to show as dots (race mode). */
  others: { x: number; z: number; color: string; small?: boolean }[] = [];

  constructor(root: HTMLElement, private data: MapData) {
    this.world = this.prerender();
    this.wrap = document.createElement('div');
    this.wrap.className = 'minimap';
    this.wrap.id = 'minimap';
    this.wrap.title = 'Click or press M to expand';
    this.wrap.innerHTML = '<div class="minimap-label">MAP <span>M</span></div>';
    this.canvas = document.createElement('canvas');
    this.wrap.prepend(this.canvas);
    this.wrap.addEventListener('click', () => this.toggle());
    root.appendChild(this.wrap);
    this.ctx = this.canvas.getContext('2d')!;
  }

  toggle(): boolean {
    this.open = !this.open;
    this.wrap.classList.toggle('expanded', this.open);
    return this.open;
  }

  private prerender(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = WORLD_PX;
    const g = c.getContext('2d')!;
    const { halfSize } = this.data;
    const k = WORLD_PX / (2 * halfSize);
    const P = (x: number, z: number) => worldToMap(x, z, halfSize, WORLD_PX);

    g.fillStyle = COLORS.ground;
    g.fillRect(0, 0, WORLD_PX, WORLD_PX);

    for (const a of this.data.areas.filter((a) => a.kind === 'asphalt')) {
      const [x, y] = P(a.x + a.w / 2, a.z + a.h / 2);
      g.fillStyle = COLORS.asphalt;
      g.fillRect(x, y, a.w * k, a.h * k);
    }
    for (const p of this.data.polys) {
      g.beginPath();
      p.points.forEach(([x, z], i) => { const [px, py] = P(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      g.closePath();
      g.fillStyle = COLORS.stand;
      g.fill();
    }

    const path = (pts: [number, number][], closed: boolean) => {
      g.beginPath();
      pts.forEach(([x, z], i) => { const [px, py] = P(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      if (closed) g.closePath();
    };
    g.lineJoin = g.lineCap = 'round';
    for (const r of this.data.roads) {
      if (r.curb) {
        path(r.points, r.closed);
        g.strokeStyle = COLORS.curb;
        g.lineWidth = (r.width + r.curb * 2) * k;
        g.stroke();
      }
      path(r.points, r.closed);
      g.strokeStyle = COLORS.asphalt;
      g.lineWidth = r.width * k;
      g.stroke();
      path(r.points, r.closed);
      g.strokeStyle = COLORS.centre;
      g.lineWidth = Math.max(1, 0.4 * k);
      g.setLineDash([4 * k, 5 * k]);
      g.stroke();
      g.setLineDash([]);
    }
    for (const a of this.data.areas.filter((a) => a.kind === 'ramp')) {
      const [x, y] = P(a.x + a.w / 2, a.z + a.h / 2);
      g.fillStyle = COLORS.ramp;
      g.fillRect(x, y, a.w * k, a.h * k);
    }
    return c;
  }

  update(x: number, z: number, yaw: number, speedKmh: number): void {
    const c = this.canvas, g = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = COLORS.outside;
    g.fillRect(0, 0, w, h);
    if (this.open) this.drawOverview(g, w, h, dpr, x, z, yaw);
    else this.drawLocal(g, w, h, dpr, x, z, yaw, speedKmh);
  }

  /** Heading-up close view; the player sits below centre so more road ahead is visible. */
  private drawLocal(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, x: number, z: number, yaw: number, speedKmh: number): void {
    const target = 1.1 - (Math.min(Math.abs(speedKmh), 220) / 220) * 0.6;
    this.zoom += (target - this.zoom) * 0.05;
    const k = WORLD_PX / (2 * this.data.halfSize);
    const [px, py] = worldToMap(x, z, this.data.halfSize, WORLD_PX);
    const cx = w / 2, cy = h * 0.62;
    const s = (this.zoom * dpr) / k;

    g.save();
    g.translate(cx, cy);
    g.rotate(yaw);
    g.scale(s, s);
    g.drawImage(this.world, -px, -py);
    g.restore();

    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    this.drawMarkers(g, dpr, (mx, mz) => {
      const [wx, wy] = worldToMap(mx, mz, this.data.halfSize, WORLD_PX);
      const dx = ((wx - px) / k) * this.zoom * dpr, dy = ((wy - py) / k) * this.zoom * dpr;
      return [cx + dx * cs - dy * sn, cy + dx * sn + dy * cs];
    }, (sx, sy) => sx > 8 * dpr && sx < w - 8 * dpr && sy > 14 * dpr && sy < h - 4 * dpr);
    this.drawOthers(g, dpr, (mx, mz) => {
      const [wx, wy] = worldToMap(mx, mz, this.data.halfSize, WORLD_PX);
      const dx = ((wx - px) / k) * this.zoom * dpr, dy = ((wy - py) / k) * this.zoom * dpr;
      return [cx + dx * cs - dy * sn, cy + dx * sn + dy * cs];
    });
    this.drawArrow(g, cx, cy, 0, 8 * dpr);

    // North marker pinned to the square's edge.
    const [nx, ny] = northMarker(yaw);
    const m = Math.max(Math.abs(nx) / (w / 2 - 12 * dpr), Math.abs(ny) / (h / 2 - 12 * dpr));
    const mx = w / 2 + nx / m, my = h / 2 + ny / m;
    g.fillStyle = 'rgba(14,16,22,0.85)';
    g.beginPath();
    g.arc(mx, my, 8 * dpr, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = `700 ${10 * dpr}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', mx, my + 0.5 * dpr);
  }

  /** North-up view framing the whole track (and the player, wherever they are). */
  private drawOverview(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, x: number, z: number, yaw: number): void {
    const b = this.contentBounds();
    const pad = 40;
    const minX = Math.min(b.minX, x) - pad, maxX = Math.max(b.maxX, x) + pad;
    const minZ = Math.min(b.minZ, z) - pad, maxZ = Math.max(b.maxZ, z) + pad;
    const span = Math.max(maxX - minX, maxZ - minZ);
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const D = Math.min(w, h);
    const pxPerM = D / span;
    const ox = (w - D) / 2, oy = (h - D) / 2;
    const toScreen = (mx: number, mz: number): [number, number] => [ox + D / 2 - (mx - cx) * pxPerM, oy + D / 2 - (mz - cz) * pxPerM];

    const k = WORLD_PX / (2 * this.data.halfSize);
    const [sx0, sy0] = worldToMap(cx + span / 2, cz + span / 2, this.data.halfSize, WORLD_PX);
    g.drawImage(this.world, sx0, sy0, span * k, span * k, ox, oy, D, D);
    this.drawMarkers(g, dpr, toScreen);
    this.drawOthers(g, dpr, toScreen);
    const [px, py] = toScreen(x, z);
    // North-up: facing +X (yaw +90°) points screen-left because the map is mirrored on X.
    this.drawArrow(g, px, py, -yaw, 10 * dpr);
  }

  private contentBounds(): { minX: number; maxX: number; minZ: number; maxZ: number } {
    if (this.bounds) return this.bounds;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const grow = (x: number, z: number) => {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    };
    for (const r of this.data.roads) for (const [x, z] of r.points) grow(x, z);
    for (const a of this.data.areas) { grow(a.x - a.w / 2, a.z - a.h / 2); grow(a.x + a.w / 2, a.z + a.h / 2); }
    for (const p of this.data.polys) for (const [x, z] of p.points) grow(x, z);
    if (!Number.isFinite(minX)) { minX = minZ = -100; maxX = maxZ = 100; }
    return (this.bounds = { minX, maxX, minZ, maxZ });
  }

  private drawMarkers(
    g: CanvasRenderingContext2D, dpr: number, toScreen: (x: number, z: number) => [number, number],
    visible: (sx: number, sy: number) => boolean = () => true,
  ): void {
    g.font = `700 ${10 * dpr}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    for (const m of this.data.markers) {
      const [sx, sy] = toScreen(m.x, m.z);
      if (!visible(sx, sy)) continue;
      g.fillStyle = m.color;
      g.beginPath();
      g.arc(sx, sy, 3.5 * dpr, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillText(m.label, sx + dpr, sy - 4 * dpr);
      g.fillStyle = m.color;
      g.fillText(m.label, sx, sy - 5 * dpr);
    }
  }

  private drawOthers(g: CanvasRenderingContext2D, dpr: number, toScreen: (x: number, z: number) => [number, number]): void {
    for (const o of this.others) {
      const [sx, sy] = toScreen(o.x, o.z);
      g.beginPath();
      g.arc(sx, sy, (o.small ? 3 : 4.5) * dpr, 0, Math.PI * 2);
      g.fillStyle = o.color;
      g.fill();
      g.lineWidth = 1.5 * dpr;
      g.strokeStyle = o.small ? 'rgba(0,0,0,.6)' : '#fff';
      g.stroke();
    }
  }

  private drawArrow(g: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number): void {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(0, -size * 1.2);
    g.lineTo(size * 0.85, size);
    g.lineTo(0, size * 0.45);
    g.lineTo(-size * 0.85, size);
    g.closePath();
    g.fillStyle = COLORS.player;
    g.strokeStyle = '#fff';
    g.lineWidth = size * 0.22;
    g.fill();
    g.stroke();
    g.restore();
  }
}
