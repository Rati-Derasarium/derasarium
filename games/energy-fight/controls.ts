import { neutralEnergy, type EnergyInput } from '@derasarium/shared'

export class FlightControls {
  readonly controller = new AbortController()
  private pressed = new Set<string>()
  private stick = { x: 0, y: 0 }
  private pointers = new Map<number, string>()
  private knob: HTMLElement
  private enabled = false
  private change: (i: EnergyInput) => void
  constructor(root: HTMLElement, change: (i: EnergyInput) => void) {
    this.change = change
    const options = { signal: this.controller.signal }
    const pad = root.querySelector<HTMLElement>('[data-energy=pad]')!
    this.knob = pad.firstElementChild as HTMLElement
    const key = (e: KeyboardEvent) => {
      if (!this.enabled || e.metaKey || e.altKey || e.ctrlKey || e.repeat) return
      if (
        ![
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'KeyA',
          'KeyS',
          'KeyD',
          'KeyW',
          'Space',
          'ShiftLeft',
          'ShiftRight',
          'KeyJ',
          'KeyK',
        ].includes(e.code)
      )
        return
      if (
        e.code === 'Space' &&
        e.target instanceof HTMLButtonElement &&
        e.target.matches(':focus-visible') &&
        !root.contains(e.target)
      )
        return
      e.preventDefault()
      if (e.type === 'keydown') this.pressed.add(e.code)
      else this.pressed.delete(e.code)
      this.emit()
    }
    window.addEventListener('keydown', key, options)
    window.addEventListener('keyup', key, options)
    window.addEventListener('blur', () => this.reset(), options)
    const move = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect()
      const x = (e.clientX - r.left - r.width / 2) / (r.width * 0.34),
        y = (e.clientY - r.top - r.height / 2) / (r.height * 0.34)
      const m = Math.max(1, Math.hypot(x, y))
      this.stick = { x: x / m, y: y / m }
      this.knob.style.transform = 'translate(' + this.stick.x * 72 + '%,' + this.stick.y * 72 + '%)'
      this.emit()
    }
    for (const target of Array.from(root.querySelectorAll<HTMLElement>('[data-energy]'))) {
      const action = target.dataset.energy!
      target.addEventListener(
        'pointerdown',
        (e) => {
          if (!this.enabled || e.button !== 0 || [...this.pointers.values()].includes(action)) return
          e.preventDefault()
          target.setPointerCapture(e.pointerId)
          this.pointers.set(e.pointerId, action)
          if (target === pad) move(e)
          else this.emit()
        },
        options,
      )
      target.addEventListener(
        'pointermove',
        (e) => {
          if (this.enabled && this.pointers.get(e.pointerId) === 'pad') move(e)
        },
        options,
      )
      const up = (e: PointerEvent) => {
        if (!this.pointers.delete(e.pointerId)) return
        if (target === pad) {
          this.stick = { x: 0, y: 0 }
          this.knob.style.transform = ''
        }
        this.emit()
      }
      for (const event of ['pointerup', 'lostpointercapture', 'pointercancel'] as const)
        target.addEventListener(event, up, options)
      target.addEventListener('contextmenu', (e) => e.preventDefault(), options)
      if (target !== pad)
        target.addEventListener(
          'click',
          (e) => {
            if (!this.enabled || e.detail !== 0) return
            const code = action === 'blink' ? 'KeyK' : 'KeyJ'
            this.pressed.add(code)
            this.emit()
            this.pressed.delete(code)
            this.emit()
          },
          options,
        )
    }
  }
  private emit() {
    if (!this.enabled) return
    const key = (...codes: string[]) => Number(codes.some((k) => this.pressed.has(k)))
    const x = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft')
    const y = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp')
    const buttons = [...this.pointers.values()]
    this.change({
      x: x || this.stick.x,
      y: y || this.stick.y,
      fire: buttons.includes('blast') || !!key('Space', 'KeyJ'),
      blink: buttons.includes('blink') || !!key('ShiftLeft', 'ShiftRight', 'KeyK'),
    })
  }
  reset() {
    this.pressed.clear()
    this.pointers.clear()
    this.knob.style.transform = ''
    this.stick = { x: 0, y: 0 }
    this.change(neutralEnergy())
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
