import { BEAM_SECONDS } from './combat'
import type { SkyEvent } from './types'

// Short synthetic impacts. One reusable filtered noise source buffer per fight.
export class ImpactSound {
  private ctx?: AudioContext
  private noise?: AudioBuffer
  private output?: GainNode
  private enabled = true
  unlock() {
    if (!this.enabled || !window.AudioContext) return
    try {
      if (!this.ctx) {
        const ctx = (this.ctx = new AudioContext())
        this.output = ctx.createGain()
        this.output.gain.value = 0.48
        this.output.connect(ctx.destination)
        this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.6), ctx.sampleRate)
        const data = this.noise.getChannelData(0)
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
    } catch {
      this.enabled = false
    }
  }
  set active(value: boolean) {
    this.enabled = value
    if (this.output) this.output.gain.value = value ? 0.48 : 0
  }
  play(type: SkyEvent['type'], owner: number) {
    const c = this.ctx,
      out = this.output,
      noise = this.noise
    if (!this.enabled || !c || !out || !noise) return
    const air = type === 'blink' || type === 'spawn'
    const explosion = type === 'blast' || type === 'ko'
    const beam = type === 'beam'
    const t = c.currentTime
    const sustained = beam && owner === 0
    const duration = sustained ? BEAM_SECONDS : beam ? 0.32 : explosion ? 0.38 : air ? 0.23 : 0.16
    const amp = c.createGain(),
      filter = c.createBiquadFilter(),
      src = c.createBufferSource()
    src.buffer = noise
    src.loop = sustained
    filter.type = explosion ? 'lowpass' : 'bandpass'
    filter.frequency.setValueAtTime(air ? 420 : beam ? 7000 : 4200, t)
    filter.frequency.exponentialRampToValueAtTime(air ? 5200 : beam ? 380 : 110, t + duration)
    amp.gain.setValueAtTime(0.001, t)
    amp.gain.linearRampToValueAtTime(explosion ? 0.85 : 0.49, t + 0.009)
    if (sustained) amp.gain.linearRampToValueAtTime(0.32, t + duration * 0.86)
    amp.gain.exponentialRampToValueAtTime(0.001, t + duration)
    src.connect(filter)
    filter.connect(amp)
    amp.connect(out)
    src.start(t)
    src.stop(t + duration)
    const osc = c.createOscillator(),
      level = c.createGain()
    osc.type = beam ? 'triangle' : 'sine'
    osc.frequency.setValueAtTime(air ? 140 : beam ? 990 : type === 'fire' ? 740 : 190, t)
    osc.frequency.exponentialRampToValueAtTime(
      air ? 1200 : beam ? 58 : type === 'fire' ? 155 : 32,
      t + duration * 0.78,
    )
    level.gain.setValueAtTime(0.001, t)
    level.gain.linearRampToValueAtTime(air || type === 'fire' ? 0.12 : 0.5, t + 0.008)
    level.gain.exponentialRampToValueAtTime(0.001, t + duration)
    osc.connect(level)
    level.connect(out)
    osc.start(t)
    osc.stop(t + duration)
  }
  destroy() {
    if (this.ctx) void this.ctx.close().catch(() => {})
  }
}
