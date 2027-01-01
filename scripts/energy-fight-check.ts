import assert from 'node:assert/strict'
import {
  createEnergy,
  ENERGY_BLINK,
  ENERGY_BOUNDS,
  ENERGY_BURST_TICKS,
  ENERGY_CHARGE,
  ENERGY_HZ,
  ENERGY_DURATION_MS,
  ENERGY_HEIGHT,
  ENERGY_SHOTS,
  ENERGY_WIDTH,
  isEnergyInput,
  neutralEnergy,
  resetEnergyControls,
  stepEnergy,
  type EnergyState,
} from '@derasarium/shared'
import { pilot } from '../games/energy-fight/pilot'

const rest = neutralEnergy()
const fire = { ...rest, fire: true }
let passes = 0
let failures = 0
function check(label: string, checks: () => void) {
  try {
    checks()
    passes++
    console.log('PASS', label)
  } catch (error) {
    failures++
    console.error('FAIL', label, error)
  }
}
const run = (ticks: number, first = rest, second = rest) => {
  const s = createEnergy(9)
  for (let i = 0; i < ticks; i++) stepEnergy(s, first, second)
  return s
}
function advance(s: EnergyState, ticks: number) {
  for (let i = 0; i < ticks; i++) stepEnergy(s, rest, rest)
}

check('legacy inputs and optional controls validate without coercion', () => {
  assert.ok(isEnergyInput(rest))
  assert.ok(isEnergyInput({ ...rest, aimX: 1, aimY: 0, punch: true, kick: false }))
  assert.ok(isEnergyInput({ ...rest, punch: true }))
  for (const rejected of [
    null, [], { ...rest, fire: 0 }, { ...rest, x: Infinity }, { ...rest, y: -1.01 }, { ...fire, hp: 500 },
    { ...rest, aimX: 1 }, { ...rest, aimY: 0 }, { ...rest, aimX: 0, aimY: NaN },
    { ...rest, aimX: -1.01, aimY: 0 }, { ...rest, aimX: 0, aimY: '0' },
    { ...rest, punch: 1 }, { ...rest, kick: undefined },
  ]) assert.equal(isEnergyInput(rejected), false)
})
check('fighters spawn facing inward and keep the last normalized explicit aim', () => {
  const s = createEnergy(1)
  assert.deepEqual(s.fighters.map(({ x, y, aimX, aimY }) => [x, y, aimX, aimY]), [[450, 540, 1, 0], [1470, 540, -1, 0]])
  stepEnergy(s, { ...rest, aimX: -0.5, aimY: 0.5 }, rest)
  stepEnergy(s, { ...rest, aimX: 0, aimY: 0, x: 1 }, rest)
  assert.ok(Math.abs(s.fighters[0].aimX + Math.SQRT1_2) < 1e-12)
  assert.ok(Math.abs(s.fighters[0].aimY - Math.SQRT1_2) < 1e-12)
})
check('a point-blank tap fires a directional bolt and never becomes a strike', () => {
  const s = createEnergy(1)
  s.fighters[0].x = 1370
  stepEnergy(s, { ...fire, aimX: 0, aimY: -1 }, rest)
  stepEnergy(s, rest, rest)
  assert.equal(s.fighters[0].strike, 0)
  assert.equal(s.fighters[1].hp, 100)
  assert.deepEqual(s.bolts.map(({ power, vx, vy }) => [power, vx, vy]), [[1, 0, -ENERGY_SHOTS[1].speed]])
  advance(s, 20)
  assert.equal(s.fighters[1].hp, 100)
  assert.equal(s.bursts[0].y, 0)
})
check('an approaching opponent takes full damage from a point-blank shot', () => {
  const s = createEnergy(1)
  s.fighters[0].x = 1350
  s.fighters[1].vx = -16
  const approach = { ...rest, x: -1 }
  stepEnergy(s, fire, approach)
  stepEnergy(s, rest, approach)
  assert.equal(s.fighters[1].hp, 100 - ENERGY_SHOTS[1].damage)
  assert.equal(s.fighters[0].strike, 0)
})
check('opposing blasts can both land on the same tick', () => {
  const s = createEnergy(1)
  for (const f of s.fighters) f.hp = 10
  stepEnergy(s, fire, fire)
  for (let i = 0; i < 50 && !s.done; i++) stepEnergy(s, rest, rest)
  assert.equal(s.done, true)
  assert.deepEqual(s.fighters.map((f) => f.hp), [0, 0])
  assert.deepEqual(s.bursts.map((burst) => burst.owner), [0, 1])
})

