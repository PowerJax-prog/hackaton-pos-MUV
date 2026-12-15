// Filtro de lecturas repetidas de la cámara. El lector detecta el mismo código en cada fotograma mientras
// siga a la vista; una ventana DESLIZANTE evita agregar el producto varias veces: el mismo código solo se
// acepta de nuevo cuando estuvo fuera de la vista al menos `cooldownMs` (o es otro código).
// Devuelve { accept, next }: `next` es el estado que debe guardarse.
export function dedupeScan(last, code, now, cooldownMs = 2000) {
  const prev = last ?? { code: null, time: 0 }
  const repeated = prev.code === code && now - prev.time < cooldownMs
  return { accept: !repeated, next: { code, time: now } }
}
