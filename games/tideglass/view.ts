import type { GameOverPayload, TideglassErrorPayload, TideglassStatePayload } from '@derasarium/shared'
import { TIDEGLASS_DURATION_MS } from '@derasarium/shared'
import type { TideglassOptions } from './index'
import { TideglassEngine, type Step } from './engine'
import { SIGILS } from './layout'
import { buildChart } from './rules'
import { TideSound } from './audio'
import { Coast } from './coast'
import { ChartSurface } from './surface'
import { artwork } from './scene-art'
import { atlas, button, clock, guide, menu, names, pad, playPanel, stars, tool } from './interface'
import { readLog, saveRun, rating, VOYAGE_SEED, VOYAGE_LENGTH, type TideglassMode } from './records'
import './view.css'

type Mode = TideglassMode | 'Duel' | 'Menu'
type Overlay = 'help' | 'atlas' | 'pause' | 'result' | 'leave' | null
const seconds = () => performance.now() / 1000
const utcDay = () => new Date().toISOString().slice(0, 10)
const duration = TIDEGLASS_DURATION_MS / 1000

function preference(key: string, fallback: boolean) {
  try { return localStorage.getItem('tideglass:' + key) === (fallback ? 'false' : 'true') ? !fallback : fallback }
  catch { return fallback }
}

function remember(key: string, enabled: boolean) {
  try { localStorage.setItem('tideglass:' + key, String(enabled)) } catch { /* optional */ }
}

export class TideglassView {
  private root = document.createElement('div')
  private ui: HTMLElement
  private bar: HTMLElement
  private pane: HTMLElement
  private film: HTMLImageElement
  private modal: HTMLElement
  private card: HTMLElement
  private curtain: HTMLElement
  private surface: ChartSurface
  private coast: Coast
  private engine!: TideglassEngine
  private sound = new TideSound()
  private reduced = matchMedia('(prefers-reduced-motion: reduce)')
  private events = new AbortController()
  private mode: Mode = 'Menu'
  private dialog: Overlay = null
  private previousFocus?: HTMLElement
  private level = 0
  private day = utcDay()
  private seed: number
  private replaySeed = 0
  private solution: number[][] = []
  private night = preference('night', false)
  private zoom = false
  private locked = false
  private finished = false
  private raf = 0
  private previous = seconds()
  private elapsed = 0
  private solvedAt = 0
  private links = 0
  private moves = 0
  private demo = -1
  private demoOrigin = this.previous
  private status?: { text: string; until: number }
  private duel?: TideglassStatePayload
  private offset = 0
  private pending = 0
  private synced = 0
  private prefix: string
  private nextHudUpdate = 0
  private options: TideglassOptions
  private finish: (result: GameOverPayload) => void

  constructor(
    host: HTMLElement,
    seed: number,
    options: TideglassOptions,
    finish: (result: GameOverPayload) => void,
  ) {
    this.options = options
    this.finish = finish
    this.prefix = options.prefix ?? 'derasarium:tideglass:guest:'
    this.seed = seed
    this.sound.enabled = options.sound ?? preference('sound', true)
    this.root.className = 'tg-game'
    this.root.dataset.embedded = String(!!options.embedded)
    this.root.setAttribute('aria-label', 'Tideglass')
    this.root.innerHTML = `<div class="tg-land">
      <img alt="" draggable="false" class="tg-coast"><div class="tg-lamp"></div>
    </div>
    <div class="tg-ui">
      <div class="tg-device">
        <img class="tg-bezel" alt="" draggable="false">
        <div data-tide-board></div>
        <div class="tg-curtain" role="status" hidden></div>
      </div>
      <div class="tg-bar"></div>
      <div class="tg-pane"></div>
    </div>
    <div class="tg-modal" hidden><section class="tg-card" role="dialog" aria-modal="true" aria-labelledby="tg-dialog-title" tabindex="-1"></section></div>`
    this.root.querySelector<HTMLImageElement>('.tg-bezel')!.src = artwork.bezel
    this.film = this.root.querySelector('.tg-coast')!
    this.ui = this.root.querySelector('.tg-ui')!
    this.bar = this.root.querySelector('.tg-bar')!
    this.pane = this.root.querySelector('.tg-pane')!
    this.modal = this.root.querySelector('.tg-modal')!
    this.card = this.root.querySelector('.tg-card')!
    this.curtain = this.root.querySelector('.tg-curtain')!
    host.append(this.root)
    this.coast = new Coast(this.root.querySelector('.tg-land')!)
    this.applySky()
    this.surface = new ChartSurface(this.root.querySelector('[data-tide-board]')!,
      () => this.sound.unlock(), (result, done) => this.changed(result, done))
    const { signal } = this.events
    this.root.addEventListener('click', this.click, { signal })
    this.root.addEventListener('pointerdown', () => this.sound.unlock(), { signal })
    // Give our dialog first opportunity to dismiss before the mobile shell handles Back.
    this.card.addEventListener('keydown', this.key, { signal })
    window.addEventListener('keydown', this.key, { signal })
    document.addEventListener('visibilitychange', this.visibility, { signal })
    if (options.submit) {
      this.mode = 'Duel'
      this.engine = new TideglassEngine(VOYAGE_SEED)
      this.surface.mount(this.engine, false)
      this.showPanel()
      this.message('Joining chart race…')
    } else this.home()
    this.raf = requestAnimationFrame(this.tick)
  }

