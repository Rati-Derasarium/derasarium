// Light catching on small wave crests, salt spray and a rotating lantern.
// Screen projections refer to the lighthouse and waterline in scene-art.ts.
// Keep the entire effect optional and leave the scene still in reduced motion.
export class Coast {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private frame = -1
  private width = 0
  private height = 0
  private observer: ResizeObserver

  constructor(host: HTMLElement) {
    this.canvas = document.createElement('canvas')
    this.canvas.setAttribute('aria-hidden', 'true')
    this.canvas.className = 'tg-air'
    this.ctx = this.canvas.getContext('2d')!
    host.append(this.canvas)
    this.observer = new ResizeObserver(() => {
      const w = host.clientWidth, h = host.clientHeight, aspect = w / h
      if (!w || !h || aspect < 1.5 || aspect >= 2.1) {
        this.width = 0
        this.canvas.width = this.canvas.height = 1
        return
      }
      const scale = Math.min(1.75, 2050 / w, window.devicePixelRatio || 1)
      this.width = this.canvas.width = Math.round(w * scale)
      this.height = this.canvas.height = Math.round(h * scale)
    })
    this.observer.observe(host)
  }

  draw(now: number, night: boolean, reduced: boolean, lit: number) {
    const ctx = this.ctx, w = this.width, h = this.height
    if (!w || (reduced && this.frame === -1) || now - this.frame < 1 / 30) return
    ctx.clearRect(0, 0, w, h)
    this.frame = reduced ? -1 : now
    if (reduced) return
    const focus = night ? 0.34 : 0.30
    const color = night ? '#99dbff' : '#ffdc96'
    ctx.fillStyle = color
    // Short highlights with varying wavelengths. Their apparent size and
    // speed increase towards the foreground.
    for (let i = 0; i < 310; i++) {
      const depth = (i * 0.67539) % 1
      const a = (i * 0.3987 % 1) - 0.5
      const u = (night ? 0.623 : 0.611) + depth * depth * 0.267
      const phase = i * 3.51 + now * (2.3 + depth * 1.55)
      const v = focus + a * (0.058 + depth * 0.267) + 0.003 * Math.cos(phase)
      if (v < 0.228 + depth * 0.063) continue
      const shine = Math.cos(phase + Math.sin(v * 34 + now))
      if (shine < 0.38) continue
      ctx.globalAlpha = (shine - 0.38) * (1 - 1.8 * Math.abs(a))
      ctx.fillRect(v * w, (u + Math.sin(phase) * 0.003 * depth) * h, (0.001 + 0.008 * depth) * w, Math.max(0.68, h * depth * 0.0018))
    }
    // A fresh plume of sea spray rises from the rock and drifts downwind.
    ctx.fillStyle = '#e2fbff'
    for (let i = 0; i < 120; i++) {
      const f = (now / 3.6 + i * 0.0034) % 1
      const wave = Math.sin(Math.PI * f)
      const speed = 0.012 + (i * 0.425 % 1) * 0.045
      const x = 0.229 + f * speed
      const y = 0.719 - wave * (i * 0.93 % 1) * 0.071 + 0.006 * Math.cos(i)
      ctx.globalAlpha = wave * (night ? 0.26 : 0.31)
      ctx.fillRect(x * w, y * h, w * 0.00079, h * 0.00148)
    }
    const strength = Math.pow(Math.max(0, Math.cos(now * .86)), 8) * .48 + .12 + lit * .22
    const x = w * .154, y = h * .319
    const glow = ctx.createRadialGradient(x, y, 0, x, y, .082 * h)
    glow.addColorStop(0, '#fff6cf')
    glow.addColorStop(.22, '#ffad50b0')
    glow.addColorStop(1, '#ff8e3c00')
    ctx.globalAlpha = strength
    ctx.fillStyle = glow
    ctx.fillRect(x - h * .082, y - h * .082, h * .164, h * .164)
    ctx.globalAlpha = 1
  }

  destroy() {
    this.observer.disconnect()
    this.canvas.remove()
  }
}
