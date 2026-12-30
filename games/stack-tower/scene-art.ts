/** World distances are in tenths of a metre. One view is shared by WebGL and Canvas. */
export const SLAB = 46;
export const HOVER = 23;
export const ELEVATION = 0.42;
export const SUN = [-0.879, 0.295, -0.375] as const;
export const TERRACE_WIDTH = 394;
export const CAMERA_Y = Math.sqrt(1 - ELEVATION ** 2);
export const ATMOSPHERE_LEVELS = [0, 10, 25, 50, 75, 100, 150, 200] as const;

export function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

export function smooth(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

export function slabY(level: number): number {
  return level * SLAB;
}

export type View = {
  x: number;
  y: number;
  z: number;
  scale: number;
  width: number;
  height: number;
  sin: number;
  cos: number;
  perspective: number;
};

export function project(v: View, x: number, y: number, z: number): [number, number] {
  const depth = (x - v.x) * v.sin + (z - v.z) * v.cos;
  const scale = v.scale / (1 - depth * v.perspective);
  return [
    v.width / 2 + ((x - v.x) * v.cos - (z - v.z) * v.sin) * scale,
    v.height / 2 - ((y - v.y) * CAMERA_Y - depth * ELEVATION) * scale,
  ];
}

// Vite fingerprints these for the web and includes them in the offline build.
// There is no remote loader, and none of this work runs in the rules or server.
function image(url: URL): HTMLImageElement {
  const resource = new Image();
  resource.decoding = "async";
  resource.src = url.href;
  return resource;
}

const load = () => ({
  sky: image(new URL("./art/sky.webp", import.meta.url)),
  rooms: image(new URL("./art/rooms.webp", import.meta.url)),
  slate: image(new URL("./art/slate.webp", import.meta.url)),
  cloud: image(new URL("./art/cloud.webp", import.meta.url)),
  night: image(new URL("./art/night.webp", import.meta.url)),
  light: image(new URL("./art/terrace.png", import.meta.url)),
});

export type Artwork = ReturnType<typeof load>;
let library: Artwork | undefined;

export function artwork(): Artwork {
  return (library ??= load());
}

export function ready(asset: HTMLImageElement): boolean {
  return asset.complete && asset.naturalWidth > 0;
}

// Keep the river and the sun in portrait crops. Allow the distant skyline to
// drift down slowly while the roof immediately below the player moves 1:1.
function drawHorizon(
  ctx: CanvasRenderingContext2D,
  v: View,
  plate: HTMLImageElement,
  focalX: number,
  focalY: number,
  rise: number,
): void {
  const over = 0.077 * v.height;
  const scale = Math.max(v.width / plate.naturalWidth, (v.height + over) / plate.naturalHeight);
  const w = Math.ceil(plate.naturalWidth * scale);
  const h = Math.ceil(plate.naturalHeight * scale);
  const x = -clamp(w * focalX - v.width * 0.22, 0, w - v.width);
  const y = -clamp(h * focalY - v.height * 0.29, over, h - v.height);
  const dy = Math.round(y + rise * v.height);
  ctx.drawImage(plate, x, dy, w, h);
}

export class TowerBackdrop {
  private readonly art = artwork();
  private rendered = "";
  private cache?: HTMLCanvasElement;

  draw(ctx: CanvasRenderingContext2D, v: View, altitude: number, dpr: number, fallback: boolean): void {
    const { width: w, height: h } = v;
    const { sky, cloud, night: stars } = this.art;
    const level = Math.round(altitude * 8) / 8;
    const key = [w, h, dpr, level, ready(sky), ready(cloud), ready(stars), fallback].join(":");
    // In CPU mode the building shares this canvas. Restore the cached sky
    // without re-filtering the panorama on each tick of the block.
    if (key === this.rendered && (!fallback || this.cache)) {
      if (fallback && this.cache) ctx.drawImage(this.cache, 0, 0);
      return;
    }
    this.rendered = key;
    const high = smooth(38, 44, level);
    const night = smooth(67, 159, level);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, "#42769c");
    gradient.addColorStop(0.36, "#ffc58b");
    gradient.addColorStop(1, "#18364c");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);

    ctx.filter = `blur(${Math.min(2.6, 1.05 * dpr)}px)`;
    if (ready(sky) && (high < 1 || !ready(cloud)))
      drawHorizon(ctx, v, sky, 0.217, 0.29, 0.0013 * Math.min(56, level));
    const rise = 0.0008 * clamp(level - 50, 0, 84);
    if (ready(cloud) && high > 0) {
      ctx.globalAlpha = high;
      drawHorizon(ctx, v, cloud, 0.15, 0.41, rise);
      ctx.globalAlpha = 1;
      if (night && ready(stars)) {
        ctx.filter = "none";
        ctx.globalAlpha = night;
        drawHorizon(ctx, v, stars, 0.15, 0.41, rise);
        ctx.globalAlpha = 1;
      }
    }
    ctx.filter = "none";
    // Pass through the bank before revealing the second horizon. Both the
    // city and the sun behind the clouds are completely occluded mid-ascent.
    const fog = smooth(26, 38, level) * (1 - smooth(44, 57, level));
    if (fog && ready(cloud)) {
      ctx.globalAlpha = fog;
      const cw = cloud.naturalWidth,
        ch = cloud.naturalHeight;
      const sw = Math.min(cw, (ch * 0.36 * w) / h),
        sh = (sw * h) / w;
      ctx.drawImage(cloud, 0, ch * 0.54 + ch * 0.08 * (1 - (level - 26) / 31), sw, sh, 0, 0, w, h);
      ctx.globalAlpha = fog * 0.62;
      ctx.fillStyle = "#c1d3de";
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    const haze = ctx.createLinearGradient(0, 0, 0, h);
    haze.addColorStop(0, "#0821363d");
    haze.addColorStop(0.27, "#ffd69a05");
    haze.addColorStop(0.58, "#31608019");
    haze.addColorStop(1, "#06141f98");
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, w, h);
    const rim = ctx.createRadialGradient(w * 0.5, h * 0.39, w * 0.16, w * 0.5, h * 0.39, Math.hypot(w, h) * 0.62);
    rim.addColorStop(0, "transparent");
    rim.addColorStop(1, "#03152475");
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    if (!fallback) {
      this.cache = undefined;
    } else {
      const copy = (this.cache ??= document.createElement("canvas"));
      if (copy.width !== ctx.canvas.width) copy.width = ctx.canvas.width;
      if (copy.height !== ctx.canvas.height) copy.height = ctx.canvas.height;
      copy.getContext("2d", { alpha: false })?.drawImage(ctx.canvas, 0, 0);
    }
  }
}