check('a straight tap damages once, grants meter and leaves a finite burst', () => {
  const s = run(1, fire)
  stepEnergy(s, rest, rest)
  const id = s.bolts[0].id
  for (let i = 0; i < 65 && !s.bursts.length; i++) stepEnergy(s, rest, rest)
  assert.equal(s.fighters[1].hp, 100 - ENERGY_SHOTS[1].damage)
  assert.equal(s.fighters[0].meter, 2 * ENERGY_SHOTS[1].damage)
  assert.deepEqual(s.bursts.map(({ owner, power, radius, age, id: burstId }) => [owner, power, radius, age, burstId]), [[0, 1, ENERGY_SHOTS[1].radius, 0, id]])
  advance(s, ENERGY_BURST_TICKS - 1)
  assert.equal(s.bursts[0].age, 17)
  advance(s, 1)
  assert.deepEqual(s.bursts, [])
  assert.equal(s.fighters[1].hp, 100 - ENERGY_SHOTS[1].damage)
})
check('a near miss detonates at closest approach and deals reduced splash damage', () => {
  const s = createEnergy(1)
  s.fighters[1].y += 95
  stepEnergy(s, fire, rest)
  advance(s, 48)
  assert.ok(s.fighters[1].hp < 100)
  assert.ok(s.fighters[1].hp > 100 - ENERGY_SHOTS[1].damage)
  assert.equal(s.bursts[0].y, 540)
})
check('edge detonation can damage outside the bolt path', () => {
  const s = createEnergy(1)
  s.fighters[1].x = ENERGY_BOUNDS.right
  s.fighters[1].y += 80
  s.bolts.push({ owner: 0, x: ENERGY_WIDTH - 10, y: 540, vx: ENERGY_SHOTS[2].speed, vy: 0, power: 2, id: 2 })
  stepEnergy(s, rest, rest)
  assert.equal(s.bursts[0].x, ENERGY_WIDTH)
  assert.ok(s.fighters[1].hp < 100)
})
check('heavy and Nova build in 20 ticks, with distinct speeds and damage', () => {
  assert.equal(ENERGY_CHARGE, 20)
  const heavy = run(ENERGY_CHARGE, fire)
  const nova = structuredClone(heavy)
  nova.fighters[0].meter = 100
  stepEnergy(heavy, rest, rest)
  stepEnergy(nova, rest, rest)
  assert.equal(heavy.bolts[0].power, 2)
  assert.equal(heavy.bolts[0].vx, ENERGY_SHOTS[2].speed)
  assert.equal(nova.bolts[0].power, 3)
  assert.equal(nova.bolts[0].vx, ENERGY_SHOTS[3].speed)
  assert.equal(nova.fighters[0].meter, 0)
  advance(heavy, 40)
  advance(nova, 40)
  assert.equal(heavy.fighters[1].hp, 100 - ENERGY_SHOTS[2].damage)
  assert.equal(nova.fighters[1].hp, 100 - ENERGY_SHOTS[3].damage)
})
check('directional punch and kick have different reach, damage and recovery', () => {
  const s = createEnergy(1)
  s.fighters[0].x = 1320
  const kick = structuredClone(s)
  const away = structuredClone(s)
  stepEnergy(s, { ...rest, punch: true }, rest)
  stepEnergy(kick, { ...rest, kick: true }, rest)
  stepEnergy(away, { ...rest, kick: true, aimX: -1, aimY: 0 }, rest)
  assert.equal(s.fighters[1].hp, 100)
  assert.equal(kick.fighters[1].hp, 81)
  assert.equal(away.fighters[1].hp, 100)
  assert.equal(s.fighters[0].kicking, false)
  assert.equal(kick.fighters[0].kicking, true)
  assert.ok(kick.fighters[0].cool > s.fighters[0].cool)
  const near = createEnergy(1)
  near.fighters[0].x = 1370
  stepEnergy(near, { ...rest, punch: true }, rest)
  assert.equal(near.fighters[1].hp, 87)
})
check('simultaneous physical knockouts draw', () => {
  const s = createEnergy(1)
  s.fighters[0].x = 1370
  for (const f of s.fighters) f.hp = 13
  stepEnergy(s, { ...rest, punch: true }, { ...rest, kick: true })
  assert.equal(s.done, true)
  assert.deepEqual(s.fighters.map((f) => f.hp), [0, 0])
})
check('blink consumes the newest own bolt and stops at its clamped center without drift', () => {
  const s = createEnergy(1)
  const speed = ENERGY_SHOTS[1].speed
  s.bolts.push(
    { owner: 0, x: 900, y: 395, vx: speed, vy: 0, power: 1, id: 2 },
    { owner: 0, x: 1220, y: 780, vx: speed, vy: 0, power: 1, id: 4 },
    { owner: 1, x: 1300, y: 930, vx: -speed, vy: 0, power: 1, id: 5 },
  )
  stepEnergy(s, { ...rest, blink: true, x: -1 }, rest)
  assert.deepEqual([s.fighters[0].x, s.fighters[0].y, s.fighters[0].vx, s.fighters[0].vy], [1220, 780, 0, 0])
  assert.deepEqual(s.fighters[0].origin, { x: 450, y: 540 })
  assert.deepEqual(s.bolts.map((p) => p.id), [2, 5])
  assert.equal(s.fighters[0].blinkCd, ENERGY_BLINK)
  assert.equal(s.bursts.length, 0)
  const edge = createEnergy(1)
  edge.bolts.push({ owner: 0, x: ENERGY_WIDTH, y: ENERGY_HEIGHT, vx: speed, vy: 0, power: 1, id: 2 })
  stepEnergy(edge, { ...rest, blink: true }, rest)
  assert.deepEqual([edge.fighters[0].x, edge.fighters[0].y], [ENERGY_BOUNDS.right, ENERGY_BOUNDS.bottom])
})
check('a directional blink uses movement or manual aim, avoids a burst and needs a fresh press', () => {
  const s = createEnergy(1)
  const move = { ...rest, aimX: 1, aimY: 0, x: -1, blink: true }
  stepEnergy(s, move, rest)
  assert.equal(s.fighters[0].x, 130)
  s.bolts.push({ owner: 1, x: 145, y: 540, vx: -ENERGY_SHOTS[1].speed, vy: 0, power: 1, id: 3 })
  for (let i = 0; i < ENERGY_BLINK + 1; i++) stepEnergy(s, { ...rest, blink: true }, rest)
  assert.equal(s.fighters[0].x, 130)
  assert.equal(s.fighters[0].hp, 100)
  stepEnergy(s, rest, rest)
  stepEnergy(s, { ...rest, blink: true }, rest)
  assert.equal(s.fighters[0].x, 450)
})
check('reset does not release a held attack', () => {
  const s = run(19, fire)
  resetEnergyControls(s, 0)
  stepEnergy(s, rest, rest)
  assert.deepEqual(s.bolts, [])
})
check('flight accelerates to full speed and stays in bounds', () => {
  const sprint = run(25, { ...rest, x: 1 })
  assert.ok(sprint.fighters[0].vx > 15.9)
  const edge = run(650, { ...rest, x: -1, y: 1 }, { ...rest, x: 1, y: -1 })
  assert.deepEqual(edge.fighters.map(({ x, y }) => [x, y]), [[ENERGY_BOUNDS.left, ENERGY_BOUNDS.bottom], [ENERGY_BOUNDS.right, ENERGY_BOUNDS.top]])
})
const cap = (ENERGY_DURATION_MS * ENERGY_HZ) / 1000
check('90 seconds remains the terminal tick', () => {
  const timeout = run(cap - 1)
  assert.equal(timeout.done, false)
  stepEnergy(timeout, rest, rest)
  stepEnergy(timeout, fire, fire)
  assert.equal(timeout.done, true)
  assert.equal(timeout.tick, cap)
})
for (let stage = 0; stage < 3; stage++) {
  check('deterministic rival ' + stage, () => {
    function duel() {
      const s = createEnergy(stage)
      while (!s.done) stepEnergy(s, fire, pilot(s, stage))
      return s
    }
    const s = duel()
    assert.deepEqual(s, duel())
    assert.ok(s.tick > 0 && s.tick <= cap && s.arena === stage)
  })
}
console.log(['Energy Fight gameplay', passes + ' PASS', failures + ' FAIL'].join(' | '))
process.exitCode = failures ? 1 : 0
