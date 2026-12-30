export const VOYAGE_LENGTH = 36
export const VOYAGE_SEED = 216
export type TideglassMode = 'Voyage' | 'Daily' | 'Sprint'
export interface TideglassResult {
  mode: TideglassMode
  level: number
  charts: number
  links: number
  moves: number
  hints: number
  seconds: number
  day: string
}

type Logbook = {
  stars: number[]
  times: number[]
  sprint: number
  daily: number
  day: string
  dailyTime: number
  links: number
  duels: number
  wins: number
  receipts: string[]
}

function positive(n: unknown) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0
}

const volatile = new Map<string, string>()
const keyFor = (prefix: string) => prefix + 'tideglass:log:v1'

export function readLog(prefix: string): Logbook {
  const key = keyFor(prefix)
  let data: Partial<Logbook> = {}
  try {
    data = JSON.parse(volatile.get(key) ?? localStorage.getItem(key) ?? '{}') ?? {}
  } catch { /* storage can be unavailable in a private tab */ }
  const array = (source: number[] | undefined, max: number) => Array.from({ length: VOYAGE_LENGTH }, (_, i) =>
    Array.isArray(source) ? Math.min(positive(source[i]), max) : 0)
  return {
    stars: array(data.stars, 3), times: array(data.times, 864000),
    sprint: positive(data.sprint), daily: positive(data.daily),
    day: typeof data.day === 'string' ? data.day : '', dailyTime: positive(data.dailyTime),
    links: positive(data.links), duels: positive(data.duels), wins: positive(data.wins),
    receipts: Array.isArray(data.receipts) ? data.receipts.filter(entry => typeof entry === 'string').slice(-64) : [],
  }
}
function save(prefix: string, log: Logbook) {
  const key = keyFor(prefix)
  const text = JSON.stringify(log)
  try {
    localStorage.setItem(key, text)
    volatile.delete(key)
  } catch {
    volatile.set(key, text)
  }
}
export function rating(result: TideglassResult) {
  if (result.hints > 0) return 1
  return result.moves <= result.links ? 3 : 2
}

export function saveRun(prefix: string, result: TideglassResult) {
  const log = readLog(prefix)
  const { mode, level, charts, day } = result
  const seconds = Math.max(1, Math.ceil(result.seconds))
  if (mode === 'Voyage' && charts && level >= 0 && level < VOYAGE_LENGTH) {
    log.stars[level] = Math.max(log.stars[level], rating(result))
    log.times[level] = Math.min(log.times[level] || seconds, seconds)
  }
  if (mode === 'Daily' && charts && day >= log.day) {
    if (day !== log.day) {
      log.daily++
      log.dailyTime = 0
      log.day = day
    }
    log.dailyTime = Math.min(log.dailyTime || seconds, seconds)
  }
  if (mode === 'Sprint') log.sprint = Math.max(log.sprint, charts)
  log.links += result.links
  save(prefix, log)
}

export type TideglassReceipt = { id: string; won: boolean; charts: number }
export function saveTideglass(prefix: string, receipt: TideglassReceipt) {
  const log = readLog(prefix)
  if (!receipt.id || log.receipts.includes(receipt.id)) return
  log.receipts = [...log.receipts.slice(-63), receipt.id]
  log.duels += positive(receipt.charts)
  if (receipt.won) log.wins++
  save(prefix, log)
}
export function tideglassProgress(prefix: string) {
  const book = readLog(prefix)
  const badges: [string, string, number, number][] = [
    ['Harbor light', 'Finish a Tideglass voyage chart.', book.stars.filter(Boolean).length, 1],
    ['Keeper of the coast', 'Complete all 36 Tideglass voyage charts.', book.stars.filter(Boolean).length, VOYAGE_LENGTH],
    ['Steady hand', 'Earn three stars on six charts.', book.stars.filter(n => n === 3).length, 6],
    ['Lamplighter', 'Connect 100 pairs in practice.', book.links, 100],
    ['Watchkeeper', 'Complete seven daily charts.', book.daily, 7],
    ['Full sail', 'Solve five charts in one sprint.', book.sprint, 5],
    ['Navigator', 'Solve ten charts in duels.', book.duels, 10],
    ['Fair wind', 'Win a Tideglass duel.', book.wins, 1],
  ]
  return badges.map(([title, description, value, target], i) => ({ id: 'tideglass-' + i, title, description, value, target }))
}
