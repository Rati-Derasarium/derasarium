import { useLayoutEffect, useRef } from 'react'
import { DuskModule } from '@derasarium/games/dusk-clash'
import './energy.css'
import './dusk.css'
type BoardProps = {
  paused: boolean
  prefix?: string
  sound: boolean
  onFinish: () => void
  onStart: () => void
  onMenu?: () => void
}
export function DuskBoard(props: BoardProps) {
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<DuskModule | null>(null)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  useLayoutEffect(() => {
    const instance = new DuskModule(props.prefix)
    game.current = instance
    instance.init(host.current!, 'practice', null, 0)
    instance.addEventListener('fightStart', () => latest.current.onStart())
    instance.addEventListener('fightMenu', () => latest.current.onMenu?.())
    instance.addEventListener('gameOver', () => latest.current.onFinish())
    return () => {
      instance.destroy()
      game.current = null
    }
  }, [props.prefix])
  useLayoutEffect(() => {
    game.current?.setSound(props.sound)
  }, [props.sound, props.prefix])
  useLayoutEffect(() => {
    if (props.paused) game.current?.pause()
    else game.current?.start()
  }, [props.paused, props.prefix])
  return <div className="ef-host" ref={host} />
}
export function DuskGuide() {
  return (
    <div className="dc-guide">
      <span>
        <kbd>A D</kbd> Move
      </span>
      <span>
        <kbd>W</kbd> Jump
      </span>
      <span>
        <kbd>S</kbd> Guard
      </span>
      <span>
        <kbd>J</kbd> Punch
      </span>
      <span>
        <kbd>K</kbd> Kick
      </span>
      <span>
        <kbd>Shift</kbd> Dodge
      </span>
      <span>
        <kbd>L</kbd> Rush
      </span>
      <small>Chain three hits for a finisher. Rush needs a full gold meter.</small>
    </div>
  )
}
