import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cancelSkyInput, createFight, stepFight } from '../games/energy-fight/sky/combat'
import type { Point, SkyInput, SkyState } from '../games/energy-fight/sky/types'

const idle: SkyInput = {
  move: { x: 0, y: 0 },
  fire: false,
  blink: false,
  punch: false,
  kick: false,
}

function step(state: SkyState, patch: Partial<SkyInput> = {}, count = 1): void {
  for (let tick = 0; tick < count; tick++) stepFight(state, { ...idle, ...patch })
}

function aimAt(state: SkyState, point: Point): Point {
  return { x: point.x - state.player.x, y: point.y - state.player.y }
}

test('start and reset produce the same initial encounter and an exact fixed-step clock', () => {
  const state = createFight()
  const snapshot = createFight()
  assert.deepEqual(state, snapshot)
  assert.equal(state.time, 30)
  assert.equal(state.enemies.length, 1)
  step(state, {}, 60)
  assert.equal(state.time, 29)
  assert.deepEqual(createFight(), snapshot)
})

test('vertical and diagonal flight uses a bounded independent movement vector', () => {
  const state = createFight()
  step(state, { move: { x: -1, y: 1 }, aim: { x: 0, y: -1 } }, 100)
  assert.equal(state.player.x, -13)
  assert.equal(state.player.y, 6)
  assert.deepEqual(state.player.aim, { x: 0, y: -1 })
})

test('a short release fires on the persistent aim and preserves the chosen direction', () => {
  const state = createFight()
  const enemy = state.enemies[0]!
  const startingHp = enemy.hp
  step(state, { aim: { x: 0, y: 1 }, fire: true }, 33)
  assert.equal(state.shots.length, 0)
  assert.equal(state.beams.length, 0)
  step(state)
  assert.equal(state.shots.length, 1)
  assert.equal(state.shots[0]!.vx, 0)
  assert.ok(state.shots[0]!.vy > 0)
  assert.deepEqual(state.player.aim, { x: 0, y: 1 })
  step(state, {}, 17)
  assert.equal(enemy.hp, startingHp)
})

test('cancelling input drops a charged hold and leaves the encounter clock and cooldown intact', () => {
  const state = createFight()
  step(state, { fire: true }, 34)
  step(state, { fire: true, blink: true, move: { x: -1, y: 0 } })
  const { time, blinkCooldown } = state
  const { hp } = state.player
  assert.equal(state.player.charge, 1)
  cancelSkyInput(state)
  assert.equal(state.player.charge, 0)
  assert.equal(state.time, time)
  assert.equal(state.blinkCooldown, blinkCooldown)
  assert.equal(state.player.hp, hp)
  step(state)
  assert.ok(!state.events.some(event => event.type === 'fire' || event.type === 'beam'))
  assert.equal(state.shots.length, 0)
  assert.equal(state.beams.length, 0)
})

test('fully charged beams wait for release and pierce both targets', () => {
  const state = createFight()
  const scout = state.enemies[0]!
  scout.hp = 1
  step(state, { fire: true }, 34)
  assert.equal(state.player.charge, 1)
  assert.equal(state.beams.length, 0)
  step(state)
  assert.equal(state.kills, 1)
  step(state, {}, 40)
  const pair = state.enemies.filter(enemy => enemy.hp > 0)
  assert.equal(pair.length, 2)
  step(state, { fire: true }, 34)
  pair.forEach((enemy, index) => Object.assign(enemy, {
    x: state.player.x + 3 + index * 2, y: state.player.y, vx: 0, vy: 0,
  }))
  const origin = { x: state.player.x, y: state.player.y }
  step(state, { aim: { x: 1, y: 0 } })
  assert.equal(state.beams.length, 1)
  assert.deepEqual(state.beams[0]!.from, origin)
  assert.deepEqual(state.beams[0]!.to, { x: 13, y: origin.y })
  assert.equal(state.events.filter(event => event.type === 'hit' && event.owner === 0).length, 2)
  assert.ok(state.beams[0]!.life >= 0.2)
})

test('near-miss blasts damage both close opponents and report a readable burst radius', () => {
  const state = createFight()
  state.enemies[0]!.hp = 1
  step(state, { fire: true }, 34)
  step(state)
  step(state, {}, 40)
  const pair = state.enemies.filter(enemy => enemy.hp > 0)
  pair.forEach((enemy, index) => Object.assign(enemy, {
    x: 2.3, y: state.player.y + (index === 0 ? 1.25 : -1.25), vx: 0, vy: 0,
  }))
  const before = pair.map(enemy => enemy.hp)
  step(state, { fire: true })
  step(state, { aim: { x: 1, y: 0 } })
  let blast
  for (let tick = 0; tick < 16 && !blast; tick++) {
    blast = state.events.find(event => event.type === 'blast' && event.owner === 0)
    if (!blast) step(state)
  }
  assert.equal(blast?.radius, 2.7)
  pair.forEach((enemy, index) => assert.ok(enemy.hp < before[index]!))
})

