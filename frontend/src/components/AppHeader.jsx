const STATUS = {
  checking: { label: 'Conectando', dot: 'bg-white/50 animate-soft-pulse', text: 'text-muted' },
  online: { label: 'En línea', dot: 'bg-success', text: 'text-success' },
  offline: { label: 'Sin conexión', dot: 'bg-danger', text: 'text-danger' },
}

/**
 * Encabezado del área de venta: título, estado real de la API (useApiHealth) y buscador.
 * `health`: { status: 'checking' | 'online' | 'offline' }.
 */
export default function AppHeader({ health, search }) {
  const s = STATUS[health?.status ?? 'checking']
  return (
    <header className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-white">Nueva Venta</h1>
        <span
          className={`flex items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5 text-sm font-medium ${s.text}`}
          role="status"
          aria-live="polite"
        >
          <span className={`h-2 w-2 rounded-full ${s.dot}`} aria-hidden="true" />
          {s.label}
        </span>
      </div>
      {search}
    </header>
  )
}