  private applySky() {
    this.root.dataset.night = String(this.night)
    this.film.src = this.night ? artwork.night : artwork.sunset
  }
  private get atMenu() { return this.mode === 'Menu' }
  private get race() { return this.mode === 'Duel' }
  private get timed() { return this.race || this.mode === 'Sprint' }

  private toolbar() {
    const canExit = this.options.onExit && !this.options.embedded
    this.bar.innerHTML = `<div>${canExit ? tool('leave', this.race ? 'Forfeit game' : 'Exit Tideglass', 'back') : ''}
      ${!this.atMenu && !this.race && !this.options.embedded ? tool('pause', 'Pause chart', 'pause') : ''}
      ${!this.atMenu && this.options.embedded ? tool('pause', 'Chart menu', 'chart') : ''}</div>
      <div>${!this.atMenu ? tool('zoom', this.zoom ? 'Fit instrument' : 'Enlarge chart', this.zoom ? 'focus' : 'zoom') : ''}
      ${tool('night', this.night ? 'Sunset' : 'Moonlight', this.night ? 'sun' : 'moon')}
      ${tool('sound', this.sound.enabled ? 'Mute glass sounds' : 'Enable glass sounds', this.sound.enabled ? 'sound' : 'muted')}
      ${tool('help', 'How to play', 'help')}</div>`
  }

  private showPanel() {
    this.root.dataset.mode = this.mode.toLowerCase()
    this.root.toggleAttribute('data-zoom', this.zoom && !this.atMenu)
    this.root.toggleAttribute('data-large', this.engine.puzzle.cols >= 7)
    this.toolbar()
    if (this.mode !== 'Menu') this.pane.innerHTML = playPanel(this.mode, this.level, this.day)
    this.surface.refresh()
    this.controls()
    this.updateStatus()
  }
  private message(label: string) {
    this.curtain.hidden = !label
    if (this.curtain.textContent !== label) this.curtain.textContent = label
  }
  private controls() {
    const stop = this.locked || !!this.dialog || this.finished || this.atMenu || !!this.solvedAt ||
      (this.race && (this.duel?.phase !== 'playing' || !!this.pending || this.remaining() <= 0))
    this.surface.lock(stop)
    const set = (action: string, disabled: boolean) => {
      const el = this.pane.querySelector<HTMLButtonElement>('[data-tide="' + action + '"]')
      if (el) el.disabled = disabled
    }
    set('undo', stop || !this.engine.canUndo)
    set('clear', stop || !this.engine.lit)
    set('hint', stop)
  }

  private first(book = readLog(this.prefix)) {
    return Math.max(0, book.stars.findIndex(n => !n))
  }
  private home() {
    if (this.race) return
    if (!this.atMenu && !this.finished) this.options.onAbandon?.()
    this.mode = 'Menu'
    this.day = utcDay()
    this.zoom = this.finished = false
    this.solvedAt = 0
    this.close()
    this.message('')
    const book = readLog(this.prefix)
    this.pane.innerHTML = menu(book, this.first(book), this.day, !!this.options.onInvite && !this.options.embedded)
    // Demonstrate drawing without spoiling the opening chart.
    const sample = buildChart(65210, 0)
    this.engine = new TideglassEngine(0, 0, sample.puzzle)
    this.solution = sample.solution
    this.surface.mount(this.engine, false)
    this.demoOrigin = seconds()
    this.demo = -1
    this.animateDemo(this.demoOrigin)
    this.showPanel()
  }

