import {
  createEnergy,
  neutralEnergy,
  resetEnergyControls,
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
function action(name: string, keys: string, path: string) {
  return `<button type="button" data-energy="${name.toLowerCase()}" aria-label="${name}" aria-keyshortcuts="${keys}">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg><span>${name}</span></button>`
}
const actions = `<div data-energy="pad" role="img" aria-label="Drag to fly"><i></i></div>
${action('Blink', 'Shift K', 'M3 6h4l6 6-6 6H3l6-6-6-6Zm8-2h4l8 8-8 8h-4l8-8-8-8Z')}
${action('Punch', 'F', 'M5 10V6a2 2 0 0 1 4 0v3-4a2 2 0 0 1 4 0v4-3a2 2 0 0 1 4 0v4-2a2 2 0 0 1 4 0v6l-3 3v4H8v-4l-5-5a2 2 0 0 1 2-3l4 3')}
${action('Kick', 'G', 'm5 3 6 1-1 5 4 4 5-2a2 2 0 0 1 2 3l-8 5-5-4-3 6H2l4-10-1-8Z')}
${action('Blast', 'Space J', 'm14 2-9 12h6l-1 8 9-12h-6l1-8Z')}`

export class EnergyArena {
  readonly root = document.createElement('section')
  readonly panel = document.createElement('div')
  readonly sound = new Effects()
  private controls: FlightControls
  private draw?: ReturnType<typeof painter>
  private arena = -1
  private time = 0
  private state?: EnergyState
  private seat = 0
  private last: Pick<EnergyState['fighters'][number], 'hp' | 'meter' | 'blinkCd' | 'cool' | 'charge'>[] = []
  private accent = ''
  private canvas: HTMLCanvasElement
  private actions: HTMLElement
  private hud: HTMLElement
  private timer: HTMLElement
  private bars: { name: HTMLElement; hp: HTMLElement; health: HTMLElement; meter: HTMLElement; root: HTMLElement }[]
  private blink: HTMLElement
  private blinkLabel: HTMLElement
  private blast: HTMLElement
  private blastLabel: HTMLElement
  private unlock = () => this.sound.unlock()
  constructor(host: HTMLElement, onChange: (input: EnergyInput, reset?: boolean) => void) {
    const root = this.root
    root.className = 'ef ef--energy'
    root.innerHTML = `<div class="ef-view"><canvas role="img" aria-label="Aerial duel"></canvas>
  <div class="ef-hud">${bar(0)}<div class="ef-time"></div>${bar(1)}</div>
  </div><div class="ef-actions" role="group" aria-label="Flight controls">${actions}</div>`
    this.panel.className = 'ef-panel'
    root.append(this.panel)
    this.canvas = root.querySelector('canvas')!
    this.hud = root.querySelector('.ef-hud')!
    this.timer = root.querySelector('.ef-time')!
    this.bars = Array.from(root.querySelectorAll<HTMLElement>('.ef-vitals'), (bar) => {
      const [health, meter] = Array.from(bar.querySelectorAll('em'))
      return { name: bar.querySelector('b')!, hp: bar.querySelector('strong')!, health, meter, root: bar }
    })
    this.actions = root.querySelector('.ef-actions')!
    this.blast = root.querySelector('[data-energy=blast]')!
    this.blastLabel = this.blast.querySelector('span')!
    this.blink = root.querySelector('[data-energy=blink]')!
    this.blinkLabel = this.blink.querySelector('span')!
    root.addEventListener('pointerdown', this.unlock, true)
    root.addEventListener('keydown', this.unlock, true)
    let attacking = false
    this.controls = new FlightControls(this.actions, this.canvas, (input, reset) => {
      const pressed = !!(input.fire || input.blink || input.punch || input.kick)
      if (pressed && !attacking) this.sound.unlock()
      attacking = pressed
      onChange(input, reset)
    })
    host.replaceChildren(root)
  }
  show(s: EnergyState, seat: number, name: string, poster = false, skin = 0) {
    if (s.arena !== this.arena) {
      this.arena = s.arena
      this.draw = painter(this.canvas, s.arena)
    }
    this.state = poster ? undefined : s
    const previousSeat = this.seat
    this.seat = seat
    this.draw!(s, poster ? this.time++ : s.tick, skin, poster, seat, this.refreshAim())
    if (poster) return
    const names = seat ? [name, 'You'] : ['You', name]
    const tick = String(s.tick)
    if (this.root.dataset.tick !== tick) this.root.dataset.tick = tick
    const previous = this.last
    this.last = s.fighters.map(({ hp, meter, blinkCd, cool, charge }, i) => {
      const old = previous[i]
      if (old) {
        if (hp < old.hp) this.sound.play('hit', i)
        else if (blinkCd > old.blinkCd) this.sound.play('phase', i)
        else if (cool > old.cool) this.sound.play('fire', i)
      }
      const bar = this.bars[i]
      if (bar.name.textContent !== names[i]) bar.name.textContent = names[i]
      if (hp !== old?.hp) {
        bar.hp.textContent = String(hp)
        bar.health.style.transform = `scaleX(${hp / 100})`
      }
      if (meter !== old?.meter) {
        bar.meter.style.transform = `scaleX(${meter / 100})`
        bar.root.classList.toggle('ef-full', meter === 100)
      }
      return { hp, meter, blinkCd, cool, charge }
    })
    const clock = String(Math.max(0, Math.ceil(ENERGY_DURATION_MS / 1000 - s.tick / ENERGY_HZ)))
    if (this.timer.textContent !== clock) this.timer.textContent = clock
    const f = s.fighters[seat]
    const old = previousSeat === seat ? previous[seat] : undefined
    const color = seat ? '#ff9742' : skin === 2 ? '#83dbff' : '#47ffcf'
    if (this.accent !== color) {
      this.accent = color
      this.root.style.setProperty('--ef-you', color)
    }
    if (f.blinkCd !== old?.blinkCd) {
      this.blink.style.setProperty('--fill', `${(1 - f.blinkCd / ENERGY_BLINK) * 360}deg`)
      const label = f.blinkCd ? `${(f.blinkCd / ENERGY_HZ).toFixed(1)}s` : 'Blink'
      if (this.blinkLabel.textContent !== label) this.blinkLabel.textContent = label
    }
    if (f.charge !== old?.charge || !!f.cool !== !!old?.cool) {
      this.blast.style.setProperty(
        '--fill',
        f.charge ? `${Math.min(1, f.charge / ENERGY_CHARGE) * 360}deg` : f.cool ? '0deg' : '360deg',
      )
    }
    if (f.meter !== old?.meter) this.blast.classList.toggle('ef-full', f.meter === 100)
    const attack = f.meter === 100 ? 'Nova' : f.charge >= ENERGY_CHARGE ? 'Release' : 'Blast'
    if (this.blastLabel.textContent !== attack) this.blastLabel.textContent = attack
    const rival = s.fighters[1 - seat]
    if (f.hp !== old?.hp || rival.hp !== previous[1 - seat]?.hp) {
      this.canvas.setAttribute('aria-label', `You ${f.hp} health, rival ${rival.hp} health`)
    }
  }
  refreshAim() {
    if (this.state) return this.controls.refreshAim(this.state.fighters[this.seat])
  }
  enable(active: boolean, poster = false) {
    this.controls.setEnabled(active)
    if (this.hud.hidden !== poster) this.hud.hidden = poster
    if (this.actions.hidden === active) this.actions.hidden = !active
    if (this.panel.hidden !== active) this.panel.hidden = active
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
  private punchTap = false
  private kickTap = false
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
    this.view = new EnergyArena(host, (input, reset) => {
      if (reset) {
        this.clear()
        return
      }
      if (!this.input.fire && input.fire) this.fireTap = true
      if (!this.input.blink && input.blink) this.blinkTap = true
      if (!this.input.punch && input.punch) this.punchTap = true
      if (!this.input.kick && input.kick) this.kickTap = true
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
        this.view.refreshAim()
        stepEnergy(
          this.state,
          {
            ...this.input,
            fire: this.input.fire || this.fireTap,
            blink: this.input.blink || this.blinkTap,
            punch: this.input.punch || this.punchTap,
            kick: this.input.kick || this.kickTap,
          },
          pilot(this.state, this.stage),
        )
        this.fireTap = false
        this.blinkTap = false
        this.punchTap = false
        this.kickTap = false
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
    resetEnergyControls(this.state, 0)
    this.input = neutralEnergy()
    this.fireTap = false
    this.blinkTap = false
    this.punchTap = false
    this.kickTap = false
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
