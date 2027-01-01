import {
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
import { painter } from './paint'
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
  private bars: {
    name: HTMLElement
    hp: HTMLElement
    health: HTMLElement
    meter: HTMLElement
    root: HTMLElement
  }[]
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

// The standalone plugin and both practice hosts use the same Skybreak simulation.
// Keep the renderer lazy so loading an online duel doesn't initialize solo play.
export class EnergyModule extends EventTarget implements GameModule {
  private root?: HTMLElement
  private run?: ReturnType<typeof import('./sky').startSky>
  private active = false
  private sound = true

  init(host: HTMLElement, mode: GameMode, _socket: WebSocket | null, seed: number) {
    if (mode !== 'practice') throw new Error('Online Energy Fight requires a server session.')
    this.destroy()
    const root = document.createElement('section')
    root.className = 'sb-shell sb-playing'
    root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden'
    root.inert = true
    this.root = root
    host.replaceChildren(root)

    const load = async () => {
      root.textContent = 'Loading arena…'
      const failed = () => {
        if (this.root !== root) return
        this.run?.destroy()
        this.run = undefined
        const retry = document.createElement('button')
        retry.type = 'button'
        retry.className = 'sb-go'
        retry.textContent = 'Retry'
        retry.addEventListener('click', load, { once: true })
        root.replaceChildren('Arena unavailable. ', retry)
      }
      try {
        const { startSky, loadFighterArt } = await import('./sky')
        const art = await loadFighterArt()
        if (this.root !== root) return
        const field = document.createElement('div')
        field.className = 'sb-game'
        root.replaceChildren(field)
        this.run = startSky(
          field,
          art,
          this.sound,
          (report) => {
            const detail: GameOverPayload = {
              seed,
              score: report.kills,
              reason: report.result,
              durationMs: (30 - report.seconds) * 1000,
            }
            this.dispatchEvent(new CustomEvent('gameOver', { detail }))
          },
          failed,
        )
        if (!this.active) this.run.pause(true)
      } catch {
        failed()
      }
    }
    void load()
  }

  setSound(sound: boolean) {
    this.sound = sound
    this.run?.sound(sound)
  }

  start() {
    this.active = true
    if (this.root) this.root.inert = false
    this.run?.pause(false)
  }

  pause() {
    this.active = false
    if (this.root) this.root.inert = true
    this.run?.pause(true)
  }

  destroy() {
    this.active = false
    this.run?.destroy()
    this.run = undefined
    this.root?.remove()
    this.root = undefined
  }
}

export default function createGame() {
  return new EnergyModule()
}
