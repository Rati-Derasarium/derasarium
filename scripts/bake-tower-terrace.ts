// Rebuild after changing the roof garden: node --import tsx scripts/bake-tower-terrace.ts
// No game or browser runs this. Each direction projects the actual triangles
// onto the deck. Keeping the nearest surface along each ray gives the sky
// visibility and one diffuse bounce at every texel in parallel.
import { createCanvas } from "@napi-rs/canvas";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { SLAB, SUN, TERRACE_WIDTH } from "../games/stack-tower/scene-art";
import { terraceGeometry } from "../games/stack-tower/terrace";

const side = 640;
const size = side * side;
const samples = 256;
const sunSamples = 32;
const scene = terraceGeometry();
const position = Array.from(scene.getAttribute("position").array);
const colors = scene.getAttribute("baked");
const indices = Array.from(scene.index!.array);
const vertices = position.length / 3;
const warmth = new Float32Array(vertices + 8);
for (let i = 0; i < vertices; ++i) {
  // Area emitters, timber, leaves and railings as seen from the wet paving.
  const red = colors.getX(i);
  warmth[i] = red > 1.1 && colors.getY(i) > 0.8 ? 2.2 : red * red * 0.48;
}
// Permanent hotel lobby. Movable floors are lit analytically in the shader.
for (let i = 0; i < 4; i++) {
  const x = i === 0 || i === 3 ? -150 : 150;
  const z = i < 2 ? -150 : 150;
  const a = vertices + 2 * i,
    b = vertices + ((2 * i + 2) % 8);
  position.push(x, -SLAB / 2, z, x, SLAB / 2, z);
  warmth[a] = 0.54;
  warmth[a + 1] = 0.31;
  indices.push(a, a + 1, b, b, b + 1, a + 1);
}
const x = new Float32Array(warmth.length);
const y = new Float32Array(warmth.length);
const z = new Float32Array(warmth.length);
const depth = new Float32Array(size);
const flux = new Float32Array(size);
const sky = new Uint16Array(size);
const sun = new Uint16Array(size);
const bounced = new Float32Array(size);

function project(rx: number, rz: number) {
  depth.fill(Infinity);
  for (let i = 0; i < x.length; i++) {
    const h = position[3 * i + 1] + SLAB / 2;
    x[i] = ((position[3 * i] - rx * h) * side) / TERRACE_WIDTH + (side - 1) / 2;
    y[i] = ((position[3 * i + 2] - rz * h) * side) / TERRACE_WIDTH + (side - 1) / 2;
    z[i] = h;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2];
    const x0 = Math.max(0, Math.ceil(Math.min(x[a], x[b], x[c])));
    const x1 = Math.min(side - 1, Math.floor(Math.max(x[a], x[b], x[c])));
    const y0 = Math.max(0, Math.ceil(Math.min(y[a], y[b], y[c])));
    const y1 = Math.min(side - 1, Math.floor(Math.max(y[a], y[b], y[c])));
    const bx = x[b] - x[a],
      by = y[b] - y[a],
      cx = x[c] - x[a],
      cy = y[c] - y[a];
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-6) continue;
    for (let v = y0; v <= y1; v++) {
      const dy = v - y[a];
      for (let u = x0; u <= x1; u++) {
        const du = u - x[a];
        const s = (du * cy - dy * cx) / det,
          t = (dy * bx - du * by) / det;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const k = v * side + u;
        const d = (1 - s - t) * z[a] + s * z[b] + t * z[c];
        if (d >= depth[k]) continue;
        depth[k] = d;
        flux[k] = (1 - s - t) * warmth[a] + s * warmth[b] + t * warmth[c];
      }
    }
  }
}

for (let i = 0; i < samples + sunSamples; i++) {
  const angle = i * 2.3999632297;
  if (i < samples) {
    // Cosine-weighted Fibonacci hemisphere, projected onto the ground plane.
    const r = Math.sqrt((i + 0.5) / (samples - i - 0.5));
    project(r * Math.cos(angle), r * Math.sin(angle));
    for (let j = 0; j < size; j++) {
      if (depth[j] === Infinity) sky[j]++;
      else bounced[j] += flux[j];
    }
  } else {
    const r = Math.sqrt((i - samples + 0.5) / sunSamples) * 0.065;
    project(SUN[0] / SUN[1] + r * Math.cos(angle), SUN[2] / SUN[1] + r * Math.sin(angle));
    for (let j = 0; j < size; j++) if (depth[j] === Infinity) sun[j]++;
  }
}
const bitmap = createCanvas(side, side);
const ctx = bitmap.getContext("2d");
const frame = ctx.createImageData(side, side);
for (let i = 0; i < size; i++) {
  const hidden =
    Math.max(Math.abs((i % side) - side / 2), Math.abs(Math.floor(i / side) - side / 2)) <
    (side * 147) / TERRACE_WIDTH;
  if (!hidden) {
    frame.data[i * 4] = (255 * sky[i]) / samples;
    frame.data[i * 4 + 1] = (255 * sun[i]) / sunSamples;
    frame.data[i * 4 + 2] = (255 * bounced[i]) / samples;
  }
  frame.data[i * 4 + 3] = 255;
}
ctx.putImageData(frame, 0, 0);
const file = resolve("games/stack-tower/art/terrace.png");
writeFileSync(file, bitmap.toBuffer("image/png"));
console.log(
  `Baked ${side}×${side} terrace, ${samples} diffuse and ${sunSamples} sun directions from ${indices.length / 3} triangles.`,
);
scene.dispose();
