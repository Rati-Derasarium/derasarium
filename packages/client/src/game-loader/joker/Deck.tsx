import type { Card } from '@derasarium/games/georgian-joker/rules'
import { fan } from './cards'

const paths = {
  H: 'M0 9 C-3 5 -10 1 -10 -4 A5.6 5.6 0 0 1 0 -7 A5.6 5.6 0 0 1 10 -4 C10 1 3 5 0 9',
  D: 'M0 -11 Q3 -5 8 0 Q3 5 0 11 Q-3 5 -8 0 Q-3 -5 0 -11',
  S: 'M0 -11 C-3 -6 -10 -3 -10 1 C-10 7 -4 8 -1 4 Q-1 8 -5 10 H5 Q1 8 1 4 C4 8 10 7 10 1 C10 -3 3 -6 0 -11',
  C: 'M-2 -2 A5.4 5.4 0 1 1 2 -2 A5.3 5.3 0 1 1 1 4 Q1 8 5 10 H-5 Q-1 8 -1 4 A5.3 5.3 0 1 1 -2 -2',
}
const ranks: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }
const illustration: Record<number, string> = { 11: '0 0', 12: '100% 0', 13: '0 100%', 0: '100% 100%' }
function pips(rank: number) {
  if (rank === 14) return [[50, 71]]
  const rows = rank < 9 ? [24, 71, 118] : [24, 55, 87, 118]
  const points = rows.flatMap((y) => [
    [31, y],
    [69, y],
  ])
  if (rank === 7 || rank === 8) points.push([50, 47])
  if (rank === 8) points.push([50, 95])
  if (rank === 9) points.push([50, 71])
  if (rank === 10) points.push([50, 40], [50, 102])
  return points
}

export function Face({ card }: { card?: Card }) {
  if (!card) return <span className="gj-card gj-back" aria-hidden="true" />
  const { rank, suit } = card
  const red = rank ? suit === 'H' || suit === 'D' : suit === 'C'
  return (
    <span aria-hidden="true" className={'gj-card' + (red ? ' gj-red' : '')}>
      {illustration[rank] && <span className="gj-court" style={{ backgroundPosition: illustration[rank] }} />}
      <svg viewBox="0 0 100 142" fill="currentColor">
        {[0, 180].map((a) => (
          <g key={a} transform={'rotate(' + a + ' 50 71)'}>
            {rank ? (
              <>
                <text
                  x="11.4"
                  y="21"
                  textAnchor="middle"
                  fontWeight="bold"
                  fontFamily="Georgia,serif"
                  fontSize="22"
                  textLength={rank === 10 ? 19 : 15}
                  lengthAdjust="spacingAndGlyphs"
                >
                  {ranks[rank] ?? rank}
                </text>
                <path d={paths[suit]} transform="translate(11.4 32) scale(.78)" />
              </>
            ) : (
              [...'JOKER'].map((l, i) => (
                <text
                  key={l}
                  x="11"
                  y={18 + i * 14}
                  textAnchor="middle"
                  fontFamily="Georgia,serif"
                  fontWeight="bold"
                  fontSize="14"
                >
                  {l}
                </text>
              ))
            )}
          </g>
        ))}
        {!illustration[rank] &&
          pips(rank).map(([x, y]) => (
            <path
              key={x + '-' + y}
              d={paths[suit]}
              transform={
                'translate(' +
                x +
                ' ' +
                y +
                ') rotate(' +
                (y > 71 ? 180 : 0) +
                ') scale(' +
                (rank === 14 ? 2.6 : 1) +
                ')'
              }
            />
          ))}
      </svg>
    </span>
  )
}

export function DisplayDeck() {
  const cards: (Card | undefined)[] = [
    undefined,
    { rank: 14, suit: 'S' },
    { rank: 12, suit: 'H' },
    { rank: 13, suit: 'S' },
    { rank: 0, suit: 'C' },
  ]
  return (
    <div className="gj-display" aria-hidden="true">
      {cards.map((card, i) => (
        <div key={i} style={fan(i, 5, 14, 5)}>
          <Face card={card} />
        </div>
      ))}
    </div>
  )
}
