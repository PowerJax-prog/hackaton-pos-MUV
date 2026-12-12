import { useEffect, useRef } from 'react'

/**
 * Contenedor base: hoja inferior en móvil, tarjeta centrada en escritorio.
 * `onClose` opcional: si no se pasa, el modal no se cierra con Escape ni clic fuera.
 */
export default function Modal({ open, onClose, labelledBy, children }) {
  const panelRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape' && onClose) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0e0d18]/75 backdrop-blur-sm animate-fade-in sm:items-center sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl border border-white/10 bg-card text-white shadow-2xl outline-none animate-sheet-in sm:max-w-md sm:rounded-3xl"
      >
        {children}
      </div>
    </div>
  )
}
