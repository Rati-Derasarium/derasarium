import type { FighterArt } from './hero'
import './skybreak.css'

export const pilotPortrait = new URL('./pilot.webp', import.meta.url).href

export function loadFighterArt(): Promise<FighterArt> {
  const load = async (url: URL) => {
    const image = new Image()
    image.src = url.href
    await image.decode()
    return image
  }
  return Promise.all([
    load(new URL('./jade.webp', import.meta.url)),
    load(new URL('./ember.webp', import.meta.url)),
    load(new URL('./flare.webp', import.meta.url)),
  ])
}

// The web host, offline player and standalone game module share one playfield.
// Only constant markup belongs here. The browser resolves the portrait URL.
export function mountField(host: HTMLElement) {
  host.innerHTML = `
  <div class="sb-sea" data-sky="sky"></div>
  <canvas data-sky="world" aria-hidden="true"></canvas>
  <canvas data-sky="front" aria-label="Skybreak flight arena"></canvas>
  <div class="sb-hud">
    <div class="sb-vitals">
      <div class="sb-mug">
        <img alt="" />
      </div>
      <div class="sb-gauges">
        <div>
          <i data-sky="health"></i>
        </div>
        <div>
          <i data-sky="charge"></i>
        </div>
      </div>
    </div>
    <strong data-sky="time" aria-label="Seconds left">
      30
    </strong>
    <div class="sb-rivals" aria-label="Rivals defeated">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M2 4l6 3 4-4 4 4 6-3-2 6 1 5-6 6H9l-6-6 1-5zm4 6l1 4 4 1-1-3zm12 0l-4 2-1 3 4-1z"/></svg>
      <b data-sky="count">0 / 3</b>
    </div>
  </div>
  <b class="sb-combo" data-sky="combo"></b>
  <div class="sb-hint" data-sky="hint">
    <span>Tap to fire · Hold 1.6s for a beam</span>
    <span>Click to fire · Hold 1.6s for a beam</span>
  </div>
  <div class="sb-controls">
    <div data-key="pad" role="img" aria-label="Drag to fly">
      <i></i>
    </div>
    <div class="sb-shortcuts">
      <span>WASD · Fly</span>
      <span>Mouse · Aim</span>
    </div>
    <div class="sb-actions">
      <button type="button" data-key="blink" aria-label="Teleport" aria-keyshortcuts="K Shift">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M1 4h6l7 8-7 8H1l7-8zm10 0h5l7 8-7 8h-5l7-8z"/></svg>
        <span>Teleport</span><kbd>K</kbd>
      </button>
      <button type="button" data-key="fire" aria-label="Blast" aria-keyshortcuts="J Space">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M13 1L3 14h7l-1 9 12-14h-8z"/></svg>
        <span data-sky="fire-label">Blast</span><kbd>J</kbd>
      </button>
    </div>
  </div>`
  host.querySelector<HTMLImageElement>('.sb-mug img')!.src = pilotPortrait
}
