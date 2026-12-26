// Use only the clues visible to a player, independent of the server seed.
export function sudokuMoves(givens: number[]) {
  const grid = givens.slice();
  const moves: [number, number][] = [];
  while (grid.includes(0)) {
    const next = grid.findIndex((value, i) => {
      if (value) return false;
      const digits = new Set([1, 2, 3, 4, 5, 6]);
      grid.forEach((digit, j) => {
        if (Math.floor(i / 6) === Math.floor(j / 6) || i % 6 === j % 6 ||
          (Math.floor(i / 12) === Math.floor(j / 12) && Math.floor(i % 6 / 3) === Math.floor(j % 6 / 3))) digits.delete(digit);
      });
      if (digits.size !== 1) return false;
      grid[i] = [...digits][0];
      moves.push([i, grid[i]]);
      return true;
    });
    if (next < 0) throw Error("Sudoku puzzle requires guessing");
  }
  return moves;
}
