import type { Point, SkyInput, SkyState } from './types'
import { cancelSkyInput } from './combat'
import type { View } from './view'

type Button = 'punch' | 'kick' | 'blink' | 'fire'
type Pointer = Point & { action: Button | 'pad' | 'stage'; el: HTMLElement }
const bindings: Record<string, Button> = {
  Space: 'fire',
  KeyJ: 'fire',
  KeyK: 'blink',
  ShiftLeft: 'blink',
  ShiftRight: 'blink',
  KeyF: 'punch',
  KeyG: 'kick',
}
const moveKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const delta = (to: Point, from: Point) => ({ x: to.x - from.x, y: from.y - to.y })

export class Controls {
  private keys = new Set<string>()
  private edges = new Set<Button>()
  private pointers = new Map<number, Pointer>()
  private mouse?: Point
  private touchTarget = false
  started = false
  private drag?: Point
  private pad = { x: 0, y: 0 }
  private stick: HTMLElement
  private abort = new AbortController()
  enabled = false
  private readonly state: SkyState
  private readonly view: View
  constructor(host: HTMLElement, stage: HTMLCanvasElement, state: SkyState, view: View) {
    this.state = state
    this.view = view
    const options = { signal: this.abort.signal }
    const pad = host.querySelector<HTMLElement>('[data-key="pad"]')!
    this.stick = pad.querySelector('i')!
    const center = (target: HTMLElement) => {
      const r = target.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    const update = (e: PointerEvent) => {
      if (!this.enabled) return
      const held = this.pointers.get(e.pointerId)
      if (held?.action === 'pad') {
        const d = delta(e, held),
          len = Math.max(1, Math.hypot(d.x, d.y))
        const amount = Math.min(1, len / (pad.clientWidth * 0.32))
        this.pad = { x: (d.x / len) * amount, y: (d.y / len) * amount }
        this.stick.style.transform = 'translate(' + this.pad.x * 80 + '%,' + -this.pad.y * 80 + '%)'
      } else if (held?.action === 'fire') {
        const d = delta(e, held)
        if (Math.hypot(d.x, d.y) > 6) this.drag = d
      } else if (held?.action === 'stage' || (e.target === stage && e.pointerType !== 'touch')) {
        const r = stage.getBoundingClientRect()
        this.touchTarget = e.pointerType === 'touch'
        this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top }
        this.drag = undefined
      }
    }
    const up = (e: PointerEvent) => {
      const held = this.pointers.get(e.pointerId)
      if (!held) return
      if (e.type === 'pointerup') update(e)
      this.pointers.delete(e.pointerId)
      delete held.el.dataset.active
      if (held.action === 'pad') {
        this.pad = { x: 0, y: 0 }
        this.stick.style.transform = ''
      }
      if ((held.action === 'fire' || held.action === 'stage') && e.type !== 'pointerup') {
        this.edges.delete('fire')
        cancelSkyInput(state)
      }
    }
    const wire = (el: HTMLElement, action: Pointer['action']) => {
      el.addEventListener(
        'pointerdown',
        (e) => {
          if (!this.enabled || e.button !== 0) return
          e.preventDefault()
          const firing = action === 'fire' || action === 'stage'
          if (
            [...this.pointers.values()].some(
              (p) => p.action === action || (firing && (p.action === 'fire' || p.action === 'stage')),
            )
          )
            return
          this.started = true
          el.setPointerCapture(e.pointerId)
          this.pointers.set(e.pointerId, {
            action,
            el,
            ...(action === 'pad' ? center(el) : { x: e.clientX, y: e.clientY }),
          })
          if (action !== 'pad') this.edges.add(action === 'stage' ? 'fire' : action)
          if (firing) {
            this.mouse = undefined
            this.drag = undefined
          }
          el.dataset.active = ''
          update(e)
        },
        options,
      )
      el.addEventListener('pointermove', update, options)
      for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
        el.addEventListener(kind, up, options)
      if (action !== 'pad' && action !== 'stage') {
        el.addEventListener(
          'click',
          (e) => {
            if (this.enabled && e.detail === 0) {
              this.started = true
              this.edges.add(action)
            }
          },
          options,
        )
      }
    }
    wire(stage, 'stage')
    wire(pad, 'pad')
    for (const key of ['fire', 'blink', 'punch', 'kick'] as const)
      wire(host.querySelector<HTMLElement>('[data-key="' + key + '"]')!, key)
    stage.addEventListener('contextmenu', (e) => e.preventDefault(), options)
    stage.addEventListener(
      'pointerleave',
      (e) => {
        if (e.pointerType !== 'touch' && !this.pointers.has(e.pointerId)) this.mouse = undefined
      },
      options,
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          !this.enabled ||
          e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          (!moveKeys.includes(e.code) && !bindings[e.code])
        )
          return
        if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
        e.preventDefault()
        if (e.repeat) return
        this.started = true
        this.keys.add(e.code)
        if (e.code.startsWith('Arrow')) {
          this.mouse = undefined
          this.drag = undefined
        }
        const action = bindings[e.code]
        if (action) this.edges.add(action)
      },
      options,
    )
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), options)
    window.addEventListener('blur', () => this.clear(), options)
  }
  clear() {
    this.keys.clear()
    this.edges.clear()
    this.pointers.forEach((p) => delete p.el.dataset.active)
    this.pointers.clear()
    this.pad = { x: 0, y: 0 }
    this.stick.style.transform = ''
    this.mouse = this.drag = undefined
    cancelSkyInput(this.state)
  }
  sample(): SkyInput {
    const key = (code: string) => Number(this.keys.has(code))
    const arrows = { x: key('ArrowRight') - key('ArrowLeft'), y: key('ArrowUp') - key('ArrowDown') }
    const move = { x: key('KeyD') - key('KeyA'), y: key('KeyW') - key('KeyS') }
    const aim =
      arrows.x || arrows.y ? arrows : this.mouse ? delta(this.mouse, this.view.at(this.state.player)) : this.drag
    const active = new Set(this.edges)
    for (const p of this.pointers.values())
      if (p.action !== 'pad') active.add(p.action === 'stage' ? 'fire' : p.action)
    for (const code of this.keys) if (bindings[code]) active.add(bindings[code])
    // Keep a released tap until the simulation consumes its press and release.
    if (this.touchTarget && !active.has('fire')) this.mouse = undefined
    this.edges.clear()
    return {
      move: move.x || move.y ? move : this.pad,
      aim,
      fire: active.has('fire'),
      kick: active.has('kick'),
      punch: active.has('punch'),
      blink: active.has('blink'),
    }
  }
  destroy() {
    this.clear()
    this.abort.abort()
  }
}
