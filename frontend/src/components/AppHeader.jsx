import { Activity, Menu } from 'lucide-react'

const STATUS = {
  checking: { label: 'Conectando', dot: 'bg-subtle animate-soft-pulse' },
  waking: {
    label: 'Despertando servidor…',
    dot: 'bg-sun animate-soft-pulse',
    hint: 'El servidor estaba en reposo; puede tardar hasta 1 minuto en responder.',
  },
  online: { label: 'En línea', dot: 'bg-online' },
  offline: { label: 'Sin conexión', dot: 'bg-coral' },
  misconfigured: {
    label: 'Falta VITE_API_URL',
    dot: 'bg-coral',
    hint: 'Configura VITE_API_URL en el despliegue y vuelve a construir.',
  },
}

/**
 * Barra superior: logotipo, buscador, estado real de la API (useApiHealth) y sesión.
 * `health`: { status: 'checking' | 'waking' | 'online' | 'offline' | 'misconfigured' }.
 */
export default function AppHeader({ health, search, userEmail, onSignOut, onToggleMenu }) {
  const s = STATUS[health?.status] ?? STATUS.checking
  const initial = userEmail?.trim()?.[0]?.toUpperCase() ?? 'K'
  return (
    <header className="sticky top-0 z-40 bg-topbar text-white">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 md:h-16 md:flex-nowrap md:px-6 md:py-0">
        <div className="flex items-center gap-2">
          {onToggleMenu && (
            <button
              type="button"
              onClick={onToggleMenu}
              aria-label="Abrir menú"
              className="grid h-9 w-9 place-items-center rounded-lg text-mint transition-colors hover:bg-white/10 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}
          <p className="text-[20px] font-extrabold uppercase tracking-[0.06em]" aria-label="KOBO POS">
            <span className="text-white">KOBO</span>
            <span className="text-coral">POS</span>
          </p>
        </div>

        <div className="order-last w-full md:order-none md:mx-auto md:w-full md:max-w-md">{search}</div>

        <div className="flex items-center gap-3">
          <span className="relative grid h-8 w-8 place-items-center text-mint" role="status" aria-live="polite" title={s.hint ?? s.label}>
            <Activity className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className={`absolute right-1 top-1 h-2 w-2 rounded-full ring-2 ring-topbar ${s.dot}`} aria-hidden="true" />
            <span className="sr-only">
              Servidor: {s.label}
              {s.hint ? `. ${s.hint}` : ''}
            </span>
          </span>
          <span className="hidden max-w-36 truncate text-[10px] font-semibold uppercase tracking-widest text-subtle sm:inline" aria-hidden="true">
            {s.label}
          </span>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              aria-label={userEmail ? `Cerrar sesión (${userEmail})` : 'Cerrar sesión'}
              title={userEmail ? `Cerrar sesión · ${userEmail}` : 'Cerrar sesión'}
              className="group flex items-center gap-2.5 rounded-full py-1 pl-2 pr-1 transition-colors hover:bg-white/[0.06]"
            >
              <span className="text-[10px] font-bold tracking-widest text-slate-300 group-hover:text-white">SALIR</span>
              <span className="relative grid h-7 w-7 place-items-center rounded-full bg-white text-xs font-bold text-ink">
                {initial}
                <span className="absolute -bottom-0.5 -left-0.5 h-2.5 w-2.5 rounded-full bg-online ring-2 ring-topbar" aria-hidden="true" />
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
