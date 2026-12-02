-- Serialize corrections with payment creation and bill edits using the same parent lock.
create or replace function public.update_invoice_payment(
  p_payment_id uuid, p_amount numeric, p_method text, p_paid_on date, p_note text default null
) returns void language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare
  v_payment public.invoice_payments%rowtype;
  v_bill public.sales_invoices%rowtype;
  v_paid numeric;
begin
  perform public.require_signed_in();
  select * into v_payment from public.invoice_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
  select * into v_bill from public.sales_invoices where id = v_payment.invoice_id for update;
  if not found or v_bill.status <> 'final' then raise exception 'Payments require a final sales bill.'; end if;
  select * into v_payment from public.invoice_payments where id = p_payment_id and invoice_id = v_bill.id for update;
  if not found then raise exception 'Payment not found.'; end if;
  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or round(p_amount, 2) <= 0
     or nullif(btrim(p_method), '') is null or p_paid_on is null then
    raise exception 'A positive payment amount, method, and date are required.';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.invoice_payments where invoice_id = v_bill.id and id <> p_payment_id;
  if v_paid + round(p_amount, 2) > v_bill.total then raise exception 'Payment exceeds the remaining balance.'; end if;
  update public.invoice_payments set amount = round(p_amount, 2), method = btrim(p_method),
    paid_on = p_paid_on, note = nullif(btrim(p_note), '') where id = p_payment_id;
end;
$$;

create or replace function public.update_purchase_bill_payment(
  p_payment_id uuid, p_amount numeric, p_method text, p_paid_on date, p_note text default null
) returns void language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare
  v_payment public.purchase_bill_payments%rowtype;
  v_bill public.purchase_bills%rowtype;
  v_paid numeric;
begin
  perform public.require_signed_in();
  select * into v_payment from public.purchase_bill_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
  select * into v_bill from public.purchase_bills where id = v_payment.purchase_bill_id for update;
  if not found or v_bill.status <> 'confirmed' then raise exception 'Payments require a confirmed purchase bill.'; end if;
  select * into v_payment from public.purchase_bill_payments where id = p_payment_id and purchase_bill_id = v_bill.id for update;
  if not found then raise exception 'Payment not found.'; end if;
  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or round(p_amount, 2) <= 0
     or nullif(btrim(p_method), '') is null or p_paid_on is null then
    raise exception 'A positive payment amount, method, and date are required.';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.purchase_bill_payments where purchase_bill_id = v_bill.id and id <> p_payment_id;
  if v_bill.grand_total is null or v_paid + round(p_amount, 2) > v_bill.grand_total then raise exception 'Payment exceeds the remaining balance.'; end if;
  update public.purchase_bill_payments set amount = round(p_amount, 2), method = btrim(p_method),
    paid_on = p_paid_on, note = nullif(btrim(p_note), '') where id = p_payment_id;
end;
$$;

-- Bill updates already hold their row lock; payment writers acquire that same lock.
create function public.guard_bill_paid_total()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_total numeric; v_paid numeric;
begin
  if tg_table_name = 'sales_invoices' then
    v_total := (to_jsonb(new)->>'total')::numeric;
    select coalesce(sum(amount), 0) into v_paid from public.invoice_payments where invoice_id = new.id;
  else
    v_total := (to_jsonb(new)->>'grand_total')::numeric;
    select coalesce(sum(amount), 0) into v_paid from public.purchase_bill_payments where purchase_bill_id = new.id;
  end if;
  if v_total::text in ('NaN', 'Infinity', '-Infinity') or (v_paid > 0 and (v_total is null or v_total < v_paid)) then
    raise exception 'Bill total cannot be less than its recorded payments (%).', v_paid;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_bill_paid_total() from public, anon, authenticated;
create trigger sales_bill_paid_total before update of total on public.sales_invoices for each row execute function public.guard_bill_paid_total();
create trigger purchase_bill_paid_total before update of grand_total on public.purchase_bills for each row execute function public.guard_bill_paid_total();
