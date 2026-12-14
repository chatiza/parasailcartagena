import { useEffect, useRef, useState } from 'react'
import { FileBarChart } from 'lucide-react'
import { useAdmin } from '../context'
import { LINK_BTN, Notice, PageTitle, RefreshButton, cx } from '../ui'
import Bitacora from './ads/Bitacora'
import Canales from './ads/Canales'
import Comparador from './ads/Comparador'
import EnConstruccion from './ads/EnConstruccion'
import Funnel from './ads/Funnel'
import Informe from './ads/Informe'
import Leads from './ads/Leads'
import MonthPanel from './ads/MonthSection'
import PeriodBar from './ads/PeriodBar'
import Rendimiento from './ads/Rendimiento'
import Ventas from './ads/Ventas'
import { isFuturePeriod, monthPeriod, type Period } from './ads/period'
import { GROUPS, TABS, groupOf, tabHref, type AdsTab } from './ads/tabs'
import type { ChangeRow } from './ads/types'
import { todayIso } from '../format'
import MetaAdsBlock from './MetaAds'

/* «Anuncios»: los anuncios de Meta, las ventas por anuncio y cómo van las ventas frente a la meta. Pantalla SOLO del administrador (menú, API y base lo exigen).
 * Orden de la pantalla, de arriba abajo: 1) el GRUPO (4 tarjetas: Resultados, Leads, Cambios, Reactivar) · 2) la SECCIÓN de ese grupo, con
 * una frase que dice qué muestra · 3) el PERIODO (solo en las secciones que lo usan) · 4) el contenido.
 * Direcciones: #/admin/anuncios (Resumen) y #/admin/anuncios/<sección>. El periodo elegido se conserva al cambiar de sección. */

export type { Kpis } from './ads/types'

function Section({ tab, period, signal, change, onChange }: { tab: AdsTab; period: Period; signal: number; change: ChangeRow | null; onChange: (c: ChangeRow | null) => void }) {
  if (tab.soon) return <EnConstruccion tab={tab} />
  if (tab.id === 'resumen') {
    return (
      <div className="space-y-3">
        {!isFuturePeriod(period) && <Rendimiento period={period} signal={signal} />}
        {period.kind === 'month' ? (
          <MonthPanel month={period.month} signal={signal} />
        ) : (
          <Notice tone="info">La meta y la comparación con el mes anterior se ven con «Este mes» o «Mes pasado».</Notice>
        )}
      </div>
    )
  }
  if (tab.id === 'atribucion') return <MetaAdsBlock period={period} signal={signal} />
  if (tab.id === 'informe') return isFuturePeriod(period) ? <Notice tone="info">Este mes todavía no empieza.</Notice> : <Informe period={period} signal={signal} />
  if (tab.id === 'ventas') return isFuturePeriod(period) ? <Notice tone="info">Este mes todavía no empieza.</Notice> : <Ventas period={period} signal={signal} />
  if (tab.id === 'bitacora') {
    return isFuturePeriod(period)
      ? <Notice tone="info">Este mes todavía no empieza.</Notice>
      : <Bitacora period={period} signal={signal} onCompare={(c) => { onChange(c); window.location.hash = tabHref('comparador') }} />
  }
  if (tab.id === 'comparador') return <Comparador selected={change} onSelect={onChange} />
  if (tab.id === 'leads') return isFuturePeriod(period) ? <Notice tone="info">Este mes todavía no empieza.</Notice> : <Leads period={period} signal={signal} />
  if (tab.id === 'canales') return isFuturePeriod(period) ? <Notice tone="info">Este mes todavía no empieza.</Notice> : <Canales period={period} signal={signal} />
  if (tab.id === 'funnel') return isFuturePeriod(period) ? <Notice tone="info">Este mes todavía no empieza.</Notice> : <Funnel period={period} signal={signal} />
  return <EnConstruccion tab={tab} />
}

