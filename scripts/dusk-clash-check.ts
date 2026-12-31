import assert from 'node:assert/strict'
import {
  createDusk,
  stepDusk,
  neutralDusk,
  isDuskInput,
  resetDuskControls,
  DUSK_DURATION_MS,
  DUSK_HZ,
  type DuskInput,
} from '../packages/shared/src/games/duskClash'
import { clearedArenas, saveArenaWin } from '../games/dusk-clash'
import { rival } from '../games/dusk-clash/rival'

const rest = neutralDusk()
function check(name: string, ok: boolean) {
  assert.ok(ok, name)
  console.log('PASS ' + name)
}
const cap = (DUSK_DURATION_MS * DUSK_HZ) / 1000
function run(n: number, a: Partial<DuskInput>, b: Partial<DuskInput> = {}, distance = 145) {
  const s = createDusk(0)
  s.fighters[1].x = s.fighters[0].x + distance
  for (let i = 0; i < n; i++) stepDusk(s, { ...rest, ...a }, { ...rest, ...b })
  return s
}
check(
  'strict combat controls',
  isDuskInput(rest) &&
    [null, {}, [], { ...rest, x: Infinity }, { ...rest, x: 1.01 }, { ...rest, guard: 0 }, { ...rest, hp: 999 }].every(
      (i) => !isDuskInput(i),
    ),
)
const hit = run(11, { punch: true })
check('jab connects only once during its active window', hit.fighters[1].hp === 92)
check('footwork matters outside jab reach', run(16, { punch: true }, {}, 212).fighters[1].hp === 100)
check('kick reaches past a punch', run(16, { kick: true }, {}, 212).fighters[1].hp === 86)
check('guard absorbs a jab', run(12, { punch: true }, { guard: true }).fighters[1].hp === 100)
check('a dodge evades a punch', run(12, { punch: true }, { dodge: true }).fighters[1].hp === 100)
check('jump evades a kick', run(18, { kick: true }, { jump: true }).fighters[1].hp === 100)
check('special requires a full meter', run(25, { special: true }).fighters[1].hp === 100)
const superHit = run(0, {}, {}, 310)
superHit.fighters[0].meter = 100
for (let i = 0; i < 26; i++) stepDusk(superHit, { ...rest, special: true }, rest)
check('rush spends meter and closes distance', superHit.fighters[0].meter === 0 && superHit.fighters[1].hp === 72)
const combo = run(32, { punch: true, x: 1 })
check('linked hits count and fill the meter', combo.fighters[0].combo >= 2 && combo.fighters[0].meter > 0)
const follow = run(15, { punch: true })
stepDusk(follow, { ...rest, kick: true }, rest)
const cleared = structuredClone(follow)
resetDuskControls(cleared, 0)
for (let i = 0; i < 5; i++) {
  stepDusk(follow, rest, rest)
  stepDusk(cleared, rest, rest)
}
check('buffered kick follows a recovering punch', follow.fighters[0].move === 'kick')
check('disconnect clears the buffered kick', cleared.fighters[0].move === null)
const finish = run(46, { punch: true, x: 1 })
check('third strike becomes a finisher', finish.fighters[0].move === 'finisher' && finish.fighters[1].hp === 64)
resetDuskControls(combo, 0)
check('disconnect releases buttons', !combo.fighters[0].guard && !combo.fighters[0].heldJump)
const draw = run(0, {})
for (const f of draw.fighters) f.hp = 8
for (let i = 0; i < 9; i++) stepDusk(draw, { ...rest, punch: true }, { ...rest, punch: true })
check('double knockout resolves both strikes', draw.done && draw.fighters.every((f) => f.hp === 0))
const walls = run(700, { x: 1 }, { x: 1 })
check(
  'fighters cannot cross or leave stage',
  walls.fighters[1].x <= 1190 && walls.fighters[1].x - walls.fighters[0].x >= 90,
)
const timeout = run(cap - 1, {})
check('live until last tick', !timeout.done)
stepDusk(timeout, rest, rest)
stepDusk(timeout, rest, rest)
check('timeout is terminal', timeout.done && timeout.tick === cap)
for (let arena = 0; arena < 3; arena++) {
  function duel() {
    const s = createDusk(arena)
    while (!s.done) stepDusk(s, { ...rest, x: 1, kick: s.tick % 64 < 29, punch: s.tick % 64 >= 29 }, rival(s))
    return s
  }
  const s = duel()
  assert.deepEqual(s, duel())
  check('deterministic opponent ' + arena, s.arena === arena && s.tick < cap)
}

const records = new Map<string, string>()
const store = {
  getItem: (key: string) => records.get(key) ?? null,
  setItem: (key: string, value: string) => records.set(key, value),
}
const profile = 'first.dusk-clash.v1'
const second = 'second.dusk-clash.v1'
saveArenaWin(store, profile, 2)
saveArenaWin(store, profile, 0)
check('an older tab winning the first arena cannot relock a cleared campaign', clearedArenas(store, profile) === 3)
check('other profiles start with no arena wins', clearedArenas(store, second) === 0)
store.setItem(second, '2')
saveArenaWin(store, second, 0)
check('winning a replay preserves legacy campaign unlocks', clearedArenas(store, second) === 2)
store.setItem(second, '999')
check('invalid legacy progress cannot unlock extra arenas', clearedArenas(store, second) === 1)
