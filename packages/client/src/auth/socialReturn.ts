export const fragment = /^#derasarium-social=([\w-]{43}|failed|cancelled)$/
export function returningFromSignIn() {
  return fragment.test(location.hash)
}
