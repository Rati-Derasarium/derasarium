import type { Action, Fighter, Point, Shot, SkyInput, SkyState } from './types'

const DT = 1 / 60
const ROUND_TICKS = 30 * 60
const BEAM_TICKS = 34
const BEAM_LIFE = 0.24
const BURST_RADIUS = 2.7
const MELEE_RANGE = 2.4
const VIEW_EDGE = { x: 13, y: 6 }
const RIGHT = { x: 1, y: 0 }
const STOP = { x: 0, y: 0 }

type Strike = 'punch' | 'kick'
type EnemyAttack = 'rush' | 'shot' | 'beam'
type Pose = { action: Action; duration: number; remaining: number }
type Attack = { kind: EnemyAttack; duration: number; remaining: number }
type Motion = {
  pose?: Pose
  melee?: { aim: Point; type: Strike; remaining: number; lunge: number }
  enemyAttack?: Attack
  nextAttack: number
  attackCount: number
}
type Runtime = {
  tick: number
  bodies: Map<number, Motion>
  previous: Pick<SkyInput, 'blink' | 'punch' | 'kick'>
  queuedStrike?: { type: Strike; expires: number }
  hold: number
  fireAt: number
  released?: { beam: boolean; aim: Point }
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
  const x = (-origin.x + Math.sign(aim.x) * VIEW_EDGE.x) / aim.x
  const y = (-origin.y + Math.sign(aim.y) * VIEW_EDGE.y) / aim.y
  return Math.min(aim.x === 0 ? Infinity : x, aim.y === 0 ? Infinity : y)
}

function place(fighter: Fighter, point: Point): void {
  fighter.x = clamp(point.x, -VIEW_EDGE.x, VIEW_EDGE.x)
  fighter.y = clamp(point.y, -VIEW_EDGE.y, VIEW_EDGE.y)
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
    previous: { blink: false, punch: false, kick: false },
    hold: 0,
    fireAt: 0,
    waveAt: Infinity,
    comboUntil: 0,
    nextShotId: 1,
  }
  const state: SkyState = {
    player: addFighter(runtime, 0, -2, 0.3, 100),
    enemies: [addFighter(runtime, 1, 2, 0.3, 88)],
    shots: [], beams: [], events: [], time: 30,
    kills: 0, combo: 0, blinkCooldown: 0, result: null,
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
  body.melee = undefined
  if (body.enemyAttack) {
    body.enemyAttack = undefined
    body.nextAttack = runtime.tick + 35
  }
  state.events.push({ type: 'hit', owner, ...position(target) })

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

function beam(state: SkyState, runtime: Runtime, fighter: Fighter, aim = fighter.aim): void {
  const from = position(fighter)
  const length = Math.min(32, edgeDistance(from, aim))
  const to = project(from, aim, length)
  state.beams.push({ owner: fighter.id, from, to, life: BEAM_LIFE })
  state.events.push({ type: 'beam', owner: fighter.id, ...from, to })
  showShot(motion(runtime, fighter), 'beam', BEAM_LIFE)

  for (const target of rivals(state, fighter.id)) {
    const offset = difference(target, from)
    const along = dot(offset, aim)
    const nearest = project(from, aim, clamp(along, 0, length))
    if (along >= 0 && distance(nearest, target) <= 1.06) {
      hit(state, runtime, target, fighter.id, fighter.id === 0 ? 50 : 21, aim, 11)
    }
  }
}

function showShot(body: Motion, action: 'beam' | 'fire', duration: number): void {
  if (body.melee || body.pose?.action === 'hurt' || body.pose?.action === 'blink') return
  setPose(body, action, duration)
}

function launchShot(state: SkyState, runtime: Runtime, fighter: Fighter, aim = fighter.aim): void {
  const speed = fighter.id === 0 ? 24 : 13
  const start = project(fighter, aim, Math.min(0.85, edgeDistance(fighter, aim)))
  state.shots.push({
    id: runtime.nextShotId++, owner: fighter.id, ...start,
    vx: aim.x * speed, vy: aim.y * speed,
  })
  state.events.push({ type: 'fire', owner: fighter.id, ...start })
  showShot(motion(runtime, fighter), 'fire', 0.14)
}

function burst(state: SkyState, runtime: Runtime, shot: Shot, center: Point, direction: Point): void {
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
      burst(state, runtime, shot, project(shot, direction, impact), direction)
      return false
    }

    Object.assign(shot, project(shot, direction, length))
    return true
  })
}

