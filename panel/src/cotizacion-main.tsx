import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import QuotePage from './cotizacion/QuotePage'

/**
 * Entrada propia de la cotización del cliente (https://<dominio>/q/<enlace>). No carga la tienda, el panel, el Pixel ni Analytics:
 * la dirección trae el enlace privado de la cotización y no debe llegar a terceros.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QuotePage />
  </StrictMode>,
)
