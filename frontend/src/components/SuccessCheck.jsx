/**
 * Círculo verde con marca de verificación animada (anillo que se expande y trazo que se dibuja).
 * Decorativo: el texto "Pago confirmado" lo aporta quien lo usa. Solo transform/opacity y stroke-dashoffset.
 */
export default function SuccessCheck({ size = 80 }) {
  return (
    <span className="relative inline-grid place-items-center" style={{ width: size, height: size }} aria-hidden="true">
      <span className="absolute inset-0 rounded-full bg-mint animate-ring" />
      <span className="grid h-full w-full place-items-center rounded-full bg-mint text-white shadow-lg shadow-mint/30 animate-pop">
        <svg viewBox="0 0 24 24" width={size * 0.55} height={size * 0.55} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" strokeDasharray="30" className="animate-draw" />
        </svg>
      </span>
    </span>
  )
}
