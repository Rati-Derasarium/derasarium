import {
  resetDuskControls,
  createDusk,
  neutralDusk,
  stepDusk,
  DUSK_HZ,
  DUSK_DODGE,
  DUSK_DURATION_MS,
  type DuskInput,
  type DuskState,
  type GameMode,
  type GameModule,
  type GameOverPayload,
} from '@derasarium/shared'
import { Effects } from '../energy-fight/sound'
import { Controls, actions } from './controls'
import { rival } from './rival'
import { painter } from './paint'
import { arenas, rivals } from './landscape'

function bar(n: number) {
  return `<div class="ef-vitals ef-p${n}"><div><b></b><strong></strong></div><i><em></em></i><i><em></em></i><small></small></div>`
}
const labels = ['Left', 'Right', 'Jump', 'Guard', 'Dodge', 'Punch', 'Kick', 'Rush']
const glyphs = ['◀', '▶', '▲', 'S', 'Shift', 'J', 'K', 'L']
const buttons = actions.map(
  (action, i) =>
    `<button type="button" aria-label="${labels[i]}" data-dusk="${action}"><b aria-hidden="true">${glyphs[i]}</b><span>${labels[i]}</span></button>`,
)
export class DuskArena {
  readonly root = document.createElement('section')
  readonly panel = document.createElement('div')
  readonly sound = new Effects()
  private controls: Controls
  private draw?: ReturnType<typeof painter>
  private arena = -1
  private last?: number[][]
  private canvas: HTMLCanvasElement
  private actions: HTMLElement
  private hud: HTMLElement
  private timer: HTMLElement
  private bars: HTMLElement[]
  private dodge: HTMLElement
  private special: HTMLElement
  constructor(host: HTMLElement, onChange: (input: DuskInput) => void) {
    const root = this.root
    root.className = 'ef dusk'
    root.innerHTML = `<div class="ef-view"><canvas role="img" aria-label="Martial arts duel"></canvas>
   <div class="ef-hud">${bar(0)}<div class="ef-time"></div>${bar(1)}</div></div>
   <div class="dc-actions"><div>${buttons.slice(0, 3).join('')}</div><div>${buttons.slice(3).join('')}</div></div>`
    this.panel.className = 'ef-panel'
    root.append(this.panel)
    this.canvas = root.querySelector('canvas')!
    this.hud = root.querySelector('.ef-hud')!
    this.timer = root.querySelector('.ef-time')!
    this.bars = Array.from(root.querySelectorAll('.ef-vitals'))
    this.actions = root.querySelector('.dc-actions')!
    this.dodge = root.querySelector('[data-dusk=dodge]')!
    this.special = root.querySelector('[data-dusk=special]')!
    for (const event of ['pointerdown', 'keydown']) root.addEventListener(event, () => this.sound.unlock(), true)
    this.controls = new Controls(this.actions, onChange)
    host.replaceChildren(root)
  }
  show(s: DuskState, seat: number, name: string, poster = false, t = s.tick) {
    if (s.arena !== this.arena) {
      this.arena = s.arena
      this.draw = painter(this.canvas, s.arena)
    }
    this.draw!(s, t, poster)
    if (poster) {
      this.last = undefined
      return
    }
    this.root.dataset.tick = String(s.tick)
    this.last = s.fighters.map((f, i) => {
      const old = this.last?.[i]
      if (old) {
        if (f.hit > old[0]) this.sound.play('hit', i)
        else if (f.cool > old[1]) this.sound.play('phase', i)
        else if (f.move && (!old[2] || f.frame < old[3])) this.sound.play('fire', i)
      }
      const box = this.bars[i],
        bars = box.querySelectorAll('em')
      box.querySelector('b')!.textContent = i === seat ? 'You' : name
      box.querySelector('strong')!.textContent = String(f.hp)
      bars[0].style.transform = 'scaleX(' + f.hp / 100 + ')'
      bars[1].style.transform = 'scaleX(' + f.meter / 100 + ')'
      box.classList.toggle('ef-full', f.meter === 100)
      box.querySelector('small')!.textContent =
        f.hit && f.blocked ? 'Block' : f.combo >= 2 ? f.combo + ' hit combo' : f.meter === 100 ? 'Rush ready' : ''
      return [f.hit, f.cool, Number(!!f.move), f.frame]
    })
    const f = s.fighters[seat]
    this.timer.textContent = String(Math.ceil(DUSK_DURATION_MS / 1000 - s.tick / DUSK_HZ))
    this.dodge.style.setProperty('--progress', 360 * (1 - f.cool / DUSK_DODGE) + 'deg')
    this.dodge.querySelector('span')!.textContent = f.cool ? (f.cool / 60).toFixed(1) + 's' : 'Dodge'
    this.special.style.setProperty('--progress', 3.6 * f.meter + 'deg')
    this.special.classList.toggle('ready', f.meter === 100)
    this.canvas.setAttribute('aria-label', `You ${f.hp} health, rival ${s.fighters[1 - seat].hp} health`)
  }
  enable(active: boolean, poster = false) {
    this.controls.setEnabled(active)
    this.hud.hidden = poster
    this.actions.hidden = !active
    this.panel.hidden = active
  }
  destroy() {
    this.controls.destroy()
    this.sound.destroy()
    this.root.remove()
  }
}

