-- Run only on a disposable database after all migrations. Always rolls back.
\set ON_ERROR_STOP on
begin;
do $$
declare
  v_sale uuid; v_purchase uuid; v_receipt uuid; v_payment uuid; v_rejected boolean;
begin
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  insert into public.sales_invoices(invoice_no, invoice_date, customer_name, subtotal, cgst, sgst, total)
    values (2147483000, '2090-01-01', 'Guard fixture', 100, 0, 0, 100) returning id into v_sale;
  insert into public.purchase_bills(supplier_name, supplier_invoice_number, purchase_date, grand_total)
    values ('Guard fixture', 'guard-fixture', '2090-01-01', 100) returning id into v_purchase;
  v_receipt := public.record_invoice_payment(v_sale, 60, 'Cash', '2090-01-01');
  v_payment := public.record_purchase_bill_payment(v_purchase, 60, 'Cash', '2090-01-01');
  perform public.update_invoice_payment(v_receipt, 70, 'UPI', '2090-01-02');
  perform public.update_purchase_bill_payment(v_payment, 70, 'UPI', '2090-01-02');
  assert (select amount from public.invoice_payments where id = v_receipt) = 70;
  assert (select amount from public.purchase_bill_payments where id = v_payment) = 70;

  v_rejected := false;
  begin
    update public.sales_invoices set subtotal = 50, total = 50 where id = v_sale;
  exception when raise_exception then v_rejected := true; end;
  assert v_rejected, 'Sales total below receipts must fail';
  v_rejected := false;
  begin
    update public.purchase_bills set grand_total = 50 where id = v_purchase;
  exception when raise_exception then v_rejected := true; end;
  assert v_rejected, 'Purchase total below payments must fail';
  v_rejected := false;
  begin
    perform public.update_purchase_bill_payment(v_payment, 101, 'Cash', '2090-01-02');
  exception when raise_exception then v_rejected := true; end;
  assert v_rejected, 'Excess payment must fail';
  update public.purchase_bills set status = 'cancelled' where id = v_purchase;
  v_rejected := false;
  begin
    perform public.update_purchase_bill_payment(v_payment, 70, 'Cash', '2090-01-02');
  exception when raise_exception then v_rejected := true; end;
  assert v_rejected, 'Cancelled purchase payment editing must fail';
end;
$$;
rollback;
