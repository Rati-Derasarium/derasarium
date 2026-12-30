import type { AuthoritySnapshot, GameModule, GameMode, GameModuleFactory } from '@derasarium/shared'
import { StackTowerEngine } from './engine'
import { artwork, ready } from './scene-art'
import type { TowerView, SendDrop } from './view'
export const preloadTower = () => {
  if (typeof Image !== 'undefined') artwork()
  return import('./view')
}
export class StackTowerModule extends EventTarget implements GameModule {
  private host!: HTMLElement
  private preview!: HTMLCanvasElement
  private seed = 0
  private observer?: ResizeObserver
  private timer?: ReturnType<typeof setTimeout>
  private view?: TowerView
  private dead = false
  private send?: SendDrop
  private frame?: AuthoritySnapshot
  init(container: HTMLElement, _mode: GameMode, _socket: WebSocket | null, seed: number) {
    this.host = container
    this.seed = seed
    const engine = new StackTowerEngine(seed)
    this.preview = document.createElement('canvas')
    this.preview.width = 1280
    this.preview.height = 720
    this.preview.style.cssText = 'width:100%;height:100%;object-fit:contain'
    container.appendChild(this.preview)
    engine.resize(1280, 720)
    this.observer = new ResizeObserver((entries) => {
      if (entries.some((e) => e.contentRect.width && e.contentRect.height)) engine.resize(1280, 720)
    })
    this.observer.observe(container)
    this.timer = undefined
    this.preview.title = 'Loading skyline'
  }
  connectDuel(send: SendDrop) {
    this.send = send
  }
  receiveDuel(frame: AuthoritySnapshot) {
    this.frame = frame
    this.view?.receive(frame)
  }
  start() {
    if (this.dead || this.timer !== undefined) return
    this.timer = setTimeout(async () => {
      if (this.dead) return
      try {
        const loading = preloadTower()
        const { sky } = artwork()
        const ctx = this.preview.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#07141e'
          ctx.fillRect(0, 0, 1280, 720)
          if (ready(sky)) ctx.drawImage(sky, 0, 0, 1280, 720)
          ctx.fillStyle = '#fff5db'
          ctx.textAlign = 'center'
          ctx.font = '600 24px system-ui'
          ctx.fillText('Loading skyline…', 640, 365)
        }
        const { TowerView } = await loading
        if (this.dead) return
        this.preview.remove()
        this.observer?.disconnect()
        this.view = new TowerView(
          this.host,
          this.seed,
          (detail) => this.dispatchEvent(new CustomEvent('gameOver', { detail })),
          this.send,
        )
        if (this.frame) this.view.receive(this.frame)
      } catch (error) {
        if (!this.dead) {
          this.host.insertAdjacentHTML(
            'beforeend',
            '<p role="alert">Unable to load the skyline. Exit and reload to try again.</p>',
          )
          console.error(error)
        }
      }
    }, 0)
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
const create: GameModuleFactory = () => new StackTowerModule()
export default create
