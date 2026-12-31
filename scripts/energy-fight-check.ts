import assert from 'node:assert/strict'
import {
  createEnergy,
  ENERGY_CHARGE,
  ENERGY_HZ,
  ENERGY_DURATION_MS,
  isEnergyInput,
  neutralEnergy,
  resetEnergyControls,
  stepEnergy,
} from '@derasarium/shared'
import { pilot } from '../games/energy-fight/pilot'

const rest = neutralEnergy()
const fire = { ...rest, fire: true }
function check(label: string, ok: boolean) {
  assert.ok(ok, label)
  console.log('PASS ' + label)
}
const run = (ticks: number, first = rest, second = rest) => {
  const s = createEnergy(9)
  for (let i = 0; i < ticks; i++) stepEnergy(s, first, second)
  return s
}
check(
  'finite movement and strict button state',
  isEnergyInput(rest) &&
    [null, [], { ...rest, fire: 0 }, { ...rest, x: Infinity }, { ...rest, y: -1.01 }, { ...fire, hp: 500 }].every(
      (i) => !isEnergyInput(i),
    ),
)
const normal = run(1, fire)
stepEnergy(normal, rest, rest)
check('short press fires one bolt', normal.bolts.length === 1 && normal.bolts[0].power === 1)
for (let i = 0; i < 60; i++) stepEnergy(normal, rest, rest)
check(
  'bolt hits only once and builds meter',
  normal.fighters[1].hp === 93 && normal.fighters[0].meter === 14 && !normal.bolts.length,
)
const heavy = run(ENERGY_CHARGE, fire)
stepEnergy(heavy, rest, rest)
check('full charge fires a heavy shot', heavy.bolts[0].power === 2)
const nova = run(ENERGY_CHARGE, fire)
nova.fighters[0].meter = 100
stepEnergy(nova, rest, rest)
check('Nova consumes one full meter', nova.bolts[0].power === 3 && !nova.fighters[0].meter)
const melee = createEnergy(1)
melee.fighters[0].x = 840
for (const f of melee.fighters) f.hp = 13
stepEnergy(melee, fire, fire)
stepEnergy(melee, rest, rest)
check('simultaneous melee knockouts draw', melee.done && melee.fighters.every((f) => f.hp === 0))
const blink = run(1, { ...rest, blink: true })
check('blink without a direction closes distance', blink.fighters[0].x > 560 && blink.fighters[0].phase > 0)
blink.bolts.push({ owner: 1, x: blink.fighters[0].x + 14, y: 360, vx: -14, vy: 0, power: 1, id: 7 })
stepEnergy(blink, rest, rest)
check('a correctly timed blink avoids damage', blink.fighters[0].hp === 100)
for (let i = 0; i < 135; i++) stepEnergy(blink, { ...rest, blink: true }, rest)
check('holding blink does not bypass cooldown', blink.fighters[0].x < 650 && blink.fighters[0].blinkCd === 0)
const disconnected = run(19, fire)
resetEnergyControls(disconnected, 0)
stepEnergy(disconnected, rest, rest)
check('reset does not release a held attack', disconnected.bolts.length === 0)
const edge = run(650, { ...rest, x: -1, y: 1 }, { ...rest, x: 1, y: -1 })
check(
  'flight stays in bounds',
  edge.fighters[0].x > 0 && edge.fighters[0].y < 720 && edge.fighters[1].x < 1280 && edge.fighters[1].y > 0,
)
const cap = (ENERGY_DURATION_MS * ENERGY_HZ) / 1000
const timeout = run(cap - 1)
check('alive one tick before timeout', !timeout.done)
stepEnergy(timeout, rest, rest)
stepEnergy(timeout, fire, fire)
check('90 second cap is terminal', timeout.done && timeout.tick === cap)
for (let stage = 0; stage < 3; stage++) {
  function duel() {
    const s = createEnergy(stage)
    while (!s.done) stepEnergy(s, fire, pilot(s, stage))
    return s
  }
  const s = duel()
  assert.deepEqual(s, duel())
  check('deterministic rival ' + stage, s.tick > 0 && s.tick <= cap && s.arena === stage)
  console.log(
    'Stage',
    stage,
    s.tick,
    s.fighters.map((f) => f.hp),
  )
}
