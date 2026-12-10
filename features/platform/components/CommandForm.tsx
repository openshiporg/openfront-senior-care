'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { runCommand } from '../actions/commands';
import { pillClass } from './ActionButton';

export type FormField = {
  /** Where the value goes. Dots nest: `resident.firstName`. */
  name: string; label: string;
  type?: 'text' | 'number' | 'select' | 'textarea' | 'checkbox' | 'datetime' | 'date' | 'heading';
  options?: { value: string; label: string }[]; required?: boolean; placeholder?: string; defaultValue?: string; hint?: string;
  /** datetime: start at the current time. */
  now?: boolean;
  /** select: each option value is a JSON object whose keys are merged in beside this field. */
  spread?: boolean;
  /** Only shown (and sent) while another field has one of these values. */
  showWhen?: { field: string; in: string[] };
};

/** How a finished form becomes the command's input, for the commands whose input is not flat. */
const SHAPES: Record<string, (v: Record<string, any>) => Record<string, any>> = {
  admit: v => {
    const { rep, pasrr, bedHoldPolicyGiven, ...rest } = v;
    const out: Record<string, any> = { ...rest };
    if (rep?.firstName) out.representatives = [{ firstName: rep.firstName, lastName: rep.lastName, email: rep.email, phone: rep.phone, roles: [rep.role || 'family'], contactPriority: 1 }];
    if (pasrr?.completedAt) out.pasrrLevel1 = { completedAt: pasrr.completedAt, result: pasrr.result || 'negative' };
    if (bedHoldPolicyGiven) out.notices = [{ kind: 'bed_hold_policy', method: 'in_person', deliveredAt: rest.effectiveAt, acknowledgement: 'not_required' }];
    return out;
  },
  leave: v => {
    const { noticeGiven, ...rest } = v;
    return noticeGiven ? { ...rest, noticeAtTransfer: { method: 'in_person', deliveredAt: rest.effectiveAt } } : rest;
  },
  order: v => {
    const { med, ...rest } = v;
    if (rest.kind !== 'medication') return rest;
    const times = String(med?.times ?? '').split(/[,\s]+/).map(t => t.trim()).filter(Boolean).map(t => (/^\d:\d\d$/.test(t) ? `0${t}` : t));
    return { ...rest, summary: rest.summary || `${med?.drugName ?? ''} ${med?.dose ?? ''} ${med?.doseUnit ?? ''}`.trim(), medication: { drugName: med?.drugName, dose: med?.dose, doseUnit: med?.doseUnit, route: med?.route, prn: Boolean(med?.prn), prnReason: med?.prnReason, prnMinIntervalMinutes: med?.prnMinIntervalMinutes, times: med?.prn ? [] : times, controlled: Boolean(med?.controlled) } };
  },
  // One correction: take back a recorded event, or add one that was missed, with the reason.
  correction: v => {
    const { what, voidsEventId, kind, effectiveAt, toBedId, toApartmentId, leaveKind, holdElected, holdPaidBy, ...rest } = v;
    const event = what === 'void'
      ? { kind: 'correction', effectiveAt: effectiveAt ?? new Date().toISOString(), voidsEventId }
      : { kind, effectiveAt, toBedId, toApartmentId, ...(kind === 'leave_start' ? { leaveKind: leaveKind || 'hospital', holdElected: Boolean(holdElected), holdPaidBy: holdElected ? holdPaidBy || 'private' : null } : {}) };
    return { ...rest, events: [event] };
  },
  tourSlot: v => ({ slots: [{ startsAt: v.startsAt, minutes: v.minutes, capacity: v.capacity, kind: v.kind }] }),
};

const newKey = (op: string) => `${op}:${crypto.randomUUID()}`;
const inputClass = 'h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const pad = (n: number) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function setDeep(target: Record<string, any>, path: string, value: unknown) {
  const parts = path.split('.');
  let at = target;
  for (const part of parts.slice(0, -1)) at = at[part] ??= {};
  at[parts[parts.length - 1]] = value;
}
function mergeDeep(target: Record<string, any>, path: string, value: Record<string, unknown>) {
  const parts = path.split('.').slice(0, -1);
  let at = target;
  for (const part of parts) at = at[part] ??= {};
  Object.assign(at, value);
}

/**
 * A form for one named command (the registry in actions/commands.ts). `vars` are fixed top-level variables; the fields (and the fixed
 * `input`) go under `wrap` when the command takes one JSON input, otherwise they are the variables. The idempotency key is made once
 * per intent and kept until the command succeeds, so a retry after a lost reply does not act twice.
 */
