import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import ReviewPage from './opina/ReviewPage'

/**
 * Entrada propia de la encuesta después de la experiencia (https://<dominio>/opina/<código>). No carga la tienda, el panel, el Pixel ni
 * Analytics: la dirección trae el enlace privado de la encuesta y no debe llegar a terceros.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ReviewPage />
  </StrictMode>,
)
