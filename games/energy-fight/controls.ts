import { ENERGY_HEIGHT, ENERGY_WIDTH, type EnergyInput } from '@derasarium/shared'

type Point = { x: number; y: number }
type Action = 'pad' | 'blast' | 'blink' | 'punch' | 'kick' | 'arena'

const shortcuts = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'Space', 'KeyJ', 'ShiftLeft', 'ShiftRight', 'KeyK', 'KeyF', 'KeyG',
])
const still = { x: 0, y: 0 }
const neutral = { x: 0, y: 0, aimX: 0, aimY: 0, fire: false, blink: false, punch: false, kick: false }

export class FlightControls {
  private controller = new AbortController()
  private pressed = new Set<string>()
  private stick = still
  private aim = still
  private fighter?: Point
  private pointer?: Point
  private blastStart?: Point
  private pointers = new Map<number, Action>()
  private held = new Set<Action>()
  private pad: HTMLElement
  private knob: HTMLElement
  private buttons = new Map<Action, HTMLButtonElement>()
  private previous = neutral
  private enabled = false
  private canvas: HTMLCanvasElement
  private change: (input: EnergyInput, reset?: boolean) => void

  constructor(
    root: HTMLElement,
    canvas: HTMLCanvasElement,
    change: (input: EnergyInput, reset?: boolean) => void,
  ) {
    this.canvas = canvas
    this.change = change
    const options = { signal: this.controller.signal }
    this.pad = root.querySelector<HTMLElement>('[data-energy=pad]')!
    this.knob = this.pad.firstElementChild as HTMLElement

    window.addEventListener('keydown', (e) => this.keyDown(e), options)
    window.addEventListener('keyup', (e) => {
      if (!this.pressed.delete(e.code)) return
      e.preventDefault()
      this.emit()
    }, options)
    window.addEventListener('blur', () => this.reset(), options)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset()
    }, options)

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.enabled && e.pointerType !== 'touch') this.pointAt(e)
    }, options)
    this.canvas.addEventListener('pointerleave', (e) => {
      if (this.pointers.get(e.pointerId) !== 'arena' && e.pointerType !== 'touch') this.pointer = undefined
    }, options)
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || !this.startPointer(e, 'arena', this.canvas)) return
      this.pointAt(e)
    }, options)
    this.bindRelease(this.canvas, options)

    for (const target of Array.from(root.querySelectorAll<HTMLElement>('[data-energy]'))) {
      const action = target.dataset.energy as Action
      if (target instanceof HTMLButtonElement) this.buttons.set(action, target)
      target.addEventListener('pointerdown', (e) => {
        if (!this.startPointer(e, action, target)) return
        if (action === 'pad') this.moveStick(e)
        if (action === 'blast' && e.pointerType !== 'mouse') {
          this.pointer = undefined
          this.blastStart = { x: e.clientX, y: e.clientY }
        }
        this.emit()
      }, options)
      target.addEventListener('pointermove', (e) => {
        const held = this.pointers.get(e.pointerId)
        if (held === 'pad') this.moveStick(e)
        if (held === 'blast') this.aimBlast(e)
        if (held) this.emit()
      }, options)
      this.bindRelease(target, options)
      if (target instanceof HTMLButtonElement) {
        target.addEventListener('click', (e) => {
          if (!this.enabled || e.detail !== 0) return
          this.emit(action)
          this.emit()
        }, options)
      }
    }
  }

  private keyDown(e: KeyboardEvent) {
    if (!this.enabled || !shortcuts.has(e.code) || e.metaKey || e.altKey || e.ctrlKey) return
    if (
      e.target instanceof HTMLElement &&
      (e.target.isContentEditable ||
        e.target.matches('input, select, textarea') ||
        (e.code === 'Space' && e.target.matches('button:focus-visible') && e.target !== this.buttons.get('blast')))
    ) return
    e.preventDefault()
    if (e.repeat) return
    if (e.code.startsWith('Arrow')) this.pointer = undefined
    this.pressed.add(e.code)
    this.emit()
  }

  private startPointer(e: PointerEvent, action: Action, target: HTMLElement) {
    if (!this.enabled || e.button !== 0 || this.held.has(action)) return false
    e.preventDefault()
    target.setPointerCapture(e.pointerId)
    this.pointers.set(e.pointerId, action)
    this.held.add(action)
    return true
  }

  private bindRelease(target: HTMLElement, options: AddEventListenerOptions) {
    const release = (e: PointerEvent) => {
      const action = this.pointers.get(e.pointerId)
      if (!action) return
      if (action === 'pad') this.setStick(still)
      if (action === 'blast') {
        if (e.type === 'pointerup') this.aimBlast(e)
        this.blastStart = undefined
      }
      if (action === 'arena') {
        if (e.type === 'pointerup') this.pointAt(e)
        const r = target.getBoundingClientRect()
        if (e.type !== 'pointerup' || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
          this.pointer = undefined
        }
      }
      this.pointers.delete(e.pointerId)
      this.held.delete(action)
      this.emit()
    }
    target.addEventListener('pointerup', release, options)
    target.addEventListener('pointercancel', release, options)
    target.addEventListener('lostpointercapture', release, options)
    target.addEventListener('contextmenu', (e) => {
      if (this.enabled) e.preventDefault()
    }, options)
  }

  private setStick(stick: Point) {
    if (this.stick.x === stick.x && this.stick.y === stick.y) return
    this.stick = stick
    this.knob.style.transform = `translate(${stick.x * 85}%, ${stick.y * 85}%)`
  }

  private moveStick(e: PointerEvent) {
    const r = this.pad.getBoundingClientRect()
    const x = (e.clientX - r.left - r.width / 2) / (r.width * 0.34)
    const y = (e.clientY - r.top - r.height / 2) / (r.height * 0.34)
    const magnitude = Math.hypot(x, y)
    const limit = Math.max(1, magnitude)
    this.setStick(magnitude > 0.12 ? { x: x / limit, y: y / limit } : still)
  }

  private aimBlast(e: PointerEvent) {
    if (!this.blastStart) return
    this.setAim(e.clientX - this.blastStart.x, e.clientY - this.blastStart.y, 8)
  }

  private pointAt(e: PointerEvent) {
    this.pointer = { x: e.clientX, y: e.clientY }
    this.emit()
  }

  private setAim(x: number, y: number, threshold = 0) {
    const length = Math.hypot(x, y)
    if (length > threshold) this.aim = { x: x / length, y: y / length }
  }

  refreshAim(fighter: Point) {
    this.fighter = fighter
    if (!this.enabled) return
    this.emit()
    return this.aim.x || this.aim.y ? this.aim : undefined
  }

  private emit(pulse?: Action) {
    if (!this.enabled) return
    const key = (code: string) => Number(this.pressed.has(code))
    const has = (action: Action) => action === pulse || this.held.has(action)
    const x = key('KeyD') - key('KeyA')
    const y = key('KeyS') - key('KeyW')
    const ax = key('ArrowRight') - key('ArrowLeft')
    const ay = key('ArrowDown') - key('ArrowUp')
    if (ax || ay) this.setAim(ax, ay)
    else if (this.pointer && this.fighter) {
      const r = this.canvas.getBoundingClientRect()
      if (r.width && r.height) {
        this.setAim(
          ((this.pointer.x - r.left) * ENERGY_WIDTH) / r.width - this.fighter.x,
          ((this.pointer.y - r.top) * ENERGY_HEIGHT) / r.height - this.fighter.y,
          1,
        )
      }
    }
    const next = {
      x: x || y ? x : this.stick.x,
      y: x || y ? y : this.stick.y,
      aimX: this.aim.x,
      aimY: this.aim.y,
      fire: has('blast') || has('arena') || !!(key('Space') || key('KeyJ')),
      blink: has('blink') || !!(key('ShiftLeft') || key('ShiftRight') || key('KeyK')),
      punch: has('punch') || !!key('KeyF'),
      kick: has('kick') || !!key('KeyG'),
    }
    const old = this.previous
    if (next.fire !== old.fire) this.buttons.get('blast')?.toggleAttribute('data-held', next.fire)
    if (next.blink !== old.blink) this.buttons.get('blink')?.toggleAttribute('data-held', next.blink)
    if (next.punch !== old.punch) this.buttons.get('punch')?.toggleAttribute('data-held', next.punch)
    if (next.kick !== old.kick) this.buttons.get('kick')?.toggleAttribute('data-held', next.kick)
    if (
      next.x === old.x && next.y === old.y && next.aimX === old.aimX && next.aimY === old.aimY &&
      next.fire === old.fire && next.blink === old.blink && next.punch === old.punch && next.kick === old.kick
    ) return
    this.previous = next
    this.change(next)
  }

  private reset() {
    this.pressed.clear()
    this.pointers.clear()
    this.held.clear()
    for (const button of this.buttons.values()) button.removeAttribute('data-held')
    this.setStick(still)
    this.aim = still
    this.pointer = undefined
    this.blastStart = undefined
    this.previous = neutral
    this.change(neutral, true)
  }

  setEnabled(value: boolean) {
    if (value === this.enabled) return
    this.enabled = value
    if (!value) this.reset()
  }

  destroy() {
    this.setEnabled(false)
    this.controller.abort()
  }
}
