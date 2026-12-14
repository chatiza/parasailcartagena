import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { business } from '../config/business'
import type { Lang } from '../config/types'
import { es, type Dict } from './es'
import { en } from './en'

const dictionaries: Record<Lang, Dict> = { es, en }
const STORAGE_KEY = 'parasail:lang'

function initialLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'es' || stored === 'en') return stored
  } catch {
    /* almacenamiento no disponible */
  }
  return business.defaultLang
}

interface I18nValue {
  lang: Lang
  t: Dict
  setLang: (l: Lang) => void
  formatDuration: (minutes: number) => string
}

const I18nContext = createContext<I18nValue | null>(null)

export function formatDurationWith(dict: Dict, minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const parts: string[] = []
  if (h > 0) parts.push(`${h} ${h === 1 ? dict.time.hour[0] : dict.time.hour[1]}`)
  if (m > 0) parts.push(`${m} ${m === 1 ? dict.time.minute[0] : dict.time.minute[1]}`)
  return parts.join(` ${dict.time.and} `)
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang)
  const t = dictionaries[lang]

  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try {
      localStorage.setItem(STORAGE_KEY, l)
    } catch {
      /* ignorar */
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
    document.title = t.meta.title
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', t.meta.description)
  }, [lang, t])

  const value = useMemo<I18nValue>(
    () => ({ lang, t, setLang, formatDuration: (min) => formatDurationWith(t, min) }),
    [lang, t, setLang],
  )
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

/** Como useI18n, pero sin exigir el proveedor (el panel interno no lo usa): null si no hay. */
export function useOptionalI18n(): I18nValue | null {
  return useContext(I18nContext)
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n debe usarse dentro de I18nProvider')
  return ctx
}

export type { Dict }
export const dictionariesByLang = dictionaries
