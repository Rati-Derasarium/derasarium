import { CAMERA_Y, ELEVATION, SLAB, artwork, clamp, project, ready, type View } from "./scene-art";
import type { SceneFrame, Storey } from "./tower-world";

const metal = ["#69432d", "#ffe5a2", "#9e6a3c", "#584333"];

function facade(ctx: CanvasRenderingContext2D, v: View, floor: Storey, front: boolean): void {
  const { block: b, part, y } = floor;
  const length = front ? b.w : b.d;
  const { rooms, sky } = artwork();
  const start = project(v, b.x + ((front ? -1 : 1) * b.w) / 2, y + SLAB / 2, b.z + b.d / 2);
  const skew = front ? v.sin : -v.cos;
  const axis = front ? v.cos : v.sin;
  if (!axis) return;
  ctx.save();
  ctx.translate(...start);
  ctx.scale(v.scale, v.scale);
  ctx.transform(axis, skew * ELEVATION, 0, CAMERA_Y, 0, 0);
  ctx.fillStyle = front ? "#1f353b" : "#122631";
  ctx.fillRect(0, 0, length, SLAB);
  const level = b.level + (front ? 97 : 63);
  if (ready(rooms)) {
    const w = rooms.naturalWidth,
      h = rooms.naturalHeight / 4;
    const offset = (((level * 0.618) % 1) + 1) % 1;
    const span = Math.min(0.98, length / 390);
    ctx.globalAlpha = 0.82;
    ctx.drawImage(
      rooms,
      w * (1 - span) * offset,
      Math.floor(offset * 4) * h + 0.09 * h,
      w * span,
      h * 0.82,
      0,
      11,
      length,
      32,
    );
  }
  if (ready(sky)) {
    ctx.globalAlpha = front ? 0.26 : 0.41;
    ctx.drawImage(
      sky,
      sky.naturalWidth * (front ? 0.08 : 0.58),
      sky.naturalHeight * 0.38,
      (sky.naturalWidth * length) / 1000,
      sky.naturalHeight * 0.32,
      0,
      11,
      length,
      32,
    );
  }
  ctx.globalAlpha = 1;
  const bays = Math.max(1, Math.round(length / 18));
  const dx = length / bays;
  for (let i = 0; i < bays; i++) {
    const light = Math.abs(Math.sin(level * 13.33 + Math.floor(i / 3) * 81.79));
    ctx.fillStyle = `rgba(2,21,32,${0.07 + light * (front ? 0.42 : 0.59)})`;
    ctx.fillRect(i * dx, 11, dx, 32);
    ctx.fillStyle = front ? "#ddab6e" : "#807766";
    ctx.fillRect(i * dx, 11, 0.95, 32);
    ctx.fillStyle = "#0e2128";
    ctx.fillRect(i * dx + 0.95, 11, 0.86, 32);
  }
  const edge = ctx.createLinearGradient(0, 0, 0, 10);
  metal.forEach((color, i) => edge.addColorStop(i / 3, color));
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, length, 9);
  ctx.fillStyle = part === 1 ? "#80ffe1" : "#cf9658";
  ctx.fillRect(0, 9, length, part === 1 ? 2.3 : 1.25);
  ctx.fillStyle = "#ad8451";
  ctx.fillRect(0, SLAB - 2.3, length, 1.5);
  ctx.restore();
}

function roof(ctx: CanvasRenderingContext2D, v: View, floor: Storey, lift?: Storey): void {
  const { block: b, part, y } = floor;
  const { slate } = artwork();
  const x = -b.w / 2,
    z = -b.d / 2;
  ctx.save();
  ctx.translate(...project(v, b.x, y + SLAB / 2, b.z));
  ctx.scale(v.scale, v.scale);
  ctx.transform(v.cos, v.sin * ELEVATION, -v.sin, v.cos * ELEVATION, 0, 0);
  const gradient = ctx.createLinearGradient(x, 0, -x, 0);
  gradient.addColorStop(0, part === 1 ? "#c7c4a0" : "#d89f62");
  gradient.addColorStop(0.46, part === 1 ? "#306960" : "#3e535a");
  gradient.addColorStop(1, "#0a232e");
  ctx.fillStyle = gradient;
  ctx.fillRect(x, z, b.w, b.d);
  ctx.beginPath();
  ctx.rect(x, z, b.w, b.d);
  ctx.clip();
  if (ready(slate)) {
    ctx.globalAlpha = 0.42;
    ctx.drawImage(slate, x, z, b.w, b.d);
    ctx.globalAlpha = 1;
  }
  ctx.beginPath();
  for (let i = x; i < -x; i += 30) {
    ctx.moveTo(i, z);
    ctx.lineTo(i, -z);
  }
  for (let i = z; i < -z; i += 30) {
    ctx.moveTo(x, i);
    ctx.lineTo(-x, i);
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#001d2c66";
  ctx.stroke();
  if (lift) {
    const m = lift.block;
    ctx.fillStyle = "#00172791";
    ctx.fillRect(m.x - b.x - m.w / 2 + 46, m.z - b.z - m.d / 2 - 10, m.w, m.d);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = part === 1 ? "#8efade" : "#ffdd96";
  ctx.strokeRect(x + 2, z + 2, b.w - 4, b.d - 4);
  if (Math.min(b.w, b.d) >= 111 && part < 2) {
    if (v.sin) ctx.rotate(-Math.PI / 4);
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, 2 * Math.PI);
    ctx.moveTo(40, 0);
    ctx.arc(0, 0, 40, 0, 2 * Math.PI);
    ctx.strokeStyle = "#f6ca84";
    ctx.stroke();
    ctx.beginPath();
    for (let i = -20; i <= 0; i += 10) {
      ctx.moveTo(-19, i + 11);
      ctx.lineTo(0, i);
      ctx.lineTo(19, i + 11);
    }
    ctx.moveTo(-19, 10);
    ctx.lineTo(0, 21);
    ctx.lineTo(19, 10);
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.restore();
}

/** CPU path uses the same transformed storeys and authoritative footprint. */
export function drawFallback(ctx: CanvasRenderingContext2D, frame: SceneFrame, dpr: number): void {
  const { view: v, top, lift } = frame;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const [index, floor] of frame.floors.entries()) {
    const { block: b, part } = floor;
    ctx.globalAlpha = part === 2 ? clamp(1 - (top.level * SLAB - floor.y) / 570) : 1;
    facade(ctx, v, floor, true);
    facade(ctx, v, floor, false);
    const above = frame.floors[index + 1]?.block;
    if (part || b.level === top.level || !above || b.w > above.w || b.d > above.d) {
      roof(ctx, v, floor, part === 0 && b.level === top.level ? lift : undefined);
    }
  }
  ctx.restore();
}
