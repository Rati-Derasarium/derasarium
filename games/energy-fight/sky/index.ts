import { createArena } from './arena'
import { mountField } from './field'
export { loadFighterArt, pilotPortrait } from './field'
import { BLINK_COOLDOWN, createFight, stepFight } from './combat'
import { Controls } from './controls'
import { Sparks } from './effects'
import { View } from './view'
import { ImpactSound } from './sound'
import type { FighterArt } from './hero'
export type { FighterArt } from './hero'
import type { SkyState } from './types'

export type Finish = { result: NonNullable<SkyState['result']>; kills: number; seconds: number; hp: number }
const tick = 1 / 60
export function startSky(
  host: HTMLElement,
  art: FighterArt,
  sound: boolean,
  end: (report: Finish) => void,
  failed: () => void,
) {
  mountField(host)
  const elem = (name: string) => host.querySelector<HTMLElement>('[data-sky="' + name + '"]')!
  const world = elem('world') as HTMLCanvasElement
  const front = elem('front') as HTMLCanvasElement
  const time = elem('time'),
    count = elem('count'),
    combo = elem('combo'),
    health = elem('health'),
    charge = elem('charge')
  const blink = host.querySelector<HTMLElement>('[data-key="blink"]')!
  const beam = host.querySelector<HTMLElement>('[data-key="fire"]')!
  const fireLabel = elem('fire-label')
  const state = createFight()
  const view = new View()
  const arena = createArena(world, elem('sky'), view, art)
  const controls = new Controls(host, front, state, view)
  const sparks = new Sparks(front, view)
  const audio = new ImpactSound()
  audio.active = sound
  const unlock = () => audio.unlock()
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  let paused = false,
    ended = false,
    destroyed = false,
    elapsed = 0,
    impactHold = 0
  let last = 0,
    acc = 0,
    handle = 0,
    closing = 0
  let pixelCap = 1.65
  let waiting = true
  const hint = elem('hint')
  function resize() {
    if (!host.clientWidth || !host.clientHeight) return
    view.w = host.clientWidth
    view.h = host.clientHeight
    const scale = Math.min(devicePixelRatio, Math.sqrt(1900000 / (view.w * view.h)), 1.8)
    arena.size(Math.min(scale, pixelCap))
    front.width = Math.round(view.w * scale)
    front.height = Math.round(view.h * scale)
    front.getContext('2d')!.setTransform(scale, 0, 0, scale, 0, 0)
    view.track(state, 0, elapsed, true)
    draw()
  }
  const label = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text
  }
  function draw() {
    arena.draw(state, elapsed)
    sparks.draw(state, elapsed)
    label(time, String(Math.ceil(state.time)).padStart(2, '0'))
    label(count, state.kills + ' / 3')
    label(combo, state.combo >= 2 ? state.combo + ' HIT' : '')
    const f = state.player
    health.style.transform = 'scaleX(' + f.hp / f.maxHp + ')'
    charge.style.transform = 'scaleX(' + f.charge + ')'
    beam.classList.toggle('is-charged', f.charge >= 1)
    const ray = state.beams.some((b) => b.owner === 0)
    beam.classList.toggle('is-beaming', ray)
    label(fireLabel, ray ? 'Beam' : f.charge >= 1 ? 'Release' : 'Blast')
    blink.classList.toggle('is-linked', Boolean(state.warp || ray) && !state.blinkCooldown)
    blink.style.setProperty('--ready', String(1 - state.blinkCooldown / BLINK_COOLDOWN))
    host.dataset.hp = String(f.hp)
  }
  function run(ms: number) {
    if (paused || destroyed || ended) return
    const dt = last ? Math.min((ms - last) / 1000, 0.15) : 0
    last = ms
    if (dt > 0.038 && elapsed > 0.45 && pixelCap > 0.85) {
      slowFrames++
      if (slowFrames >= 8) {
        pixelCap = Math.max(0.8, Math.min(devicePixelRatio, pixelCap) * 0.78)
        arena.size(Math.min(pixelCap, Math.sqrt(1900000 / (view.w * view.h))))
        slowFrames = 0
      }
    } else slowFrames = Math.max(0, slowFrames - 1)
    const freeze = Math.min(dt, impactHold)
    impactHold -= freeze
    elapsed += dt - freeze
    if (waiting && controls.started) {
      waiting = false
      hint.hidden = true
    }
    if (!waiting) acc += dt - freeze
    while (acc >= tick && !state.result) {
      stepFight(state, controls.sample())
      acc -= tick
      for (const event of state.events) {
        sparks.add(event, elapsed)
        audio.play(event.type, event.owner)
        if (!view.reduced && event.type === 'hit' && !state.beams.length) impactHold = 0.038
        if (!view.reduced && event.type === 'ko') impactHold = 0.092
      }
    }
    view.track(state, dt, elapsed)
    draw()
    if (state.result) {
      controls.enabled = false
      closing += dt
      if (closing > 0.56) {
        ended = true
        end({ result: state.result, kills: state.kills, seconds: Math.ceil(state.time), hp: state.player.hp })
        return
      }
    }
    handle = requestAnimationFrame(run)
  }
  let slowFrames = 0
  const lost = () => {
    if (destroyed) return
    cancelAnimationFrame(handle)
    failed()
  }
  world.addEventListener('webglcontextlost', lost)
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()
  controls.enabled = true
  handle = requestAnimationFrame(run)
  return {
    pause(value: boolean) {
      if (ended || destroyed || value === paused) return
      paused = value
      audio.active = sound && !paused
      controls.enabled = !paused
      controls.clear()
      last = acc = 0
      if (paused) cancelAnimationFrame(handle)
      else handle = requestAnimationFrame(run)
    },
    sound(value: boolean) {
      sound = value
      audio.active = value && !paused
      if (value) audio.unlock()
    },
    destroy() {
      destroyed = true
      cancelAnimationFrame(handle)
      observer.disconnect()
      controls.destroy()
      world.removeEventListener('webglcontextlost', lost)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      arena.dispose()
      audio.destroy()
    },
  }
}
