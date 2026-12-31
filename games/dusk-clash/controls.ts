import { neutralDusk, type DuskInput } from '@derasarium/shared'
const keys: Record<string, string> = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyW: 'jump',
  ArrowUp: 'jump',
  KeyS: 'guard',
  ArrowDown: 'guard',
  KeyJ: 'punch',
  Space: 'punch',
  KeyK: 'kick',
  KeyL: 'special',
  ShiftLeft: 'dodge',
  ShiftRight: 'dodge',
}
export const actions = ['left', 'right', 'jump', 'guard', 'dodge', 'punch', 'kick', 'special'] as const
export class Controls {
  private controller = new AbortController()
  private pressed = new Map<string, string>()
  private enabled = false
  private targets: HTMLButtonElement[]
  private change: (input: DuskInput) => void
  constructor(root: HTMLElement, change: (input: DuskInput) => void) {
    this.change = change
    const options = { signal: this.controller.signal }
    const key = (e: KeyboardEvent) => {
      const action = keys[e.code]
      if (!this.enabled || !action || e.repeat) return
      if (
        e.type === 'keydown' &&
        (e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          (e.code === 'Space' && e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')))
      )
        return
      e.preventDefault()
      if (e.type === 'keydown') this.pressed.set(e.code, action)
      else this.pressed.delete(e.code)
      this.emit()
    }
    window.addEventListener('keydown', key, options)
    window.addEventListener('keyup', key, options)
    window.addEventListener('blur', () => this.reset(), options)
    this.targets = Array.from(root.querySelectorAll('button'))
    for (const button of this.targets) {
      const action = button.dataset.dusk!
      button.addEventListener(
        'pointerdown',
        (e) => {
          if (!this.enabled || e.button !== 0) return
          e.preventDefault()
          button.setPointerCapture(e.pointerId)
          this.pressed.set(String(e.pointerId), action)
          this.emit()
        },
        options,
      )
      const up = (e: PointerEvent) => {
        if (this.pressed.delete(String(e.pointerId))) this.emit()
      }
      for (const event of ['pointerup', 'lostpointercapture', 'pointercancel'] as const)
        button.addEventListener(event, up, options)
      button.addEventListener('contextmenu', (e) => e.preventDefault(), options)
      button.addEventListener(
        'click',
        (e) => {
          if (this.enabled && e.detail === 0) {
            this.pressed.set('assist', action)
            this.emit()
            this.pressed.delete('assist')
            this.emit()
          }
        },
        options,
      )
    }
  }
  private emit() {
    const held = new Set(this.pressed.values())
    for (const b of this.targets) b.classList.toggle('held', held.has(b.dataset.dusk!))
    this.change({
      x: Number(held.has('right')) - Number(held.has('left')),
      guard: held.has('guard'),
      jump: held.has('jump'),
      punch: held.has('punch'),
      kick: held.has('kick'),
      special: held.has('special'),
      dodge: held.has('dodge'),
    })
  }
  private reset() {
    this.pressed.clear()
    for (const b of this.targets) b.classList.remove('held')
    this.change(neutralDusk())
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
