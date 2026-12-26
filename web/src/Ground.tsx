import { memo } from 'react'

const crowd = Array.from({ length: 150 }, (_, i) => {
  const angle = Math.PI * (1.03 + (0.94 * ((i * 37) % 150)) / 150)
  const row = 1.1 + 0.055 * (i % 5)
  return { x: Math.round(400 + 430 * row * Math.cos(angle)), y: Math.round(330 + 165 * row * Math.sin(angle)) }
})
const lamps = [130, 630].flatMap((x) => Array.from({ length: 12 }, (_, i) => ({ x: x + (i % 4) * 13, y: 48 + Math.floor(i / 4) * 12 })))

/** A drawn ground at night. It never shows where a ball went, because the match data does not say. */
export const Ground = memo(function Ground() {
  return (
    <svg className="ground" aria-hidden="true" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
      <rect width="800" height="500" fill="#0a1a1c" />
      <path className="beams" d="M150 70L-40 420H470zM650 70L330 420H840z" />
      <ellipse cx="400" cy="330" rx="570" ry="218" fill="#10251f" />
      <g fill="#8fa89b" opacity="0.55">
        {crowd.map(({ x, y }, i) => (
          <circle key={i} cx={x} cy={y} r="2.2" />
        ))}
      </g>
      <clipPath id="oval">
        <ellipse cx="400" cy="345" rx="440" ry="172" />
      </clipPath>
      <g clipPath="url(#oval)">
        <rect y="150" width="800" height="350" fill="#14513a" />
        {[0, 2, 4, 6, 8].map((i) => (
          <path key={i} d={`M${i * 90 - 40} 500L${i * 50 + 175} 160h50L${i * 90 + 50} 500z`} fill="#195e44" />
        ))}
      </g>
      <ellipse cx="400" cy="335" rx="250" ry="92" fill="none" stroke="#dbe8e0" strokeWidth="2" strokeDasharray="7 9" opacity="0.5" />
      <path d="M384 278h32l18 122h-68z" fill="#b99f6b" />
      <path d="M380 292h40M371 384h58" stroke="#f2f6f3" strokeWidth="2" />
      <path d="M150 90V205M650 90V205" stroke="#33483f" strokeWidth="6" />
      <g className="lamps">
        {lamps.map(({ x, y }) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="4.2" />
        ))}
      </g>
    </svg>
  )
})
