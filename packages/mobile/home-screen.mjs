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
const hash = body => createHash('sha256').update(body).digest('hex')
const integrity = {}
let html
function publish(file, body) {
  const path = join(target, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
  integrity['/mobile/' + file.replace(/\.html$/, '')] = hash(body)
}
for (const output of bundle.output) {
  const file = output.fileName
  if (file.startsWith('covers/') || file.startsWith('games/')) {
    // The website already serves cover images and game art at these paths.
    integrity['/' + file] = hash(output.source)
  } else if (file === 'index.html') {
    html = output.source.toString().replace('</head>', `
    <link rel="manifest" href="/mobile/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/mobile/icon-180.png" />
    <script type="module" src="/mobile/register.js"></script>
  </head>`)
  } else {
    publish(file, output.type === 'chunk' ? output.code : output.source)
  }
}
for (const name of ['manifest.webmanifest', 'register.js', 'icon-180.png', 'icon-192.png', 'icon-512.png']) {
  publish(name, readFileSync(join('home', name)))
}
if (!html?.includes('</head>')) throw Error('Missing offline player HTML')
const worker = readFileSync('home/worker.js', 'utf8')
// Derive the generation before inserting it into HTML, then hash the final bytes.
const version = hash(JSON.stringify([hash(worker), hash(html), Object.entries(integrity).sort()])).slice(0, 20)
publish('play.html', html.replace('</head>', `  <meta name="derasarium-offline-version" content="${version}" />
  </head>`))
writeFileSync(join(target, 'sw.js'), `const VERSION = "${version}"\nconst INTEGRITY = ${JSON.stringify(integrity)}\n${worker}`)
console.log('Home screen build', version, Object.keys(integrity).length, 'offline files')
