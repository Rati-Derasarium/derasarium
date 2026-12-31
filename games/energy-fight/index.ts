import {
  createEnergy,
  neutralEnergy,
  stepEnergy,
  ENERGY_BLINK,
  ENERGY_CHARGE,
  ENERGY_DURATION_MS,
  ENERGY_HZ,
  type EnergyInput,
  type EnergyState,
  type GameMode,
  type GameModule,
  type GameOverPayload,
} from '@derasarium/shared'
import { pilot } from './pilot'
import { painter } from './paint'
import { arenas } from './scene'
import { Effects } from './sound'
import { FlightControls } from './controls'

function bar(n: number) {
  return `<div class="ef-vitals ef-p${n}"><div><b></b><strong></strong></div><i><em></em></i><i><em></em></i></div>`
}
const actions = `<div data-energy="pad" aria-label="Flight pad"><i></i></div>
<button type="button" data-energy="blink" aria-label="Blink" aria-keyshortcuts="Shift K"><svg viewBox="0 0 48 48"><path d="M8 14h8l10 10-10 10H8l10-10zM21 10h9l14 14-14 14h-9l14-14z"/></svg><span>Blink</span></button>
<button type="button" data-energy="blast" aria-label="Blast" aria-keyshortcuts="Space J"><svg viewBox="0 0 48 48"><path d="M28 2 8 27h13l-3 19 23-27H27z"/></svg><span>Blast</span></button>`

