import { useStore } from '../store'

/**
 * Toggles the Pro editor between the paper skin and the normal Animate look.
 * The project and current frame stay untouched.
 */
export function SkinSwitch({ className = '' }: { className?: string }) {
  const { state, dispatch } = useStore()
  return (
    <div className={`paper-skin-switch ${className}`} role="tablist" aria-label="Pro editor style">
      <button
        role="tab"
        aria-selected={state.mode === 'paperPro'}
        className={state.mode === 'paperPro' ? 'active' : ''}
        title="Paper look"
        onClick={() => dispatch({ type: 'SET_MODE', mode: 'paperPro' })}
      >Paper</button>
      <button
        role="tab"
        aria-selected={state.mode === 'pro'}
        className={state.mode === 'pro' ? 'active' : ''}
        title="Normal Animate look"
        onClick={() => dispatch({ type: 'SET_MODE', mode: 'pro' })}
      >Normal</button>
    </div>
  )
}
