import { Check, ChevronDown, Loader2, Minus, Plus, QrCode, ShoppingBag, Trash2 } from 'lucide-react'
import { cartCount, cartTotalCents, formatCents } from '../utils/format'

function QtyButton({ onClick, disabled, label, danger = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`relative grid h-7 w-7 place-items-center rounded-full border border-slate-200 bg-surface text-muted transition after:absolute after:-inset-1.5 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? 'hover:border-rose-300 hover:text-rose-600' : 'hover:border-brand hover:text-brand'
      }`}
    >
      {children}
    </button>
  )
}

function CartItem({ item, onIncrement, onDecrement, onRemove, locked }) {
  const last = item.quantity <= 1
  return (
    <li className="flex items-center gap-3 rounded-xl border border-line-subtle bg-subtle px-3 py-2.5 animate-fade-in">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{item.name}</p>
        <p className="mt-0.5 text-xs text-muted num">{formatCents(item.priceCents)} c/u</p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <QtyButton
          onClick={last ? onRemove : onDecrement}
          disabled={locked}
          danger={last}
          label={last ? `Quitar ${item.name}` : `Restar una unidad de ${item.name}`}
        >
          {last ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
        </QtyButton>
        <span className="w-6 text-center text-sm font-semibold text-ink num" aria-live="polite">
          {item.quantity}
        </span>
        <QtyButton onClick={onIncrement} disabled={locked} label={`Sumar una unidad de ${item.name}`}>
          <Plus className="h-3.5 w-3.5" />
        </QtyButton>
      </div>

      <p className="w-[4.75rem] shrink-0 text-right text-sm font-bold text-ink num">
        {formatCents(item.priceCents * item.quantity)}
      </p>
    </li>
  )
}

export default function Cart({
  items,
  orderNumber = 1,
  customerName,
  onCustomerNameChange,
  onIncrement,
  onDecrement,
  onRemove,
  onClear,
  onCheckout,
  onCollapse,
  checkoutLoading = false,
  checkoutError = '',
}) {
  const total = cartTotalCents(items)
  const count = cartCount(items)
  const isEmpty = items.length === 0
  const orderLabel = `#${String(orderNumber).padStart(3, '0')}`

  return (
    <section
      id="ticket"
      aria-labelledby="ticket-title"
      className="flex h-full flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-card lg:rounded-2xl"
    >
      {/* Zona A · Cabecera de orden */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-4 sm:px-5">
        <div className="flex items-center gap-2.5">
          <h2 id="ticket-title" className="text-base font-bold text-ink">
            Orden <span className="num">{orderLabel}</span>
          </h2>
          <span className="rounded-full bg-mint px-2 py-0.5 text-xs font-semibold text-mint-ink num">
            {count} {count === 1 ? 'pieza' : 'piezas'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {!isEmpty && (
            <button
              type="button"
              onClick={onClear}
              disabled={checkoutLoading}
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" /> Limpiar
            </button>
          )}
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Ocultar ticket"
              className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-canvas lg:hidden"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          )}
        </div>
      </header>

      {/* Zona B · Cliente */}
      <div className="shrink-0 px-4 pt-4 sm:px-5">
        <label className="block rounded-xl border border-line-subtle bg-subtle px-3.5 py-2.5 transition focus-within:border-brand/40 focus-within:bg-surface focus-within:ring-4 focus-within:ring-brand/10">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Cliente (opcional)
          </span>
          <input
            type="text"
            value={customerName}
            onChange={(e) => onCustomerNameChange(e.target.value)}
            placeholder="Nombre del cliente"
            maxLength={80}
            autoComplete="off"
            disabled={checkoutLoading}
            className="mt-0.5 w-full bg-transparent text-sm font-medium text-ink placeholder:font-normal placeholder:text-faint focus:outline-none"
          />
        </label>
      </div>

      {/* Zona C · Artículos */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
        {isEmpty ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center gap-3 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-full bg-canvas text-faint">
              <ShoppingBag className="h-6 w-6" strokeWidth={1.75} />
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">Sin artículos</p>
              <p className="mt-0.5 text-xs text-muted">Escanea o elige un producto para empezar.</p>
            </div>
          </div>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <CartItem
                key={item.id}
                item={item}
                locked={checkoutLoading}
                onIncrement={() => onIncrement(item.id)}
                onDecrement={() => onDecrement(item.id)}
                onRemove={() => onRemove(item.id)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Zona D · Resumen y cobro */}
      <footer className="shrink-0 space-y-3.5 border-t border-line-subtle px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-5">
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between text-muted">
            <dt>Artículos</dt>
            <dd className="num">{count}</dd>
          </div>
          <div className="flex justify-between text-muted">
            <dt>Subtotal</dt>
            <dd className="num">{formatCents(total)}</dd>
          </div>
          <div className="flex items-baseline justify-between pt-1.5">
            <dt className="text-sm font-semibold text-ink">
              Total a pagar <span className="ml-1 text-[11px] font-normal text-faint">IVA incluido</span>
            </dt>
            <dd className="text-2xl font-bold tracking-tight text-slate-900 num">{formatCents(total)}</dd>
          </div>
        </dl>

        <div
          className="flex items-center gap-3 rounded-xl border-2 border-brand bg-mint/50 px-3 py-2.5"
          aria-label="Método de pago seleccionado"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface text-brand shadow-card">
            <QrCode className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1 text-sm font-semibold leading-tight text-ink">
            Pago digital CoDi
            <span className="block text-xs font-normal text-muted">SPEI / Banco</span>
          </span>
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand text-white">
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
        </div>

        {checkoutError && (
          <p role="alert" className="rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {checkoutError}
          </p>
        )}

        <button
          type="button"
          onClick={onCheckout}
          disabled={isEmpty || checkoutLoading}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-base font-semibold text-white shadow-sm transition hover:bg-brand-hover active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-line disabled:text-faint disabled:shadow-none"
        >
          {checkoutLoading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> Generando cobro…
            </>
          ) : (
            <>
              Cobrar con CoDi <span aria-hidden="true">·</span> <span className="num">{formatCents(total)}</span>
            </>
          )}
        </button>
      </footer>
    </section>
  )
}
