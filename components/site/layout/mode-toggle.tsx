'use client'

import { useSyncExternalStore } from 'react'

import { MoonIcon, SunIcon } from 'lucide-react'

import { MatterButton } from '@/components/site/ui/matter-button'

// Same theme as the app: <html class="dark">, remembered in localStorage (see app/layout.tsx).
const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
const isDarkNow = () => document.documentElement.classList.contains('dark')

export const ModeToggle = () => {
  const isDark = useSyncExternalStore(subscribe, isDarkNow, () => true)

  const toggle = () => {
    document.documentElement.classList.toggle('dark', !isDark)
    try {
      localStorage.setItem('vaaniai_theme', isDark ? 'light' : 'dark')
    } catch {}
  }

  return (
    <MatterButton onClick={toggle} className='**:data-[slot=button]:size-10 **:data-[slot=button]:px-0' aria-label='Toggle theme'>
      {isDark ? <SunIcon /> : <MoonIcon />}
    </MatterButton>
  )
}
