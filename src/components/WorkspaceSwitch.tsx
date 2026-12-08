import { useStore } from '../store'
import type { AppMode } from '../types'

const MODES: { mode: AppMode; label: string; title: string }[] = [
  { mode: 'simple', label: 'Simple', title: 'Friendly paper studio' },
  { mode: 'paperPro', label: 'Pro', title: 'Full editing tools with the paper look' },
]

/** The two paper-workspace styles. The classic Animate Pro editor stays separate. */
export function WorkspaceSwitch({ className = '' }: { className?: string }) {
  const { state, dispatch } = useStore()
  return (
    <div className={`workspace-switch ${className}`} role="tablist" aria-label="Paper workspace style">
      {MODES.map((item) => (
        <button
          key={item.mode}
          role="tab"
          aria-selected={state.mode === item.mode}
          className={state.mode === item.mode ? 'active' : ''}
          title={item.title}
          onClick={() => dispatch({ type: 'SET_MODE', mode: item.mode })}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