  private animateDemo(now: number) {
    const p = this.solution
    const total = this.engine.available
    const steps = this.reduced.matches ? total : Math.floor((now - this.demoOrigin) * 3.6 + total * 0.75) % (total + 11)
    if (steps === this.demo) return
    this.demo = steps
    let seen = steps
    this.engine.paths = p.map(line => {
      const portion = line.slice(0, Math.max(0, seen))
      seen -= line.length
      return portion
    })
    if (steps === total) this.surface.flash(now)
    this.surface.refresh()
  }

  private start(mode: TideglassMode, level = 0) {
    if (this.race) return
    if (!this.atMenu && !this.finished) this.options.onAbandon?.()
    this.close()
    this.mode = mode
    this.level = level
    this.day = utcDay()
    this.elapsed = this.moves = this.links = 0
    this.finished = false
    if (mode === 'Sprint') this.replaySeed = (this.seed += 1031)
    this.loadChart()
    this.previous = seconds()
    this.options.onStart?.()
  }

  private loadChart() {
    const daily = this.mode === 'Daily'
    const n = Math.floor(Date.parse(this.day) / 86400000)
    const source = daily ? n : this.mode === 'Sprint' ? this.replaySeed : VOYAGE_SEED
    const chart = buildChart(source, daily ? 6 + n % 14 : this.level)
    this.solution = chart.solution
    this.engine = new TideglassEngine(source, 0, chart.puzzle)
    this.surface.mount(this.engine, true)
    this.solvedAt = 0
    this.status = undefined
    this.message('')
    this.showPanel()
  }

  private remaining() {
    if (!this.race) return duration - this.elapsed
    return this.duel ? this.duel.endsAtMs / 1000 - this.offset - seconds() : duration
  }

  private explain(text: string, forSeconds = 2.5) {
    this.status = { text, until: seconds() + forSeconds }
  }

  private changed(action: Step, done: boolean) {
    if (this.atMenu || this.locked || this.finished) return
    const e = this.engine
    if (action === 'link') this.sound.hit('link')
    if (action === 'start' || action === 'extend') this.sound.hit('glass')
    if (action === 'back') this.sound.hit('click')
    if (action === 'lens') this.explain('Pass through all smaller matching lenses first.')
    else if (action === 'reef') this.explain('Reef ahead. Route around the ×.')
    else if (action === 'occupied') this.explain('Keep each route on its own tiles.')
    else if (action !== 'idle') this.status = undefined
    if (done) {
      if (this.surface.guide && e.complete(e.owners[this.surface.guide[0]])) this.surface.guide = undefined
      if (e.solved) {
        const now = seconds()
        this.advanceClock(now)
        if (this.finished || (this.timed && this.remaining() <= 0)) return
        this.sound.hit('clear')
        this.surface.flash(now)
        if (this.race) this.submit()
        else {
          this.solvedAt = now
          this.links += e.linked
          this.moves += e.moves
        }
      }
      this.controls()
    }
    this.updateStatus()
  }

  private submit() {
    if (!this.duel || !this.engine.solved || this.locked || this.duel.phase !== 'playing' || this.remaining() <= 0) return
    this.pending = seconds()
    this.synced = 0
    this.options.submit?.({ matchId: this.duel.matchId, round: this.duel.round, paths: this.engine.paths.map(p => [...p]) })
    this.controls()
  }

  receive(state: TideglassStatePayload) {
    if (!this.race) return
    const old = this.duel
    if (old && (old.matchId !== state.matchId || old.phase === 'ended' || state.round < old.round ||
      state.serverTimeMs < old.serverTimeMs || (old.phase === 'playing' && state.phase === 'countdown'))) return
    this.duel = state
    this.offset = state.serverTimeMs / 1000 - seconds()
    if (state.phase === 'playing' && state.puzzle.cols > 0) {
      this.message('')
      if (!old || old.round !== state.round || old.phase !== 'playing') {
        this.pending = this.synced = 0
        this.status = undefined
        this.engine = new TideglassEngine(0, 0, state.puzzle)
        this.surface.mount(this.engine, true)
        this.showPanel()
      } else if (this.pending && this.synced && seconds() - this.pending >= 4) this.submit()
    } else if (state.phase === 'ended') {
      this.pending = 0
      this.close()
      this.message('Race finished')
    }
    this.controls()
    this.updateStatus()
  }

