import { useEffect, useId, useRef, useState } from 'react'
import { Camera, CameraOff, ScanBarcode } from 'lucide-react'
import { dedupeScan } from '../utils/scanDedupe'

function cameraErrorMessage(err) {
  if (!window.isSecureContext) return 'La cámara requiere HTTPS. Escribe el código en el buscador.'
  if (err?.name === 'NotAllowedError') return 'Permiso de cámara denegado. Escribe el código en el buscador.'
  if (err?.name === 'NotFoundError') return 'No se encontró cámara. Escribe el código en el buscador.'
  return 'No se pudo abrir la cámara. Escribe el código en el buscador.'
}

/**
 * Lector de códigos con la cámara (html5-qrcode). Solo LEE: entrega el código con `onCode(código)` y la
 * app decide qué hacer (consultar el producto, ofrecer el alta, agregar al carrito).
 *  - La misma lectura no se repite mientras el código siga a la vista (dedupeScan).
 *  - Con `paused` (cobro activo) o con la pestaña oculta la cámara se APAGA y vuelve sola al reanudar.
 *  - La cámara se libera siempre: al detener, al desmontar y si el desmontaje ocurre durante el arranque.
 */
export default function BarcodeScanner({ onCode, paused = false, pausedText = 'Cámara en pausa', cooldownMs = 2000 }) {
  const readerId = `reader-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const [enabled, setEnabled] = useState(false) // el cajero quiere la cámara encendida
  const [running, setRunning] = useState(false)
  const [error, setError] = useState(null)
  const [flashKey, setFlashKey] = useState(0) // cada lectura aceptada reinicia la confirmación visual
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')

  const lastRef = useRef(null)
  const cbRef = useRef(onCode)
  useEffect(() => {
    cbRef.current = onCode
  })

  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (!enabled || paused || hidden) return
    let cancelled = false
    let started = false
    let scanner = null

    const release = () => {
      const s = scanner
      if (!s) return
      s.stop()
        .catch(() => {}) // ya detenido
        .finally(() => {
          try {
            s.clear()
          } catch {
            // sin vista
          }
        })
    }

    const handle = (raw) => {
      if (cancelled) return
      const code = String(raw).trim()
      if (!code) return
      const { accept, next } = dedupeScan(lastRef.current, code, Date.now(), cooldownMs)
      lastRef.current = next
      if (accept) {
        setFlashKey((k) => k + 1) // solo estado de UI: no está en las dependencias del efecto, la cámara no se reinicia
        cbRef.current?.(code)
      }
    }

    ;(async () => {
      let lib
      try {
        // La librería (~330 kB) se descarga solo cuando el cajero enciende la cámara.
        lib = await import('html5-qrcode')
      } catch {
        if (!cancelled) {
          setError('No se pudo cargar el lector de cámara. Escribe el código en el buscador.')
          setEnabled(false)
        }
        return
      }
      if (cancelled) return
      const { Html5Qrcode, Html5QrcodeSupportedFormats: F } = lib
      scanner = new Html5Qrcode(readerId, {
        formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      })
      try {
        await scanner.start({ facingMode: 'environment' }, { fps: 10, aspectRatio: 4 / 3, qrbox: { width: 260, height: 160 } }, handle, undefined)
        started = true
      } catch (err) {
        if (!cancelled) {
          setError(cameraErrorMessage(err))
          setEnabled(false)
          setRunning(false)
        }
        return
      }
      // Si el componente se desmontó o se pausó mientras arrancaba, la cámara se apaga de inmediato.
      if (cancelled) release()
      else {
        setError(null)
        setRunning(true)
      }
    })()

    return () => {
      cancelled = true
      setRunning(false)
      if (started) release()
    }
  }, [enabled, paused, hidden, readerId, cooldownMs])

  const active = enabled && !paused && !hidden

  return (
    <div>
      {/*
        Marco de tamaño fijo: html5-qrcode inyecta un <video> con el ancho del contenedor y la altura que le dé la
        cámara (en un celular vertical es más alto que ancho). El marco impone relación 4:3 y altura máxima, y el
        video se recorta con object-cover en lugar de crecer. Los !important vencen los estilos en línea de la librería.
      */}
      <div className="relative mx-auto aspect-[4/3] max-h-[min(55vh,26rem)] w-full max-w-full overflow-hidden rounded-lg border border-slate-100 bg-tile">
        <div
          id={readerId}
          className="h-full w-full overflow-hidden [&_canvas]:!max-h-full [&_canvas]:!max-w-full [&_video]:!h-full [&_video]:!w-full [&_video]:!max-w-full [&_video]:!object-cover"
        />
        {/* Línea de escaneo (decorativa, no intercepta el puntero ni toca el <video>) */}
        {running && (
          <div className="scan-line pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            <div className="h-full animate-scan border-b-2 border-mint bg-gradient-to-b from-transparent to-mint/20" />
          </div>
        )}
        {/* Confirmación breve de lectura */}
        {flashKey > 0 && (
          <div key={flashKey} className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg ring-4 ring-inset ring-mint/70 animate-scan-ok" aria-hidden="true">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-mint text-white shadow-lg">
              <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>
        )}
        {!running && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-xl bg-mint/15 text-mint">
              <ScanBarcode className="h-7 w-7" aria-hidden="true" />
            </span>
            <p className="text-xs font-medium text-muted">
              {enabled && paused ? pausedText : enabled ? (hidden ? 'Cámara en pausa: la pestaña está en segundo plano.' : 'Abriendo la cámara…') : 'Coloca el código de barras frente a la cámara'}
            </p>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setError(null)
            setEnabled((v) => !v)
          }}
          disabled={paused}
          aria-pressed={enabled}
          className={enabled ? 'btn-soft h-10' : 'btn-primary h-10'}
        >
          {enabled ? <CameraOff className="h-4 w-4" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
          {enabled ? 'Detener cámara' : 'Escanear con cámara'}
        </button>
        {active && running && <span className="text-[11px] font-semibold uppercase tracking-wider text-mint">Cámara activa</span>}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs font-medium text-coral">
          {error}
        </p>
      )}
    </div>
  )
}