function blink(state: SkyState, runtime: Runtime, movement: Point): void {
  const fighter = state.player
  const from = position(fighter)
  const ownShot = state.shots.filter(shot => shot.owner === fighter.id).at(-1)
  const ownBeam = state.beams.filter(ray => ray.owner === fighter.id).at(-1)
  const direction = unit(movement) ?? fighter.aim

  if (ownShot) {
    place(fighter, ownShot)
  } else if (ownBeam) {
    const along = unit(difference(ownBeam.to, ownBeam.from)) ?? fighter.aim
    const range = distance(ownBeam.from, ownBeam.to)
    const progress = dot(difference(fighter, ownBeam.from), along)
    place(fighter, project(ownBeam.from, along, clamp(progress + 5.4, 0, range)))
  } else {
    place(fighter, project(fighter, direction, 4))
  }

  const travel = unit(difference(fighter, from)) ?? direction
  fighter.vx = travel.x * 10
  fighter.vy = travel.y * 10
  const body = motion(runtime, fighter)
  body.melee = undefined
  setPose(body, 'blink', 0.15)
  state.blinkCooldown = 0.48
  state.events.push({ type: 'blink', owner: fighter.id, ...from, to: position(fighter) })
}

function melee(
  state: SkyState, runtime: Runtime, fighter: Fighter, type: Strike, rush: boolean,
): void {
  const body = motion(runtime, fighter)
  const aim = position(fighter.aim)
  let lunge = 0

  if (rush) {
    let reachable = Infinity
    for (const target of rivals(state, fighter.id)) {
      const offset = difference(target, fighter)
      const along = dot(offset, aim)
      const across = Math.abs(offset.x * aim.y - offset.y * aim.x)
      if (along > 0 && along <= 5.05 && across <= 0.95) reachable = Math.min(reachable, along)
    }
    if (Number.isFinite(reachable)) lunge = clamp(reachable - 1.56, 0, fighter.id === 0 ? 3.45 : 2.35)
  }

  const duration = type === 'punch' ? 0.22 : 0.33
  body.melee = { aim, type, lunge, remaining: lunge > 0 ? 0.083 : 0.05 }
  setPose(body, type, duration)
  state.events.push({ type, owner: fighter.id, ...position(fighter), to: project(fighter, aim, lunge + 1.5) })
}

function finishMelee(state: SkyState, runtime: Runtime, fighter: Fighter): void {
  const body = motion(runtime, fighter)
  const strike = body.melee
  if (!strike) return

  if (strike.lunge > 0) {
    const drift = strike.lunge * Math.min(1, DT / strike.remaining)
    place(fighter, project(fighter, strike.aim, drift))
    strike.lunge -= drift
    fighter.vx = strike.aim.x * 5
    fighter.vy = strike.aim.y * 5
  }

  strike.remaining -= DT
  if (strike.remaining > 0.00001) return
  body.melee = undefined

  const kick = strike.type === 'kick'
  const chain = fighter.id === 0 ? Math.min(state.combo, 3) : 0
  let connected = false
  for (const target of rivals(state, fighter.id)) {
    const offset = difference(target, fighter)
    const along = dot(offset, strike.aim)
    const across = Math.abs(offset.x * strike.aim.y - offset.y * strike.aim.x)
    if (along < -0.12 || along > MELEE_RANGE || across > (kick ? 1.12 : 0.87)) continue
    connected = true
    const damage = fighter.id === 0 ? (kick ? 29 + 4 * chain : 16 + 2 * chain) : (kick ? 17 : 12)
    hit(state, runtime, target, fighter.id, damage, strike.aim, kick ? 12 + chain : 5, kick ? 5 : 0.9)
  }

  if (connected && fighter.id === 0) {
    state.combo++
    runtime.comboUntil = runtime.tick + 60
  }
}

function playerInput(state: SkyState, runtime: Runtime, input: SkyInput): void {
  const player = state.player
  const body = motion(runtime, player)
  const aim = input.aim && unit(input.aim)
  if (aim) player.aim = aim

  const strike = input.kick && !runtime.previous.kick ? 'kick' : input.punch && !runtime.previous.punch ? 'punch' : undefined
  if (strike) runtime.queuedStrike = { type: strike, expires: runtime.tick + 10 }

  if (input.fire) {
    runtime.hold = Math.min(BEAM_TICKS, runtime.hold + 1)
  } else if (runtime.hold > 0) {
    runtime.released = { beam: runtime.hold >= BEAM_TICKS, aim: position(player.aim) }
    runtime.hold = 0
  }
  player.charge = runtime.hold / BEAM_TICKS

  const release = runtime.released
  if (release && runtime.tick >= runtime.fireAt) {
    if (release.beam) beam(state, runtime, player, release.aim)
    else launchShot(state, runtime, player, release.aim)
    runtime.released = undefined
    runtime.fireAt = runtime.tick + 13
  }

  if (input.blink && !runtime.previous.blink && state.blinkCooldown <= 0) {
    blink(state, runtime, input.move)
  }

  const buffered = runtime.queuedStrike
  if (buffered && buffered.expires < runtime.tick) runtime.queuedStrike = undefined
  else if (buffered && !body.melee && (body.pose?.remaining ?? 0) <= 0.08) {
    melee(state, runtime, player, buffered.type, true)
    runtime.queuedStrike = undefined
  }

  runtime.previous = { blink: input.blink, punch: input.punch, kick: input.kick }
}

