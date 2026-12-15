// qrImage del backend → src de <img>. Puro (sin import.meta) para poder probarlo con node --test.

/**
 * Acepta data URI, base64 sin prefijo (PNG de pey) o URL http(s). Si no es válido devuelve null
 * y el modal dibuja el QR desde qrString en el cliente.
 */
export function toImageSrc(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const s = value.trim()
  if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) return s.replace(/\s/g, '')
  if (/^https:\/\/\S+$/i.test(s)) return s
  // Base64 sin prefijo data:. El PNG empieza por "iVBOR"; el JPEG por "/9j/".
  if (/^[A-Za-z0-9+/=\s]{100,}$/.test(s)) {
    const raw = s.replace(/\s/g, '')
    const mime = raw.startsWith('/9j/') ? 'image/jpeg' : 'image/png'
    return `data:${mime};base64,${raw}`
  }
  return null
}