export class EnergyArena {
  readonly root = document.createElement('section')
  readonly panel = document.createElement('div')
  readonly sound = new Effects()
  private controls: FlightControls
  private draw?: ReturnType<typeof painter>
  private arena = -1
  private time = 0
  private last?: number[][]
  private canvas: HTMLCanvasElement
  private actions: HTMLElement
  private hud: HTMLElement
  private timer: HTMLElement
  private bars: HTMLElement[]
  private blink: HTMLElement
  private blast: HTMLElement
  private unlock = () => this.sound.unlock()
  constructor(host: HTMLElement, onChange: (input: EnergyInput) => void) {
    const root = this.root
    root.className = 'ef'
    root.innerHTML = `<div class="ef-view"><canvas role="img" aria-label="Aerial duel"></canvas>
  <div class="ef-hud">${bar(0)}<div class="ef-time"></div>${bar(1)}</div>
  </div><div class="ef-actions">${actions}</div>`
    this.panel.className = 'ef-panel'
    root.append(this.panel)
    this.canvas = root.querySelector('canvas')!
    this.hud = root.querySelector('.ef-hud')!
    this.timer = root.querySelector('.ef-time')!
    this.bars = Array.from(root.querySelectorAll('.ef-vitals'))
    this.actions = root.querySelector('.ef-actions')!
    this.blast = root.querySelector('[data-energy=blast]')!
    this.blink = root.querySelector('[data-energy=blink]')!
    root.addEventListener('pointerdown', this.unlock, true)
    root.addEventListener('keydown', this.unlock, true)
    this.controls = new FlightControls(this.actions, onChange)
    host.replaceChildren(root)
  }
  show(s: EnergyState, seat: number, name: string, poster = false, skin = 0) {
    if (s.arena !== this.arena) {
      this.arena = s.arena
      this.draw = painter(this.canvas, s.arena)
    }
    this.draw!(s, poster ? this.time++ : s.tick, skin, poster)
    if (poster) return
    const names = seat ? [name, 'You'] : ['You', name]
    this.root.dataset.tick = String(s.tick)
    const status = s.fighters.map((f, i) => {
      const old = this.last?.[i]
      if (old) {
        if (f.hp < old[0]) this.sound.play('hit', i)
        else if (f.blinkCd > old[1]) this.sound.play('phase', i)
        else if (f.cool > old[2]) this.sound.play('fire', i)
      }
      const bar = this.bars[i]
      const em = bar.querySelectorAll('em')
      bar.querySelector('b')!.textContent = names[i]
      bar.querySelector('strong')!.textContent = String(f.hp)
      em[0].style.transform = 'scaleX(' + f.hp / 100 + ')'
      em[1].style.transform = 'scaleX(' + f.meter / 100 + ')'
      bar.classList.toggle('ef-full', f.meter === 100)
      return [f.hp, f.blinkCd, f.cool]
    })
    this.last = status
    this.timer.textContent = String(Math.ceil(ENERGY_DURATION_MS / 1000 - s.tick / ENERGY_HZ))
    const f = s.fighters[seat]
    const color = seat ? '#ff9742' : skin === 2 ? '#83dbff' : '#47ffcf'
    this.root.style.setProperty('--ef-you', color)
    this.blink.style.setProperty('--fill', (1 - f.blinkCd / ENERGY_BLINK) * 360 + 'deg')
    this.blink.querySelector('span')!.textContent = f.blinkCd ? (f.blinkCd / 60).toFixed(1) + 's' : 'Blink'
    this.blast.style.setProperty(
      '--fill',
      f.charge ? Math.min(1, f.charge / ENERGY_CHARGE) * 360 + 'deg' : f.cool ? '0deg' : '360deg',
    )
    this.blast.classList.toggle('ef-full', f.meter === 100)
    this.blast.querySelector('span')!.textContent =
      f.meter === 100 ? 'Nova' : f.charge >= ENERGY_CHARGE ? 'Release' : 'Blast'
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

const names = ['Flint', 'Rook', 'Sol']
export class EnergyModule extends EventTarget implements GameModule {
  private view!: EnergyArena
  private state = createEnergy(0)
  private stage = 0
  private best = 0
  private skin = 0
  private seed = 0
  private playing = false
  private active = false
  private elapsed = 0
  private previous = 0
  private frame = 0
  private input = neutralEnergy()
  private fireTap = false
  private blinkTap = false
  private key: string
  constructor(prefix = 'derasarium.practice.') {
    super()
    this.key = prefix + 'energy-fight.v1'
  }
  init(host: HTMLElement, mode: GameMode, _socket: WebSocket | null, seed: number) {
    if (mode !== 'practice') throw new Error('Online Energy Fight requires a server session.')
    this.seed = seed
    try {
      const wins = Number(localStorage.getItem(this.key))
      if (Number.isInteger(wins) && wins >= 0 && wins <= 3) this.best = wins
    } catch {
      /* Storage is optional. */
    }
    this.stage = Math.min(2, this.best)
    this.view = new EnergyArena(host, (input) => {
      if (!this.input.fire && input.fire) this.fireTap = true
      if (!this.input.blink && input.blink) this.blinkTap = true
      this.input = input
    })
    this.menu()
  }
  private menu() {
    const { panel } = this.view
    this.view.enable(false, true)
    this.state = createEnergy(this.stage)
    this.state.fighters[0].x = 340
    this.state.fighters[1].x = 940
    this.state.fighters[0].y = this.state.fighters[1].y = 320
    panel.innerHTML = `<div class="ef-head"><small>Sky circuit &nbsp; / &nbsp; ${this.best} of 3 won</small><h1>Energy <span>Fight</span></h1></div>
  <div class="ef-select"><div role="group" aria-label="Choose arena">${arenas.map((arena, i) => `<button type="button" aria-pressed="${i === this.stage}" ${i > this.best ? 'disabled' : ''}><small>${i < this.best ? '✓ Cleared' : i > this.best ? 'Locked' : 'Stage 0' + (i + 1)}</small>${arena}</button>`).join('')}</div>
  <button type="button" class="ef-primary" data-energy="start">Fight ${names[this.stage]} <span aria-hidden="true">→</span></button></div>`
    panel.querySelectorAll('div[role=group] button').forEach((b, i) =>
      b.addEventListener('click', () => {
        this.stage = i
        this.menu()
      }),
    )
    panel.querySelector('[data-energy=start]')!.addEventListener('click', () => this.fight())
    this.view.show(this.state, 0, '', true, this.skin)
  }
  private fight() {
    if (!this.active || this.playing) return
    this.state = createEnergy(this.stage)
    this.view.panel.replaceChildren()
    this.playing = true
    this.previous = 0
    this.elapsed = 0
    this.view.enable(true)
    this.view.show(this.state, 0, names[this.stage], false, this.skin)
    this.dispatchEvent(new Event('fightStart'))
  }
  private finish() {
    this.playing = false
    this.view.enable(false)
    this.clear()
    const [a, b] = this.state.fighters
    const win = a.hp > b.hp
    const final = win && this.stage === 2
    if (win) {
      this.best = Math.max(this.best, this.stage + 1)
      try {
        localStorage.setItem(this.key, String(this.best))
      } catch {
        /* Keep this run playable. */
      }
    }
    const title = final ? 'Circuit won' : win ? 'Victory' : a.hp === b.hp ? 'Draw' : 'Defeat'
    const panel = this.view.panel
    panel.innerHTML = `<div class="ef-result" role="status"><small>${arenas[this.stage]} &nbsp; / &nbsp; ${a.hp && b.hp ? 'Time up' : 'Knockout'}</small>
  <h2>${title}</h2><p>You ${a.hp} &nbsp; / &nbsp; ${names[this.stage]} ${b.hp}</p>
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
      durationMs: Math.round((this.state.tick * 1000) / 60),
      seed: this.seed,
    }
    this.dispatchEvent(new CustomEvent('gameOver', { detail }))
  }
  private animate = (now: number) => {
    if (!this.active) return
    if (this.playing) {
      this.elapsed += this.previous ? Math.min(150, now - this.previous) : 0
      while (this.elapsed >= 1000 / 60 && !this.state.done) {
        stepEnergy(
          this.state,
          { ...this.input, fire: this.input.fire || this.fireTap, blink: this.input.blink || this.blinkTap },
          pilot(this.state, this.stage),
        )
        this.fireTap = false
        this.blinkTap = false
        this.elapsed -= 1000 / 60
      }
      this.view.show(this.state, 0, names[this.stage], false, this.skin)
      if (this.state.done) this.finish()
    } else if (!this.state.done) this.view.show(this.state, 0, '', true, this.skin)
    this.previous = now
    this.frame = requestAnimationFrame(this.animate)
  }
  setSound(sound: boolean) {
    this.view.sound.muted = !sound
  }
  private clear() {
    this.input = neutralEnergy()
    this.fireTap = false
    this.blinkTap = false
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
  }
  destroy() {
    this.pause()
    this.view?.destroy()
  }
}
export default function createGame() {
  return new EnergyModule()
}
