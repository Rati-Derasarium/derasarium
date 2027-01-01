import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cancelSkyInput, createFight, stepFight } from '../games/energy-fight/sky/combat'
import type { Point, SkyInput, SkyState } from '../games/energy-fight/sky/types'

const idle: SkyInput = {
  move: { x: 0, y: 0 },
  fire: false,
  blink: false,
}

function step(state: SkyState, patch: Partial<SkyInput> = {}, count = 1): void {
  for (let tick = 0; tick < count; tick++) stepFight(state, { ...idle, ...patch })
}

function aimAt(state: SkyState, point: Point): Point {
  return { x: point.x - state.player.x, y: point.y - state.player.y }
}

function point({ x, y }: Point): Point {
  return { x, y }
}

function fireBall(state: SkyState, aim: Point): void {
  step(state, { aim, fire: true })
  step(state)
}

function reachPair(): SkyState {
  const state = createFight()
  const scout = state.enemies[0]!
  scout.hp = 1
  fireBall(state, aimAt(state, scout))
  for (let tick = 0; tick < 20 && state.kills === 0; tick++) step(state)
  assert.equal(state.kills, 1)
  step(state, {}, 40)
  assert.equal(state.enemies.filter(enemy => enemy.hp > 0).length, 2)
  return state
}

function waitForBurst(state: SkyState): Point {
  for (let tick = 0; tick < 150; tick++) {
    const blast = state.events.find(event => event.owner === 0 && event.type === 'blast')
    if (blast) return point(blast)
    step(state)
  }
  assert.fail('Player orb did not burst')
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

test('vertical and diagonal flight reaches the full arena corners independently of aim', () => {
  const state = createFight()
  step(state, { move: { x: -1, y: 1 }, aim: { x: 0, y: -1 } }, 165)
  assert.deepEqual(point(state.player), { x: -18, y: 10 })
  assert.deepEqual(state.player.aim, { x: 0, y: -1 })
})

test('releasing one tick before 1.6 seconds fires an orb on the persistent manual aim', () => {
  const state = createFight()
  step(state, { aim: { x: 0, y: 1 }, fire: true }, 95)
  assert.equal(state.player.charge, 95 / 96)
  assert.equal(state.shots.filter(shot => shot.owner === 0).length, 0)
  assert.equal(state.beams.filter(ray => ray.owner === 0).length, 0)
  step(state)
  const orb = state.shots.find(shot => shot.owner === 0)
  assert.ok(orb)
  assert.equal(orb.vx, 0)
  assert.ok(orb.vy > 0)
  assert.deepEqual(state.player.aim, { x: 0, y: 1 })
})

test('cancelling input drops a charged hold and leaves the encounter clock and cooldown intact', () => {
  const state = createFight()
  step(state, { fire: true }, 95)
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
  assert.ok(!state.events.some(event => event.owner === 0 && (event.type === 'fire' || event.type === 'beam')))
})

test('a released full charge pierces both targets and sustains damage while the aim is held', () => {
  const state = reachPair()
  const pair = state.enemies.filter(enemy => enemy.hp > 0)
  step(state, { fire: true }, 96)
  assert.equal(state.player.charge, 1)
  assert.equal(state.beams.filter(ray => ray.owner === 0).length, 0)
  pair.forEach((enemy, index) => Object.assign(enemy, {
    x: state.player.x + 3 + index * 2, y: state.player.y, vx: 0, vy: 0,
  }))
  step(state, { aim: { x: 1, y: 0 } })
  const ray = state.beams.find(beam => beam.owner === 0)
  assert.ok(ray)
  assert.deepEqual(ray.from, point(state.player))
  assert.deepEqual(ray.to, { x: 18, y: ray.from.y })
  assert.equal(ray.life, 1.2)
  assert.equal(state.events.filter(event => event.type === 'hit' && event.owner === 0).length, 2)
  const health = pair.map(enemy => enemy.hp)
  step(state, {}, 18)
  pair.forEach((enemy, index) => assert.ok(enemy.hp < health[index]!))
})

test('active beam steers, follows the moving fighter, and lasts exactly 72 frames', () => {
  const state = createFight()
  step(state, { fire: true }, 96)
  Object.assign(state.enemies[0]!, { x: -12, y: -8, vx: 0, vy: 0 })
  step(state, { aim: { x: 1, y: 0 } })
  const playerRay = () => state.beams.find(ray => ray.owner === 0)
  assert.equal(playerRay()?.life, 1.2)
  step(state, { aim: { x: 0, y: 1 }, move: { x: 0, y: 1 }, fire: true })
  const steered = playerRay()
  assert.ok(steered)
  assert.deepEqual(steered.from, point(state.player))
  assert.deepEqual(steered.to, { x: state.player.x, y: 10 })
  step(state, { fire: true }, 69)
  assert.ok(playerRay())
  assert.equal(state.player.charge, 0)
  step(state, { fire: true })
  assert.ok(playerRay())
  step(state, { fire: true })
  assert.equal(playerRay(), undefined)
  step(state)
  assert.equal(state.shots.filter(shot => shot.owner === 0).length, 0)
})

test('near-miss blasts damage both close opponents and report a readable burst radius', () => {
  const state = reachPair()
  const pair = state.enemies.filter(enemy => enemy.hp > 0)
  const placeTargets = () => pair.forEach((enemy, index) => Object.assign(enemy, {
    x: state.player.x + 4, y: state.player.y + (index === 0 ? 1.25 : -1.25), vx: 0, vy: 0,
  }))
  const before = pair.map(enemy => enemy.hp)
  placeTargets()
  fireBall(state, { x: 1, y: 0 })
  for (let tick = 0; tick < 20 && !state.events.some(event => event.type === 'blast'); tick++) {
    placeTargets()
    step(state)
  }
  assert.equal(state.events.find(event => event.owner === 0 && event.type === 'blast')?.radius, 2.7)
  pair.forEach((enemy, index) => assert.ok(enemy.hp < before[index]!))
})

test('blink consumes the newest flying orb, bursts at arrival and only triggers once per press', () => {
  const state = createFight()
  fireBall(state, { x: 0, y: 1 })
  step(state, {}, 12)
  fireBall(state, { x: -1, y: 0 })
  const ownShots = state.shots.filter(shot => shot.owner === 0)
  assert.equal(ownShots.length, 2)
  const newest = ownShots[1]!
  const arrival = point(newest)
  assert.deepEqual(state.warp, arrival)
  const from = point(state.player)
  step(state, { blink: true, move: { x: 0, y: -1 } })
  assert.deepEqual(state.events.find(event => event.type === 'blink'), {
    type: 'blink', owner: 0, ...from, to: arrival,
  })
  const blast = state.events.find(event => event.type === 'blast' && event.owner === 0)
  assert.ok(blast)
  assert.deepEqual(point(blast), arrival)
  assert.deepEqual(point(state.player), arrival)
  assert.equal(state.blinkCooldown, 0.48)
  assert.equal(state.warp, null)
  assert.deepEqual(state.shots.filter(shot => shot.owner === 0).map(shot => shot.id), [ownShots[0]!.id])
  for (let tick = 0; tick < 36; tick++) {
    step(state, { blink: true })
    assert.ok(!state.events.some(event => event.type === 'blink'))
  }
  assert.equal(state.warp, null)
  step(state)
  const x = state.player.x
  step(state, { blink: true, move: { x: -1, y: 0 } })
  assert.ok(state.player.x < x - 3.9)
})

test('orb and impact teleports stay at their arrival point with no movement input', () => {
  for (const waitForImpact of [false, true]) {
    const state = createFight()
    fireBall(state, { x: -1, y: 1 })
    if (waitForImpact) waitForBurst(state)
    const arrival = state.warp
    assert.ok(arrival)
    step(state, { blink: true })
    assert.deepEqual(point(state.player), arrival)
    step(state, {}, 18)
    assert.deepEqual(point(state.player), arrival)
  }
})

test('blink uses the actual impact position after a hit and never bursts a consumed blast again', () => {
  const state = createFight()
  const scout = state.enemies[0]!
  fireBall(state, aimAt(state, scout))
  const impact = waitForBurst(state)
  assert.ok(scout.hp < scout.maxHp)
  assert.deepEqual(state.warp, impact)
  step(state, { blink: true })
  assert.deepEqual(state.events.find(event => event.type === 'blink')?.to, impact)
  assert.ok(!state.events.some(event => event.type === 'blast' && event.owner === 0))
  assert.equal(state.warp, null)
})

test('a wall blast at the far corner remains a warp target for 1.15 seconds', () => {
  const state = createFight()
  fireBall(state, aimAt(state, { x: -18, y: 10 }))
  const corner = waitForBurst(state)
  assert.ok(Math.abs(corner.x + 18) < 1e-9)
  assert.ok(Math.abs(corner.y - 10) < 1e-9)
  assert.deepEqual(state.warp, corner)
  step(state, {}, 68)
  assert.deepEqual(state.warp, corner)
  step(state)
  assert.equal(state.warp, null)
})

test('blink reaches the far corner from a recent wall blast', () => {
  const state = createFight()
  fireBall(state, aimAt(state, { x: -18, y: 10 }))
  const corner = waitForBurst(state)
  step(state, { blink: true, move: { x: 1, y: -1 } })
  assert.deepEqual(point(state.player), corner)
  assert.equal(state.warp, null)
})

test('blink travels along a newly released beam when there is no orb target', () => {
  const state = createFight()
  step(state, { fire: true, aim: { x: 0, y: 1 } }, 96)
  step(state, { blink: true })
  const event = state.events.find(item => item.type === 'blink')
  assert.ok(event?.to)
  assert.equal(event.x, event.to.x)
  assert.ok(Math.abs(event.to.y - event.y - 5.4) < 1e-9)
  assert.deepEqual(state.beams.find(ray => ray.owner === 0)?.from, point(state.player))
})

test('active player can finish the entire encounter inside 30 seconds using only ranged attacks', () => {
  const state = createFight()
  let knockouts = 0
  let spawns = 0
  for (let tick = 0; tick < 1800 && !state.result; tick++) {
    const enemy = state.enemies.filter(fighter => fighter.hp > 0)
      .sort((a, b) => Math.hypot(aimAt(state, a).x, aimAt(state, a).y)
        - Math.hypot(aimAt(state, b).x, aimAt(state, b).y))[0]
    const aim = enemy && aimAt(state, enemy)
    const gap = aim ? Math.hypot(aim.x, aim.y) : 0
    const move = aim && gap > 5 ? aim : idle.move
    step(state, { aim, move, fire: tick % 18 < 7 })
    knockouts += state.events.filter(event => event.type === 'ko' && event.owner > 0).length
    spawns += state.events.filter(event => event.type === 'spawn').length
  }
  assert.equal(state.result, 'win')
  assert.equal(state.kills, 3)
  assert.equal(knockouts, 3)
  assert.equal(spawns, 2)
  assert.ok(state.time > 0)
})

test('the scout telegraphs its ranged attack before defeating an idle player', () => {
  const state = createFight()
  let telegraphed = false
  let ranged = false
  for (let tick = 0; tick < 1800 && !state.result; tick++) {
    step(state)
    telegraphed ||= state.enemies[0]?.action === 'charge'
    if (state.events.some(event => event.type === 'fire' && event.owner === 1)) {
      assert.ok(telegraphed)
      ranged = true
    }
  }
  assert.ok(ranged)
  assert.equal(state.result, 'loss')
  assert.equal(state.player.hp, 0)
  assert.equal(state.player.action, 'ko')
})

test('the second wave telegraphs its beam and renders a short enemy ray', () => {
  const state = reachPair()
  const enemy = state.enemies.find(fighter => fighter.id === 3)!
  let telegraphed = false
  for (let tick = 0; tick < 150; tick++) {
    step(state)
    telegraphed ||= enemy.action === 'charge'
    const ray = state.beams.find(beam => beam.owner === enemy.id)
    if (!ray) continue
    assert.ok(telegraphed)
    assert.equal(ray.life, 0.24)
    return
  }
  assert.fail('Second wave enemy did not fire a beam')
})

test('avoiding the rival yields timeout and stepping a finished round does not advance it', () => {
  const state = createFight()
  for (let tick = 0; tick < 1800 && !state.result; tick++) {
    const scout = state.enemies[0]!
    Object.assign(scout, { x: 18, y: 10, vx: 0, vy: 0 })
    step(state)
  }
  assert.equal(state.result, 'timeout')
  assert.equal(state.time, 0)
  step(state, { blink: true, fire: true })
  assert.equal(state.time, 0)
  assert.deepEqual(state.events, [])
})
