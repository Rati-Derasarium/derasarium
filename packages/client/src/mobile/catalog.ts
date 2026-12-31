export const categories = ['All', 'Arcade', 'Board', 'Puzzle'] as const
export type Category = typeof categories[number]

export const games = [
  { id: 'competitive-sudoku', title: 'Competitive Sudoku', category: 'Puzzle' },
  { id: 'stack-tower', title: 'Stack Tower', category: 'Arcade' },
  { id: 'neon-snake', title: 'Neon Snake', category: 'Arcade' },
  { id: 'blitz-chess', title: 'Blitz Chess', category: 'Board' },
  { id: '2048-blitz', title: '2048 Blitz', category: 'Arcade' },
  { id: 'tideglass', title: 'Tideglass', category: 'Puzzle' },
  { id: 'spot-the-difference', title: 'Spot the Difference', category: 'Puzzle' },
  { id: 'connect-4', title: 'Connect 4', category: 'Board' },
  { id: 'memory-heist', title: 'Memory Heist', category: 'Arcade' },
  { id: 'lexiduel', title: 'LexiDuel', category: 'Puzzle' },
  { id: 'prism-drop', title: 'Prism Drop', category: 'Arcade' },
  { id: 'dusk-clash', title: 'Dusk Clash', category: 'Arcade' },
  { id: 'energy-fight', title: 'Energy Fight', category: 'Arcade' },
  { id: 'rock-paper-scissors', title: 'Rock Paper Scissors', category: 'Arcade' },
  { id: 'checkers', title: 'Checkers', category: 'Board' },
] as const satisfies readonly { id: string; title: string; category: Exclude<Category, 'All'> }[]
export type Game = typeof games[number]
