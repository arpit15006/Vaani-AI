import type { SVGAttributes } from 'react'

/** The giant "VAANI" wordmark behind the hero orb (replaces the template's "ROBO"). */
const Wordmark = (props: SVGAttributes<SVGElement>) => {
  return (
    <svg width='1280' height='290' viewBox='0 0 1280 290' fill='none' xmlns='http://www.w3.org/2000/svg' aria-hidden {...props}>
      <text
        x='640'
        y='268'
        textAnchor='middle'
        textLength='1270'
        lengthAdjust='spacingAndGlyphs'
        fill='var(--primary)'
        fillOpacity='0.1'
        style={{ fontFamily: 'var(--font-orbitron)', fontWeight: 800, fontSize: 330, letterSpacing: '-0.02em' }}
      >
        VAANI
      </text>
    </svg>
  )
}

export default Wordmark
