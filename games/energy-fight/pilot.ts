import type { EnergyInput, EnergyState } from '@derasarium/shared'

// Each opponent commits to a direction for a beat. None can see player inputs.
export function pilot(s: EnergyState, stage: number): EnergyInput {
  const [a, b] = s.fighters
  const t = s.tick
  const period = [118, 79, 56][stage]
  const turn = Math.floor(t / period)
  const fire = t % period
  const distance = Math.hypot(a.x - b.x, a.y - b.y)
  const desired = stage === 2 && turn % 3 === 1 ? 100 : stage === 1 ? 420 : 555
  const intendedY = a.y + Math.sin(t / (73 - stage * 20)) * (stage === 0 ? 66 : 127)
  const aim = fire > period - 20
  const danger = s.bolts.some((p) => p.owner === 0 && Math.hypot(b.x - p.x, b.y - p.y) < (stage === 1 ? 146 : 193))
  const dodge = stage > 0 && danger && (stage === 2 || turn % 2 === 0)
  return {
    x: dodge
      ? 0
      : Math.sign(a.x - b.x) * Math.max(-1, Math.min(1, (distance - desired) / 100)) * (0.32 + stage * 0.27),
    y: dodge
      ? b.y > 360
        ? -1
        : 1
      : Math.max(-1, Math.min(1, (intendedY - b.y) / 85)) * (aim ? 0.1 : 0.31 + 0.19 * stage),
    fire: fire > period - (turn % 3 === 2 ? 41 : 9),
    blink: dodge || (stage > 0 && turn % 4 === 1 && fire === 10 && distance > 340),
  }
}
