import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // En desarrollo el front corre en :5173 y el server en :1007. El proxy evita
  // tener que configurar CORS y hace que la cookie del portal viaje igual.
  server: { proxy: { '/api': 'http://localhost:1007' } },
})
