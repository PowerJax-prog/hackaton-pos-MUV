-- =============================================================================
-- 002_review_queue.sql  —  COLA DE REVISIÓN HUMANA (solo lectura)
-- =============================================================================
-- Muestra lo que el sistema NO resuelve solo y requiere decisión de una persona:
-- dinero recibido que no coincide, pagos adicionales y eventos sin pago asociado.
-- Solo SELECT. No devuelve datos personales del cliente.
-- =============================================================================

-- 1. Eventos que requieren revisión (mismatch, extra_payment, unmatched), más recientes primero.
--    mismatch      : llegó dinero con un monto distinto al esperado. La venta NO se marcó pagada.
--    extra_payment : otro pago real sobre un QR cuya venta ya estaba pagada (posible devolución).
--    unmatched     : evento sin pago asociado; se reevalúa al registrar o conciliar el QR.
select e.received_at, e.provider_event_id as transaction_id, e.outcome, e.was_late,
       e.amount_cents as received_cents, p.amount_cents as expected_cents,
       s.folio, s.status as sale_status, p.reference, p.status as payment_status
  from public.payment_events e
  left join public.payments p on p.id = e.payment_id
  left join public.sales s on s.id = e.sale_id
 where e.outcome in ('mismatch', 'extra_payment', 'unmatched')
 order by e.received_at desc;

-- 2. Intentos de pago con resultado incierto que esperan conciliación (no se crea otro QR para ellos).
select p.requested_at, p.reference, p.status, p.reconciliation_reason, p.last_error_code,
       now() - p.requested_at as age, s.folio, s.status as sale_status, p.amount_cents
  from public.payments p
  join public.sales s on s.id = p.sale_id
 where p.status = 'creating' and p.needs_reconciliation
 order by p.requested_at;

-- 3. Intentos 'creating' antiguos que aún no están marcados (el job mark_stale_creating_payments no ha corrido).
select p.requested_at, p.reference, now() - p.requested_at as age, s.folio
  from public.payments p
  join public.sales s on s.id = p.sale_id
 where p.status = 'creating' and not p.needs_reconciliation
   and p.requested_at < now() - interval '2 minutes'
 order by p.requested_at;

-- 4. Pagos aplicados con retraso (venta o QR ya vencidos al recibir el evento): conviene avisar al comercio.
select e.received_at, e.provider_event_id as transaction_id, s.folio, s.total_cents, s.expired_at, s.paid_at
  from public.payment_events e
  join public.sales s on s.id = e.sale_id
 where e.outcome = 'applied' and e.was_late
 order by e.received_at desc;

-- 5. Ventas vencidas que recibieron algún evento (dinero posiblemente cobrado sin venta pagada).
select s.folio, s.status, s.total_cents, s.expired_at, count(e.*) as events, sum(e.amount_cents) as received_cents
  from public.sales s
  join public.payment_events e on e.sale_id = s.id
 where s.status = 'expired'
 group by s.folio, s.status, s.total_cents, s.expired_at
 order by s.expired_at desc;
