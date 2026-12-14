import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import ResenaPage from './resena/ResenaPage'

/**
 * Entrada propia de la página de reseñas (https://<dominio>/reseña): ligera, pensada para el celular
 * (enlace por WhatsApp o QR). No carga la tienda de reservas ni el Pixel / Analytics.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ResenaPage />
  </StrictMode>,
)