/** Los dos niveles de la navegación: el grupo (tarjetas) y, dentro, sus secciones (pestañas) con la frase de la que está abierta. */
function AdsNav({ tab }: { tab: AdsTab }) {
  const group = groupOf(tab)
  // Al volver a un grupo se abre la última sección que se estaba viendo en él.
  const last = useRef<Record<string, string>>({})
  useEffect(() => {
    last.current[group.id] = tab.id
  }, [group.id, tab.id])
  return (
    <div className="space-y-2.5">
      <nav aria-label="Grupos de Anuncios">
        <ul className="grid grid-cols-4 gap-1.5 sm:gap-3">
          {GROUPS.map((g) => {
            const on = g.id === group.id
            const ready = g.tabs.some((t) => !t.soon)
            return (
              <li key={g.id}>
                <a
                  href={tabHref(g.tabs[0]!.id)}
                  onClick={(e) => {
                    const back = last.current[g.id]
                    if (!back || back === g.tabs[0]!.id) return
                    e.preventDefault()
                    window.location.hash = tabHref(back)
                  }}
                  aria-current={on ? 'true' : undefined}
                  className={cx(
                    'group relative flex h-full flex-col items-center gap-1 rounded-3xl px-1 py-2.5 text-center transition duration-150 sm:flex-row sm:gap-3 sm:p-3 sm:text-left',
                    on
                      ? 'bg-navy-soft text-white shadow-md'
                      : 'bg-white text-navy ring-2 ring-navy/10 hover:-translate-y-0.5 hover:ring-navy/30 hover:shadow-md active:translate-y-0',
                  )}
                >
                  <span aria-hidden className={cx('grid size-9 shrink-0 place-items-center rounded-2xl transition group-hover:-rotate-6 sm:size-11', g.color)}><g.icon className="size-[18px] sm:size-5" /></span>
                  <span className="min-w-0">
                    <b className="block text-[11px] font-extrabold leading-tight sm:font-brand sm:text-lg sm:font-normal">{g.label}</b>
                    <span className={cx('hidden text-xs font-bold sm:block', on ? 'text-white/90' : 'text-navy/60')}>{g.hint}</span>
                  </span>
                  {!ready && <span aria-hidden className="absolute -right-1 -top-1.5 rounded-full bg-crab-strong px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-white sm:right-2 sm:top-2">Pronto</span>}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
      <div className="rounded-[1.5rem] bg-cream/70 p-1.5 ring-2 ring-navy/10">
        <nav aria-label="Secciones de Anuncios">
          <ul className="flex flex-wrap gap-1.5 p-0.5">
            {group.tabs.map((t) => {
              const on = t.id === tab.id
              return (
                <li key={t.id}>
                  <a
                    href={tabHref(t.id)}
                    aria-current={on ? 'page' : undefined}
                    title={t.about}
                    className={cx(
                      'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-extrabold transition duration-150 sm:px-4',
                      on ? 'bg-sand text-navy shadow-sm ring-2 ring-inset ring-navy' : 'text-navy hover:bg-white active:scale-[0.98]',
                      t.soon && !on && 'text-navy/60',
                    )}
                  >
                    <t.icon className="size-4 shrink-0" aria-hidden />
                    {t.label}
                    {t.soon && <span aria-hidden className="rounded-full bg-navy/10 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide">Pronto</span>}
                  </a>
                </li>
              )
            })}
          </ul>
        </nav>
        {/* Las secciones en construcción ya explican lo suyo en su tarjeta. */}
        {!tab.soon && <p className="px-3 pb-1.5 pt-1 text-xs font-semibold text-navy/75 sm:text-sm">{tab.about}</p>}
      </div>
    </div>
  )
}

/** «Anuncios» (solo el administrador). */
export default function AnnouncementsKpis() {
  const { route, go } = useAdmin()
  const [signal, setSignal] = useState(0)
  const [period, setPeriod] = useState<Period>(() => monthPeriod(todayIso().slice(0, 7)))
  // El cambio que se está comparando (se elige en la Bitácora o en el propio Comparador).
  const [change, setChange] = useState<ChangeRow | null>(null)
  // El reporte diario se mudó a «Comunicación → WhatsApp»: la dirección de antes lleva allá.
  const moved = route.id === 'reporte'
  useEffect(() => {
    if (moved) go('avisos', 'reporte')
  }, [moved, go])
  const tab = TABS.find((t) => t.id === (route.id ?? 'resumen')) ?? TABS[0]!
  if (moved) return null
  return (
    <>
      <PageTitle
        title="Anuncios"
        sub="Tus anuncios de Meta y las ventas frente a la meta del mes"
        actions={
          <>
            <a href="#/admin/avisos/reporte" title="El PDF de cada mañana se configura en Comunicación → WhatsApp" className={LINK_BTN}>
              <FileBarChart className="size-4" aria-hidden /> Reporte por WhatsApp
            </a>
            <RefreshButton onClick={() => setSignal((n) => n + 1)} />
          </>
        }
      />
      <div className="space-y-3">
        <AdsNav tab={tab} />
        {tab.period && <PeriodBar period={period} onChange={setPeriod} />}
        <Section tab={tab} period={period} signal={signal} change={change} onChange={setChange} />
      </div>
    </>
  )
}
