'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type Option = { id: string; label: string; sub?: string };

export default function Picker({ title, options, onPick, onClose, onCustom }: {
  title: string; options: Option[]; onPick: (id: string) => void; onClose: () => void; onCustom?: (text: string) => void;
}) {
  const [q, setQ] = useState('');
  const [mounted, setMounted] = useState(false);
  const overlay = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const hits = options.filter((o) => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  useEffect(() => {
    setMounted(true);
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const viewport = window.visualViewport;
    const resize = () => {
      if (!overlay.current) return;
      overlay.current.style.height = `${viewport?.height ?? window.innerHeight}px`;
      overlay.current.style.top = `${viewport?.offsetTop ?? 0}px`;
    };
    const frame = requestAnimationFrame(resize);
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      window.removeEventListener('resize', resize);
      document.body.style.overflow = overflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);
  if (!mounted) return null;
  return createPortal(
    <div ref={overlay} className="modal picker-modal" onClick={onClose} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const controls = overlay.current?.querySelectorAll<HTMLElement>('button, input');
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={headingId} onClick={(e) => e.stopPropagation()}>
        <div className="between"><strong id={headingId}>{title}</strong><button type="button" className="alt small" onClick={onClose}>Close</button></div>
        <input autoFocus aria-label={`Search ${title.toLowerCase()}`} placeholder="Search by name or details…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="scroll">
          {hits.map((o) => (
            <button type="button" key={o.id} className="opt" onClick={() => onPick(o.id)}>
              <span>{o.label}</span><span className="muted small">{o.sub}</span>
            </button>
          ))}
          {hits.length === 0 && <p className="muted" role="status">{options.length ? 'No matching results.' : 'No entries available yet.'}</p>}
          {onCustom && q.trim() && (
            <button type="button" className="opt" onClick={() => onCustom(q.trim())}><span>Use “{q.trim()}” as a one-off item</span></button>
          )}
        </div>
      </div>
    </div>, document.body
  );
}
