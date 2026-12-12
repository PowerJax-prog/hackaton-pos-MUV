// Catálogo local SOLO para desarrollo (import.meta.env.DEV): permite probar la interfaz sin backend.
// Estos productos no existen en la BD; el backend rechazará una venta real que los incluya.
// Mismo formato que GET /api/products/barcode/:barcode (precios en centavos).
export const DEMO_CATALOG = [
  { id: 'demo-coca-600', barcode: '7500000000011', name: 'Coca-Cola 600 ml', priceCents: 1900, category: 'Bebidas' },
  { id: 'demo-sabritas-sal', barcode: '7500000000028', name: 'Sabritas Sal 45 g', priceCents: 1850, category: 'Botanas' },
  { id: 'demo-emperador', barcode: '7500000000035', name: 'Galletas Emperador', priceCents: 1700, category: 'Botanas' },
  { id: 'demo-ciel-1l', barcode: '7500000000042', name: 'Agua Ciel 1 L', priceCents: 1400, category: 'Bebidas' },
  { id: 'demo-bimbo-blanco', barcode: '7500000000059', name: 'Pan Bimbo Blanco', priceCents: 4600, category: 'Abarrotes' },
  { id: 'demo-lala-1l', barcode: '7500000000066', name: 'Leche Lala 1 L', priceCents: 2850, category: 'Abarrotes' },
]
