import {
  RPS_SIGNS,
  RPS_TARGET_WINS,
  rpsOutcome,
  type GameMode,
  type GameModule,
  type GameOverPayload,
  type RpsSign,
  type RpsRoundResult,
} from '@derasarium/shared'
import { flash, glove } from './art'

const label = { rock: 'Rock', paper: 'Paper', scissors: 'Scissors' }
type Frame = {
  round: number
  you: number
  rival: number
  result?: RpsRoundResult | null
  picked?: RpsSign | null
  disabled?: boolean
  message?: string
  caption?: string
  finished?: boolean
}

function side(rival = false) {
  return `<div class="rps-seat"><strong>${rival ? 'Rival' : 'You'}</strong><span>${'<i></i>'.repeat(RPS_TARGET_WINS)}</span></div>`
}

function detail(result: RpsRoundResult) {
  const { yourSign, opponentSign, outcome } = result
  if (!yourSign || !opponentSign)
    return !yourSign && !opponentSign
      ? 'Neither player chose'
      : !yourSign
        ? 'You ran out of time'
        : 'Opponent ran out of time'
  if (outcome === 'tie') return 'Both chose ' + label[yourSign]
  const winner = outcome === 'win' ? yourSign : opponentSign
  return { rock: 'Rock crushes scissors', scissors: 'Scissors cut paper', paper: 'Paper covers rock' }[winner]
}

// The same responsive board is driven by either local practice or a private server view.
export class RpsArena {
  readonly root = document.createElement('section')
  private buttons: HTMLButtonElement[]
  private seats: HTMLElement[]
  private hands: HTMLElement[]
  private active = false
  private key = (event: KeyboardEvent) => {
    if (
      !this.active ||
      event.repeat ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable]'))
    )
      return
    if (['1', '2', '3'].includes(event.key)) this.buttons[Number(event.key) - 1].click()
  }

  constructor(host: HTMLElement, opponent: string, choose: (sign: RpsSign) => void) {
    this.root.className = 'rps'
    this.root.setAttribute('aria-label', 'Rock Paper Scissors')
    this.root.innerHTML = `
      <div class="rps-hud">${side()}<div><b></b><small>First to 3</small></div>${side(true)}</div>
      <div class="rps-ring" aria-hidden="true">
        <div class="rps-punch"></div><div class="rps-flash">${flash}</div><div class="rps-punch"></div>
      </div>
      <div class="rps-call" role="status" aria-atomic="true"><strong></strong><span></span></div>
      <div class="rps-picks">${RPS_SIGNS.map((sign, i) => `<button type="button" data-throw="${sign}" aria-keyshortcuts="${i + 1}">${glove(sign, false, true)}<span>${label[sign]}</span><kbd aria-hidden="true">${i + 1}</kbd></button>`).join('')}</div>
      <div class="rps-foot"><span></span><time></time></div>`
    this.buttons = Array.from(this.root.querySelectorAll('button'))
    this.seats = Array.from(this.root.querySelectorAll('.rps-seat'))
    this.hands = Array.from(this.root.querySelectorAll('.rps-punch'))
    this.seats[1].querySelector('strong')!.textContent = opponent
    this.buttons.forEach((button, i) => {
      button.disabled = true
      button.onclick = () => {
        if (!this.active) return
        this.enabled(false)
        choose(RPS_SIGNS[i])
      }
    })
    host.append(this.root)
    window.addEventListener('keydown', this.key)
  }

  enabled(active: boolean) {
    this.active = active
    for (const button of this.buttons) button.disabled = !active
  }

  clock(seconds: number | null) {
    const time = this.root.querySelector('time')!
    time.textContent = seconds === null ? '' : seconds + 's'
    time.classList.toggle('rps-urgent', seconds !== null && seconds <= 4)
  }

  show({ round, you, rival, result, picked, disabled, message, caption, finished }: Frame) {
    const el = this.root
    const status = el.querySelector('.rps-call strong')!
    const note = el.querySelector('.rps-call span')!
    el.dataset.round = String(result?.round ?? round)
    el.querySelector('.rps-hud b')!.textContent = 'Round ' + el.dataset.round
    this.seats.forEach((seat, i) => {
      const score = i ? rival : you
      const dots = seat.querySelector('span')!
      dots.setAttribute('role', 'img')
      dots.setAttribute('aria-label', score + ' of ' + RPS_TARGET_WINS + ' wins')
      dots.querySelectorAll('i').forEach((dot, j) => dot.classList.toggle('lit', j < score))
    })
    this.hands.forEach((hand, i) => {
      const sign = result ? (i ? result.opponentSign : result.yourSign) : 'rock'
      if (hand.dataset.sign !== String(sign)) {
        hand.dataset.sign = String(sign)
        hand.innerHTML = sign ? glove(sign, !!i) : '<b>Time</b>'
      }
    })
    el.dataset.phase = result ? result.outcome : picked ? 'locked' : 'ready'
    this.buttons.forEach((button, i) =>
      button.classList.toggle('picked', RPS_SIGNS[i] === (result?.yourSign ?? picked)),
    )
    const outcome = result?.outcome
    status.textContent =
      message ??
      (result
        ? outcome === 'tie'
          ? 'Tie round'
          : outcome === 'win'
            ? 'You win the round'
            : 'Round lost'
        : picked
          ? 'Throw locked'
          : 'Choose your throw')
    note.textContent =
      caption ??
      (result
        ? detail(result)
        : picked
          ? label[picked] + ' · Waiting for your opponent'
          : 'Rock beats scissors · Scissors beat paper · Paper beats rock')
    el.querySelector('.rps-foot span')!.textContent = result
      ? 'You: ' + (result.yourSign ?? 'timeout') + '   /   Rival: ' + (result.opponentSign ?? 'timeout')
      : finished
        ? 'Match complete'
        : ''
    this.enabled(!disabled && !result && !picked && !finished)
  }
  destroy() {
    this.enabled(false)
    window.removeEventListener('keydown', this.key)
    this.root.remove()
  }
}

