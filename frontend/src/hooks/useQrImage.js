import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

/**
 * Imagen del QR CoDi. Usa `payment.qrSrc` (qrImage del backend: data URI, base64 o URL) y, si no viene
 * o no carga, dibuja el QR en el cliente a partir de `payment.qrString`.
 * Devuelve { src, failed, onError } — `onError` se conecta al <img> para pasar al respaldo.
 */
export default function useQrImage(payment) {
  const qrSrc = payment?.qrSrc ?? null
  const qrString = payment?.qrString ?? null
  const [imageBroken, setImageBroken] = useState(false)
  const [generated, setGenerated] = useState({ source: null, src: null, failed: false })

  const needsFallback = (!qrSrc || imageBroken) && !!qrString

  useEffect(() => {
    if (!needsFallback || generated.source === qrString) return
    let cancelled = false
    QRCode.toDataURL(qrString, { errorCorrectionLevel: 'M', margin: 1, width: 448 })
      .then((src) => !cancelled && setGenerated({ source: qrString, src, failed: false }))
      .catch(() => !cancelled && setGenerated({ source: qrString, src: null, failed: true }))
    return () => {
      cancelled = true
    }
  }, [needsFallback, qrString, generated.source])

  if (qrSrc && !imageBroken) return { src: qrSrc, failed: false, onError: () => setImageBroken(true) }
  if (needsFallback && generated.source === qrString) return { src: generated.src, failed: generated.failed, onError: undefined }
  return { src: null, failed: !qrString, onError: undefined }
}
