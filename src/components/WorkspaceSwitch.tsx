import { useStore } from '../store'
import type { AppMode } from '../types'

const MODES: { mode: AppMode; label: string; title: string }[] = [
  { mode: 'simple', label: 'Simple', title: 'Friendly paper studio' },
  { mode: 'paperPro', label: 'Pro', title: 'Full editing tools with the paper look' },
  { mode: 'flip', label: 'Flip', title: 'Flip Animation style workspace' },
]

/** The paper-family workspaces: Simple, Pro and the Flip replica. */
export function WorkspaceSwitch({ className = '' }: { className?: string }) {
  const { state, dispatch } = useStore()
  const isActive = (mode: AppMode) =>
    mode === 'paperPro' ? state.mode === 'paperPro' || state.mode === 'pro'
      : mode === 'flip' ? state.mode === 'flip' || state.mode === 'flipPaper'
        : state.mode === mode
  return (
    <div className={`workspace-switch ${className}`} role="tablist" aria-label="Workspace style">
      {MODES.map((item) => (
        <button
          key={item.mode}
          role="tab"
          aria-selected={isActive(item.mode)}
          className={isActive(item.mode) ? 'active' : ''}
          title={item.title}
          onClick={() => {
            if (item.mode === 'flip') {
              if (state.mode !== 'flipPaper' && state.mode !== 'flip') localStorage.setItem('animate-flip-return', state.mode)
              const paperSkin = state.mode === 'simple' || state.mode === 'paperPro' || state.mode === 'flipPaper'
              dispatch({ type: 'SET_MODE', mode: paperSkin ? 'flipPaper' : 'flip' })
              return
            }
            dispatch({ type: 'SET_MODE', mode: item.mode })
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