function enemyMovement(state: SkyState, runtime: Runtime, enemy: Fighter): Point {
  const body = motion(runtime, enemy)
  const player = state.player
  const offset = difference(player, enemy)
  const gap = Math.hypot(offset.x, offset.y)
  const facing = unit(offset) ?? enemy.aim
  const attack = body.enemyAttack
  if (attack) {
    attack.remaining -= DT
    if (attack.remaining > 0.23) enemy.aim = facing
    enemy.charge = clamp(1 - attack.remaining / attack.duration, 0, 1)
    if (attack.remaining <= 0) {
      if (attack.kind === 'rush') melee(state, runtime, enemy, 'kick', true)
      else if (attack.kind === 'shot') launchShot(state, runtime, enemy)
      else beam(state, runtime, enemy)
      body.enemyAttack = undefined
      enemy.charge = 0
      body.nextAttack = runtime.tick + (enemy.id === 1 ? 63 : 86)
    }
    return STOP
  }
  if (body.pose) return STOP

  enemy.aim = facing
  const rhythm: EnemyAttack[] = enemy.id === 1 ? ['rush', 'shot'] : enemy.id === 2 ? ['rush', 'shot', 'rush'] : ['beam', 'shot']
  const kind = rhythm[body.attackCount % rhythm.length]!
  const reach = kind === 'rush' ? 4.6 : 9.5
  if (runtime.tick >= body.nextAttack && gap <= reach) {
    const duration = kind === 'rush' ? 0.39 : kind === 'shot' ? 0.54 : 0.7
    body.enemyAttack = { kind, remaining: duration, duration }
    body.attackCount++
    enemy.charge = 0
    return STOP
  }

  const preferred = enemy.id === 1 ? 2.25 : enemy.id === 2 ? 3 : 5.5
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
  } else if (body.melee || body.enemyAttack) {
    speed = 0
  }

  const length = Math.hypot(movement.x, movement.y)
  const direction = Number.isFinite(length) ? movement : STOP
  const maxLength = Number.isFinite(length) ? Math.max(1, length) : 1
  fighter.vx += (direction.x * speed / maxLength - fighter.vx) * blend
  fighter.vy += (direction.y * speed / maxLength - fighter.vy) * blend
  const next = { x: fighter.x + fighter.vx * DT, y: fighter.y + fighter.vy * DT }
  place(fighter, next)
  if (next.x !== fighter.x) fighter.vx = 0
  if (next.y !== fighter.y) fighter.vy = 0
}

function updateAction(fighter: Fighter, body: Motion): void {
  const pose = body.pose
  if (pose) {
    fighter.action = pose.action
    fighter.progress = clamp(1 - pose.remaining / pose.duration, 0, 1)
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
  const y = clamp(player.y, -3.6, 3.6)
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
  runtime.queuedStrike = undefined
  runtime.previous = { blink: false, punch: false, kick: false }
  state.player.charge = 0
}

export function stepFight(state: SkyState, input: SkyInput): void {
  state.events = []
  if (state.result) return
  const runtime = runtimes.get(state)!
  runtime.tick++
  state.time = (ROUND_TICKS - runtime.tick) / 60
  state.blinkCooldown = Math.max(0, state.blinkCooldown - DT)
  if (runtime.tick > runtime.comboUntil) state.combo = 0
  if (runtime.tick === runtime.waveAt) spawnWave(state, runtime)

  state.beams = state.beams.filter(ray => (ray.life -= DT) > 0)
  for (const body of runtime.bodies.values()) {
    if (body.pose && (body.pose.remaining -= DT) <= 0) body.pose = undefined
  }
  state.enemies = state.enemies.filter(enemy => enemy.hp > 0 || motion(runtime, enemy).pose)
  playerInput(state, runtime, input)

  for (const fighter of [state.player, ...state.enemies]) {
    if (state.result) break
    const body = motion(runtime, fighter)
    const move = fighter.id === 0 ? input.move : fighter.hp > 0 ? enemyMovement(state, runtime, fighter) : STOP
    integrate(fighter, body, move)
    finishMelee(state, runtime, fighter)
  }
  if (!state.result) updateShots(state, runtime)

  // Resolve the pose after damage so attacks, hits and knockouts are visible that frame.
  for (const fighter of [state.player, ...state.enemies]) updateAction(fighter, motion(runtime, fighter))
  if (!state.result && runtime.tick >= ROUND_TICKS) state.result = 'timeout'
}
