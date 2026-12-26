import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'

type Theme = 'dark' | 'light'

type ThemeContextValue = {
  theme: Theme
  setTheme: (t: Theme) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('dark')

  useEffect(() => {
    // load persisted setting (best-effort)
    api.settings().then((s) => {
      const t = s?.theme === 'light' ? 'light' : 'dark'
      setThemeState(t)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.classList.toggle('light', theme === 'light')
  }, [theme])

  const value = useMemo<ThemeContextValue>(() => ({
    theme,
    setTheme: (t) => {
      setThemeState(t)
      api.updateSetting('theme', t).catch(() => {})
    },
    toggleTheme: () => {
      setThemeState((prev) => {
        const next = prev === 'dark' ? 'light' : 'dark'
        api.updateSetting('theme', next).catch(() => {})
        return next
      })
    }
  }), [theme])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}
