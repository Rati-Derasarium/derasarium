import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createHero, type FighterArt } from './hero'
import type { SkyState } from './types'
import type { View } from './view'

// Distant crags and gates are a single draw. Hard edges and flat facets pick
// up directional light while the fighters keep their painted rim lighting.
function islands() {
  const pieces: T.BufferGeometry[] = []
  function put(
    g: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    angle = 0,
  ) {
    const shape = g.index ? g.toNonIndexed() : g
    shape.deleteAttribute('uv')
    shape.scale(sx, sy, sz).rotateZ(angle).translate(x, y, z)
    shape.computeVertexNormals()
    const c = new T.Color(color)
    const values = new Float32Array(shape.getAttribute('position').count * 3)
    for (let i = 0; i < values.length; i += 3) {
      values[i] = c.r
      values[i + 1] = c.g
      values[i + 2] = c.b
    }
    shape.setAttribute('color', new T.BufferAttribute(values, 3))
    pieces.push(shape)
  }
  function cliff(x: number, y: number, z: number, r: number, gate: boolean) {
    put(new T.CylinderGeometry(0.99, 0.41, 1, 9), 0x795f55, x, y - 0.68 * r, z, r, 1.36 * r, r)
    put(new T.CylinderGeometry(0.98, 1, 1, 9), 0x78a94a, x, y, z, r, 0.13 * r, r)
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4,
        s = 0.31 + 0.16 * Math.sin(i * 5 + x)
      put(
        new T.DodecahedronGeometry(1, 0),
        i % 2 ? 0x536265 : 0xb68b63,
        x + 0.61 * r * Math.cos(a),
        y - r * 0.58,
        z + r * 0.68 * Math.sin(a),
        r * s,
        r * s * 1.69,
        r * s,
        a * 0.023,
      )
      put(
        new T.DodecahedronGeometry(1, 0),
        i % 2 ? 0x649c2d : 0xb7d84e,
        x + 0.79 * r * Math.cos(a),
        y + r * 0.015,
        z + r * 0.77 * Math.sin(a),
        r * 0.23,
        r * 0.09,
        r * 0.23,
      )
    }
    if (!gate) return
    const beam = (offset: number, h: number, width: number, height: number, color: number, angle = 0) =>
      put(
        new T.BoxGeometry(1, 1, 1),
        color,
        x + offset * r,
        y + h * r,
        z,
        width * r,
        height * r,
        0.14 * r,
        angle,
      )
    for (const sign of [-1, 1]) {
      beam(sign * 0.36, 0.44, 0.082, 0.9, 0xc74124, sign * 0.06)
      beam(sign * 0.376, 0.16, 0.12, 0.24, 0x173447)
      for (let j = 0; j < 3; j++) {
        const tx = x + sign * (0.72 + j * 0.1) * r
        put(
          new T.DodecahedronGeometry(1, 0),
          j % 2 ? 0x298263 : 0x187467,
          tx,
          y + 0.16 * r,
          z + 0.24 * r,
          0.2 * r,
          0.14 * r,
          0.15 * r,
        )
      }
    }
    beam(0, 0.72, 1.1, 0.062, 0xda4e24)
    beam(0, 0.91, 1.22, 0.08, 0xdf5727)
    beam(0, 0.97, 1.32, 0.07, 0x143751)
    beam(0, 0.82, 0.1, 0.14, 0xf5b73c)
    for (const k of [-1, 1]) {
      beam(k * 0.73, 1.005, 0.22, 0.067, 0x143751, k * 0.32)
      beam(k * 0.37, 0.58, 0.095, 0.035, 0xffb440)
      beam(k * 0.55, 0.73, 0.08, 0.042, 0xffb440)
      beam(k * 0.17, 0.78, 0.012, 0.14, 0xffba39)
      beam(k * 0.77, 0.24, 0.052, 0.35, 0x544239, k * 0.15)
      for (let i = 0; i < 3; i++) {
        put(
          new T.DodecahedronGeometry(1),
          [0x116456, 0x2b8556, 0x57ad58][i],
          x + (k * 0.74 + Math.sin(i * 3.8) * 0.14) * r,
          y + (0.37 + 0.085 * i) * r,
          z - 0.16 * r,
          0.26 * r,
          0.095 * r,
          0.18 * r,
        )
      }
    }
  }
  cliff(-13, -4.2, -7, 2.1, true)
  cliff(14, -3.8, -8, 2.4, true)
  cliff(4, -10, -9, 1.65, false)
  cliff(-6, 12, -8, 1.5, false)
  cliff(-19, 4, -9, 1.45, false)
  cliff(21, 4, -9, 2.5, false)
  for (let i = 0; i < 44; i++) {
    const r = 0.04 + ((i * 19) % 13) * 0.012
    const x = Math.sin(i * 2.37) * 19,
      y = Math.sin(i * 6.98) * 11
    if (Math.abs(y) > 4 || Math.abs(x) > 7)
      put(new T.DodecahedronGeometry(1), 0x678891, x, y, -4 - (i % 6), r, r * 1.3, r, i)
  }
  const result = new T.Mesh(
    mergeGeometries(pieces),
    new T.MeshStandardMaterial({ vertexColors: true, flatShading: true }),
  )
  pieces.forEach((g) => g.dispose())
  return result
}

