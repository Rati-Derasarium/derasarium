import { usePracticeActivity } from './usePracticeActivity'
import { Skybreak } from './sky/Skybreak'

export default function EnergyPractice({ exit, invite }: { exit: () => void; invite?: () => void }) {
  const { start, end } = usePracticeActivity('energy-fight')
  return <Skybreak exit={exit} invite={invite} onStart={start} onEnd={end} />
}
