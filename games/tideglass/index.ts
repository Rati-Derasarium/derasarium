import type {
  GameMode, GameModule, GameModuleFactory, GameOverPayload, TideglassErrorPayload,
  TideglassStatePayload, TideglassSubmitPayload,
} from '@derasarium/shared'
import { TideglassEngine } from './engine'
import type { TideglassView } from './view'

export interface TideglassOptions {
  /** Scoped to the signed-in player or local guest. */
  prefix?: string
  onExit?: () => void
  onInvite?: () => void
  onStart?: () => void
  onAbandon?: () => void
  embedded?: boolean
  sound?: boolean
  onToggleSound?: () => void
  /** Supplying a transport disables local levels, hints and practice scoring. */
  submit?: (payload: TideglassSubmitPayload) => void
  sync?: () => void
}

export function preloadTideglass() {
  return import('./view')
}

export class TideglassModule extends EventTarget implements GameModule {
  private host!: HTMLElement
  private preview!: HTMLCanvasElement
  private seed = 0
  private opts: TideglassOptions = {}
  private observer?: ResizeObserver
  private timer?: ReturnType<typeof setTimeout>
  private view?: TideglassView
  private dead = false
  private locked = false
  private frame?: TideglassStatePayload

  configure(options: TideglassOptions) {
    this.opts = options
  }

  init(container: HTMLElement, _mode: GameMode, _socket: WebSocket | null, seed: number) {
    this.host = container
    this.seed = seed
    const engine = new TideglassEngine(seed)
    this.preview = document.createElement('canvas')
    this.preview.width = 1280
    this.preview.height = 720
    this.preview.style.cssText = 'width:100%;height:100%;object-fit:contain'
    this.preview.title = 'Loading Tideglass'
    container.appendChild(this.preview)
    engine.resize(1280, 720)
    this.observer = new ResizeObserver(entries => {
      if (entries.some(e => e.contentRect.width && e.contentRect.height)) engine.resize(1280, 720)
    })
    this.observer.observe(container)
  }

  start() {
    if (this.dead || this.timer !== undefined) return
    this.timer = setTimeout(async () => {
      if (this.dead) return
      try {
        const ctx = this.preview.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#07151f'
          ctx.fillRect(0, 0, 1280, 720)
          ctx.fillStyle = '#ffe8c6'
          ctx.textAlign = 'center'
          ctx.font = '600 24px system-ui'
          ctx.fillText('Loading Tideglass…', 640, 360)
        }
        const { TideglassView } = await preloadTideglass()
        if (this.dead) return
        this.observer?.disconnect()
        this.preview.remove()
        const finish = (detail: GameOverPayload) => this.dispatchEvent(new CustomEvent('gameOver', { detail }))
        this.view = new TideglassView(this.host, this.seed, this.opts, finish)
        this.view.setLocked(this.locked)
        if (this.frame) this.view.receive(this.frame)
      } catch (error) {
        if (this.dead) return
        this.preview.remove()
        this.host.insertAdjacentHTML('beforeend', '<p role="alert">Unable to load Tideglass. Exit and reload to try again.</p>')
        console.error(error)
      }
    }, 0)
  }

  receiveDuel(state: TideglassStatePayload) {
    this.frame = state
    this.view?.receive(state)
  }

  rejectDuel(error: TideglassErrorPayload) {
    this.view?.reject(error)
  }

  setLocked(value: boolean) {
    this.locked = value
    this.view?.setLocked(value)
  }

  setSound(enabled: boolean) {
    this.opts.sound = enabled
    this.view?.setSound(enabled)
  }

  pause() {
    this.view?.pause()
  }

  destroy() {
    this.dead = true
    clearTimeout(this.timer)
    this.observer?.disconnect()
    this.preview?.remove()
    this.view?.destroy()
  }
}

const create: GameModuleFactory = () => new TideglassModule()
export default create
