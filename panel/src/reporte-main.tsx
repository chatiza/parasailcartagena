import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import ReportPage from './reporte/ReportPage'

/**
 * Entrada propia del reporte en vivo (https://<dominio>/r/<enlace>): la página privada de un contacto de un reporte a la medida.
 * No carga la tienda, el panel, el Pixel ni Analytics: la dirección trae el enlace personal y no debe llegar a terceros.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ReportPage />
  </StrictMode>,
)
