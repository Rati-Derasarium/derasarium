import * as T from "three";
import { SLAB } from "./scene-art";
import type { FloorMaterial } from "./floor-material";

type Point = [number, number, number];

// The garden is a single static batch below the first playable surface. Bake
// diffuse light into individual leaves, rails and lamps once at construction.
export function terraceGeometry() {
  const xyz: number[] = [],
    rgb: number[] = [],
    indices: number[] = [];
  let seed = 407;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  let wall = 0;
  function point([x, y, z]: Point, color: number, gain: number) {
    if (wall % 2) [x, z] = [z, -x];
    if (wall > 1) {
      x = -x;
      z = -z;
    }
    xyz.push(x, y - SLAB / 2, z);
    rgb.push(((color >> 16) * gain) / 255, (((color >> 8) & 255) * gain) / 255, ((color & 255) * gain) / 255);
  }
  function quad(a: Point, b: Point, c: Point, d: Point, color: number, light: number, bottom = light) {
    const i = xyz.length / 3;
    point(a, color, bottom);
    point(b, color, bottom);
    point(c, color, light);
    point(d, color, light);
    indices.push(i, i + 1, i + 2, i + 2, i + 3, i);
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, lamp = false) {
    const a = x - w / 2,
      b = x + w / 2,
      l = z - d / 2,
      r = z + d / 2,
      t = y + h;
    const k = lamp ? 1.38 : wall % 2 === 0 ? 1 : 0.71;
    quad([a, y, r], [b, y, r], [b, t, r], [a, t, r], color, 0.86 * k, 0.64 * k);
    quad([b, y, l], [a, y, l], [a, t, l], [b, t, l], color, 0.71 * k);
    quad([a, y, l], [a, y, r], [a, t, r], [a, t, l], color, 0.96 * k);
    quad([b, y, r], [b, y, l], [b, t, l], [b, t, r], color, 0.6 * k, 0.53 * k);
    quad([a, t, r], [b, t, r], [b, t, l], [a, t, l], color, 1.29 * k);
  }
  function leaves(x: number, y: number, z: number, r: number, count: number, green: number) {
    for (let j = 0; j < count; j++) {
      const theta = random() * 6.2832,
        rad = Math.sqrt(random());
      const dx = Math.cos(theta) * rad,
        dz = Math.sin(theta) * rad;
      const dy = Math.sqrt(1 - rad * rad) * (random() * 1.56 - 0.44);
      const a = x + dx * r,
        b = y + dy * r * 0.79,
        c = z + dz * r;
      const size = 0.85 + random() * 1.42;
      const k = (wall % 2 === 0 ? 0.99 : 0.72) * (0.59 + random() * 0.51 + dy * 0.47 + 0.23 * Math.max(0, -dx));
      const leaf = random() > 0.86 ? 0xabb151 : green;
      const i = xyz.length / 3;
      point([a - size, b, c + dz], leaf, k * 0.52);
      point([a + size, b, c - dz], leaf, k * 0.66);
      point([a + dx * size, b + size * 1.46, c + size * dz], leaf, k * 1.2);
      indices.push(i, i + 1, i + 2);
    }
  }
  function tree(x: number, z: number) {
    const h = 18 + random() * 7;
    const green = random() < 0.5 ? 0x598044 : 0x738740;
    box(x, 5, z, 1.6, h - 4, 1.65, 0x65452b);
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4;
      const dx = 7 * Math.cos(a),
        dz = 7 * Math.sin(a);
      const height = h + random() * 7;
      quad(
        [x - 0.73, h * 0.66, z],
        [x + 0.73, h * 0.66, z],
        [x + dx + 0.32, height, z + dz],
        [x + dx - 0.32, height, z + dz],
        0x624027,
        0.81,
      );
      leaves(x + dx, height, z + dz, 6 + random() * 3, 94, green);
    }
    leaves(x, h + 8, z, 7.5, 98, green);
  }
  const basalt = 0x394043,
    copper = 0xcf9658,
    warm = 0xffcf81;
  for (wall = 0; wall < 4; ++wall) {
    // Bronze safety rail and stone edge over the lobby glazing.
    box(0, 0.15, 192, 385, 3.1, 5.4, basalt);
    box(0, 3.35, 192, 385, 0.75, 5.3, copper);
    box(0, 10.9, 192, 385, 0.95, 1.35, copper);
    for (let i = -192; i < 192; i += 24) box(i, 3.6, 192, 0.83, 7.4, 1.2, 0x978064);
    for (let bay = -2; bay <= 2; ++bay) {
      const x = bay * 70;
      box(x, 0, 178, 49, 6.5, 15, basalt);
      box(x, 1.05, 185.6, 45, 0.76, 0.6, warm, true);
      box(x, 6.3, 178, 49, 0.8, 15, copper);
      box(x, 7, 178, 47, 0.2, 13, 0x172219);
      for (let j = -3; j < 4; ++j) leaves(x + j * 6.1, 7.2, 178, 6.2, 45, 0x376135);
      if (bay !== 0) tree(x + random() * 15 - 7, 178);
      // Timber benches and small path lights.
      const mid = x + 35;
      for (const leg of [-5, 5]) box(mid + leg, 0, 165, 1.5, 3.8, 5, basalt);
      for (let i = 0; i < 3; ++i) box(mid, 3.7, 163 + i * 2, 15, 0.7, 1.6, 0xc68a56);
      box(mid, 0, 186, 3.6, 8, 3.6, basalt);
      box(mid, 8, 186, 3.2, 4, 3.2, warm, true);
      box(mid, 12, 186, 3.9, 0.82, 3.9, basalt);
    }
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  geometry.setAttribute("baked", new T.Float32BufferAttribute(rgb, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function terrace(finish: FloorMaterial) {
  const geometry = terraceGeometry();
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { uMoving: finish.uniforms.uMoving, uBottom: finish.uniforms.uBottom },
    vertexShader: `
      attribute vec3 baked;
      uniform vec4 uMoving;
      uniform float uBottom;
      varying vec3 vColor;
      void main() {
        vec2 d = abs(position.xz - uMoving.xy) - uMoving.zw;
        float shadow = 1.-smoothstep(-33.,32.,max(d.x,d.y));
        shadow *= 1.-smoothstep(47.,220.,abs(uBottom - position.y));
        vColor = baked * (1.-.48*shadow) + vec3(.016,.026,.039);
        gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      void main(){ gl_FragColor = vec4(vColor, 1.); }
    `,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
