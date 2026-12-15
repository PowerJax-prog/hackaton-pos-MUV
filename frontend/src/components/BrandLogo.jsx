/** Logotipo MUVPOS (texto). `className` controla el tamaño; el color de "MUV" lo hereda del contexto. */
export default function BrandLogo({ className = 'text-[20px]', muvClassName = 'text-white' }) {
  return (
    <span className={`font-extrabold uppercase tracking-[0.06em] ${className}`} aria-label="MUVPOS" role="img">
      <span className={muvClassName} aria-hidden="true">MUV</span>
      <span className="text-coral" aria-hidden="true">POS</span>
    </span>
  )
}
