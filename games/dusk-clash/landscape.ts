type Brush = CanvasRenderingContext2D
export const arenas = ['Ember Pass', 'Rain Court', 'Frost Peak']
export const rivals = ['Ash', 'Vesper', 'Kestrel']

// Cache the painted layers once per arena. Only wind, embers and fighters animate.
export function landscape(arena: number, scale: number) {
  const paper = document.createElement('canvas')
  paper.width = 1280 * scale
  paper.height = 720 * scale
  // Rasterize the intricate forest once on the CPU. Sending thousands of
  // individual paths to a software GPU can stall the first playable frame.
  const c = paper.getContext('2d', { willReadFrequently: true })!
  c.scale(scale, scale)
  let seed = 79 + arena * 99
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const [top, sky, haze, sun, stone, ink] = [
    ['#963328', '#ffae5b', '#ffdfa2', '#fff6c7', '#81302a', '#271a20'],
    ['#073341', '#67b7b1', '#ffefc6', '#fff3ca', '#146464', '#112733'],
    ['#10192e', '#4772a0', '#d8e6eb', '#e4fbff', '#274571', '#151e32'],
  ][arena]
  function wash(y: number, end: number, ...colors: string[]) {
    const g = c.createLinearGradient(0, y, 0, end)
    colors.forEach((x, i) => g.addColorStop(i / (colors.length - 1), x))
    return g
  }
  function path(color: string, d: string) {
    c.fillStyle = color
    c.fill(new Path2D(d))
  }
  function oval(color: string, x: number, y: number, w: number, h: number, angle = 0) {
    c.fillStyle = color
    c.beginPath()
    c.ellipse(x, y, w, h, angle, 0, Math.PI * 2)
    c.fill()
  }
  c.fillStyle = wash(0, 525, top, sky, haze)
  c.fillRect(0, 0, 1280, 720)
  const x = arena === 1 ? 780 : 640,
    y = arena === 2 ? 221 : 263
  const glow = c.createRadialGradient(x, y, 78, x, y, 510)
  glow.addColorStop(0, sun + 'a8')
  glow.addColorStop(1, haze + '00')
  c.fillStyle = glow
  c.fillRect(0, 0, 1280, 600)
  oval(sun, x, y, 137, 137)
  for (let j = 0; j < 20; j++) {
    const u = rand() * 1420 - 100,
      v = rand() * 295 + 20
    for (let i = 0; i < 17; i++) oval(haze + '32', u + rand() * 184 - 92, v + rand() * 14, rand() * 156, rand() * 3.7)
  }
  function tree(x: number, y: number, size: number, col: string) {
    c.save()
    c.translate(x, y)
    c.scale(size, size)
    path(col, 'M-3 0L0 -107L4 0Z')
    for (let j = 0; j < 8; j++) {
      const h = -104 + j * 11,
        w = 6 + j * 3
      for (let i = -5; i <= 5; i++) {
        const a = (i * w) / 5
        oval(col, a, h + Math.abs(a) * 0.6 + rand() * 4, 3 + rand() * 4, 3 + rand() * 6, a / 32)
      }
    }
    c.restore()
  }
  function roof(x: number, y: number, scale: number, col: string) {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    c.fillStyle = col
    c.fillRect(-2, -249, 4, 75)
    for (let i = 0; i < 5; i++) {
      oval(col, 0, -201 - i * 7, 8 - i, 2)
      c.save()
      c.translate(0, -183 + 38 * i)
      c.scale(0.59 + i * 0.117, 0.93)
      path(col, 'M-91 8Q-55 20 0 -23Q56 20 91 8L80 19L52 25L52 52H-52V25L-81 19Z')
      path(col, 'M-85 16L-88 34L-85 32L-82 17M85 16L88 34L85 32L82 17')
      for (let w = -42; w < 48; w += 12) {
        c.fillStyle = haze + 'a0'
        c.fillRect(w, 27, 6, 11)
      }
      c.restore()
    }
    c.restore()
  }
  for (let layer = 0; layer < 4; layer++) {
    const tint = layer < 2 ? stone : ink
    const ridge = (u: number) =>
      270 +
      layer * 66 +
      Math.sin(u / 96 + layer * 4) * 43 +
      Math.cos(u / 36 + layer) * 12 -
      (90 * Math.abs(u - 640)) / 640 +
      9 * Math.cos(u / 14)
    c.save()
    c.globalAlpha = [0.21, 0.31, 0.45, 0.65][layer]
    c.beginPath()
    c.moveTo(0, 620)
    for (let i = 0; i <= 1280; i += 2) c.lineTo(i, ridge(i) + rand() * 9)
    c.lineTo(1280, 620)
    c.closePath()
    c.fillStyle = tint
    c.fill()
    if (layer > 0)
      for (let j = 0; j < 125; j++) {
        const u = rand() * 1280
        tree(u, ridge(u) + 13, (0.12 + rand() * 0.32) * layer * 0.58, tint)
      }
    c.restore()
    if (layer === 1) roof(arena === 1 ? 305 : 1026, 347, 0.78, stone + 'c0')
    if (layer === 2) roof(arena === 1 ? 1055 : 206, 402, 0.48, ink + 'ba')
    if (arena === 1 && layer === 2)
      for (let j = 0; j < 60; j++) {
        const u = 210 + rand() * 98,
          v = ridge(u) + 7
        c.fillStyle = wash(v, 500, '#a6ddd667', '#e2fffb02')
        c.fillRect(u, v, rand() * 6, 155)
      }
    c.fillStyle = wash(235 + layer * 59, 455 + layer * 39, haze + '00', haze + 'c4')
    c.fillRect(0, 235 + layer * 59, 1280, 330)
  }
  for (let j = 0; j < 14; j++) {
    const x = 290 + j * 20,
      y = 210 - Math.sin(j * 0.3) * 49 + rand() * 22
    c.save()
    c.translate(x, y)
    c.scale(0.2 + rand() * 0.54, 0.48)
    path(ink + 'b0', 'M-22 -6 Q-11 -9 0 -1 Q6 -11 22 -10 Q10 -9 0 5 Q-10 -5 -22 -6')
    c.restore()
  }
  for (const mirror of [false, true]) {
    c.save()
    if (mirror) {
      c.translate(1280, 0)
      c.scale(-1, 1)
    }
    // Gnarled pine at the edge of the pass.
    path(ink, 'M0 0H55L93 86L243 112L275 74L248 124L86 108L145 159L73 144L0 72Z')
    path(ink, 'M0 439L72 310L68 259L163 195L87 268L123 256L85 292L83 330L0 508Z')
    for (const [u, v, r] of [
      [15, 32, 160],
      [134, 65, 94],
      [264, 82, 70],
      [91, 205, 90],
      [39, 266, 51],
    ]) {
      for (let j = 0; j < 280; j++) {
        const a = rand() * 6.29,
          q = rand() * r
        oval(ink, u + Math.cos(a) * q, v + Math.sin(a) * q * 0.42, rand() * 18 + 2, rand() * 7 + 1, rand() * 0.9 - 0.5)
      }
    }
    c.strokeStyle = ink
    c.lineWidth = 3
    c.stroke(new Path2D('M-2 50 Q128 236 375 64'))
    for (const [a, b, len] of [
      [87, 140, 142],
      [193, 132, 58],
      [275, 118, 26],
    ]) {
      const v = b + len
      c.fillStyle = ink
      c.fillRect(a - 1, 84, 2, v - 80)
      const g = c.createRadialGradient(a, v, 2, a, v, 58)
      g.addColorStop(0, '#ffd4758c')
      g.addColorStop(1, '#ff5a1600')
      c.fillStyle = g
      c.fillRect(a - 58, v - 58, 116, 116)
      c.fillStyle = ink
      c.fillRect(a - 9, v - 26, 18, 51)
      oval('#ba241d', a, v, 18, 23)
      oval('#ff7026', a, v, 15, 21)
      oval('#ffdb7c', a, v, 10, 19)
      c.fillStyle = '#6a201d90'
      for (let j = -16; j < 17; j += 5) c.fillRect(a - 16, v + j, 32, 1.5)
      c.fillStyle = '#9a2419'
      c.fillRect(a - 2, v + 26, 4, 17)
    }
    c.restore()
  }
  // Lacquered platform, balustrade and receding plank joints.
  for (let u = 0; u <= 1280; u += 80) {
    c.fillStyle = ink + 'a1'
    c.fillRect(u - 5, 451, 10, 60)
    if (u % 320 === 0) {
      c.fillStyle = ink
      c.fillRect(u - 10, 427, 20, 83)
      oval(ink, u, 424, 14, 9)
      oval(haze, u, 419, 10, 2)
    }
  }
  c.fillStyle = ink + 'dc'
  c.fillRect(0, 445, 1280, 10)
  c.fillRect(0, 484, 1280, 6)
  c.fillStyle = haze
  c.fillRect(0, 445, 1280, 2)
  c.fillStyle = wash(501, 720, stone, ink, '#090e18', '#060b13')
  c.fillRect(0, 501, 1280, 224)
  for (let i = -12; i <= 12; i++) {
    path('#090d1a96', `M${640 + 65 * i} 501L${640 + 152 * i} 720h6L${642 + 65 * i} 501`)
  }
  for (let j = 0; j < 2200; j++) {
    c.fillStyle = rand() > 0.5 ? haze + '20' : '#00000030'
    c.fillRect(rand() * 1280, 503 + Math.pow(rand(), 2) * 122, rand() * 46, rand() * 2)
  }
  for (const v of [502, 534, 587, 680]) {
    c.fillStyle = '#080b15ad'
    c.fillRect(0, v, 1280, 4)
    c.fillStyle = haze + '56'
    c.fillRect(0, v + 4, 1280, 1)
  }
  // Speckled paper grain.
  for (let j = 0; j < 41000; j++) {
    c.fillStyle = rand() > 0.5 ? '#fff4cf1c' : '#160e1a19'
    c.fillRect(rand() * 1280, rand() * 720, rand() * 2.6, 0.9)
  }
  return paper
}
export function wind(c: Brush, arena: number, t: number) {
  for (let i = 0; i < 59; i++) {
    const x = ((i * 121.7 + t * (0.65 + (i % 4) * 0.28)) % 1350) - 30
    const y = ((i * 173.1 + t * (0.4 + (i % 3) * 0.19)) % 571) + 8 * Math.sin(i + t / 30)
    c.fillStyle = arena === 2 ? '#ffffffb0' : i % 2 ? '#ffda67dc' : '#a2321ccc'
    c.beginPath()
    c.ellipse(x, y, 2 + (i % 5), 1.45, Math.sin(i + t / 26), 0, Math.PI * 2)
    c.fill()
  }
}
