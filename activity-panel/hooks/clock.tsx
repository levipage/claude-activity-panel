import type { ClientModule } from 'claude-code'

// A clock that ticks by itself, once a second, so the panel around it does not
// have to redraw. It re-syncs whenever the panel hands it a new `now`.

type Props = {
  from: number
  now: number
  color: string | null
  bold: boolean
  dim: boolean
  suffix: string | null
  /** Monospace digits; false for a clock inside proportional text. Default true. */
  mono?: boolean
}

type State = { base: number; ticks: number }

const fmt = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')

  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

const started = new WeakSet<object>()

const Clock: ClientModule<Props, State> = (props, surface) => {
  const { Text } = surface.elements
  const st = surface.state
  if (!started.has(surface)) {
    started.add(surface)
    surface.every(1000, () => {
      const s = surface.state
      if (s) surface.setState({ base: s.base, ticks: s.ticks + 1 })
    })
  }
  if (!st || st.base !== props.now) surface.setState({ base: props.now, ticks: 0 })
  const ticks = st && st.base === props.now ? st.ticks : 0

  return (
    <Text mono={props.mono !== false} color={props.color ?? undefined} bold={props.bold} dimColor={props.dim}>
      {fmt(props.now + ticks * 1000 - props.from)}
      {props.suffix ?? ''}
    </Text>
  )
}

export default Clock
