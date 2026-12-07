/** Animated PISCES twin-fish mark and static SVG fallback for the running Chat status. */
import { useState } from 'react'
import { PiscesMarkShape } from '@deepseek-ai/dsh-client-ui-primitives'
import runningPiscesGif from '../assets/running-pisces@2x.gif'
import css from './ChatView.module.css'

/** Render the branded running indicator while respecting reduced-motion preferences. */
export function RunningPiscesMark() {
  const [animationFailed, setAnimationFailed] = useState(false)
  return (
    <span className={css.runningIcon} aria-hidden="true">
      {!animationFailed && (
        <img
          className={css.runningPiscesAnimated}
          src={runningPiscesGif}
          alt=""
          onError={() => { setAnimationFailed(true) }}
        />
      )}
      <svg
        className={css.runningPiscesStill}
        data-fallback={animationFailed || undefined}
        width="100%"
        height="100%"
        viewBox="0 0 64 64"
        fill="none"
      >
        <PiscesMarkShape />
      </svg>
    </span>
  )
}
