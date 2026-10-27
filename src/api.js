async function pedir(ruta, opciones = {}) {
  const res = await fetch(`/api${ruta}`, {
    credentials: 'same-origin',
    headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined,
    ...opciones,
  })
  const cuerpo = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(cuerpo.error || 'Error inesperado')
    error.status = res.status
    throw error
  }
  return cuerpo
}

export const estado = () => pedir('/estado')
export const verificar = () => pedir('/verificar', { method: 'POST' })
export const simular = () => pedir('/simular', { method: 'POST' })
export const mailDePrueba = () => pedir('/mail-de-prueba', { method: 'POST' })
export const avisos = () => pedir('/avisos')
