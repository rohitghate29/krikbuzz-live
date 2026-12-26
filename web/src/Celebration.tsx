import { useEffect, useRef } from 'react'

export type Hit = 'four' | 'six' | 'wicket' | 'duck'

// The files and their license are in animations-license.txt.
const loadPlayer = () => import('./player.ts')

// The duck takes ten seconds to cross in the original, and is drawn only at the bottom of its page.
const DUCK = { speed: 4.6, viewBox: '0 640 1920 440' }

/**
 * Plays once over the ground and behind the score. It plays even where the device asks for less motion,
 * because it is small and over in two seconds, and its last frame alone does not tell the story.
 */
export function Celebration({ hit }: { hit: Hit | null }) {
  const box = useRef<HTMLDivElement>(null)

  // Fetched ahead of time, so the first four is not late.
  useEffect(() => void loadPlayer().catch(() => {}), [])

  useEffect(() => {
    if (!hit) return
    let stop = () => {}
    let isOver = false
    loadPlayer().then(
      (player) => {
        if (isOver) return
        const isDuck = hit === 'duck'
        const animation = player.lottie.loadAnimation({
          container: box.current!,
          renderer: 'svg',
          loop: false,
          autoplay: false,
          // The player changes what it is given.
          animationData: structuredClone(player[hit]),
          rendererSettings: isDuck ? { viewBoxSize: DUCK.viewBox } : {},
        })
        stop = () => animation.destroy()
        if (isDuck) animation.setSpeed(DUCK.speed)
        animation.play()
      },
      (err) => console.warn('The animation did not load:', err),
    )
    return () => {
      isOver = true
      stop()
    }
  }, [hit])

  return <div ref={box} className={`celebration ${hit ?? ''}`} aria-hidden="true" />
}
