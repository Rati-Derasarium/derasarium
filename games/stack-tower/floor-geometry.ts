import * as T from "three";
import { SLAB } from "./scene-art";

// Each row is a turn of the section through the edge of the building.
// Heights are measured above the bottom of a storey. The GPU extrudes it
// to the accepted footprint, so trimming a floor never scales its bevels.
const bronze = 1,
  glass = 2,
  soffit = 3,
  strip = 4,
  gasket = 5;
const section = [
  // height, setback, finish on the face *above* this point
  [0, 1.6, bronze],
  [0.6, 0.7, bronze],
  [2.3, 0.7, bronze],
  [2.75, 1.1, gasket],
  [3.1, 3.1, glass],
  [35.3, 3.1, soffit],
  [35.3, 1.05, strip],
  [36.3, 1.05, gasket],
  [36.8, 0, bronze],
  [41.85, 0, bronze],
  [42.55, 0.72, gasket],
  [43.45, 0.72, bronze],
  [43.8, 0, bronze],
  [SLAB - 0.6, 0, bronze],
  [SLAB, 0.75, 0],
];

export function floorGeometry(): T.BufferGeometry {
  const vertices: number[] = [],
    normals: number[] = [],
    layers: number[] = [],
    indices: number[] = [];
  const hw = SLAB / 2;
  const corners = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ];
  function vertex(i: number, y: number, inset: number, material: number, x: number, up: number, z: number) {
    const [a, b] = corners[i % 4];
    vertices.push(a, y - hw, b);
    normals.push(x, up, z);
    layers.push(inset, material);
  }
  for (let p = 0; p < section.length - 1; p++) {
    const [lo, inner, finish] = section[p];
    const [hi, outer] = section[p + 1];
    const length = Math.hypot(hi - lo, outer - inner);
    const w = (hi - lo) / length;
    const up = (outer - inner) / length;
    for (let i = 0; i < 4; i++) {
      const n = vertices.length / 3;
      const x = ((corners[i][0] + corners[(i + 1) % 4][0]) * w) / 2;
      const z = ((corners[i][1] + corners[(i + 1) % 4][1]) * w) / 2;
      vertex(i, lo, inner, finish, x, up, z);
      vertex(i + 1, lo, inner, finish, x, up, z);
      vertex(i + 1, hi, outer, finish, x, up, z);
      vertex(i, hi, outer, finish, x, up, z);
      indices.push(n, n + 1, n + 2, n + 2, n + 3, n);
    }
  }
  const n = vertices.length / 3;
  for (let i = 0; i < 4; i++) vertex(i, SLAB, 0.75, 0, 0, 1, 0);
  for (let i = 0; i < 4; i++) vertex(i, 0, 1.6, soffit, 0, -1, 0);
  indices.push(n, n + 1, n + 2, n, n + 2, n + 3, n + 4, n + 6, n + 5, n + 4, n + 7, n + 6);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("section", new T.Float32BufferAttribute(layers, 2));
  geometry.setIndex(indices);
  return geometry;
}
