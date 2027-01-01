import * as T from 'three'
import type { Fighter } from './types'

export type FighterArt = readonly [HTMLImageElement, HTMLImageElement, HTMLImageElement]

// Each illustrated cel has its own center of mass. In particular the arms in the
// last two columns must extend from the player, without moving the hitbox.
const pivots = [
  [
    [233, 237],
    [267, 235],
    [285, 218],
    [240, 232],
    [211, 219],
    [229, 222],
  ],
  [
    [273, 225],
    [290, 230],
    [288, 215],
    [268, 233],
    [209, 209],
    [241, 211],
  ],
  [
    [275, 223],
    [304, 235],
    [298, 211],
    [264, 216],
    [218, 211],
    [241, 208],
  ],
] as const

export function createHero(id: number, sheets: T.Texture[], reduced: boolean) {
  const atlas = id === 3 ? 2 : id === 0 ? 0 : 1
  const material = new T.MeshBasicMaterial({
    map: sheets[atlas],
    transparent: true,
    depthWrite: false,
    alphaTest: 0.035,
    fog: false,
    toneMapped: false,
  })
  const root = new T.Group()
  const pivot = new T.Group()
  const panel = new T.PlaneGeometry(1, 1)
  const sprite = new T.Mesh(panel, material)
  sprite.renderOrder = id === 0 ? 3 : 2
  pivot.add(sprite)
  root.add(pivot)
  const size = 2.16
  let last = -1
  let facing = id === 0 ? 1 : -1

  function select(frame: number) {
    if (frame === last) return
    last = frame
    const [x, y] = pivots[atlas][frame]
    const col = frame % 3
    const row = Math.floor(frame / 3)
    const uv = panel.getAttribute('uv')
    for (let i = 0; i < 4; i++) {
      // Inset each cel to avoid seams from neighboring poses on small screens.
      uv.setXY(i, (col + (i % 2 ? 0.994 : 0.006)) / 3, 1 - (row + (i < 2 ? 0.006 : 0.994)) / 2)
    }
    uv.needsUpdate = true
    sprite.position.set((0.5 - x / 512) * size, (y / 512 - 0.5) * size, 0)
    sprite.scale.setScalar(size)
  }

  function pose(f: Fighter, t: number) {
    const { action, progress, aim } = f
    const speed = Math.hypot(f.vx, f.vy)
    if (Math.abs(aim.x) > 0.03) facing = Math.sign(aim.x)
    const angle = Math.atan2(aim.y, Math.abs(aim.x))
    const hovering = reduced ? 0 : Math.sin(t * 3.7 + id * 1.8)
    let frame = 0
    let pitch = hovering * 0.032
    let offset = hovering * 0.052
    let recoil = 0
    if (action === 'hurt' || action === 'ko') {
      frame = 2
      pitch = action === 'ko' ? progress * 1.9 : (1 - progress) * 0.24
    } else if (action === 'beam' || action === 'fire') {
      frame = action === 'beam' ? 5 : 4
      pitch = angle - 0.29
      recoil = reduced ? 0 : 0.105 * Math.sin(progress * Math.PI)
      offset = 0
    } else if (action === 'charge') {
      frame = 3
      pitch = angle * 0.35 + f.charge * 0.11
      offset *= 0.4
    } else if (action === 'blink' || (action === 'fly' && speed > 2.1)) {
      frame = 1
      if (Math.abs(f.vx) > 0.5) facing = Math.sign(f.vx)
      pitch = Math.atan2(f.vy, Math.abs(f.vx)) * 0.86 - 0.54
      offset = 0
    } else {
      pitch += angle * 0.19
    }
    select(frame)
    pivot.scale.x = facing
    pivot.rotation.z = facing * pitch
    pivot.position.set(-recoil * aim.x, offset - recoil * aim.y, 0)
    material.opacity = action === 'ko' ? 1 - progress : action === 'blink' ? 0.56 + progress * 0.44 : 1
  }
  return { root, pose }
}
