import { neutralDusk, type DuskState } from '@derasarium/shared'

// Each sparring partner commits to a rhythm. They only react to visible moves.
export function rival(s: DuskState) {
  const [you, bot] = s.fighters
  const gap = bot.x - you.x
  const beat = s.tick % [120, 96, 79][s.arena]
  const i = neutralDusk()
  if (s.tick < 90 - s.arena * 28) return i
  const close = gap <= 235
  if (s.arena === 2 && you.move && you.frame >= 4 && s.tick % 180 < 80 && close) {
    if (!bot.cool && gap < 180) i.dodge = true
    else i.guard = true
  } else if (s.arena && beat < 19 && close) i.guard = true
  else if (beat > [108, 80, 73][s.arena]) {
    i.x = gap < 185 ? 1 : 0
  } else {
    i.x = gap > 148 ? -1 : 0
    i.jump = s.arena === 2 && gap > 265 && beat === 30
    i.special = s.arena > 0 && gap < 365 && bot.meter === 100
    if (close && beat > [59, 24, 8][s.arena]) {
      i.kick = gap > 175 || (s.arena === 0 && beat > 96)
      i.punch = !i.kick
    }
  }
  return i
}
