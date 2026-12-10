'use client';

import * as React from 'react';
import { type Field } from './ClinicalAction';
import { runCommand } from '../actions/commands';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { pillClass } from './ActionButton';

const newKey = (op: string) => `${op}:${crypto.randomUUID()}`;
const inputClass = 'h-11 w-full min-w-0 rounded-md border bg-background px-2 text-sm';

/** Dollars typed by a person → whole cents, without ever passing through a float. */
export function dollarsToMinor(text: string): string | null {
  const m = /^\s*\$?\s*(\d{1,12})(?:\.(\d{1,2}))?\s*$/.exec(text.replace(/,/g, ''));
  if (!m) return null;
  return `${m[1]}${(m[2] ?? '').padEnd(2, '0')}`.replace(/^0+(?=\d)/, '');
}

export type BillingField = Omit<Field, 'type'> & { type?: Field['type'] | 'money' | 'date' };

/**
 * One billingCommand op (mutations/billing.ts). With `fields` it opens a small form; amounts are typed in dollars and sent as
 * whole cents. The idempotency key is made once per intent and kept until the command succeeds.
 */
export function BillingAction({ op, input = {}, children, fields, confirm, className, onDone, says, list }: {
  op: string; input?: Record<string, unknown>; children: React.ReactNode; fields?: BillingField[]; confirm?: string; className?: string; onDone?: (data: unknown) => void;
  /** Shown after it works; `{key}` is filled from the result (an array shows its length). */
  says?: string;
  /** A list in the result (`key`) shown as links after it works: each item needs `name`, may have `fix`; `{field}` in href is filled from the item. */
  list?: { key: string; href: string };
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [said, setSaid] = React.useState('');
  const [rows, setRows] = React.useState<Record<string, string>[]>([]);
  const key = React.useRef<{ key: string; body: string } | null>(null);

  const submit = (extra: Record<string, unknown>) => {
    setError(''); setSaid(''); setRows([]);
    const payload = { ...input, ...extra };
    const body = JSON.stringify(payload);
    if (key.current?.body !== body) key.current = { key: newKey(op), body };
    const idempotencyKey = key.current.key;
    start(async () => {
      const r = await runCommand('billingCommand', { op, input: payload }, idempotencyKey);
      if (!r.ok) setError(r.error);
      else {
        key.current = null; setOpen(false); onDone?.(r.data);
        const got = (r.data ?? {}) as Record<string, unknown>;
        if (says) setSaid(says.replace(/\{(\w+)\}/g, (_, k) => { const v = got[k]; return String(Array.isArray(v) ? v.length : v ?? 0); }));
        if (list && Array.isArray(got[list.key])) setRows(got[list.key] as Record<string, string>[]);
        router.refresh();
      }
    });
  };

  if (!fields?.length) {
    return (
      <span className="inline-flex max-w-full flex-col items-start gap-1">
        <button type="button" disabled={pending} className={cn(pillClass, 'min-h-11', className)} onClick={() => { if (confirm && !window.confirm(confirm)) return; submit({}); }}>
          {pending ? 'Working' : children}
        </button>
        {error ? <span role="alert" className="max-w-xs break-words text-xs text-red-600">{error}</span> : null}
        {said && !error ? <span role="status" className="max-w-xs break-words text-xs text-muted-foreground">{said}</span> : null}
        {rows.length && list ? (
          <ul className="grid max-h-72 w-full max-w-md gap-1 overflow-y-auto rounded-md border bg-card p-2 text-xs">
            {rows.map((row, i) => (
              <li key={i}><a className="font-medium underline" href={list.href.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(row[k] ?? '')))}>{row.name}</a>{row.fix ? <span className="text-muted-foreground"> · {row.fix}</span> : null}</li>
            ))}
          </ul>
        ) : null}
      </span>
    );
  }
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-2">
      <button type="button" className={cn(pillClass, 'min-h-11', className)} onClick={() => setOpen(v => !v)} aria-expanded={open}>{children}</button>
      {open ? (
        <form
          className="grid w-full min-w-60 max-w-md gap-2 rounded-md border bg-card p-3"
          onSubmit={e => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const out: Record<string, unknown> = {};
            for (const f of fields) {
              const raw = data.get(f.name);
              if (f.type === 'checkbox') { out[f.name] = raw === 'on'; continue; }
              const text = typeof raw === 'string' ? raw.trim() : '';
              if (text === '') continue;
              if (f.type === 'money') {
                const minor = dollarsToMinor(text);
                if (minor === null) { setError(`${f.label}: enter dollars and cents, like 1,250.00`); return; }
                out[f.name] = minor;
              } else out[f.name] = text;
            }
            submit(out);
          }}
        >
          {fields.map(f => (
            <label key={f.name} className="grid gap-1 text-xs font-medium">
              {f.label}
              {f.type === 'select' ? (
                <select name={f.name} required={f.required} defaultValue={f.defaultValue ?? ''} className={inputClass}>
                  <option value="">Choose…</option>
                  {f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea name={f.name} required={f.required} rows={3} placeholder={f.placeholder} defaultValue={f.defaultValue} className="min-w-0 rounded-md border bg-background p-2 text-sm" />
              ) : f.type === 'checkbox' ? (
                <input name={f.name} type="checkbox" defaultChecked={f.defaultValue === 'true'} className="size-5" />
              ) : (
                <input name={f.name} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'money' ? 'decimal' : undefined} required={f.required} placeholder={f.placeholder} defaultValue={f.defaultValue} className={inputClass} />
              )}
            </label>
          ))}
          <div className="flex items-center gap-3">
            <button type="submit" disabled={pending} className={cn(pillClass, 'min-h-11 bg-primary text-primary-foreground')}>{pending ? 'Working' : 'Save'}</button>
            <button type="button" className="min-h-11 text-xs underline" onClick={() => setOpen(false)}>Cancel</button>
          </div>
          {error ? <span role="alert" className="break-words text-xs text-red-600">{error}</span> : null}
        </form>
      ) : null}
    </span>
  );
}
