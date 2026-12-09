'use client';
import { useCallback, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { sb } from '@/lib/supabase';
import type { Customer } from '@/lib/types';

type Form = {
  id?: string;
  kind?: Customer['kind'];
  name: string;
  gstin: string;
  phone: string;
  address1: string;
  address2: string;
};
const blank: Form = {
  name: '',
  gstin: '',
  phone: '',
  address1: '',
  address2: '',
};

export default function Suppliers() {
  const [rows, setRows] = useState<Customer[]>([]);
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    sb()
      .from('parties')
      .select('id,name,kind,gstin,address1,address2,phone')
      .in('kind', ['supplier', 'both'])
      .order('name')
      .then(({ data, error: loadError }) => {
        if (loadError) setError(loadError.message);
        else setRows((data ?? []) as Customer[]);
      });
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const set = (key: keyof Form, value: string) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));
  async function save() {
    if (busy) return;
    if (!form?.name.trim()) return setError('Supplier name is required.');
    setBusy(true);
    setError('');
    try {
      const values = {
        name: form.name.trim(),
        kind: form.kind === 'both' ? 'both' : 'supplier',
        gstin: form.gstin.trim().toUpperCase() || null,
        phone: form.phone.trim() || null,
        address1: form.address1.trim() || null,
        address2: form.address2.trim() || null,
      };
      const result = form.id
        ? await sb().from('parties').update(values).eq('id', form.id)
        : await sb().from('parties').insert(values);
      if (result.error)
        return setError(
          result.error.code === '23505'
            ? 'A supplier with this name already exists.'
            : result.error.message
        );
      setForm(null);
      load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not save the supplier.'
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: Customer) {
    if (!confirm(`Delete supplier ${row.name}?`)) return;
    const { data: bills, error: checkError } = await sb()
      .from('purchase_bills')
      .select('id')
      .eq('supplier_id', row.id)
      .limit(1);
    if (checkError) return setError(checkError.message);
    if (bills?.length)
      return setError(
        'This supplier has purchase bills. Delete or reassign those bills first.'
      );
    const { error: deleteError } =
      row.kind === 'both'
        ? await sb()
            .from('parties')
            .update({ kind: 'customer' })
            .eq('id', row.id)
        : await sb().from('parties').delete().eq('id', row.id);
    if (deleteError) setError(deleteError.message);
    else load();
  }
  return (
    <Shell title="Suppliers" back="/">
      {form ? (
        <section className="card">
          <strong>{form.id ? 'Edit supplier' : 'New supplier'}</strong>
          <label>Supplier name</label>
          <input
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
          />
          <label htmlFor="supplier-phone">Mobile number (optional)</label>
          <input
            id="supplier-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(e) => set('phone', e.target.value)}
          />
          <label>GSTIN (optional)</label>
          <input
            value={form.gstin}
            onChange={(e) => set('gstin', e.target.value)}
            autoCapitalize="characters"
          />
          <label>Address line 1</label>
          <input
            value={form.address1}
            onChange={(e) => set('address1', e.target.value)}
          />
          <label>Address line 2</label>
          <input
            value={form.address2}
            onChange={(e) => set('address2', e.target.value)}
          />
          {error && <p className="bad small">{error}</p>}
          <div className="row" style={{ marginTop: 14 }}>
            <button
              className="alt"
              onClick={() => {
                setForm(null);
                setError('');
              }}
            >
              Cancel
            </button>
            <button disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving...' : 'Save supplier'}
            </button>
          </div>
        </section>
      ) : (
        <>
          <button
            style={{ width: '100%', marginBottom: 10 }}
            onClick={() => setForm(blank)}
          >
            + Add supplier
          </button>
          <input
            placeholder="Search supplier..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {error && <p className="bad small">{error}</p>}
          <div className="list" style={{ marginTop: 8 }}>
            {rows
              .filter((row) => row.name.toLowerCase().includes(q.toLowerCase()))
              .map((row) => (
                <div key={row.id} className="item">
                  <div className="between">
                    <strong>{row.name}</strong>
                    <span className="row">
                      <button
                        className="alt small"
                        onClick={() =>
                          setForm({
                            id: row.id,
                            kind: row.kind,
                            name: row.name,
                            gstin: row.gstin ?? '',
                            phone: row.phone ?? '',
                            address1: row.address1 ?? '',
                            address2: row.address2 ?? '',
                          })
                        }
                      >
                        Edit
                      </button>
                      <button
                        className="danger small"
                        onClick={() => void remove(row)}
                      >
                        Delete
                      </button>
                    </span>
                  </div>
                  <div className="muted small">
                    {row.phone || 'No mobile'} · {row.gstin || 'No GSTIN'}
                    {row.address1 ? ` · ${row.address1}` : ''}
                  </div>
                </div>
              ))}
          </div>
          {!rows.length && <p className="muted">No suppliers found.</p>}
        </>
      )}
    </Shell>
  );
}
