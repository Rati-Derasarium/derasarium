import { useLayoutEffect, useRef } from 'react'
import { EnergyModule } from '@derasarium/games/energy-fight'
import './energy.css'
type BoardProps = {
  paused: boolean
  prefix?: string
  sound: boolean
  onFinish: () => void
  onStart: () => void
  onMenu?: () => void
}
export function EnergyBoard(props: BoardProps) {
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<EnergyModule | null>(null)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  useLayoutEffect(() => {
    const instance = new EnergyModule(props.prefix)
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
export function FlightGuide() {
  return (
    <div className="ef-guide">
      <span>
        <kbd>WASD</kbd> Fly
      </span>
      <span>
        <kbd>Space</kbd> Attack · Hold to charge
      </span>
      <span>
        <kbd>Shift</kbd> Blink
      </span>
      <span className="ef-tips">Drag to fly · Tap to attack · Hold to charge</span>
      <span>Full meter + charge = Nova</span>
    </div>
  )
}