  reject(error: TideglassErrorPayload) {
    if (this.duel?.matchId !== error.matchId || this.duel.phase === 'ended') return
    this.pending = 0
    if (error.code === 'INVALID_SOLUTION' && this.engine.solved) this.engine.undo()
    this.surface.refresh()
    this.explain('Checking chart with the server…')
    this.options.sync?.()
    this.controls()
  }

  private hint() {
    if (this.timed || this.atMenu || this.finished || this.locked) return
    const e = this.engine
    let i = this.surface.guide ? e.owners[this.surface.guide[0]] : -1
    for (let k = 0; k < this.solution.length; k++) {
      i = (i + 1) % this.solution.length
      const line = e.paths[i]
      if (line.join() !== this.solution[i].join() && line.slice().reverse().join() !== this.solution[i].join()) break
    }
    const line = this.solution[i]
    this.surface.guide = e.paths[i][0] === line[line.length - 1] ? line.slice().reverse() : line
    e.hints++
    this.surface.refresh()
    this.explain('Follow the dotted ' + SIGILS[i].toLowerCase() + ' route. Redraw any strands in its way.', 5)
    this.updateStatus()
  }

  private updateStatus() {
    if (this.atMenu) return
    const e = this.engine, now = seconds()
    const text = (selector: string, content: string) => {
      const t = this.pane.querySelector(selector)
      if (t && t.textContent !== content) t.textContent = content
    }
    const val = (key: string, value: string) => text('[data-stat="' + key + '"]', value)
    const goal = e.puzzle.pairs.length
    val('pairs', e.linked + '/' + goal)
    val('tiles', e.lit + '/' + e.available)
    val('time', clock(this.timed ? Math.max(0, Math.ceil(this.remaining())) : Math.floor(this.elapsed)))
    val('points', this.duel ? this.duel.score + ' / ' + this.duel.opponentScore : String(this.level))
    const meter = this.pane.querySelector<HTMLElement>('.tg-progress i')!
    meter.style.transform = 'scaleX(' + e.lit / e.available + ')'
    const tip = this.status && this.status.until > now ? this.status.text
      : this.pending ? 'Checking your chart…'
      : this.solvedAt ? 'Every tile lit.'
      : e.linked === goal ? 'All beacons linked. Reroute to light the remaining glass.'
      : e.active !== -1 ? 'Link both ' + SIGILS[e.active].toLowerCase() + ' beacons through the matching lenses.'
      : this.race ? 'Light more charts than your rival before time runs out.'
      : !e.lit ? 'Join matching beacons through the smaller lenses. Light every tile.'
      : 'Drag or tap to connect. Trace back to change a route.'
    text('.tg-tip', tip)
    this.pane.toggleAttribute('data-urgent', this.timed && this.remaining() < 16)
  }

  private completed() {
    if (this.finished || this.mode === 'Menu' || this.mode === 'Duel') return
    this.finished = true
    const { level, mode, day } = this
    const sprint = mode === 'Sprint'
    const charts = sprint ? level + Number(!!this.solvedAt) : 1
    const moves = this.moves + (this.solvedAt ? 0 : this.engine.moves)
    const hints = this.engine.hints
    const links = this.links
    const durationMs = Math.round(this.elapsed * 1000)
    const run = { mode, level, charts, moves, day, links, hints, seconds: this.elapsed }
    const rank = rating(run)
    const previous = readLog(this.prefix)
    saveRun(this.prefix, run)
    const outcome = { game: 'tideglass' as const, charts, links, moves, hints, mode }
    this.controls()
    const callout = sprint ? charts > previous.sprint ? 'New sprint record' : 'Sprint complete'
      : mode === 'Daily' ? 'Daily chart complete'
      : level === VOYAGE_LENGTH - 1 ? 'Voyage complete' : 'Chart ' + pad(level + 1) + ' complete'
    const headline = sprint ? charts + (charts === 1 ? ' chart lit' : ' charts lit') : (mode === 'Daily' ? 'Light restored' : names[level])
    const next = mode === 'Voyage' && level + 1 < VOYAGE_LENGTH
    const body = `<div class="tg-eyebrow">${callout}</div><h2>${headline}</h2>
      ${sprint ? '' : stars(rank)}
      <p>${links} pairs &nbsp; · &nbsp; ${moves} moves &nbsp; · &nbsp; ${clock(this.elapsed)}</p>
      <p>${sprint ? 'Best sprint &nbsp; ' + Math.max(previous.sprint, charts) + ' charts' :
        hints ? 'Try again without hints for a higher rating.' :
        rank === 3 ? 'One route per pair. No hints.' : 'Join each pair in one route to earn three stars.'}</p>
      <div class="tg-actions">
        ${next ? button('next', 'Next chart', 'next', 'tg-primary') : ''}
        ${button('again', sprint ? 'New sprint' : 'Replay chart', 'clear', next ? '' : 'tg-primary')}
        ${this.options.onInvite ? button('invite', 'Challenge a friend', 'invite') : ''}
        ${button('home', 'Practice menu', 'chart')}
      </div>`
    this.open('result', body)
    this.finish({ reason: sprint ? 'time' : 'completed', score: charts, durationMs, seed: this.seed, practiceOutcome: outcome })
  }