test('blink targets an outgoing shot, remains edge-triggered, and dashes on movement otherwise', () => {
  const state = createFight()
  step(state, { fire: true, aim: { x: 0, y: 1 } })
  step(state)
  const shot = state.shots[0]!
  const shotPosition = { x: shot.x, y: shot.y }
  const from = { x: state.player.x, y: state.player.y }
  step(state, { blink: true, move: { x: -1, y: 0 } })
  assert.deepEqual(state.events.find(event => event.type === 'blink'), {
    type: 'blink', owner: 0, ...from, to: shotPosition,
  })
  for (let tick = 0; tick < 37; tick++) {
    step(state, { blink: true })
    assert.ok(!state.events.some(event => event.type === 'blink' && event.owner === 0))
  }
  step(state)
  const x = state.player.x
  step(state, { blink: true, move: { x: -1, y: 0 } })
  assert.ok(state.player.x < x - 3.9)
})

test('blink can travel along the current beam with both segment endpoints', () => {
  const state = createFight()
  step(state, { fire: true, aim: { x: 0, y: 1 } }, 34)
  step(state, { blink: true })
  const event = state.events.find(item => item.type === 'blink')
  assert.equal(event?.x, -2)
  assert.equal(event.y, 0.3)
  assert.equal(event.to?.x, -2)
  assert.ok(event.to.y > 5.6)
})

test('melee rush stays on aim, punches stay edge-triggered, and a chained kick launches', () => {
  const state = createFight()
  const scout = state.enemies[0]!
  step(state, { punch: true, aim: { x: 0, y: 1 } }, 6)
  assert.equal(scout.hp, scout.maxHp)
  assert.equal(state.player.x, -2)
  step(state, {}, 10)
  step(state, { punch: true, aim: aimAt(state, scout) }, 12)
  assert.equal(state.combo, 1)
  assert.ok(scout.hp < scout.maxHp)
  const afterPunch = scout.hp
  step(state, { punch: true }, 13)
  assert.equal(scout.hp, afterPunch)
  step(state, { kick: true, aim: aimAt(state, scout) }, 5)
  assert.equal(state.combo, 2)
  assert.ok(scout.hp < afterPunch - 29)
  assert.ok(scout.vy > 3)
})

test('active player can finish the entire encounter inside 30 seconds', () => {
  const state = createFight()
  let knockouts = 0
  let spawns = 0
  for (let tick = 0; tick < 1800 && !state.result; tick++) {
    const enemy = state.enemies.filter(fighter => fighter.hp > 0)
      .sort((a, b) => Math.hypot(aimAt(state, a).x, aimAt(state, a).y)
        - Math.hypot(aimAt(state, b).x, aimAt(state, b).y))[0]
    const aim = enemy && aimAt(state, enemy)
    const gap = aim ? Math.hypot(aim.x, aim.y) : 0
    const move = aim && gap > 3 ? aim : idle.move
    step(state, { aim, move, fire: tick % 43 < 34, blink: gap > 5, punch: tick % 22 === 3, kick: tick % 44 === 18 })
    knockouts += state.events.filter(event => event.type === 'ko' && event.owner > 0).length
    spawns += state.events.filter(event => event.type === 'spawn').length
  }
  assert.equal(state.result, 'win')
  assert.equal(state.kills, 3)
  assert.equal(knockouts, 3)
  assert.equal(spawns, 2)
  assert.ok(state.time > 0)
})

test('an idle player sees a telegraph and then loses to the scout', () => {
  const state = createFight()
  let telegraphed = false
  for (let tick = 0; tick < 1800 && !state.result; tick++) {
    step(state)
    telegraphed ||= state.enemies[0]?.action === 'charge'
  }
  assert.ok(telegraphed)
  assert.equal(state.result, 'loss')
  assert.equal(state.player.hp, 0)
  assert.equal(state.player.action, 'ko')
})

test('avoiding the rival yields timeout and stepping a finished round does not advance it', () => {
  const state = createFight()
  for (let tick = 0; tick < 1800 && !state.result; tick++) {
    const scout = state.enemies[0]!
    Object.assign(scout, { x: 12, y: 5, vx: 0, vy: 0 })
    step(state)
  }
  assert.equal(state.result, 'timeout')
  assert.equal(state.time, 0)
  step(state, { blink: true, punch: true, fire: true })
  assert.equal(state.time, 0)
  assert.deepEqual(state.events, [])
})
