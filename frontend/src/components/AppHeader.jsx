import { useEffect, useState } from 'react'
import { Store } from 'lucide-react'
import { formatShortDate } from '../utils/format'

function useOnlineStatus() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}

/** Header fijo de la terminal. `search` es el omnibox (se muestra en una segunda fila en móvil). */
export default function AppHeader({ search }) {
  const online = useOnlineStatus()
  const today = formatShortDate()

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-4 px-4 lg:px-6">
        <div className="flex shrink-0 items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-white">
            <Store className="h-[18px] w-[18px]" strokeWidth={2.25} />
          </div>
          <div className="leading-tight">
            <p className="text-[15px] font-bold tracking-tight text-ink">PuntoVenta</p>
            <p className="text-xs text-muted">Terminal CoDi · Caja 01</p>
          </div>
        </div>

        <div className="hidden flex-1 justify-center md:flex">
          <div className="w-full max-w-md">{search}</div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-3 md:ml-0">
          <span
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
              online ? 'bg-mint text-mint-ink' : 'bg-rose-50 text-rose-700'
            }`}
            role="status"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-brand' : 'bg-rose-500'}`} aria-hidden="true" />
            {online ? 'En línea' : 'Sin conexión'}
          </span>
          <span className="hidden text-sm font-medium text-muted num sm:inline">{today}</span>
        </div>
      </div>

      <div className="px-4 pb-3 md:hidden">{search}</div>
    </header>
  )
}
