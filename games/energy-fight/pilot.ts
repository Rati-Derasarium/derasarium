import type { EnergyInput, EnergyState } from '@derasarium/shared'

// Each rival fires in bursts and reacts to the arena state only.
export function pilot(s: EnergyState, stage: number): EnergyInput {
  const [a, b] = s.fighters
  const t = s.tick
  const period = [104, 72, 53][stage]
  const turn = Math.floor(t / period)
  const beat = t % period
  const dx = a.x - b.x
  const dy = a.y - b.y
  const distance = Math.hypot(dx, dy)
  const approach = stage === 2 && turn % 3 === 1
  const desired = approach ? 125 : stage === 1 ? 540 : 710
  const intendedY = a.y + Math.sin(t / (73 - stage * 20)) * (stage === 0 ? 96 : 146)
  const aiming = beat > period - 27
  const danger = s.bolts.some((p) => p.owner === 0 && Math.hypot(b.x - p.x, b.y - p.y) < (stage === 1 ? 174 : 223))
  const dodge = stage > 0 && danger && (stage === 2 || turn % 2 === 0)
  const shotTime = distance / 26
  const lead = [0, 0.32, 0.64][stage] * shotTime
  const aimX = dx + a.vx * lead
  const aimY = dy + a.vy * lead + Math.sin(turn + stage) * (stage === 0 ? 65 : 28)
  const aimLength = Math.hypot(aimX, aimY) || 1
  return {
    x: dodge ? 0 : Math.sign(dx) * Math.max(-1, Math.min(1, (distance - desired) / 130)) * (0.35 + stage * 0.27),
    y: dodge ? (b.y > 540 ? -1 : 1) : Math.max(-1, Math.min(1, (intendedY - b.y) / 110)) * (aiming ? 0.1 : 0.33 + 0.19 * stage),
    aimX: aimX / aimLength,
    aimY: aimY / aimLength,
    fire: beat > period - (turn % 3 === 2 ? 27 : 8),
    blink: dodge || (stage > 0 && turn % 4 === 1 && beat === 10 && distance > 440),
    punch: distance < 110 && (stage > 0 || beat < 8),
    kick: distance >= 110 && distance < 160 && stage > 0,
  }
}
