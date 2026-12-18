import { createContext, ReactNode, useContext, useEffect, useState } from 'react'
import { storage } from '../services/storage/storage'

type Theme = 'light' | 'dark'

function getInitialTheme(): Theme {
  const saved = storage.get<string | null>('theme', null)
  if (saved === 'light' || saved === 'dark') return saved
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

const Ctx = createContext<{ theme: Theme; toggle: () => void; setTheme: (t: Theme) => void }>({
  theme: 'light',
  toggle: () => {},
  setTheme: () => {},
})

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.style.colorScheme = theme
    storage.set('theme', theme)
  }, [theme])

  return (
    <Ctx.Provider
      value={{
        theme,
        toggle: () => setTheme(t => (t === 'light' ? 'dark' : 'light')),
        setTheme,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useTheme = () => useContext(Ctx)
