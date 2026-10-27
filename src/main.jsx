import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Las fuentes van empaquetadas, nunca desde Google Fonts: la intranet corre en
// una LAN que puede no tener salida a internet (sistema de diseno §1).
import '@fontsource/archivo/400.css'
import '@fontsource/archivo/500.css'
import '@fontsource/archivo/600.css'
import '@fontsource/archivo/700.css'
import '@fontsource/archivo/800.css'

// Base compartida copiada del portal. Si algo tiene que cambiar para todas las
// apps, se cambia en Rivara-Intranet y se vuelve a copiar.
import './rivara-ui.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