export function createArena(canvas: HTMLCanvasElement, sky: HTMLElement, view: View, art: FighterArt) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  })
  const scene = new T.Scene()
  scene.fog = new T.Fog(0xa9e6fb, 13, 41)
  const camera = new T.PerspectiveCamera(31, 1, 0.2, 100)
  const key = new T.DirectionalLight(0xfff1cd, 2.15)
  key.position.set(-4, 7, 5)
  const rim = new T.DirectionalLight(0x9cfcff, 2.6)
  rim.position.set(2, 3, -4)
  const land = islands()
  scene.add(key, rim, new T.HemisphereLight(0xfff8ed, 0xc4e5ff, 1.85), land)
  const sheets = art.map((image) => {
    const atlas = new T.Texture(image)
    atlas.colorSpace = T.SRGBColorSpace
    atlas.needsUpdate = true
    return atlas
  })
  const heroes = [0, 1, 2, 3].map((id) => createHero(id, sheets, view.reduced))
  heroes.forEach((hero) => scene.add(hero.root))
  const distanceFactor = 0.5 / Math.tan(T.MathUtils.degToRad(camera.fov * 0.5))
  function size(dpr: number) {
    renderer.setPixelRatio(dpr)
    renderer.setSize(view.w, view.h, false)
    camera.aspect = view.w / view.h
    camera.updateProjectionMatrix()
  }
  function draw(state: SkyState, t: number) {
    const distance = (view.h / view.scale) * distanceFactor
    camera.position.set(view.x, view.y, distance)
    const fog = scene.fog as T.Fog
    fog.near = distance + 1.3
    fog.far = distance + 14
    const offX = -view.x * view.w * 0.008
    const offY = view.y * view.h * 0.014
    sky.style.transform =
      'translate3d(' +
      offX +
      'px,' +
      offY +
      'px,0) scale(' +
      (1.38 + Math.max(0, 24 - distance) * 0.003) +
      ')'
    heroes.forEach(({ root }) => (root.visible = false))
    for (const f of [state.player, ...state.enemies]) {
      const hero = heroes[f.id]
      const root = hero.root
      root.visible = true
      root.position.set(f.x, f.y, 0)
      hero.pose(f, t)
      root.scale.setScalar(f.action === 'ko' ? 1 - Math.pow(f.progress, 2) : 1)
    }
    renderer.render(scene, camera)
  }
  function dispose() {
    const materials = new Set<T.Material>()
    const meshes = new Set<T.BufferGeometry>()
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh) {
        meshes.add(obj.geometry)
        for (const mat of [obj.material].flat()) materials.add(mat)
      }
    })
    meshes.forEach((g) => g.dispose())
    materials.forEach((m) => m.dispose())
    sheets.forEach((map) => map.dispose())
    renderer.dispose()
    // Wait for React to detach the canvas. A Strict Mode remount can reuse it.
    queueMicrotask(() => {
      if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss()
    })
  }
  return { draw, size, dispose }
}
