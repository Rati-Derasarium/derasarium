// Short percussive effects, generated on first interaction. No audio assets.
export class Effects {
  private context?: AudioContext
  private last = [0, 0]
  muted = false
  unlock() {
    if (this.muted || !window.AudioContext) return
    try {
      this.context ??= new AudioContext()
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
    } catch {
      this.muted = true
    }
  }
  play(kind: 'phase' | 'fire' | 'hit', seat: number) {
    const ctx = this.context
    if (!ctx || this.muted || ctx.currentTime - this.last[seat] < 0.06) return
    const t = ctx.currentTime,
      end = t + (kind === 'hit' ? 0.15 : 0.21)
    this.last[seat] = t
    const osc = ctx.createOscillator(),
      gain = ctx.createGain()
    osc.type = kind === 'hit' ? 'triangle' : 'sine'
    osc.frequency.setValueAtTime(kind === 'phase' ? 185 : kind === 'fire' ? 775 : 118, t)
    osc.frequency.exponentialRampToValueAtTime(kind === 'phase' ? 1100 : kind === 'fire' ? 94 : 28, end)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(kind === 'hit' ? 0.27 : 0.07, t + 0.009)
    gain.gain.exponentialRampToValueAtTime(0.0001, end)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(t)
    osc.stop(end)
  }
  destroy() {
    if (this.context) void this.context.close().catch(() => {})
  }
}
