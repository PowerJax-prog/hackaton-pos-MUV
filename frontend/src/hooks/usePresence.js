import { useEffect, useState } from 'react'

/**
 * Mantiene montado un elemento `ms` milisegundos tras cerrarse para que pueda animar su salida.
 * → { mounted, closing }. No retrasa el estado real: `open` cambia al instante; solo se difiere el desmontaje.
 */
export default function usePresence(open, ms = 160) {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true) // ajuste durante el render (patrón permitido por React)
  useEffect(() => {
    if (open || !mounted) return
    const t = setTimeout(() => setMounted(false), ms)
    return () => clearTimeout(t)
  }, [open, mounted, ms])
  return { mounted, closing: mounted && !open }
}
