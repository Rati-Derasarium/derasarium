import type { LexiDuelGuessRow, LexiDuelTileState } from '@derasarium/shared'
import allowed from './guesses.json'

// ENABLE1 public-domain guess list by Alan Beale & M. Cooper, with
// Derasarium additions. This practice answer set is independent of online play.
export const dictionary = new Set(allowed)
export const words = `
APPLE BADGE BEACH BERRY BLADE BLEND BLOOM BOARD BREAD BRICK BRUSH CABIN
CANDY CARRY CHAIR CHARM CHESS CHIME CLOUD COAST CORAL CRANE CREAM CROWN
DANCE DREAM DRINK EAGLE EARTH ENTRY FABLE FIELD FLAME FLASH FLOAT FLOUR
FRAME FRESH FROST FRUIT GHOST GLASS GLOVE GRACE GRAPE GREEN GUIDE HEART
HONEY HORSE HOTEL HOUSE IDEAL IMAGE IVORY JELLY JUICE KNIFE LEMON LIGHT
LUNCH MAGIC MAPLE MARCH MATCH METAL MIGHT MONEY MOUSE MUSIC NIGHT NOBLE
NORTH OCEAN OLIVE OPERA PAINT PAPER PEACH PEARL PIANO PILOT PIZZA PLANT
PLATE POINT POWER PRIDE PRIZE QUEEN QUIET RADIO RIVER ROBIN ROCKY ROUND
SALAD SCALE SCARF SHAPE SHEEP SHELL SHINE SHIRT SKATE SLEEP SLIDE SMART
SMILE SMOKE SNAKE SOLAR SOUND SPACE SPARK SPEED SPICE SPOON SPORT STAGE
STAMP STAND STONE STORM STORY SUGAR SWEET TABLE TEACH TIGER TOAST TOWER
TRACK TRAIN TREAT TREND TRUCK TULIP TWICE UNCLE VIDEO VOICE WATER WHEEL
WHITE WORLD YOUNG ZEBRA
`.trim().split(/\s+/)

export function clues(answer: string, guess: string): LexiDuelTileState[] {
  const remaining = [...answer]
  const result = Array<LexiDuelTileState>(answer.length).fill('absent')
  for (const [index, letter] of [...guess].entries()) {
    if (answer[index] !== letter) continue
    result[index] = 'correct'
    remaining[index] = ''
  }
  for (const [index, letter] of [...guess].entries()) {
    if (result[index] === 'correct') continue
    const slot = remaining.indexOf(letter)
    if (slot < 0) continue
    remaining[slot] = ''
    result[index] = 'present'
  }
  return result
}

export function letterScore(rows: LexiDuelGuessRow[]) {
  const points = new Map<string, number>()
  for (const { guess, feedback } of rows) {
    feedback.forEach((tile, i) => {
      const score = tile === 'correct' ? 2 : tile === 'present' ? 1 : 0
      points.set(guess[i], Math.max(points.get(guess[i]) ?? 0, score))
    })
  }
  return [...points.values()].reduce((a, b) => a + b, 0)
}
