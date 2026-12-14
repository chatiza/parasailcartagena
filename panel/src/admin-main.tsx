import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import AdminApp from './admin/AdminApp'

/**
 * Entrada propia del panel (https://<dominio>/admin): su propia página HTML con su tarjeta de vista previa (WhatsApp, etc.),
 * ícono e instalación como app. No carga la web pública, ni el Pixel de Meta, ni Google Analytics.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminApp />
  </StrictMode>,
)
