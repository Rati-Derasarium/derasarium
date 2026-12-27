import { writeFileSync } from 'node:fs'
import { createCanvas, Path2D } from '@napi-rs/canvas'
import { PNG } from 'pngjs'
import facets from '../client/src/components/brand-mark.json' with { type: 'json' }

// Android masks the outer area of adaptive icons. Keep the crown and chin
// inside the center. Both native launch screens use the same vector source.
function icon(file, size, scale, transparent = false, round = false) {
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  if (!transparent) {
    ctx.fillStyle = '#070a10'
    if (round) {
      ctx.beginPath()
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
      ctx.fill()
    } else ctx.fillRect(0, 0, size, size)
  }
  const inset = size * (1 - scale) / 2
  ctx.translate(inset, inset + size * scale / 64)
  ctx.scale(size * scale / 32, size * scale / 32)
  for (const { fill, d } of facets) {
    ctx.fillStyle = fill
    ctx.fill(new Path2D(d))
  }
  const data = Buffer.from(ctx.getImageData(0, 0, size, size).data)
  const png = PNG.sync.write({ width: size, height: size, data }, { colorType: transparent || round ? 6 : 2 })
  writeFileSync(file, png)
}

for (const [name, ratio] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const dir = 'android/app/src/main/res/mipmap-' + name
  icon(dir + '/ic_launcher.png', 48 * ratio, 0.68)
  icon(dir + '/ic_launcher_round.png', 48 * ratio, 0.68, false, true)
  icon(dir + '/ic_launcher_foreground.png', 108 * ratio, 0.54, true)
}
for (const size of [180, 192, 512]) icon('home/icon-' + size + '.png', size, 0.68)
const catalog = 'ios/App/App/Assets.xcassets/'
icon(catalog + 'AppIcon.appiconset/AppIcon-512@2x.png', 1024, 0.68)
for (const [scale, suffix] of [[1, '-2'], [2, '-1'], [3, '']]) {
  icon(catalog + 'Splash.imageset/splash-2732x2732' + suffix + '.png', 1024 * scale, 0.165)
}
