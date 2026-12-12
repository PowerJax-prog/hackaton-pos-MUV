import { useEffect, useRef, useState } from 'react'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'
import { getProductByBarcode } from '../api/products'
import './scanner.css'

const READER_ID = 'pos-barcode-reader'
const FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.QR_CODE,
]

function cameraErrorMessage(err) {
  if (!window.isSecureContext) return 'La cámara requiere HTTPS. Usa la captura manual.'
  if (err?.name === 'NotAllowedError') return 'Permiso de cámara denegado. Usa la captura manual.'
  if (err?.name === 'NotFoundError') return 'No se encontró cámara. Usa la captura manual.'
  return 'No se pudo abrir la cámara. Usa la captura manual.'
}

/**
 * Props:
 *  - onProduct(product)   producto encontrado { id, barcode, name, price_cents }
 *  - onUnknown(barcode)   código sin producto registrado
 *  - cooldownMs           ignora el mismo código durante este tiempo (default 2500)
 */
export default function BarcodeScanner({ onProduct, onUnknown, cooldownMs = 2500 }) {
  const [running, setRunning] = useState(false)
  const [manual, setManual] = useState('')
  const [message, setMessage] = useState(null) // { type: 'ok' | 'warn' | 'error', text }

  const scannerRef = useRef(null)
  const lastRef = useRef({ code: null, time: 0 })
  const busyRef = useRef(false)
  const cbRef = useRef({ onProduct, onUnknown })

  useEffect(() => {
    cbRef.current = { onProduct, onUnknown }
  })

  async function handleCode(raw) {
    const code = String(raw).trim()
    if (!code || busyRef.current) return

    const now = Date.now()
    if (code === lastRef.current.code && now - lastRef.current.time < cooldownMs) return
    lastRef.current = { code, time: now }

    busyRef.current = true
    try {
      const product = await getProductByBarcode(code)
      if (product) {
        setMessage({ type: 'ok', text: `Encontrado: ${product.name}` })
        cbRef.current.onProduct?.(product)
      } else {
        setMessage({ type: 'warn', text: `Código desconocido: ${code}` })
        cbRef.current.onUnknown?.(code)
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message })
    } finally {
      busyRef.current = false
    }
  }

  async function stop() {
    const scanner = scannerRef.current
    scannerRef.current = null
    setRunning(false)
    if (!scanner) return
    try { await scanner.stop() } catch { /* ya detenido */ }
    try { scanner.clear() } catch { /* sin vista */ }
  }

  async function start() {
    if (scannerRef.current) return
    setMessage(null)
    const scanner = new Html5Qrcode(READER_ID, {
      formatsToSupport: FORMATS,
      useBarCodeDetectorIfSupported: true,
      verbose: false,
    })
    scannerRef.current = scanner
    try {
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 260, height: 160 } },
        handleCode,
        undefined,
      )
      setRunning(true)
    } catch (err) {
      scannerRef.current = null
      setMessage({ type: 'error', text: cameraErrorMessage(err) })
    }
  }

  // Libera la cámara al desmontar
  useEffect(() => {
    return () => {
      const scanner = scannerRef.current
      scannerRef.current = null
      if (scanner) scanner.stop().then(() => scanner.clear()).catch(() => {})
    }
  }, [])

  function submitManual(e) {
    e.preventDefault()
    const code = manual.trim()
    if (!code) return
    // La captura manual es intencional: no aplica el filtro de repetidos
    lastRef.current = { code: null, time: 0 }
    handleCode(code)
    setManual('')
  }

  return (
    <div className="pos-scanner">
      <div id={READER_ID} className="pos-scanner__reader" />
      <div className="pos-row">
        {running
          ? <button type="button" onClick={stop}>Detener cámara</button>
          : <button type="button" onClick={start}>Escanear con cámara</button>}
      </div>
      <form className="pos-row" onSubmit={submitManual}>
        <input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="Código de barras manual"
          inputMode="numeric"
          aria-label="Código de barras manual"
        />
        <button type="submit" style={{ flex: '0 0 auto' }}>Buscar</button>
      </form>
      <p className={`pos-msg ${message ? `pos-msg--${message.type}` : ''}`} role="status">
        {message?.text}
      </p>
    </div>
  )
}