  private open(type: Exclude<Overlay, null>, body: string) {
    this.advanceClock(seconds())
    if (this.finished && type !== 'result') return
    if (!this.dialog) this.previousFocus = document.activeElement as HTMLElement
    this.dialog = type
    this.ui.inert = true
    this.modal.hidden = false
    this.card.innerHTML = (type === 'result' ? '' : tool('close', 'Close', 'close')) + body
    this.card.querySelector('h2')!.id = 'tg-dialog-title'
    this.card.scrollTop = 0
    this.controls()
    this.card.focus({ preventScroll: true })
  }
  private close() {
    this.dialog = null
    this.modal.hidden = true
    this.card.replaceChildren()
    this.ui.inert = false
    this.previous = seconds()
    // Re-enable the keyboard grid before trying to return focus to a tile.
    if (this.engine) this.controls()
    this.previousFocus?.focus?.({ preventScroll: true })
    this.previousFocus = undefined
  }

  pause() {
    if (this.atMenu || this.dialog || this.race || this.locked || this.finished || this.solvedAt) return
    this.open('pause', `<div class="tg-eyebrow">Tideglass</div><h2>Chart paused</h2>
      <div class="tg-actions">${button('close', 'Resume chart', 'play', 'tg-primary')}
      ${button('again', this.mode === 'Sprint' ? 'Restart sprint' : 'Restart chart', 'clear')}
      ${button('home', 'Practice menu', 'chart')}</div>`)
  }
  setLocked(locked: boolean) {
    const was = this.locked
    this.advanceClock(seconds())
    this.locked = locked
    this.root.inert = locked
    this.controls()
    if (this.race && was && !locked && this.pending) {
      this.pending = Math.min(this.pending, seconds() - 4.1)
      this.synced = seconds()
      this.options.sync?.()
    }
  }
  setSound(enabled: boolean) {
    if (this.sound.enabled === enabled) return
    this.sound.enabled = enabled
    this.toolbar()
  }
  private visibility = () => {
    if (document.hidden) {
      this.surface.cancel()
      if (!this.options.embedded) this.pause()
    } else {
      this.previous = seconds()
      if (this.race) this.options.sync?.()
    }
  }

