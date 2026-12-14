import { useState } from 'react'
import { AlertTriangle, ChevronDown, Loader2, Lock, Minus, Plus, QrCode, RefreshCw, ShoppingBag, Trash2 } from 'lucide-react'
import { cartTotalCents, formatCents } from '../utils/format'

function RoundButton({ onClick, disabled, label, danger = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`grid h-8 w-8 place-items-center rounded-full bg-white/[0.08] text-white transition-all duration-200 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? 'hover:bg-danger/20 hover:text-danger' : 'hover:bg-white/[0.16]'
      }`}
    >
      {children}
    </button>
  )
}

function CartItem({ item, onIncrement, onDecrement, onRemove, locked }) {
  const last = item.quantity <= 1
  return (
    <li className="rounded-2xl bg-card p-4 animate-item-in">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-[15px] font-semibold leading-snug text-white">{item.name}</p>
        <p className="num shrink-0 text-[15px] font-bold text-price">{formatCents(item.priceCents * item.quantity)}</p>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-full bg-white/[0.04] p-1">
          <RoundButton
            onClick={last ? onRemove : onDecrement}
            disabled={locked}
            danger={last}
            label={last ? `Quitar ${item.name}` : `Restar una unidad de ${item.name}`}
          >
            {last ? <Trash2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
          </RoundButton>
          <span key={item.quantity} className="num w-8 text-center text-base font-bold text-white animate-pop" aria-live="polite">
            {item.quantity}
          </span>
          <RoundButton onClick={onIncrement} disabled={locked} label={`Sumar una unidad de ${item.name}`}>
            <Plus className="h-4 w-4" />
          </RoundButton>
        </div>
        <p className="num text-sm text-subtle">{formatCents(item.priceCents)} c/u</p>
      </div>
    </li>
  )
}

/**
 * Ticket de compra y cobro CoDi (390px en escritorio; hoja inferior en móvil).
 * `checkoutIssue`: { message, uncertain } — si `uncertain`, el cobro quedó con resultado incierto
 * (409 PAYMENT_PENDING_RECONCILIATION / PAYMENT_IN_PROGRESS o 503) y se ofrecen las dos salidas.
 */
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
  onVerifyPayment,
  onRestartSale,
  onCancelPending,
  onCollapse,
  checkoutLoading = false,
  checkoutIssue = null,
  qrActive = false,
  serverWaking = false,
}) {
  const total = cartTotalCents(items)
  const isEmpty = items.length === 0
  const blocked = !!checkoutIssue?.uncertain
  // Con un QR vigente no se puede editar el ticket: evita que el cliente pague una venta vieja y otra nueva.
  const locked = checkoutLoading || blocked || qrActive
  const [confirmCancel, setConfirmCancel] = useState(false)
  const showConfirm = confirmCancel && qrActive

  return (
    <section id="ticket" aria-labelledby="ticket-title" className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-5 lg:px-6 lg:pt-6">
        <div>
          <h2 id="ticket-title" className="text-xl font-bold text-white">
            Ticket de Compra
          </h2>
          <p className="num mt-0.5 text-sm text-subtle">Orden #{String(orderNumber).padStart(3, '0')}</p>
        </div>
        <div className="flex items-center gap-1">
          {!isEmpty && !qrActive && (
            <button
              type="button"
              onClick={onClear}
              disabled={checkoutLoading}
              className="h-9 rounded-full px-3 text-sm font-semibold text-muted transition-colors hover:bg-danger/15 hover:text-danger disabled:opacity-40"
            >
              Vaciar
            </button>
          )}
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Ocultar ticket"
              className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-muted transition-colors hover:text-white lg:hidden"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 px-5 pt-4 lg:px-6">
        <label className="sr-only" htmlFor="customer-name">
          Nombre del cliente (opcional)
        </label>
        <input
          id="customer-name"
          type="text"
          value={customerName}
          onChange={(e) => onCustomerNameChange(e.target.value)}
          placeholder="Nombre del cliente (opcional)"
          maxLength={80}
          autoComplete="off"
          disabled={checkoutLoading}
          className="h-11 w-full rounded-2xl bg-card px-4 text-[15px] text-white transition-colors duration-200 placeholder:text-subtle hover:bg-card-hover focus:bg-card-hover focus:outline-none focus-visible:outline-2 focus-visible:outline-primary"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 lg:px-6">
        {isEmpty ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-white/[0.06] text-subtle">
              <ShoppingBag className="h-7 w-7" aria-hidden="true" />
            </span>
            <p className="mt-4 text-base font-semibold text-white">Aún no hay productos</p>
            <p className="mt-1 text-sm text-muted">Escanea o toca un producto para agregarlo.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <CartItem
                key={item.id}
                item={item}
                locked={locked}
                onIncrement={() => onIncrement(item.id)}
                onDecrement={() => onDecrement(item.id)}
                onRemove={() => onRemove(item.id)}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="shrink-0 border-t border-white/[0.06] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 lg:px-6 lg:pb-6">
        <dl className="space-y-2">
          <div className="flex items-center justify-between text-[15px]">
            <dt className="text-muted">Subtotal</dt>
            <dd className="num font-medium text-white">{formatCents(total)}</dd>
          </div>
          <div className="flex items-center justify-between text-sm">
            <dt className="text-subtle">IVA incluido</dt>
            <dd className="text-subtle">Sí</dd>
          </div>
          <div className="flex items-center justify-between pt-1">
            <dt className="text-lg font-semibold text-white">Total</dt>
            <dd className="num text-2xl font-bold text-white" aria-live="polite">
              {formatCents(total)}
            </dd>
          </div>
        </dl>

        <p className="mt-3 flex items-center gap-2 text-sm font-medium text-success">
          <QrCode className="h-4 w-4" aria-hidden="true" /> Pago digital con CoDi
        </p>

        {qrActive && (
          <div role="status" className="mt-3 rounded-2xl bg-primary/10 p-3.5 text-sm text-price animate-fade-in">
            <p className="flex gap-2">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {showConfirm
                  ? 'Si el cliente ya escaneó el QR, podría pagarlo hasta que venza. ¿Seguro que quieres cancelar esta venta?'
                  : 'Cobro CoDi activo: el ticket está bloqueado hasta que se pague, venza o se cancele.'}
              </span>
            </p>
            {showConfirm ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setConfirmCancel(false)} disabled={checkoutLoading} className="btn-soft h-10">
                  No, mantener
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmCancel(false)
                    onCancelPending?.()
                  }}
                  disabled={checkoutLoading}
                  className="btn-soft h-10 text-danger hover:bg-danger/15"
                >
                  {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Sí, cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                disabled={checkoutLoading}
                className="btn-soft mt-3 h-10 w-full text-danger hover:bg-danger/15"
              >
                {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Cancelar venta pendiente
              </button>
            )}
          </div>
        )}

        {checkoutIssue && (
          <div
            role="alert"
            className={`mt-3 rounded-2xl p-3.5 text-sm animate-fade-in ${blocked ? 'bg-cat-grocery/10 text-cat-grocery' : 'bg-danger/10 text-danger'}`}
          >
            <p className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{checkoutIssue.message}</span>
            </p>
            {blocked && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={onVerifyPayment} disabled={checkoutLoading} className="btn-soft h-10">
                  {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  Verificar estado
                </button>
                <button type="button" onClick={onRestartSale} disabled={checkoutLoading} className="btn-soft h-10">
                  Nueva venta
                </button>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onCheckout}
          disabled={isEmpty || checkoutLoading || blocked}
          className="btn-primary mt-4 h-13 w-full"
        >
          {checkoutLoading && !blocked ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> {serverWaking ? 'Despertando servidor…' : 'Generando cobro…'}
            </>
          ) : qrActive ? (
            <>
              <QrCode className="h-5 w-5" /> Ver QR de cobro · <span className="num">{formatCents(total)}</span>
            </>
          ) : (
            <>
              Cobrar con CoDi · <span className="num">{formatCents(total)}</span>
            </>
          )}
        </button>
      </div>
    </section>
  )
}
