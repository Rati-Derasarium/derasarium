import { build } from 'vite'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// A separate build keeps the service worker and manifest out of both native apps.
// Vercel cleanUrls serves /mobile/play.html at /mobile/play.
const target = process.argv[2] ?? 'out/web/mobile'
const bundle = await build({
  base: '/mobile/',
  build: { write: false },
  plugins: [{
    name: 'derasarium-browser-only',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!html.includes('src="/src/main.tsx"')) throw Error('Missing mobile entry')
        return html.replace('src="/src/main.tsx"', 'src="/src/browser.tsx"')
      },
    },
    resolveId(id) {
      if (id.startsWith('@capacitor/')) this.error('Native plugin in website build: ' + id)
    },
  }],
})
const digest = createHash('sha256')
const files = []
function publish(file, body) {
  const path = join(target, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
  digest.update(file).update(body)
  files.push('/mobile/' + file.replace(/\.html$/, ''))
}
for (const output of bundle.output) {
  const file = output.fileName
  if (file.startsWith('covers/') || file.startsWith('games/')) {
    // The website already serves cover images and game art at these paths.
    digest.update(file).update(output.source)
    files.push('/' + file)
  } else if (file === 'index.html') {
    publish('play.html', output.source.toString().replace('</head>', `
    <link rel="manifest" href="/mobile/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/mobile/icon-180.png" />
    <script type="module" src="/mobile/register.js"></script>
  </head>`))
  } else {
    publish(file, output.type === 'chunk' ? output.code : output.source)
  }
}
for (const name of ['manifest.webmanifest', 'register.js', 'icon-180.png', 'icon-192.png', 'icon-512.png']) {
  publish(name, readFileSync(join('home', name)))
}
const worker = readFileSync('home/worker.js', 'utf8')
const version = digest.update(worker).digest('hex').slice(0, 20)
writeFileSync(join(target, 'sw.js'), `const VERSION = "${version}"\nconst FILES = ${JSON.stringify(files)}\n${worker}`)
console.log('Home screen build', version, files.length, 'offline files')