  private click = (event: MouseEvent) => {
    const trigger = (event.target as Element)?.closest<HTMLButtonElement>('[data-tide]')
    if (!trigger || this.locked || trigger.disabled) return
    const action = trigger.dataset.tide!
    this.sound.unlock()
    this.sound.hit('click')
    switch (action) {
      case 'home': this.home(); break
      case 'invite': this.options.onInvite?.(); break
      case 'daily': this.start('Daily'); break
      case 'sprint': this.start('Sprint'); break
      case 'voyage': this.start('Voyage', this.first()); break
      case 'next': this.start('Voyage', this.level + 1); break
      case 'again':
        if (this.mode !== 'Menu' && this.mode !== 'Duel') this.start(this.mode, this.level && this.mode === 'Voyage' ? this.level : 0)
        break
      case 'pause': this.pause(); break
      case 'close': this.close(); break
      case 'atlas': this.open('atlas', atlas(readLog(this.prefix), this.first())); break
      case 'help': this.open('help', guide(this.race, this.timed) + button('close', 'Got it', 'check', 'tg-primary')); break
      case 'night': this.night = !this.night; remember('night', this.night); this.applySky(); this.surface.refresh(); this.toolbar(); break
      case 'zoom': this.zoom = !this.zoom; this.showPanel(); break
      case 'sound':
        this.setSound(!this.sound.enabled)
        if (this.options.onToggleSound) this.options.onToggleSound()
        else remember('sound', this.sound.enabled)
        break
      case 'hint': this.hint(); break
      case 'clear': case 'undo':
        if (action === 'clear') this.engine.clear()
        else this.engine.undo()
        this.surface.guide = undefined
        this.status = undefined
        this.surface.refresh()
        this.controls()
        this.updateStatus()
        break
      case 'leave':
        if (this.atMenu) this.options.onExit?.()
        else this.open('leave', `<h2>${this.race ? 'Forfeit this race?' : 'Leave this chart?'}</h2>
          <p>${this.race ? 'Your rival will win this race. The clock is still running.' : 'Your current routes will be lost. Completed charts stay in your chart book.'}</p>
          <div class="tg-actions">${button('close', 'Keep playing', 'play', 'tg-primary')}
          ${button('confirm', this.race ? 'Forfeit race' : 'Leave chart', 'back')}</div>`)
        break
      case 'confirm':
        this.close()
        if (!this.race) this.options.onAbandon?.()
        this.options.onExit?.()
        break
      default: if (action.startsWith('level-')) this.start('Voyage', Number(action.slice(6)))
    }
    if (event.detail === 0 && !trigger.isConnected && !this.dialog) {
      this.root.querySelector<HTMLButtonElement>('[data-tide="' + action + '"]')?.focus({ preventScroll: true })
    }
  }

  private key = (event: KeyboardEvent) => {
    if (this.locked || event.defaultPrevented) return
    if (this.dialog && event.key === 'Tab') {
      const choices = this.card.querySelectorAll<HTMLElement>('button:not(:disabled)')
      const first = choices[0], last = choices[choices.length - 1]
      if (document.activeElement === this.card || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }
    if (event.key === 'Escape' && !event.repeat) {
      if (this.dialog === 'result') this.home()
      else if (this.dialog) this.close()
      else if (!this.options.embedded && !this.race && !this.atMenu) this.pause()
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    if (!this.dialog && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !this.atMenu) {
      event.preventDefault()
      this.pane.querySelector<HTMLButtonElement>('[data-tide="undo"]')?.click()
    }
  }

  private advanceClock(now: number) {
    const dt = Math.max(0, now - this.previous)
    this.previous = now
    if (this.atMenu || this.race || this.locked || this.dialog || this.finished) return
    if (!this.solvedAt || this.timed) this.elapsed += dt
    if (this.timed && this.elapsed >= duration) {
      this.elapsed = duration
      this.completed()
    }
  }

  private tick = (ms: number) => {
    const now = ms / 1000
    this.advanceClock(now)
    if (!this.locked) {
      if (this.atMenu) {
        if (!this.dialog && this.day !== utcDay()) this.home()
        else this.animateDemo(now)
      } else if (this.duel) {
        const s = this.duel
        if (s.phase === 'countdown') {
          const left = Math.ceil(s.startsAtMs / 1000 - this.offset - now)
          this.message(left > 0 ? String(left) : 'Starting…')
        } else if (s.phase === 'playing' && this.remaining() <= 0) {
          this.message('Checking results…')
          this.controls()
        } else if (this.pending && now - this.pending > 4 && now - this.synced > 3) {
          this.synced = now
          this.options.sync?.()
        }
      } else if (!this.finished && !this.dialog && this.solvedAt && now - this.solvedAt > (this.timed ? 0.36 : 0.92)) {
        if (this.mode === 'Sprint') { this.level++; this.loadChart() }
        else this.completed()
      }
      this.surface.render(now, this.night, this.reduced.matches)
      this.coast.draw(now, this.night, this.reduced.matches, this.engine.lit / this.engine.available)
      if (now > this.nextHudUpdate) { this.nextHudUpdate = now + 0.12; this.updateStatus() }
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  destroy() {
    this.events.abort()
    cancelAnimationFrame(this.raf)
    this.surface.destroy()
    this.coast.destroy()
    this.sound.destroy()
    this.root.remove()
  }
}
