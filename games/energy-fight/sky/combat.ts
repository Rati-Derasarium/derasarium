import type { Action, Fighter, Point, Ray, Shot, SkyInput, SkyState } from './types'

export const ARENA = { x: 18, y: 10 } as const
export const CHARGE_SECONDS = 1.6
export const BEAM_SECONDS = 1.2
export const BLINK_COOLDOWN = 0.48

const TICK_RATE = 60
const DT = 1 / TICK_RATE
const ROUND_TICKS = 30 * TICK_RATE
const CHARGE_TICKS = Math.round(CHARGE_SECONDS * TICK_RATE)
const BEAM_TICKS = Math.round(BEAM_SECONDS * TICK_RATE)
const WARP_BLAST_TICKS = Math.round(1.15 * TICK_RATE)
const ENEMY_BEAM_LIFE = 0.24
const BURST_RADIUS = 2.7
const RIGHT = { x: 1, y: 0 }
const STOP = { x: 0, y: 0 }

type Pose = { action: Action; duration: number; remaining: number }
type Attack = { kind: 'shot' | 'beam'; duration: number; remaining: number }
type Motion = {
  pose?: Pose
  enemyAttack?: Attack
  nextAttack: number
  attackCount: number
}
type PlayerBeam = { until: number; hitAt: Map<number, number> }
type Runtime = {
  tick: number
  bodies: Map<number, Motion>
  blinkHeld: boolean
  hold: number
  suppressFire: boolean
  fireAt: number
  released?: { beam: boolean; aim: Point }
  playerBeam?: PlayerBeam
  warp?: { shotId: number } | { expiresAt: number }
  waveAt: number
  comboUntil: number
  nextShotId: number
}

const runtimes = new WeakMap<SkyState, Runtime>()

function position(point: Point): Point {
  return { x: point.x, y: point.y }
}

function difference(to: Point, from: Point): Point {
  return { x: to.x - from.x, y: to.y - from.y }
}