export function CommandForm({ op, vars = {}, input = {}, wrap, shape, fields, children, paths, submitLabel = 'Save', open: startOpen = false, wide, goTo, result, says, confirm, className }: {
  op: string; vars?: Record<string, unknown>; input?: Record<string, unknown>; wrap?: string; shape?: keyof typeof SHAPES & string; fields: FormField[];
  /** The button that opens the form. Leave out with `open` for a form that is always shown. */
  children?: React.ReactNode; paths?: string[]; submitLabel?: string; open?: boolean; wide?: boolean;
  /** Where to go after it works; `{key}` is filled from the command's result. */
  goTo?: string;
  /** Show one value from the result (a link to copy) and keep the form open. */
  result?: { key: string; label: string; origin?: boolean };
  /** What to say when it works, by the result's `status` (for a command that may only ask for approval). */
  says?: Record<string, string>;
  /** Asked before the command runs. */
  confirm?: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState('');
  const [said, setSaid] = React.useState('');
  const [open, setOpen] = React.useState(startOpen);
  const [shown, setShown] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const initial = React.useMemo(() => Object.fromEntries(fields.filter(f => f.defaultValue !== undefined).map(f => [f.name, f.defaultValue!])), [fields]);
  const [vals, setVals] = React.useState<Record<string, string>>(initial);
  const [now, setNow] = React.useState('');
  React.useEffect(() => { if (open) setNow(localNow()); }, [open]);
  const key = React.useRef<{ key: string; body: string } | null>(null);
  const visible = fields.filter(f => !f.showWhen || f.showWhen.in.includes(vals[f.showWhen.field] ?? ''));

  const submit = (form: HTMLFormElement) => {
    setError('');
    setSaid('');
    const data = new FormData(form);
    const out: Record<string, any> = { ...input };
    for (const f of visible) {
      if (f.type === 'heading') continue;
      const raw = data.get(f.name);
      if (f.type === 'checkbox') { setDeep(out, f.name, raw === 'on'); continue; }
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (text === '') continue;
      if (f.spread) { try { mergeDeep(out, f.name, JSON.parse(text)); } catch { /* not a place */ } continue; }
      if (f.type === 'datetime') {
        const at = new Date(text);
        if (Number.isNaN(at.getTime())) { setError(`${f.label}: enter a date and time.`); return; }
        // "Now" means now: a minute that has not ended yet is not sent as a future time.
        setDeep(out, f.name, new Date(f.now ? Math.min(at.getTime(), Date.now()) : at.getTime()).toISOString());
        continue;
      }
      setDeep(out, f.name, f.type === 'number' ? Number(text) : text);
    }
    if (confirm && !window.confirm(confirm)) return;
    const shaped = shape ? SHAPES[shape](out) : out;
    const variables = wrap ? { ...vars, [wrap]: shaped } : { ...vars, ...shaped };
    const body = JSON.stringify(variables);
    if (key.current?.body !== body) key.current = { key: newKey(op), body };
    const idempotencyKey = key.current.key;
    start(async () => {
      const r = await runCommand(op, variables, idempotencyKey, paths);
      if (!r.ok) { setError(r.error); return; }
      key.current = null;
      const got = (r.data ?? {}) as Record<string, unknown>;
      if (result) {
        const value = got[result.key];
        setShown(typeof value === 'string' && value ? `${result.origin ? window.location.origin : ''}${value}` : '');
        router.refresh();
        return;
      }
      if (goTo) { router.push(goTo.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(got[k] ?? '')))); return; }
      const say = says?.[String(got.status ?? '')] ?? '';
      setSaid(say);
      if (!startOpen && !say) setOpen(false);
      form.reset();
      setVals(initial);
      router.refresh();
    });
  };

  return (
    <span className={cn('inline-flex max-w-full flex-col items-start gap-2', (startOpen || wide) && 'flex w-full', className)}>
      {children ? <button type="button" className={pillClass} onClick={() => { setOpen(v => !v); setShown(null); }} aria-expanded={open}>{children}</button> : null}
      {open ? (
        <form
          className={cn('grid w-full min-w-60 gap-3 rounded-md border bg-card p-3 text-left', wide ? 'max-w-3xl sm:grid-cols-2' : 'max-w-md')}
          onChange={e => { const t = e.target as unknown as HTMLInputElement; if (t.name) setVals(v => ({ ...v, [t.name]: t.type === 'checkbox' ? String(t.checked) : t.value })); }}
          onSubmit={e => { e.preventDefault(); submit(e.currentTarget); }}
        >
          {visible.map(f => f.type === 'heading' ? (
            <div key={f.name} className={cn('border-b pb-1 pt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground', wide && 'sm:col-span-2')}>{f.label}</div>
          ) : f.type === 'checkbox' ? (
            <label key={f.name} className={cn('flex items-start gap-2 text-sm', wide && 'sm:col-span-2')}>
              <input name={f.name} type="checkbox" defaultChecked={f.defaultValue === 'true'} className="mt-0.5 size-4 shrink-0" />
              <span>{f.label}{f.hint ? <span className="block text-xs font-normal text-muted-foreground">{f.hint}</span> : null}</span>
            </label>
          ) : (
            <label key={f.name} className={cn('grid content-start gap-1 text-xs font-medium', f.type === 'textarea' && wide && 'sm:col-span-2')}>
              <span>{f.label}{f.required ? '' : <span className="font-normal text-muted-foreground"> (optional)</span>}</span>
              {f.type === 'select' ? (
                <select name={f.name} required={f.required} defaultValue={f.defaultValue ?? ''} className={inputClass}>
                  <option value="">Choose…</option>
                  {f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea name={f.name} required={f.required} rows={3} placeholder={f.placeholder} defaultValue={f.defaultValue} className="min-w-0 rounded-md border bg-background p-2 text-sm" />
              ) : (
                <input
                  key={f.type === 'datetime' && f.now ? `${f.name}:${now}` : f.name}
                  name={f.name} type={f.type === 'datetime' ? 'datetime-local' : f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
                  step={f.type === 'number' ? 'any' : undefined} required={f.required} placeholder={f.placeholder}
                  defaultValue={f.type === 'datetime' && f.now ? now : f.defaultValue} className={inputClass}
                />
              )}
              {f.hint ? <span className="font-normal text-muted-foreground">{f.hint}</span> : null}
            </label>
          ))}
          <div className={cn('flex flex-wrap items-center gap-3', wide && 'sm:col-span-2')}>
            <button type="submit" disabled={pending} className={cn(pillClass, 'bg-primary text-primary-foreground')}>{pending ? 'Working' : submitLabel}</button>
            {children ? <button type="button" className="text-xs underline" onClick={() => setOpen(false)}>Cancel</button> : null}
          </div>
          {error ? <span role="alert" className={cn('break-words text-xs text-red-600', wide && 'sm:col-span-2')}>{error}</span> : null}
          {said ? <span role="status" className={cn('break-words text-xs text-muted-foreground', wide && 'sm:col-span-2')}>{said}</span> : null}
          {shown !== null ? (
            <div className={cn('grid gap-1 text-xs', wide && 'sm:col-span-2')}>
              {shown ? (
                <>
                  <span className="font-medium">{result?.label}</span>
                  <input readOnly value={shown} onFocus={e => e.currentTarget.select()} className={cn(inputClass, 'font-mono text-xs')} aria-label={result?.label} />
                  <button type="button" className="justify-self-start underline" onClick={() => { void navigator.clipboard?.writeText(shown).then(() => setCopied(true)); }}>{copied ? 'Copied' : 'Copy link'}</button>
                </>
              ) : <span role="status">Done.</span>}
            </div>
          ) : null}
        </form>
      ) : null}
    </span>
  );
}

/** One command button whose result carries a link to hand over (shown once, to copy). */
export function LinkCommand({ op, vars, children, label, confirm }: { op: string; vars: Record<string, unknown>; children: React.ReactNode; label: string; confirm?: string }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState('');
  const [link, setLink] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const key = React.useRef<string | null>(null);
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1">
      <button
        type="button" disabled={pending} className={pillClass}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          setError(''); setCopied(false);
          key.current ??= newKey(op);
          const idempotencyKey = key.current;
          start(async () => {
            const r = await runCommand(op, vars, idempotencyKey);
            if (!r.ok) { setError(r.error); return; }
            key.current = null;
            const value = (r.data as Record<string, unknown> | null)?.inviteLink;
            setLink(typeof value === 'string' && value ? `${window.location.origin}${value}` : '');
            router.refresh();
          });
        }}
      >{pending ? 'Working' : children}</button>
      {link ? (
        <span className="grid w-72 max-w-full gap-1 text-xs">
          <span className="font-medium">{label}</span>
          <input readOnly value={link} onFocus={e => e.currentTarget.select()} className={cn(inputClass, 'font-mono text-xs')} aria-label={label} />
          <button type="button" className="justify-self-start underline" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true)); }}>{copied ? 'Copied' : 'Copy link'}</button>
        </span>
      ) : null}
      {error ? <span role="alert" className="max-w-xs break-words text-xs text-red-600">{error}</span> : null}
    </span>
  );
}
