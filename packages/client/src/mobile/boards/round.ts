import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

export type Side = 1 | 2
export type Outcome = { winner: Side | null; detail: string }
export type RoundActions = {
  paused: boolean
  seed: number
  onFinish: () => void
  onReplay: () => void
  onLibrary: () => void
}

type Banks = Record<Side, number>
type MoveResult = { next: Side; outcome?: Outcome }
type Play = (mover: Side, apply: () => MoveResult | null) => void
type LiveRound = {
  side: Side
  outcome?: Outcome
  banks: Banks
  since: number | null
  rivalDueAtBank: number
}

const rivalDelay = 450

function readBanks(live: LiveRound, now: number): Banks {
  const remaining = { ...live.banks }
  if (live.since !== null) {
    remaining[live.side] = Math.max(0, remaining[live.side] - (now - live.since))
  }
  return remaining
}

export const otherSide = (side: Side): Side => side === 1 ? 2 : 1

export function useRound({ paused, onFinish }: RoundActions, seconds: number, increment: number, rival: (play: Play) => void) {
  const [side, setSide] = useState<Side>(1)
  const [outcome, setOutcome] = useState<Outcome>()
  const [banks, setBanks] = useState<Banks>({ 1: seconds * 1000, 2: seconds * 1000 })
  const live = useRef<LiveRound>({
    side: 1,
    banks: { 1: seconds * 1000, 2: seconds * 1000 },
    since: null,
    rivalDueAtBank: 0,
  }).current

  function finish(result: Outcome) {
    live.outcome = result
    live.since = null
    setOutcome(result)
    onFinish()
  }

  function expire(remaining: Banks) {
    live.banks = remaining
    setBanks(remaining)
    finish({
      winner: otherSide(live.side),
      detail: live.side === 1 ? 'Your clock ran out.' : 'The computer’s clock ran out.',
    })
  }

  function play(mover: Side, apply: () => MoveResult | null) {
    if (live.side !== mover || live.since === null || live.outcome) return
    const remaining = readBanks(live, performance.now())
    if (remaining[mover] <= 0) {
      expire(remaining)
      return
    }
    const move = apply()
    if (!move) return
    if (move.next !== mover && !move.outcome) remaining[mover] += increment * 1000
    live.banks = remaining
    live.side = move.next
    live.since = performance.now()
    if (move.next === 2 && mover === 1) live.rivalDueAtBank = remaining[2] - rivalDelay
    setBanks(remaining)
    setSide(move.next)
    if (move.outcome) finish(move.outcome)
  }

  const tick = useEffectEvent(() => {
    if (live.since === null || live.outcome) return
    const remaining = readBanks(live, performance.now())
    if (remaining[live.side] <= 0) expire(remaining)
    else setBanks(remaining)
  })

  useLayoutEffect(() => {
    if (paused || outcome) return
    live.since = performance.now()
    const timer = window.setInterval(tick, 100)
    return () => {
      window.clearInterval(timer)
      live.banks = readBanks(live, performance.now())
      live.since = null
    }
  }, [live, paused, outcome])

  const playRival = useEffectEvent(() => {
    if (live.side === 2 && live.since !== null && !live.outcome) rival(play)
  })

  useLayoutEffect(() => {
    if (paused || outcome || side !== 2) return
    const remaining = readBanks(live, performance.now())[2]
    const timer = window.setTimeout(playRival, Math.max(0, remaining - live.rivalDueAtBank))
    return () => window.clearTimeout(timer)
  }, [live, outcome, paused, side])

  return { side, banks, outcome, play }
}

export type Round = ReturnType<typeof useRound>
