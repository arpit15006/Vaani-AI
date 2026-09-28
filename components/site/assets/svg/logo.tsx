import type { SVGAttributes } from 'react'

/** Vaani's mark: a "V" whose right stroke turns into sound bars (same as the app icon). */
const Logo = (props: SVGAttributes<SVGElement>) => {
  return (
    <svg width='1em' height='1em' viewBox='0 0 32 32' fill='none' xmlns='http://www.w3.org/2000/svg' {...props}>
      <rect width='32' height='32' rx='7' fill='var(--primary)' />
      <path d='M6.6 9.6 L12.4 21.5 L17.1 12.1' stroke='var(--primary-foreground)' strokeWidth='2.75' strokeLinecap='round' strokeLinejoin='round' />
      <rect x='19.7' y='12.4' width='2.4' height='6.3' rx='1.2' fill='var(--primary-foreground)' />
      <rect x='24' y='9' width='2.4' height='13.1' rx='1.2' fill='var(--primary-foreground)' />
    </svg>
  )
}

export default Logo
