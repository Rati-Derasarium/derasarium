// Side-on world. +Y is up, 1.8 units from boots to hair, center at hips.
export type Point = { x: number; y: number }
export type Action = 'idle' | 'fly' | 'charge' | 'beam' | 'fire' | 'blink' | 'hurt' | 'ko'
export type Fighter = Point & {
  id: number // player 0, enemies 1..3
  vx: number
  vy: number
  aim: Point // persistent normalized direction
  hp: number
  maxHp: number
  action: Action
  progress: number // normalized 0..1 through action
  charge: number // 0..1
}
export type SkyInput = {
  move: Point
  aim?: Point
  fire: boolean
  blink: boolean
}
export type Shot = Point & { id: number; owner: number; vx: number; vy: number }
export type Ray = { owner: number; from: Point; to: Point; life: number } // remaining seconds
export type SkyEvent = Point & {
  type: 'blink' | 'blast' | 'beam' | 'hit' | 'ko' | 'fire' | 'spawn'
  owner: number // attacker, or arriving/defeated fighter
  to?: Point // destination for blink, endpoint for beam
  radius?: number
}
export type SkyState = {
  player: Fighter
  enemies: Fighter[]
  shots: Shot[]
  beams: Ray[]
  events: SkyEvent[] // replaced each step
  time: number // seconds remaining
  kills: number
  combo: number
  warp: Point | null // newest orb or its most recent blast
  blinkCooldown: number // seconds
  result: 'win' | 'loss' | 'timeout' | null
}