// Draw before enabling any input. Rejection sampling keeps all three signs equally likely.
function draw() {
  const byte = new Uint8Array(1)
  do {
    crypto.getRandomValues(byte)
  } while (byte[0] === 255)
  return RPS_SIGNS[byte[0] % 3]
}

export class RpsModule extends EventTarget implements GameModule {
  private arena?: RpsArena
  private seed = 0
  private round = 0
  private you = 0
  private rival = 0
  private cpu: RpsSign = 'rock'
  private started = 0
  private paused = true
  private finished = false
  private timer?: number
  private due = 0
  private remaining = 0
  init(host: HTMLElement, mode: GameMode, _socket: WebSocket | null, seed: number) {
    if (mode !== 'practice') throw new Error('Online matches require the server game view.')
    this.destroy()
    this.seed = seed
    this.round = this.you = this.rival = this.remaining = 0
    this.finished = false
    this.arena = new RpsArena(host, 'Computer', (sign) => this.play(sign))
  }
  start() {
    if (!this.arena || this.finished || !this.paused) return
    this.paused = false
    if (!this.round) {
      this.started = performance.now()
      this.next()
    } else if (this.remaining) this.schedule()
    else this.arena.enabled(true)
  }
  private next() {
    this.remaining = 0
    this.timer = undefined
    this.cpu = draw()
    this.arena!.show({ round: ++this.round, you: this.you, rival: this.rival })
  }
  private schedule() {
    this.due = performance.now() + this.remaining
    this.timer = window.setTimeout(() => this.next(), this.remaining)
  }
  private play(sign: RpsSign) {
    const outcome = rpsOutcome(sign, this.cpu)
    if (outcome === 'win') this.you++
    else if (outcome === 'loss') this.rival++
    this.finished = Math.max(this.you, this.rival) === RPS_TARGET_WINS
    this.arena!.show({
      round: this.round,
      you: this.you,
      rival: this.rival,
      finished: this.finished,
      message: this.finished ? (this.you > this.rival ? 'You win!' : 'Computer wins') : undefined,
      result: { round: this.round, yourSign: sign, opponentSign: this.cpu, outcome, reason: 'choices' },
    })
    if (this.finished) {
      const detail: GameOverPayload = {
        seed: this.seed,
        durationMs: Math.floor(performance.now() - this.started),
        score: this.you,
        reason: outcome,
      }
      this.dispatchEvent(new CustomEvent('gameOver', { detail }))
    } else {
      this.remaining = 1500
      this.schedule()
    }
  }
  pause() {
    if (this.paused) return
    this.paused = true
    this.arena?.enabled(false)
    if (this.timer !== undefined) {
      window.clearTimeout(this.timer)
      this.timer = undefined
      this.remaining = Math.max(1, this.due - performance.now())
    }
  }
  destroy() {
    this.pause()
    this.arena?.destroy()
    this.arena = undefined
  }
}
export default function createGame() {
  return new RpsModule()
}
