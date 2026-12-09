-- Prior balances stay fixed at their original amount; dated payments pay them down.
alter table public.parties add column opening_payable numeric(14,2) not null default 0
  check (opening_payable >= 0 and opening_payable <> 'NaN'::numeric);
comment on column public.parties.opening_payable is 'Supplier payable carried forward from periods whose bills are not stored here.';

create table public.customer_prior_payments (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0 and amount <> 'NaN'::numeric),
  method text not null check (btrim(method) <> ''),
  paid_on date not null default current_date,
  note text,
  created_at timestamptz not null default now()
);
create index customer_prior_payments_party_idx on public.customer_prior_payments(party_id, paid_on desc, id);
alter table public.customer_prior_payments enable row level security;
revoke all on public.customer_prior_payments from public, anon, authenticated;
create policy customer_prior_payments_read on public.customer_prior_payments for select to authenticated using (true);
grant select on public.customer_prior_payments to authenticated;
comment on table public.customer_prior_payments is 'Dated payments against the original prior customer balance, separate from bill payments.';

create function public.record_customer_prior_payment(
  p_party_id uuid, p_amount numeric, p_method text, p_paid_on date, p_note text default null
) returns uuid language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare v_balance numeric; v_paid numeric; v_id uuid;
begin
  perform public.require_signed_in();
  select opening_receivable into v_balance from public.parties where id = p_party_id for update;
  if not found then raise exception 'Party not found.'; end if;
  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or round(p_amount, 2) <= 0
     or nullif(btrim(p_method), '') is null or p_paid_on is null then
    raise exception 'A positive payment amount, method, and date are required.';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.customer_prior_payments where party_id = p_party_id;
  if v_balance::text = 'NaN' or v_paid + round(p_amount, 2) > v_balance then
    raise exception 'Payment exceeds the remaining prior balance.';
  end if;
  insert into public.customer_prior_payments(party_id, amount, method, paid_on, note)
  values (p_party_id, round(p_amount, 2), btrim(p_method), p_paid_on, nullif(btrim(p_note), '')) returning id into v_id;
  return v_id;
end;
$$;

create function public.update_customer_prior_payment(
  p_payment_id uuid, p_amount numeric, p_method text, p_paid_on date, p_note text default null
) returns void language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare v_payment public.customer_prior_payments%rowtype; v_balance numeric; v_paid numeric;
begin
  perform public.require_signed_in();
  select * into v_payment from public.customer_prior_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
  -- Lock the party first for every writer, including balance edits and deletes.
  select opening_receivable into v_balance from public.parties where id = v_payment.party_id for update;
  if not found then raise exception 'Party not found.'; end if;
  select * into v_payment from public.customer_prior_payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found.'; end if;
  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or round(p_amount, 2) <= 0
     or nullif(btrim(p_method), '') is null or p_paid_on is null then
    raise exception 'A positive payment amount, method, and date are required.';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.customer_prior_payments
    where party_id = v_payment.party_id and id <> p_payment_id;
  if v_balance::text = 'NaN' or v_paid + round(p_amount, 2) > v_balance then
    raise exception 'Payment exceeds the remaining prior balance.';
  end if;
  update public.customer_prior_payments set amount = round(p_amount, 2), method = btrim(p_method),
    paid_on = p_paid_on, note = nullif(btrim(p_note), '') where id = p_payment_id;
end;
$$;

create function public.delete_customer_prior_payment(p_payment_id uuid)
returns void language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare v_party_id uuid;
begin
  perform public.require_signed_in();
  select party_id into v_party_id from public.customer_prior_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
  perform 1 from public.parties where id = v_party_id for update;
  delete from public.customer_prior_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
end;
$$;

revoke all on function public.record_customer_prior_payment(uuid, numeric, text, date, text),
  public.update_customer_prior_payment(uuid, numeric, text, date, text),
  public.delete_customer_prior_payment(uuid) from public, anon, authenticated;
grant execute on function public.record_customer_prior_payment(uuid, numeric, text, date, text),
  public.update_customer_prior_payment(uuid, numeric, text, date, text),
  public.delete_customer_prior_payment(uuid) to authenticated;

