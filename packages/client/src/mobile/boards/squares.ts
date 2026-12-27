export const files = 'abcdefgh'

export function squareName(index: number) {
  return files[index % 8] + String(8 - Math.floor(index / 8))
}
