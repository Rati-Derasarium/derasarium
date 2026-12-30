// Short material sounds generated at contact. No music or streamed media.
export class TideSound {
  private context?: AudioContext
  private gate = 0
  enabled = true

  unlock() {
    if (!this.enabled || typeof AudioContext === 'undefined') return
    try {
      this.context ??= new AudioContext()
      if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined)
    } catch { /* A muted WebView can disable the audio device. */ }
  }

  hit(kind: 'click' | 'glass' | 'link' | 'clear' | 'sand') {
    const ctx = this.context
    if (!ctx || !this.enabled || ctx.state !== 'running') return
    const now = ctx.currentTime
    if (now < this.gate && kind === 'glass') return
    this.gate = now + 0.052
    const duration = { click: 0.095, glass: 0.18, link: 0.56, clear: 1.38, sand: 0.14 }[kind]
    const pitch = { click: 367, glass: 1063, link: 739, clear: 552, sand: 124 }[kind]
    const bus = ctx.createGain()
    bus.connect(ctx.destination)
    bus.gain.setValueAtTime(0.0001, now)
    bus.gain.exponentialRampToValueAtTime(0.075, now + 0.005)
    bus.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    for (const [ratio, amplitude] of [[1, 1], [2.71, 0.34], [4.04, 0.12]]) {
      const harmonic = ctx.createOscillator()
      const gain = ctx.createGain()
      harmonic.type = kind === 'sand' ? 'triangle' : 'sine'
      harmonic.frequency.setValueAtTime(pitch * ratio * 1.02, now)
      harmonic.frequency.exponentialRampToValueAtTime(pitch * ratio, now + duration * 0.21)
      gain.gain.value = amplitude
      harmonic.connect(gain).connect(bus)
      harmonic.start(now)
      harmonic.stop(now + duration)
    }
  }

  destroy() {
    void this.context?.close().catch(() => undefined)
  }
}
