import { layout, SIGILS, type Point } from './layout'
import { drawChart } from './canvas'
import type { Step, TideglassEngine } from './engine'
import type { GlassBench } from './optics'

// Pointer sampling and accessible buttons share the exact projection used
// by both renderers. No client layout size enters validation or scoring.
export class ChartSurface {
  private base = document.createElement('canvas')
  private ink = document.createElement('canvas')
  private controls = document.createElement('div')
  private ctx = this.ink.getContext('2d')!
  private optics?: GlassBench
  private observer: ResizeObserver
  private field!: ReturnType<typeof layout>
  private chart!: TideglassEngine
  private buttons = new Map<number, HTMLButtonElement>()
  private controller = new AbortController()
  private size = 0
  private focusCell = 0
  private touch?: { id: number; at: Point }
  private active = false
  private enabled = false
  private dirty = true
  private dead = false
  private working = false
  private pointer = { x: 0, y: 0 }
  private glint = { x: 0, y: 0 }
  private frame = -100
  private lastFlash = -100
  guide?: number[]

  readonly root: HTMLElement
  private startAudio: () => void
  private change: (result: Step, done: boolean) => void

  constructor(root: HTMLElement, startAudio: () => void, change: (result: Step, done: boolean) => void) {
    this.root = root
    this.startAudio = startAudio
    this.change = change
    const { signal } = this.controller
    this.base.setAttribute('aria-hidden', 'true')
    this.ink.setAttribute('aria-hidden', 'true')
    this.controls.className = 'tg-targets'
    this.controls.setAttribute('role', 'group')
    this.controls.setAttribute('aria-label', 'Light chart. Arrows move, Enter selects. Q, E, Z and C move diagonally.')
    root.append(this.base, this.ink, this.controls)
    root.addEventListener('pointerdown', this.down, { signal })
    root.addEventListener('pointermove', this.motion, { signal })
    root.addEventListener('pointerup', this.up, { signal })
    root.addEventListener('lostpointercapture', this.interrupt, { signal })
    root.addEventListener('pointercancel', this.interrupt, { signal })
    root.addEventListener('contextmenu', event => event.preventDefault(), { signal })
    root.addEventListener('keydown', this.navigate, { signal })
    root.addEventListener('click', this.keyboardTap, { signal })
    window.addEventListener('blur', this.cancel, { signal })
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(root)
    this.base.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      this.fallback()
    }, { signal })
    this.base.addEventListener('webglcontextrestored', () => {
      if (!this.optics) return
      this.working = true
      this.base.style.visibility = ''
      this.root.dataset.renderer = 'webgl'
      this.optics.resize(this.size)
      this.refresh()
    }, { signal })
    this.fallback()
    if (typeof WebGL2RenderingContext !== 'undefined') void this.enable3d()
  }

  private async enable3d() {
    try {
      const { GlassBench } = await import('./optics')
      if (this.dead || !this.base.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' })) return
      this.optics = new GlassBench(this.base, () => this.fallback())
      this.working = true
      this.base.style.visibility = ''
      this.root.dataset.renderer = 'webgl'
      this.optics.resize(this.size || 1)
      this.refresh()
    } catch { this.fallback() }
  }

  private fallback() {
    this.base.style.visibility = 'hidden'
    this.root.dataset.renderer = 'canvas'
    this.working = false
    this.dirty = true
  }

  private resize() {
    const width = this.root.clientWidth
    if (!width) return
    const resolution = Math.min(2304, Math.max(1, Math.round(width * Math.min(3, Math.max(1.35, window.devicePixelRatio || 1)))))
    if (this.size === resolution) return
    this.size = resolution
    this.ink.width = resolution
    this.ink.height = resolution
    if (this.working) this.optics?.resize(resolution)
    this.dirty = true
  }

  mount(chart: TideglassEngine, interactive: boolean) {
    this.cancel()
    this.chart = chart
    this.active = interactive
    this.guide = undefined
    this.lastFlash = -100
    this.field = layout(chart.puzzle, 1)
    this.buttons.clear()
    this.controls.replaceChildren()
    this.focusCell = chart.puzzle.pairs[0].start
    if (interactive) {
      for (const id of this.field.cells) {
        if (chart.owners[id] === -2) continue
        const p = this.field.xy[id]
        const el = document.createElement('button')
        el.type = 'button'
        el.dataset.cell = String(id)
        if (chart.terminal(chart.owners[id], id)) el.dataset.beacon = ''
        el.tabIndex = id === this.focusCell ? 0 : -1
        el.style.cssText = 'left:' + p.x * 100 + '%;top:' + p.y * 100 + '%;width:' + (this.field.step * 95) + '%'
        this.buttons.set(id, el)
        this.controls.appendChild(el)
      }
    }
    this.root.toggleAttribute('data-live', interactive)
    this.resize()
    this.refresh()
  }

  lock(locked: boolean) {
    this.enabled = !locked
    if (locked) this.cancel()
    this.controls.inert = locked
  }

  refresh() {
    if (!this.chart) return
    this.dirty = true
    if (this.working) this.optics?.place(this.chart)
    const c = this.chart
    this.root.dataset.lit = String(c.lit)
    for (const [id, button] of this.buttons) {
      const i = c.owners[id], line = c.paths.findIndex(path => path.includes(id))
      const point = i < 0 ? 'Glass' : SIGILS[i] + (c.terminal(i, id) ? ' beacon' : ' lens')
      const position = 'row ' + (1 + Math.floor(id / c.puzzle.cols)) + ', column ' + (1 + id % c.puzzle.cols)
      const label = point + ', ' + position + (line < 0 ? '' : ', lit by ' + SIGILS[line])
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label)
      button.toggleAttribute('data-lit', line >= 0)
    }
  }

  private local(event: PointerEvent): Point {
    const rect = this.root.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }

  private down = (event: PointerEvent) => {
    if (!this.enabled || !this.active || event.button !== 0) return
    if (this.touch) return this.cancel()
    if (!event.isPrimary) return
    const at = this.local(event)
    const id = this.field.find(at.x, at.y, false)
    if (id < 0) return
    event.preventDefault()
    this.startAudio()
    this.touch = { id: event.pointerId, at }
    this.root.setPointerCapture(event.pointerId)
    this.root.dataset.drawing = ''
    this.selectFocus(id)
    const result = this.chart.begin(id)
    this.refresh()
    this.change(result, false)
  }

  private motion = (event: PointerEvent) => {
    if (!this.enabled || !this.active) return
    const point = this.local(event)
    this.pointer.x = 2 * point.x - 1
    this.pointer.y = 1 - 2 * point.y
    if (!this.touch || event.pointerId !== this.touch.id) return
    event.preventDefault()
    const last = this.touch.at
    const dx = point.x - last.x, dy = point.y - last.y
    // Some browsers coalesce entire strokes to one event. Sample in glass
    // space, skipping corner grazes, and stop at the first blocked hex.
    const samples = Math.min(120, Math.ceil(Math.hypot(dx, dy) / (this.field.step * 0.2)))
    let modified = false, prev = -1
    for (let j = 1; j <= samples; j++) {
      const id = this.field.find(last.x + dx * j / samples, last.y + dy * j / samples, true)
      if (id < 0 || prev === id) continue
      prev = id
      const action = this.chart.drag(id)
      if (action === 'idle' || action === 'far') continue
      this.change(action, false)
      if (action === 'occupied' || action === 'lens' || action === 'reef') break
      modified = true
      this.selectFocus(id)
    }
    this.touch.at = point
    if (modified) this.refresh()
  }
  private up = (event: PointerEvent) => {
    if (event.pointerId !== this.touch?.id) return
    this.motion(event)
    this.touch = undefined
    this.root.removeAttribute('data-drawing')
    const changed = this.chart.commit()
    this.refresh()
    if (changed) this.change('idle', true)
  }
  private interrupt = (event: PointerEvent) => {
    if (this.touch?.id === event.pointerId) this.cancel()
  }
  cancel = () => {
    if (!this.touch) return
    const id = this.touch.id
    this.touch = undefined
    if (this.root.hasPointerCapture(id)) this.root.releasePointerCapture(id)
    this.root.removeAttribute('data-drawing')
    this.chart.cancel()
    this.refresh()
    this.change('idle', false)
  }

  private selectFocus(id: number) {
    if (!this.buttons.has(id)) return
    const previous = this.buttons.get(this.focusCell)
    if (previous) previous.tabIndex = -1
    this.focusCell = id
    this.buttons.get(id)!.tabIndex = 0
  }

  private keyboardTap = (event: MouseEvent) => {
    if (!this.enabled || !this.active || this.touch || event.detail !== 0) return
    const target = event.target
    if (!(target instanceof HTMLButtonElement) || !target.hasAttribute('data-cell')) return
    this.startAudio()
    const id = Number(target.dataset.cell)
    this.selectFocus(id)
    const action = this.chart.begin(id)
    const changed = this.chart.commit()
    this.refresh()
    this.change(action, changed)
  }

  private navigate = (event: KeyboardEvent) => {
    if (!this.active || !this.enabled || this.touch || event.ctrlKey || event.altKey || event.metaKey) return
    const angles: Record<string, number> = {
      arrowleft: 180, arrowright: 0, arrowup: -90, arrowdown: 90, q: -120, e: -60, z: 120, c: 60,
    }
    const angle = angles[event.key.toLowerCase()]
    if (angle === undefined) return
    event.preventDefault()
    const theta = angle * Math.PI / 180
    const origin = this.field.xy[this.focusCell]
    let best = -1, value = 0.59 * this.field.step
    for (const id of this.chart.adj[this.focusCell]) {
      if (!this.buttons.has(id)) continue
      const p = this.field.xy[id]
      const score = (p.x - origin.x) * Math.cos(theta) + (p.y - origin.y) * Math.sin(theta)
      if (score > value) { value = score; best = id }
    }
    if (best !== -1) {
      this.selectFocus(best)
      this.buttons.get(best)!.focus({ preventScroll: true })
    }
  }

  flash(now: number) { this.lastFlash = now }

  render(now: number, night: boolean, reduced: boolean) {
    const t = reduced ? 0 : now
    if (!this.size || (!this.dirty && (reduced || now - this.frame < 1 / 40))) return
    this.frame = now
    this.dirty = false
    this.glint.x += (this.pointer.x - this.glint.x) * 0.12
    this.glint.y += (this.pointer.y - this.glint.y) * 0.12
    const age = reduced ? 2 : (now - this.lastFlash) / 0.83
    if (this.working) {
      try { this.optics?.render(t, reduced ? 0 : this.glint.x, reduced ? 0 : this.glint.y, night, age) }
      catch { this.fallback() }
    }
    this.ctx.clearRect(0, 0, this.size, this.size)
    drawChart(this.ctx, this.chart, this.size, t, { glass: this.working, guide: this.guide, spark: age })
  }

  destroy() {
    this.dead = true
    this.controller.abort()
    this.observer.disconnect()
    this.optics?.dispose()
    this.root.replaceChildren()
  }
}
