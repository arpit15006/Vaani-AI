"use client"

import { useSyncExternalStore } from "react"
import { Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"

// The theme lives on <html class="dark">, set before paint by the layout's inline script.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

const isDarkNow = () => document.documentElement.classList.contains("dark")

export function ThemeToggle() {
  const isDark = useSyncExternalStore(subscribe, isDarkNow, () => false)

  const toggle = () => {
    document.documentElement.classList.toggle("dark", !isDark)
    try {
      localStorage.setItem("vaaniai_theme", isDark ? "light" : "dark")
    } catch {}
  }

  return (
    <Button variant="ghost" size="icon-sm" onClick={toggle} className="rounded-full" aria-label="Toggle theme">
      {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  )
}
