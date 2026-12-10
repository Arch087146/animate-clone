import { useStore } from '../store'

/**
 * Paper / Normal skin switch. Paper keeps the current workspace and gives it
 * the paper treatment; Normal moves to the neutral version of that workspace.
 */
export function SkinSwitch({ className = '' }: { className?: string }) {
  const { state, dispatch } = useStore()
  const paper = state.mode === 'simple' || state.mode === 'paperPro' || state.mode === 'flipPaper'

  const choosePaper = () => {
    if (state.mode === 'pro') dispatch({ type: 'SET_MODE', mode: 'paperPro' })
    else if (state.mode === 'simpleNormal') dispatch({ type: 'SET_MODE', mode: 'simple' })
    else if (state.mode === 'flip') dispatch({ type: 'SET_MODE', mode: 'flipPaper' })
  }
  const chooseNormal = () => {
    if (state.mode === 'simple') dispatch({ type: 'SET_MODE', mode: 'simpleNormal' })
    else if (state.mode === 'paperPro') dispatch({ type: 'SET_MODE', mode: 'pro' })
    else if (state.mode === 'flipPaper') dispatch({ type: 'SET_MODE', mode: 'flip' })
  }

  return (
    <div className={`paper-skin-switch ${className}`} role="tablist" aria-label="Editor style">
      <button
        role="tab"
        aria-selected={paper}
        className={paper ? 'active' : ''}
        title="Paper style"
        onClick={choosePaper}
      >Paper</button>
      <button
        role="tab"
        aria-selected={!paper}
        className={!paper ? 'active' : ''}
        title="Normal style"
        onClick={chooseNormal}
      >Normal</button>
    </div>
  )
}