function dot(a: Point, b: Point): number {
  return a.x * b.x + a.y * b.y
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function unit(point: Point): Point | undefined {
  const length = Math.hypot(point.x, point.y)
  if (length > 0.001 && Number.isFinite(length)) return { x: point.x / length, y: point.y / length }
}

function project(origin: Point, aim: Point, length: number): Point {
  return { x: origin.x + aim.x * length, y: origin.y + aim.y * length }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function edgeDistance(origin: Point, aim: Point): number {
  const x = aim.x === 0 ? Infinity : (Math.sign(aim.x) * ARENA.x - origin.x) / aim.x
  const y = aim.y === 0 ? Infinity : (Math.sign(aim.y) * ARENA.y - origin.y) / aim.y
  return Math.max(0, Math.min(x, y))
}

function bounded(point: Point): Point {
  return { x: clamp(point.x, -ARENA.x, ARENA.x), y: clamp(point.y, -ARENA.y, ARENA.y) }
}

function addFighter(runtime: Runtime, id: number, x: number, y: number, maxHp: number): Fighter {
  runtime.bodies.set(id, { nextAttack: runtime.tick + 30 + id * 13, attackCount: 0 })
  return {
    id, x, y, hp: maxHp, maxHp, vx: 0, vy: 0,
    aim: id === 0 ? position(RIGHT) : { x: -1, y: 0 },
    action: 'idle', progress: 0, charge: 0,
  }
}

export function createFight(): SkyState {
  const runtime: Runtime = {
    tick: 0,
    bodies: new Map(),
    blinkHeld: false,
    hold: 0,
    suppressFire: false,
    fireAt: 0,
    waveAt: Infinity,
    comboUntil: 0,
    nextShotId: 1,
  }
  const state: SkyState = {
    player: addFighter(runtime, 0, -2, 0.3, 100),
    enemies: [addFighter(runtime, 1, 2, 0.3, 88)],
    shots: [], beams: [], events: [], time: ROUND_TICKS / TICK_RATE,
    kills: 0, combo: 0, warp: null, blinkCooldown: 0, result: null,
  }
  runtimes.set(state, runtime)
  return state
}

function motion(runtime: Runtime, fighter: Fighter): Motion {
  return runtime.bodies.get(fighter.id)!
}

function setPose(body: Motion, action: Action, duration: number): void {
  body.pose = { action, duration, remaining: duration }
}

function rivals(state: SkyState, owner: number): Fighter[] {
  return (owner === 0 ? state.enemies : [state.player]).filter(fighter => fighter.hp > 0)
}

function hit(
  state: SkyState, runtime: Runtime, target: Fighter, owner: number,
  damage: number, direction: Point, force: number, lift = 0,
): void {
  if (target.hp <= 0) return
  const body = motion(runtime, target)
  if (target.id === 0 && body.pose?.action === 'blink' && body.pose.remaining > 0.05) return

  target.hp = Math.max(0, target.hp - damage)
  target.vx = direction.x * force
  target.vy = direction.y * force + lift
  target.charge = 0
  if (body.enemyAttack) {
    body.enemyAttack = undefined
    body.nextAttack = runtime.tick + 35
  }
  state.events.push({ type: 'hit', owner, ...position(target) })
  if (owner === 0) {
    state.combo++
    runtime.comboUntil = runtime.tick + TICK_RATE
  }

  if (target.hp > 0) {
    setPose(body, 'hurt', 0.14 + force * 0.007)
    return
  }

  setPose(body, 'ko', 0.5)
  state.events.push({ type: 'ko', owner: target.id, ...position(target) })
  if (target.id === 0) {
    state.result = 'loss'
    return
  }

  state.kills++
  if (state.kills === 1) runtime.waveAt = runtime.tick + 40
  if (state.kills === 3) state.result = 'win'
}

function makeRay(fighter: Fighter, life: number): Ray {
  const from = position(fighter)
  const to = bounded(project(from, fighter.aim, edgeDistance(from, fighter.aim)))
  return { owner: fighter.id, from, to, life }
}

function onRay(target: Fighter, ray: Ray, aim: Point): boolean {
  const along = dot(difference(target, ray.from), aim)
  const nearest = project(ray.from, aim, clamp(along, 0, distance(ray.from, ray.to)))
  return along >= 0 && distance(nearest, target) <= 1.06
}

function fireEnemyBeam(state: SkyState, runtime: Runtime, fighter: Fighter): void {
  const ray = makeRay(fighter, ENEMY_BEAM_LIFE)
  state.beams.push(ray)
  state.events.push({ type: 'beam', owner: fighter.id, ...ray.from, to: ray.to })
  setPose(motion(runtime, fighter), 'beam', ENEMY_BEAM_LIFE)

  for (const target of rivals(state, fighter.id)) {
    if (onRay(target, ray, fighter.aim)) hit(state, runtime, target, fighter.id, 21, fighter.aim, 11)
  }
}

function updatePlayerBeam(state: SkyState, runtime: Runtime, beam: PlayerBeam): void {
  const player = state.player
  const ticksLeft = beam.until - runtime.tick
  const ray = makeRay(player, ticksLeft / TICK_RATE)
  state.beams.push(ray)
  if (ticksLeft === BEAM_TICKS) {
    state.events.push({ type: 'beam', owner: player.id, ...ray.from, to: ray.to })
  }

  // Pulse each target independently so steering onto a new rival connects immediately.
  for (const target of rivals(state, player.id)) {
    if (runtime.tick < (beam.hitAt.get(target.id) ?? 0) || !onRay(target, ray, player.aim)) continue
    hit(state, runtime, target, player.id, 7, player.aim, 1.5)
    beam.hitAt.set(target.id, runtime.tick + 6)
  }
}

function launchShot(state: SkyState, runtime: Runtime, fighter: Fighter, aim = fighter.aim): void {
  const speed = fighter.id === 0 ? 18 : 13
  const start = bounded(project(fighter, aim, Math.min(0.85, edgeDistance(fighter, aim))))
  const shot = {
    id: runtime.nextShotId++, owner: fighter.id, ...start,
    vx: aim.x * speed, vy: aim.y * speed,
  }
  state.shots.push(shot)
  if (fighter.id === 0) {
    runtime.warp = { shotId: shot.id }
    state.warp = start
  }
  state.events.push({ type: 'fire', owner: fighter.id, ...start })
  const body = motion(runtime, fighter)
  if (body.pose?.action !== 'hurt' && body.pose?.action !== 'blink') setPose(body, 'fire', 0.14)
}

function clearWarp(state: SkyState, runtime: Runtime): void {
  runtime.warp = undefined
  state.warp = null
}

function burst(state: SkyState, runtime: Runtime, shot: Shot, center: Point, direction: Point): void {
  if (runtime.warp && 'shotId' in runtime.warp && runtime.warp.shotId === shot.id) {
    runtime.warp = { expiresAt: runtime.tick + WARP_BLAST_TICKS }
    state.warp = center
  }
  const radius = shot.owner === 0 ? BURST_RADIUS : 1.8
  state.events.push({ type: 'blast', owner: shot.owner, ...center, radius })
  for (const target of rivals(state, shot.owner)) {
    const gap = distance(center, target)
    if (gap > radius) continue
    const damage = shot.owner === 0 ? Math.round(33 - (gap / radius) * 17) : Math.round(18 - (gap / radius) * 9)
    hit(state, runtime, target, shot.owner, damage, unit(difference(target, center)) ?? direction, 8, 1.7)
  }
}

function updateShots(state: SkyState, runtime: Runtime): void {
  state.shots = state.shots.filter(shot => {
    if (state.result) return false
    const direction = unit({ x: shot.vx, y: shot.vy }) ?? RIGHT
    const step = Math.hypot(shot.vx, shot.vy) * DT
    const edge = edgeDistance(shot, direction)
    const length = Math.min(step, edge)
    const trigger = shot.owner === 0 ? 1.45 : 0.93
    let impact = edge <= step ? edge : Infinity

    for (const target of rivals(state, shot.owner)) {
      const offset = difference(target, shot)
      const along = dot(offset, direction)
      const across = Math.abs(offset.x * direction.y - offset.y * direction.x)
      if (across > trigger) continue
      const halfChord = Math.sqrt(trigger * trigger - across * across)
      if (along + halfChord < 0 || along - halfChord > length) continue
      impact = Math.min(impact, clamp(along, 0, length))
    }

    if (impact <= length) {
      burst(state, runtime, shot, bounded(project(shot, direction, impact)), direction)
      return false
    }

    Object.assign(shot, bounded(project(shot, direction, length)))
    if (runtime.warp && 'shotId' in runtime.warp && runtime.warp.shotId === shot.id) {
      state.warp = position(shot)
    }
    return true
  })
}

function blink(state: SkyState, runtime: Runtime, movement: Point): void {
  const fighter = state.player
  const from = position(fighter)
  const direction = unit(movement) ?? fighter.aim
  let consumed: Shot | undefined

  const warpTarget = state.warp
  if (warpTarget) {
    const warp = runtime.warp
    if (warp && 'shotId' in warp) {
      consumed = state.shots.find(shot => shot.id === warp.shotId)
      state.shots = state.shots.filter(shot => shot !== consumed)
    }
    Object.assign(fighter, warpTarget)
    clearWarp(state, runtime)
  } else if (runtime.playerBeam) {
    const travel = Math.min(5.4, edgeDistance(fighter, fighter.aim))
    Object.assign(fighter, bounded(project(fighter, fighter.aim, travel)))
  } else {
    Object.assign(fighter, bounded(project(fighter, direction, 4)))
  }

  const travel = warpTarget ? STOP : unit(difference(fighter, from)) ?? direction
  fighter.vx = travel.x * 10
  fighter.vy = travel.y * 10
  setPose(motion(runtime, fighter), 'blink', 0.15)
  state.blinkCooldown = BLINK_COOLDOWN
  const arrival = position(fighter)
  state.events.push({ type: 'blink', owner: fighter.id, ...from, to: arrival })
  if (consumed) burst(state, runtime, consumed, arrival, unit({ x: consumed.vx, y: consumed.vy }) ?? direction)
}

function playerInput(state: SkyState, runtime: Runtime, input: SkyInput): boolean {
  const player = state.player
  const aim = input.aim && unit(input.aim)
  if (aim) player.aim = aim

  if (runtime.playerBeam || runtime.suppressFire) {
    runtime.suppressFire = input.fire
  } else if (input.fire) {
    runtime.hold = Math.min(CHARGE_TICKS, runtime.hold + 1)
  } else if (runtime.hold > 0) {
    runtime.released = { beam: runtime.hold >= CHARGE_TICKS, aim: position(player.aim) }
    runtime.hold = 0
  }
  player.charge = runtime.hold / CHARGE_TICKS

  const release = runtime.released
  if (release && runtime.tick >= runtime.fireAt) {
    if (release.beam) {
      runtime.playerBeam = { until: runtime.tick + BEAM_TICKS, hitAt: new Map() }
    } else {
      launchShot(state, runtime, player, release.aim)
    }
    runtime.released = undefined
    runtime.fireAt = runtime.tick + 13
  }

  const blinked = input.blink && !runtime.blinkHeld && state.blinkCooldown <= 0
  runtime.blinkHeld = input.blink
  if (blinked) blink(state, runtime, input.move)
  return blinked
}

function enemyMovement(state: SkyState, runtime: Runtime, enemy: Fighter): Point {
  const body = motion(runtime, enemy)
  const offset = difference(state.player, enemy)
  const gap = Math.hypot(offset.x, offset.y)
  const facing = unit(offset) ?? enemy.aim
  const attack = body.enemyAttack
  if (attack) {
    attack.remaining -= DT
    if (attack.remaining > 0.23) enemy.aim = facing
    enemy.charge = clamp(1 - attack.remaining / attack.duration, 0, 1)
    if (attack.remaining <= 0) {
      if (attack.kind === 'shot') launchShot(state, runtime, enemy)
      else fireEnemyBeam(state, runtime, enemy)
      body.enemyAttack = undefined
      enemy.charge = 0
      body.nextAttack = runtime.tick + (enemy.id === 1 ? 63 : 86)
    }
    return STOP
  }
  if (body.pose) return STOP

  enemy.aim = facing
  if (runtime.tick >= body.nextAttack && gap <= 9.5) {
    const kind = enemy.id === 3 && body.attackCount % 2 === 0 ? 'beam' : 'shot'
    const duration = kind === 'beam' ? 0.7 : 0.54
    body.enemyAttack = { kind, remaining: duration, duration }
    body.attackCount++
    enemy.charge = 0
    return STOP
  }

  const preferred = enemy.id === 1 ? 4.3 : enemy.id === 2 ? 3.8 : 5.5
  const approach = clamp((gap - preferred) / 1.85, -0.9, 1)
  const circle = enemy.id === 1 ? 0.14 : enemy.id === 2 ? -0.31 : 0.42
  return { x: facing.x * approach - facing.y * circle, y: facing.y * approach + facing.x * circle }
}

function integrate(fighter: Fighter, body: Motion, movement: Point): void {
  let blend = 0.24
  let speed = fighter.id === 0 ? 10.4 : 8.5
  if (body.pose?.action === 'hurt' || body.pose?.action === 'ko') {
    blend = 0.065
    speed = 0
  } else if (body.pose?.action === 'blink') {
    blend = 0.11
  } else if (body.enemyAttack) {
    speed = 0
  }

  const length = Math.hypot(movement.x, movement.y)
  const direction = Number.isFinite(length) ? movement : STOP
  const maxLength = Number.isFinite(length) ? Math.max(1, length) : 1
  fighter.vx += (direction.x * speed / maxLength - fighter.vx) * blend
  fighter.vy += (direction.y * speed / maxLength - fighter.vy) * blend
  const next = { x: fighter.x + fighter.vx * DT, y: fighter.y + fighter.vy * DT }
  Object.assign(fighter, bounded(next))
  if (next.x !== fighter.x) fighter.vx = 0
  if (next.y !== fighter.y) fighter.vy = 0
}

function updateAction(fighter: Fighter, body: Motion, beamTicksLeft = 0): void {
  const pose = body.pose
  if (pose) {
    fighter.action = pose.action
    fighter.progress = clamp(1 - pose.remaining / pose.duration, 0, 1)
  } else if (beamTicksLeft > 0) {
    fighter.action = 'beam'
    fighter.progress = 1 - beamTicksLeft / BEAM_TICKS
  } else if (fighter.charge > 0 || body.enemyAttack) {
    fighter.action = 'charge'
    fighter.progress = fighter.charge
  } else {
    fighter.action = Math.hypot(fighter.vx, fighter.vy) > 0.5 ? 'fly' : 'idle'
    fighter.progress = 0
  }
}

function spawnWave(state: SkyState, runtime: Runtime): void {
  const player = state.player
  const direction = player.x > 0 ? -1 : 1
  const y = clamp(player.y, -ARENA.y + 1.6, ARENA.y - 1.35)
  const pair = [
    addFighter(runtime, 2, player.x + direction * 4.35, y + 1.35, 102),
    addFighter(runtime, 3, player.x + direction * 6.15, y - 1.6, 92),
  ]
  for (const enemy of pair) {
    enemy.aim = unit(difference(player, enemy)) ?? enemy.aim
    state.enemies.push(enemy)
    state.events.push({ type: 'spawn', owner: enemy.id, ...position(enemy) })
  }
}

export function cancelSkyInput(state: SkyState): void {
  const runtime = runtimes.get(state)!
  runtime.hold = 0
  runtime.released = undefined
  runtime.blinkHeld = false
  runtime.suppressFire = false
  state.player.charge = 0
}

export function stepFight(state: SkyState, input: SkyInput): void {
  state.events = []
  if (state.result) return
  const runtime = runtimes.get(state)!
  runtime.tick++
  state.time = (ROUND_TICKS - runtime.tick) / TICK_RATE
  state.blinkCooldown = Math.max(0, state.blinkCooldown - DT)
  if (runtime.tick > runtime.comboUntil) state.combo = 0
  if (runtime.tick === runtime.waveAt) spawnWave(state, runtime)
  if (runtime.warp && 'expiresAt' in runtime.warp && runtime.tick >= runtime.warp.expiresAt) clearWarp(state, runtime)
  if (runtime.playerBeam && runtime.tick >= runtime.playerBeam.until) runtime.playerBeam = undefined

  state.beams = state.beams.filter(ray => ray.owner !== 0 && (ray.life -= DT) > 0)
  for (const body of runtime.bodies.values()) {
    if (body.pose && (body.pose.remaining -= DT) <= 0) body.pose = undefined
  }
  state.enemies = state.enemies.filter(enemy => enemy.hp > 0 || motion(runtime, enemy).pose)
  const blinked = playerInput(state, runtime, input)
  const playerBody = motion(runtime, state.player)
  if (!state.result && !blinked) integrate(state.player, playerBody, input.move)
  if (!state.result && runtime.playerBeam) updatePlayerBeam(state, runtime, runtime.playerBeam)

  for (const enemy of state.enemies) {
    if (state.result) break
    const move = enemy.hp > 0 ? enemyMovement(state, runtime, enemy) : STOP
    integrate(enemy, motion(runtime, enemy), move)
  }
  if (!state.result) updateShots(state, runtime)

  // Resolve poses after damage so hits and knockouts are visible that frame.
  updateAction(state.player, playerBody, runtime.playerBeam ? runtime.playerBeam.until - runtime.tick : 0)
  for (const enemy of state.enemies) updateAction(enemy, motion(runtime, enemy))
  if (!state.result && runtime.tick >= ROUND_TICKS) state.result = 'timeout'
  if (state.result) clearWarp(state, runtime)
}