// A win only writes its own flag. Concurrent tabs cannot replace a later win
// with an older score. The original numeric save remains readable.
export function clearedArenas(store: Pick<Storage, 'getItem'>, key: string): number {
  const previous = Number(store.getItem(key))
  const legacy = Number.isInteger(previous) && previous >= 0 && previous <= arenas.length ? previous : 0
  for (let n = arenas.length; n > legacy; n--) {
    if (store.getItem(key + '.' + n) === '1') return n
  }
  return legacy
}

export function saveArenaWin(store: Pick<Storage, 'setItem'>, key: string, stage: number) {
  store.setItem(key + '.' + (stage + 1), '1')
}

export class DuskModule extends EventTarget implements GameModule {
  private view!: DuskArena
  private state = createDusk(0)
  private stage = 0
  private best = 0
  private seed = 0
  private playing = false
  private active = false
  private elapsed = 0
  private previous = 0
  private frame = 0
  private input = neutralDusk()
  private taps = neutralDusk()
  private key: string
  constructor(prefix = 'derasarium.practice.') {
    super()
    this.key = prefix + 'dusk-clash.v1'
  }
  init(host: HTMLElement, mode: GameMode, _socket: WebSocket | null, seed: number) {
    if (mode !== 'practice') throw new Error('Online Dusk Clash requires a server session.')
    this.seed = seed
    this.refreshUnlocks()
    this.stage = Math.min(arenas.length - 1, this.best)
    this.view = new DuskArena(host, (input) => {
      for (const k of ['jump', 'punch', 'kick', 'guard', 'dodge', 'special'] as const)
        if (input[k] && !this.input[k]) this.taps[k] = true
      this.input = input
    })
    this.menu()
  }
  private refreshUnlocks() {
    try {
      this.best = Math.max(this.best, clearedArenas(localStorage, this.key))
    } catch {
      /* Keep the current run playable without storage. */
    }
  }
  private menu() {
    this.refreshUnlocks()
    const { panel } = this.view
    this.view.enable(false, true)
    this.state = createDusk(this.stage)
    this.state.fighters[0].x = 300
    this.state.fighters[1].x = 980
    panel.innerHTML = `<div class="dc-title"><small>Path of the sun &nbsp; / &nbsp; ${this.best} of 3</small>
    <h1>Dusk <span>Clash</span></h1></div>
    <div class="ef-select"><div role="group" aria-label="Choose arena">${arenas.map((name, i) => `<button type="button" aria-pressed="${i === this.stage}" ${i > this.best ? 'disabled' : ''}><small>${i < this.best ? '✓ Cleared' : i > this.best ? 'Locked' : 'Stage 0' + (i + 1)}</small>${name}</button>`).join('')}</div>
    <button type="button" class="ef-primary" data-dusk="start">Fight ${rivals[this.stage]} <span aria-hidden="true">→</span></button></div>`
    panel.querySelectorAll('div[role=group] button').forEach((b, i) =>
      b.addEventListener('click', () => {
        this.stage = i
        this.menu()
      }),
    )
    panel.querySelector('[data-dusk=start]')!.addEventListener('click', () => this.fight())
    this.view.show(this.state, 0, '', true)
  }
  private fight() {
    if (!this.active || this.playing) return
    this.state = createDusk(this.stage)
    this.view.panel.replaceChildren()
    this.playing = true
    this.previous = this.elapsed = 0
    this.view.enable(true)
    this.view.show(this.state, 0, rivals[this.stage])
    this.dispatchEvent(new Event('fightStart'))
  }
  private finish() {
    this.playing = false
    this.view.enable(false)
    this.clear()
    const [a, b] = this.state.fighters
    const win = a.hp > b.hp,
      final = win && this.stage === 2
    if (win) {
      this.best = Math.max(this.best, this.stage + 1)
      try {
        saveArenaWin(localStorage, this.key, this.stage)
      } catch {
        /* Keep playing without storage. */
      }
    }
    const title = final ? 'Path complete' : win ? 'Victory' : a.hp === b.hp ? 'Draw' : 'Defeat'
    const panel = this.view.panel
    panel.innerHTML = `<div class="ef-result" role="status"><small>${arenas[this.stage]} &nbsp; / &nbsp; ${a.hp && b.hp ? 'Time up' : 'Knockout'}</small>
    <h2>${title}</h2><p>You ${a.hp} &nbsp; / &nbsp; ${rivals[this.stage]} ${b.hp}</p>
    <button type="button" class="ef-primary">${win && !final ? 'Next arena' : 'Fight again'}</button>
    <button type="button">Choose arena</button></div>`
    const [next, menu] = Array.from(panel.querySelectorAll('button'))
    next.onclick = () => {
      if (win && !final) this.stage++
      this.fight()
    }
    menu.onclick = () => {
      this.menu()
      this.dispatchEvent(new Event('fightMenu'))
    }
    const detail: GameOverPayload = {
      score: a.hp,
      reason: title,
      durationMs: Math.round((this.state.tick * 1000) / DUSK_HZ),
      seed: this.seed,
    }
    this.dispatchEvent(new CustomEvent('gameOver', { detail }))
  }
  private animate = (now: number) => {
    if (!this.active) return
    if (this.playing) {
      this.elapsed += this.previous ? Math.min(150, now - this.previous) : 0
      while (this.elapsed >= 1000 / DUSK_HZ && !this.state.done) {
        const input = { ...this.input }
        for (const k of ['jump', 'punch', 'kick', 'guard', 'dodge', 'special'] as const) input[k] ||= this.taps[k]
        stepDusk(this.state, input, rival(this.state))
        this.taps = neutralDusk()
        this.elapsed -= 1000 / DUSK_HZ
      }
      this.view.show(this.state, 0, rivals[this.stage])
      if (this.state.done) this.finish()
    } else if (!this.state.done && now - this.previous >= 32) {
      this.view.show(this.state, 0, '', true, now * 0.06)
    } else if (!this.state.done) {
      this.frame = requestAnimationFrame(this.animate)
      return
    }
    this.previous = now
    this.frame = requestAnimationFrame(this.animate)
  }
  setSound(sound: boolean) {
    this.view.sound.muted = !sound
  }
  private clear() {
    this.input = neutralDusk()
    this.taps = neutralDusk()
  }
  start() {
    if (this.active) return
    this.previous = 0
    this.active = true
    this.view.root.inert = false
    this.view.enable(this.playing, !this.playing && !this.state.done)
    this.frame = requestAnimationFrame(this.animate)
  }
  pause() {
    if (!this.active) return
    this.active = false
    cancelAnimationFrame(this.frame)
    this.view.enable(false, !this.playing && !this.state.done)
    this.view.root.inert = true
    this.clear()
    resetDuskControls(this.state, 0)
  }
  destroy() {
    this.pause()
    this.view?.destroy()
  }
}
export default function createGame() {
  return new DuskModule()
}