create table public.supplier_prior_payments (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0 and amount <> 'NaN'::numeric),
  method text not null check (btrim(method) <> ''),
  paid_on date not null default current_date,
  note text,
  created_at timestamptz not null default now()
);
create index supplier_prior_payments_party_idx on public.supplier_prior_payments(party_id, paid_on desc, id);
alter table public.supplier_prior_payments enable row level security;
revoke all on public.supplier_prior_payments from public, anon, authenticated;
create policy supplier_prior_payments_read on public.supplier_prior_payments for select to authenticated using (true);
grant select on public.supplier_prior_payments to authenticated;
comment on table public.supplier_prior_payments is 'Dated payments against the original prior supplier balance, separate from bill payments.';

create function public.record_supplier_prior_payment(
  p_party_id uuid, p_amount numeric, p_method text, p_paid_on date, p_note text default null
) returns uuid language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare v_balance numeric; v_paid numeric; v_id uuid;
begin
  perform public.require_signed_in();
  select opening_payable into v_balance from public.parties where id = p_party_id for update;
  if not found then raise exception 'Party not found.'; end if;
  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or round(p_amount, 2) <= 0
     or nullif(btrim(p_method), '') is null or p_paid_on is null then
    raise exception 'A positive payment amount, method, and date are required.';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.supplier_prior_payments where party_id = p_party_id;
  if v_balance::text = 'NaN' or v_paid + round(p_amount, 2) > v_balance then
    raise exception 'Payment exceeds the remaining prior balance.';
  end if;
  insert into public.supplier_prior_payments(party_id, amount, method, paid_on, note)
  values (p_party_id, round(p_amount, 2), btrim(p_method), p_paid_on, nullif(btrim(p_note), '')) returning id into v_id;
  return v_id;
end;
$$;

create function public.update_supplier_prior_payment(
  p_payment_id uuid, p_amount numeric, p_method text, p_paid_on date, p_note text default null
) returns void language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare v_payment public.supplier_prior_payments%rowtype; v_balance numeric; v_paid numeric;
begin
  perform public.require_signed_in();
  select * into v_payment from public.supplier_prior_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
  -- Lock the party first for every writer, including balance edits and deletes.
  select opening_payable into v_balance from public.parties where id = v_payment.party_id for update;
  if not found then raise exception 'Party not found.'; end if;
  select * into v_payment from public.supplier_prior_payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found.'; end if;
  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or round(p_amount, 2) <= 0
     or nullif(btrim(p_method), '') is null or p_paid_on is null then
    raise exception 'A positive payment amount, method, and date are required.';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.supplier_prior_payments
    where party_id = v_payment.party_id and id <> p_payment_id;
  if v_balance::text = 'NaN' or v_paid + round(p_amount, 2) > v_balance then
    raise exception 'Payment exceeds the remaining prior balance.';
  end if;
  update public.supplier_prior_payments set amount = round(p_amount, 2), method = btrim(p_method),
    paid_on = p_paid_on, note = nullif(btrim(p_note), '') where id = p_payment_id;
end;
$$;

create function public.delete_supplier_prior_payment(p_payment_id uuid)
returns void language plpgsql security definer
set search_path = public, extensions, pg_catalog as $$
declare v_party_id uuid;
begin
  perform public.require_signed_in();
  select party_id into v_party_id from public.supplier_prior_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
  perform 1 from public.parties where id = v_party_id for update;
  delete from public.supplier_prior_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.'; end if;
end;
$$;

revoke all on function public.record_supplier_prior_payment(uuid, numeric, text, date, text),
  public.update_supplier_prior_payment(uuid, numeric, text, date, text),
  public.delete_supplier_prior_payment(uuid) from public, anon, authenticated;
grant execute on function public.record_supplier_prior_payment(uuid, numeric, text, date, text),
  public.update_supplier_prior_payment(uuid, numeric, text, date, text),
  public.delete_supplier_prior_payment(uuid) to authenticated;

-- Direct catalog edits already lock the party row. Preserve paid-down balances.
create function public.guard_prior_paid_total()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_received numeric; v_paid numeric;
begin
  select coalesce(sum(amount), 0) into v_received from public.customer_prior_payments where party_id = new.id;
  select coalesce(sum(amount), 0) into v_paid from public.supplier_prior_payments where party_id = new.id;
  if new.opening_receivable::text = 'NaN' or new.opening_receivable < v_received
     or new.opening_payable::text = 'NaN' or new.opening_payable < v_paid then
    raise exception 'Prior balance cannot be less than its recorded payments.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_prior_paid_total() from public, anon, authenticated;
create trigger parties_prior_paid_total before update of opening_receivable, opening_payable
  on public.parties for each row execute function public.guard_prior_paid_total();
