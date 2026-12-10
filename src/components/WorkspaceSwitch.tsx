import { useStore } from '../store'
import type { AppMode } from '../types'

const MODES: { mode: AppMode; label: string; title: string }[] = [
  { mode: 'simple', label: 'Simple', title: 'Friendly simple studio' },
  { mode: 'paperPro', label: 'Pro', title: 'Full editing tools' },
  { mode: 'flip', label: 'Tablet', title: 'Tablet-style animation workspace' },
]

/** The workspaces: Simple, Pro and the tablet style workspace. The Paper/Normal switch decides their skin. */
export function WorkspaceSwitch({ className = '' }: { className?: string }) {
  const { state, dispatch } = useStore()
  const paperSkin = state.mode === 'simple' || state.mode === 'paperPro' || state.mode === 'flipPaper'
  const isActive = (mode: AppMode) =>
    mode === 'simple' ? state.mode === 'simple' || state.mode === 'simpleNormal'
      : mode === 'paperPro' ? state.mode === 'paperPro' || state.mode === 'pro'
        : state.mode === 'flip' || state.mode === 'flipPaper'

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
            if (item.mode === 'simple') {
              dispatch({ type: 'SET_MODE', mode: paperSkin ? 'simple' : 'simpleNormal' })
              return
            }
            if (item.mode === 'paperPro') {
              dispatch({ type: 'SET_MODE', mode: paperSkin ? 'paperPro' : 'pro' })
              return
            }
            if (state.mode !== 'flipPaper' && state.mode !== 'flip') localStorage.setItem('animate-flip-return', state.mode)
            dispatch({ type: 'SET_MODE', mode: paperSkin ? 'flipPaper' : 'flip' })
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
