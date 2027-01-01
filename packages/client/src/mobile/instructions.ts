import type { Game } from './practiceCatalog'

// Practice controls and goals only. Online formats have their own rules.
export const instructions: Record<Game['id'], string> = {
  'georgian-joker': 'Bid exactly how many tricks you will take. Follow suit, then trump if you can. A Joker can play high or low.',
  'competitive-sudoku': 'Fill each row, column and 2×3 box with 1–6. Tap Pencil to try candidates. Each wrong entry adds five seconds.',
  'stack-tower': 'Tap Drop block when the moving block lines up with the one below. Only the overlap stays. A complete miss ends the run.',
  'neon-snake': 'Swipe or use the arrows to steer toward food. Leave room to turn as your snake grows and avoid your own tail.',
  'blitz-chess': 'Choose a piece, then its destination. Protect your king and checkmate the computer before your clock runs out.',
  checkers: 'Move diagonally and jump over opposing pieces to capture them. Take a jump when available. Reach the far side to crown a king.',
  'connect-4': 'Tap a column to drop a piece. Line up four of your pieces horizontally, vertically or diagonally before the computer does.',
  'lexiduel': 'Guess the hidden word. Use the clues after each guess to keep letters in the right place and reposition the others.',
  'spot-the-difference': 'Compare the pictures and tap a difference in either one. Find as many as you can before time runs out. Misses cost points.',
  'prism-drop': 'Move and rotate the falling pieces to fill rows. Use Hold to save a piece for later or Drop piece to place it immediately.',
  '2048-blitz': 'Swipe or use the arrows to slide all tiles. Equal tiles merge into a bigger one. Build your largest tile in a corner.',
  'memory-heist': 'Study the scene before it disappears. Answer questions about the objects or tap the blueprint to mark the diamond’s location.',
  'dusk-clash': 'Use the arrows to move and jump. Chain three strikes for a finisher. Hold Guard to block. Dodge steps back. At full gold, tap Rush. More health wins at 90 seconds.',
  'energy-fight': 'Defeat three rivals in 30 seconds. Drag the flight pad to move. Tap the arena to aim and fire, or drag Blast to aim. Hold Blast for 1.6 seconds and release to fire a beam. Use Teleport to jump to your shot, its blue marker or along the beam. With no target, Teleport dashes.',
  'rock-paper-scissors': 'Pick Rock, Paper or Scissors with a tap or keys 1, 2 and 3. Rock beats scissors, scissors cut paper and paper covers rock. First to three wins. Ties replay.',
  'tideglass': 'Drag or tap neighboring hexes to link matching beacons through their lenses. Light every usable hex without crossing routes or touching reefs.',
}
