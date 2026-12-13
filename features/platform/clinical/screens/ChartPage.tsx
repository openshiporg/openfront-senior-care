import Link from 'next/link';
import { notFound } from 'next/navigation';
import { q, currentCommunity } from '../../lib/server';
import { label, when, quantity, personName } from '../../lib/format';

const VITAL_NAME: Record<string, string> = { systolic_bp: 'Blood pressure, upper', diastolic_bp: 'Blood pressure, lower', spo2: 'Oxygen saturation' };
/** A reading as a nurse reads it: temperature and weight are stored metric and shown both ways. */
const vital = (v: { kind: string; value: string; unit: string | null }) => {
  const n = Number(v.value);
  const shown = v.kind === 'temperature' ? `${quantity(v.value)} °C (${(n * 9 / 5 + 32).toFixed(1)} °F)`
    : v.kind === 'weight' ? `${quantity(v.value)} kg (${(n / 0.45359237).toFixed(1)} lb)`
      : v.kind === 'pain' ? `${quantity(v.value)} of 10`
        : `${quantity(v.value)} ${String(v.unit ?? '').replace('mm[Hg]', 'mmHg').replace('/min', 'per minute')}`;
  return `${VITAL_NAME[v.kind] ?? label(v.kind)}: ${shown}`;
};
import { NOTE_TYPES, VITAL_TYPES, NOT_FOR_ROLE } from '../../lib/clinical';
import { Page, Section, Row, Empty, Meta, Title, Tabs } from '../../components/ui';
import { ClinicalAction } from '../../components/ClinicalAction';
import { CommandForm } from '../../components/CommandForm';

const TABS = [
  { key: 'summary', label: 'Summary' }, { key: 'notes', label: 'Notes' }, { key: 'care', label: 'Daily care' }, { key: 'vitals', label: 'Vitals and intake' }, { key: 'assessments', label: 'Assessments' },
  { key: 'orders', label: 'Orders' }, { key: 'careplan', label: 'Care plan' }, { key: 'wounds', label: 'Wounds' },
];
const TEMPLATES = ['braden', 'morse', 'bims', 'phq9', 'painad', 'elopement'];
const opts = (values: string[]) => values.map(v => ({ value: v, label: label(v) }));
const ADL_ACTIVITIES = opts(['bed_mobility', 'transfer', 'walking', 'dressing', 'eating', 'toileting', 'bathing', 'hygiene', 'continence']);
const ADL_LEVELS = opts(['independent', 'supervision', 'limited_assist', 'extensive_assist', 'total_dependence', 'did_not_occur']);
const BEHAVIOURS = opts(['wandering', 'verbal', 'physical', 'resistance_to_care', 'sundowning', 'self_injury', 'other']);
const VISIT_KINDS = opts(['physician', 'nurse_practitioner', 'physician_assistant', 'telehealth']);
type Template = { code: string; name: string; templateVersion: number; scorer: string; definition: { items?: { key: string; prompt: string; options: { value: string; label: string; points: number }[] }[] } | null };

type R = { id: string; firstName: string; lastName: string; preferredName: string; reference: string; fallRisk: string | null; elopementRisk: string | null; allergies: { id: string; substance: string; reaction: string; severity: string }[] };

/** One resident's chart. A resident that does not exist (or is outside your community) is a 404. */
export default async function ChartPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ community?: string; tab?: string }> }) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const { community } = await currentCommunity(sp.community);
  const tz = community?.timeZone ?? 'America/New_York';
  const tab = TABS.some(t => t.key === sp.tab) ? sp.tab! : 'summary';
  const head = await q<{ resident: R | null }>(`query H($id: ID!) { resident(where: { id: $id }) { id firstName lastName preferredName reference fallRisk elopementRisk allergies(where: { status: { equals: "active" } }) { id substance reaction severity } } }`, { id }).catch(() => null);
  if (!head) return <Page title="Clinical chart"><Empty>{NOT_FOR_ROLE('the clinical chart')}</Empty></Page>;
  const r = head.resident;
  if (!r) notFound();
  const name = personName(r, r.reference ?? 'Resident');
  const base = `/dashboard/platform/clinical/${id}?community=${community?.slug ?? ''}`;
  const body = await q<any>(BODY[tab], { id }).catch(() => null);
  const can: Record<string, boolean> = (await q<any>(`query Me { authenticatedItem { ... on User { role { canChartPointOfCare canChartNursing canManageAssessments canReadSensitiveClinical canAdministerMeds } } } }`).catch(() => null))?.authenticatedItem?.role ?? {};
  // Behaviours are sensitive and visits are nursing records: each is read on its own so a role without one still sees the rest.
  const care = tab === 'care' ? await q<any>(`query C($id: ID!) { behaviourEpisodes(where: { resident: { id: { equals: $id } } }, orderBy: { startedAt: desc }, take: 20) { id kind severity startedAt durationMinutes intervention } }`, { id }).catch(() => null) : null;
  const visits = tab === 'care' ? await q<any>(`query V($id: ID!) { physicianVisits(where: { resident: { id: { equals: $id } } }, orderBy: { visitedAt: desc }, take: 20) { id kind physicianName visitedAt summary } }`, { id }).catch(() => null) : null;
  // A controlled as-needed dose names its supply and a second person.
  const second = tab === 'orders' && community && can.canAdministerMeds ? await q<any>(`query S($c: ID!) { medicationSupplies(where: { community: { id: { equals: $c } }, status: { equals: "active" } }, orderBy: { label: asc }, take: 200) { id label unitLocation { name } } medicationColleagues(communityId: $c) }`, { c: community.id }).catch(() => null) : null;
  const supplies: { value: string; label: string }[] = (second?.medicationSupplies ?? []).map((m: any) => ({ value: m.id, label: `${m.label}${m.unitLocation ? ` · ${m.unitLocation.name}` : ''}` }));
  const colleagues: { value: string; label: string }[] = (second?.medicationColleagues ?? []).map((u: any) => ({ value: u.id, label: `${u.name} · ${u.role}` }));
  return (
    <Page title={name} crumbs={[{ label: 'Clinical chart', href: `/dashboard/platform/clinical?community=${community?.slug ?? ''}` }]}>
      <div className="space-y-1">
        <Title>{name}</Title>
        <Meta>{r.reference}{r.fallRisk ? ` · falls: ${label(r.fallRisk)}` : ''}{r.elopementRisk ? ` · elopement: ${label(r.elopementRisk)}` : ''}</Meta>
        <Meta>Allergies: {r.allergies.length ? r.allergies.map(a => `${a.substance}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ') : 'none recorded'}</Meta>
      </div>
      <Tabs active={tab} items={TABS.map(t => ({ key: t.key, label: t.label, href: `${base}&tab=${t.key}` }))} />
      {!body ? <Empty>{NOT_FOR_ROLE('this part of the chart')}</Empty> : null}
      {body && tab === 'summary' ? (
        <>
          <Section title="Quick actions">
            <div className="flex flex-wrap gap-2 p-1">
              <ClinicalAction op="vitals.record" wrap="vitals" input={{ residentId: id }} fields={[{ name: 'kind', label: 'Reading', type: 'select', options: VITAL_TYPES, required: true }, { name: 'value', label: 'Value', type: 'number', required: true }]}>Record a vital</ClinicalAction>
              <ClinicalAction op="note.create" input={{ residentId: id, sign: true }} fields={[{ name: 'kind', label: 'Type', type: 'select', options: NOTE_TYPES, required: true }, { name: 'body', label: 'Note', type: 'textarea', required: true }]}>Add a note</ClinicalAction>
              {can.canChartPointOfCare || can.canChartNursing ? (
                <>
                  <ClinicalAction op="adl.record" input={{ residentId: id }} fields={[{ name: 'activity', label: 'Care given', type: 'select', options: ADL_ACTIVITIES, required: true }, { name: 'level', label: 'How much help', type: 'select', options: ADL_LEVELS, required: true }, { name: 'at', label: 'When (blank for now)', type: 'datetime' }]}>Chart care</ClinicalAction>
                  <ClinicalAction op="behaviour.record" input={{ residentId: id }} fields={[{ name: 'kind', label: 'Behaviour', type: 'select', options: BEHAVIOURS, required: true }, { name: 'severity', label: 'Severity', type: 'select', options: opts(['mild', 'moderate', 'severe']) }, { name: 'antecedent', label: 'What came before' }, { name: 'intervention', label: 'What you did' }, { name: 'outcome', label: 'What happened' }, { name: 'durationMinutes', label: 'Minutes', type: 'number' }]}>Record a behaviour</ClinicalAction>
                </>
              ) : null}
              {can.canChartNursing ? (
                <ClinicalAction op="visit.record" input={{ residentId: id }} fields={[{ name: 'kind', label: 'Seen by', type: 'select', options: VISIT_KINDS, required: true }, { name: 'physicianName', label: 'Name', required: true }, { name: 'visitedAt', label: 'When', type: 'datetime', required: true }, { name: 'summary', label: 'Summary', type: 'textarea' }]}>Record a physician visit</ClinicalAction>
              ) : null}
              <ClinicalAction op="incident.report" input={{ residentId: id }} fields={[{ name: 'kind', label: 'What happened', type: 'select', required: true, options: [['fall', 'Fall'], ['alleged_abuse', 'Alleged abuse'], ['alleged_neglect', 'Alleged neglect'], ['injury_unknown_source', 'Injury of unknown source'], ['medication_error', 'Medication error'], ['other', 'Other']].map(([value, label]) => ({ value, label })) }, { name: 'description', label: 'Description', type: 'textarea', required: true }]}>Report an incident</ClinicalAction>
            </div>
          </Section>
          <Section title={`Open tasks · ${body.tasks.length}`}>
            {body.tasks.length ? body.tasks.map((t: any) => (
              <Row key={t.id}><div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={t.status}>{t.title}</Title><Meta>{t.dueAt ? `due ${when(t.dueAt, tz)}` : 'no due time'}</Meta></div></Row>
            )) : <Empty>No open tasks.</Empty>}
          </Section>
          <Section title={`Active orders · ${body.orders.length}`}>
            {body.orders.length ? body.orders.map((o: any) => <Row key={o.id}><Title status={o.needsCountersign ? 'pending' : null}>{o.summary}</Title></Row>) : <Empty>No active orders.</Empty>}
          </Section>
        </>
      ) : null}
      {body && tab === 'notes' ? (
        <Section title="Progress notes">
          {body.progressNotes.length ? body.progressNotes.map((n: any) => (
            <Row key={n.id}><div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={n.status}>{label(n.kind)} · {n.author?.name ?? 'Unknown'}</Title><Meta>{when(n.eventAt, tz)}{n.lateEntry ? ' · late entry' : ''}</Meta><p className="whitespace-pre-wrap break-words text-sm">{n.status === 'entered_in_error' ? 'Entered in error.' : n.body}</p></div></Row>
          )) : <Empty>No notes yet.</Empty>}
        </Section>
      ) : null}
      {body && tab === 'care' ? (
        <>
          <Section title="Care given" aside={can.canChartPointOfCare || can.canChartNursing ? <ClinicalAction op="adl.record" input={{ residentId: id }} fields={[{ name: 'activity', label: 'Care given', type: 'select', options: ADL_ACTIVITIES, required: true }, { name: 'level', label: 'How much help', type: 'select', options: ADL_LEVELS, required: true }, { name: 'at', label: 'When (blank for now)', type: 'datetime' }]}>Chart care</ClinicalAction> : null}>
            {body.adlRecords.length ? body.adlRecords.map((a: any) => <Row key={a.id}><Title>{label(a.activity)}: {label(a.level)}</Title><Meta>{when(a.at, tz)}{a.recordedBy?.name ? ` · ${a.recordedBy.name}` : ''}</Meta></Row>) : <Empty>No care charted yet.</Empty>}
          </Section>
          {care?.behaviourEpisodes ? (
            <Section title="Behaviours" aside={can.canChartPointOfCare || can.canChartNursing ? <ClinicalAction op="behaviour.record" input={{ residentId: id }} fields={[{ name: 'kind', label: 'Behaviour', type: 'select', options: BEHAVIOURS, required: true }, { name: 'severity', label: 'Severity', type: 'select', options: opts(['mild', 'moderate', 'severe']) }, { name: 'antecedent', label: 'What came before' }, { name: 'intervention', label: 'What you did' }, { name: 'outcome', label: 'What happened' }, { name: 'durationMinutes', label: 'Minutes', type: 'number' }]}>Record a behaviour</ClinicalAction> : null}>
              {care.behaviourEpisodes.length ? care.behaviourEpisodes.map((b: any) => <Row key={b.id}><div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={b.severity === 'severe' ? 'overdue' : null}>{label(b.kind)} · {label(b.severity)}</Title><Meta>{when(b.startedAt, tz)}{b.durationMinutes ? ` · ${b.durationMinutes} min` : ''}</Meta>{b.intervention ? <Meta>{b.intervention}</Meta> : null}</div></Row>) : <Empty>{can.canReadSensitiveClinical ? 'No behaviours recorded.' : 'What you record here goes to the nurses. Behaviour records are sensitive, so your role records them and does not read them back.'}</Empty>}
            </Section>
          ) : null}
          {visits?.physicianVisits ? (
            <Section title="Physician visits" aside={can.canChartNursing ? <ClinicalAction op="visit.record" input={{ residentId: id }} fields={[{ name: 'kind', label: 'Seen by', type: 'select', options: VISIT_KINDS, required: true }, { name: 'physicianName', label: 'Name', required: true }, { name: 'visitedAt', label: 'When', type: 'datetime', required: true }, { name: 'summary', label: 'Summary', type: 'textarea' }]}>Record a physician visit</ClinicalAction> : null}>
              {visits.physicianVisits.length ? visits.physicianVisits.map((v: any) => <Row key={v.id}><div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title>{label(v.kind)} · {v.physicianName}</Title><Meta>{when(v.visitedAt, tz)}</Meta>{v.summary ? <Meta>{v.summary}</Meta> : null}</div></Row>) : <Empty>No visits recorded.</Empty>}
            </Section>
          ) : null}
        </>
      ) : null}
      {body && tab === 'vitals' ? (
        <>
          <Section title="Vital signs">
            {body.vitalSigns.length ? body.vitalSigns.map((v: any) => <Row key={v.id}><Title>{vital(v)}</Title><Meta>{when(v.takenAt, tz)}</Meta></Row>) : <Empty>No readings yet.</Empty>}
          </Section>
          <Section title="Intake" aside={<ClinicalAction op="intake.record" input={{ residentId: id }} fields={[{ name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'fluid', label: 'Fluid' }, { value: 'meal', label: 'Meal' }] }, { name: 'amountMl', label: 'Fluid (ml)', type: 'number' }, { name: 'percentEaten', label: 'Meal eaten (%)', type: 'number' }]}>Record intake</ClinicalAction>}>
            {body.intakeRecords.length ? body.intakeRecords.map((i: any) => <Row key={i.id}><Title>{label(i.kind)}{i.amountMl ? ` · ${i.amountMl} ml` : ''}{i.percentEaten !== null ? ` · ${i.percentEaten}%` : ''}</Title><Meta>{when(i.at, tz)}</Meta></Row>) : <Empty>No intake recorded.</Empty>}
          </Section>
        </>
      ) : null}
      {body && tab === 'assessments' ? (
        <Section title="Assessments" aside={<Meta>Scored from the template; each score is a record, not an edit.</Meta>}>
          {can.canManageAssessments || can.canChartNursing ? (
            <div className="flex flex-wrap gap-2 p-1">
              {((body.assessmentTemplates ?? []) as Template[]).filter((t, i, all) => t.scorer === 'sum' && t.definition?.items?.length && all.findIndex(o => o.code === t.code) === i).map(t => (
                <ClinicalAction key={t.code} op="assessment.complete" wrap="answers" input={{ residentId: id, templateCode: t.code }} fields={t.definition!.items!.map(item => ({ name: item.key, label: item.prompt, type: 'select' as const, required: true, options: item.options.map(o => ({ value: o.value, label: `${o.label} (${o.points})` })) }))}>{t.name}</ClinicalAction>
              ))}
            </div>
          ) : null}
          {body.assessments.length ? body.assessments.map((a: any) => <Row key={a.id}><div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={a.status}>{a.templateCode.toUpperCase()} · {a.score ?? '—'}{a.band ? ` · ${a.band}` : ''}</Title><Meta>{when(a.completedAt, tz)}</Meta></div></Row>) : <Empty>No assessments yet. Templates: {TEMPLATES.join(', ')}.</Empty>}
        </Section>
      ) : null}
      {body && tab === 'orders' ? (
        <Section title="Orders" aside={body.authenticatedItem?.role?.canEnterOrders ? (
          <CommandForm op="clinicalCommand" vars={{ op: 'order.enter' }} wrap="input" shape="order" input={{ residentId: id }} submitLabel="Enter order" fields={[
            { name: 'kind', label: 'Order type', type: 'select', required: true, defaultValue: 'medication', options: ['medication', 'treatment', 'diet', 'lab', 'therapy', 'code_status', 'activity', 'monitoring', 'other'].map(v => ({ value: v, label: label(v) })) },
            { name: 'med.drugName', label: 'Drug', required: true, placeholder: 'Lisinopril', showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'med.dose', label: 'Dose', type: 'number', required: true, placeholder: '10', showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'med.doseUnit', label: 'Unit', required: true, placeholder: 'mg', showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'med.route', label: 'Route', type: 'select', defaultValue: 'oral', options: ['oral', 'sublingual', 'topical', 'subcutaneous', 'intramuscular', 'inhaled', 'ophthalmic', 'rectal', 'transdermal'].map(v => ({ value: v, label: label(v) })), showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'med.times', label: 'Times each day', placeholder: '08:00, 20:00', hint: '24-hour times, separated by commas. Leave empty for an as-needed drug.', showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'med.prn', label: 'As needed (PRN)', type: 'checkbox', showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'med.prnReason', label: 'As needed for', placeholder: 'Pain', showWhen: { field: 'med.prn', in: ['true'] } },
            { name: 'med.prnMinIntervalMinutes', label: 'Minutes between doses, at least', type: 'number', placeholder: '240', showWhen: { field: 'med.prn', in: ['true'] } },
            { name: 'med.controlled', label: 'Controlled drug', type: 'checkbox', hint: 'Each dose then needs a counted supply and a witness.', showWhen: { field: 'kind', in: ['medication'] } },
            { name: 'summary', label: 'Order', placeholder: 'Regular diet, thin liquids', showWhen: { field: 'kind', in: ['treatment', 'diet', 'lab', 'therapy', 'code_status', 'activity', 'monitoring', 'other'] }, required: true },
            { name: 'instructions', label: 'Instructions', type: 'textarea' },
            { name: 'source', label: 'How the order came', type: 'select', defaultValue: 'written', options: [{ value: 'written', label: 'Written' }, { value: 'electronic', label: 'Electronic' }, { value: 'verbal', label: 'Verbal' }, { value: 'telephone', label: 'Telephone' }] },
            { name: 'readBack', label: 'Read back to the prescriber and confirmed', type: 'checkbox', showWhen: { field: 'source', in: ['verbal', 'telephone'] } },
            { name: 'prescriberName', label: 'Prescriber', placeholder: 'Dr. Patel' },
            { name: 'allergyOverride', label: 'Reason to order despite a recorded allergy', hint: 'Only when the drug matches an allergy on the chart.' },
          ]}>Enter an order</CommandForm>
        ) : null}>
          {body.orders.length ? body.orders.map((o: any) => (
            <Row key={o.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={o.status}>{o.summary}</Title><Meta>{label(o.kind)}{o.medication ? ` · ${o.medication.prn ? `as needed${o.medication.prnReason ? ` for ${String(o.medication.prnReason).toLowerCase()}` : ''}` : `at ${(o.medication.times ?? []).join(', ')}`}${o.medication.route ? ` · ${label(o.medication.route).toLowerCase()}` : ''}${o.medication.controlled ? ' · controlled' : ''}` : ''} · {label(o.source).toLowerCase()}{o.prescriberName ? ` · ${o.prescriberName}` : ''}{o.needsCountersign ? ' · waiting for the prescriber to countersign' : ''}{o.allergyOverride ? ` · allergy override: ${o.allergyOverride}` : ''}</Meta></div>
              {o.status === 'active' && o.medication?.prn && body.authenticatedItem?.role?.canAdministerMeds ? <ClinicalAction op="emar.prn" input={{ detailId: o.medication.id, identityCheck: 'two_identifiers' }} fields={[{ name: 'reason', label: 'Why it is given now', required: true }, ...(o.medication.controlled ? [{ name: 'supplyId', label: 'Supply', type: 'select' as const, required: true, options: supplies }, { name: 'witnessId', label: 'Witness', type: 'select' as const, required: true, options: colleagues }] : [])]}>Give as needed</ClinicalAction> : null}
              {o.needsCountersign && !o.countersignedAt ? <ClinicalAction op="order.countersign" input={{ orderId: o.id }} confirm="Countersign this verbal order?">Countersign</ClinicalAction> : null}
              {o.status === 'active' ? <ClinicalAction op="order.discontinue" input={{ orderId: o.id }} fields={[{ name: 'reason', label: 'Reason', required: true }]}>Discontinue</ClinicalAction> : null}
            </Row>
          )) : <Empty>No orders.</Empty>}
        </Section>
      ) : null}
      {body && tab === 'careplan' && body.proposals?.length ? (
        <Section title="Proposed updates" aside={<Meta>Drafted by the assistant. Nothing changes until a nurse accepts it and signs the plan.</Meta>}>
          {body.proposals.map((p: any) => (
            <Row key={p.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={p.status}>{p.payload?.summary ?? 'Care-plan update'}</Title>
                <Meta>{p.sourceFinding ? `From the finding "${p.sourceFinding.title}" · ` : ''}drafted {when(p.createdAt, tz)} for {p.proposedByAgent?.name ?? p.proposedByUser?.name ?? 'staff'}</Meta>
                {(p.payload?.items ?? []).map((it: any, i: number) => <Meta key={i}>{label(it.kind)}: {it.text}{it.frequency ? ` (${label(it.frequency)})` : ''}</Meta>)}
                {p.status === 'accepted' ? <Meta>Accepted: the draft plan below is waiting for a signature.</Meta> : null}
              </div>
              {p.status === 'proposed' ? <ClinicalAction op="proposal.accept" input={{ proposalId: p.id }} confirm="Create a draft care plan from this proposal? You sign it next.">Accept as draft plan</ClinicalAction> : null}
              <ClinicalAction op="proposal.reject" input={{ proposalId: p.id }} fields={[{ name: 'reason', label: 'Why reject it?', required: true }]}>Reject</ClinicalAction>
            </Row>
          ))}
        </Section>
      ) : null}
      {body && tab === 'careplan' ? (
        <Section title="Care plans">
          {body.carePlans.length ? body.carePlans.map((p: any) => (
            <Row key={p.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={p.status}>{p.reference} · {label(p.kind)}</Title>{p.items.map((it: any) => <Meta key={it.id}>{label(it.kind)}: {it.text}{it.frequency && it.kind === 'intervention' ? ` (${label(it.frequency)})` : ''}</Meta>)}</div>
              {p.status === 'draft' ? <ClinicalAction op="carePlan.sign" input={{ carePlanId: p.id }} confirm="Sign this care plan?">Sign</ClinicalAction> : null}
            </Row>
          )) : <Empty>No care plan yet.</Empty>}
        </Section>
      ) : null}
      {body && tab === 'wounds' ? (
        <Section title="Wounds" aside={<ClinicalAction op="wound.open" input={{ residentId: id }} fields={[{ name: 'site', label: 'Site', required: true }, { name: 'kind', label: 'Type', type: 'select', required: true, options: ['pressure_injury', 'skin_tear', 'venous', 'arterial', 'diabetic', 'surgical', 'other'].map(v => ({ value: v, label: label(v) })) }]}>Open a wound</ClinicalAction>}>
          {body.wounds.length ? body.wounds.map((w: any) => (
            <Row key={w.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5"><Title status={w.status}>{w.site} · {label(w.kind)}</Title><Meta>{w.currentStage ? `stage ${w.currentStage} · ` : ''}last assessed {w.lastAssessedAt ? when(w.lastAssessedAt, tz) : 'never'}</Meta></div>
              {w.status === 'open' || w.status === 'active' ? <ClinicalAction op="wound.assess" input={{ woundId: w.id }} fields={[{ name: 'stage', label: 'Stage' }, { name: 'description', label: 'Description', type: 'textarea' }]}>Assess</ClinicalAction> : null}
            </Row>
          )) : <Empty>No wounds on file.</Empty>}
        </Section>
      ) : null}
      <Meta><Link className="underline" href={`/dashboard/platform/census/residents/${id}?community=${community?.slug ?? ''}`}>Face sheet</Link></Meta>
    </Page>
  );
}

const BODY: Record<string, string> = {
  summary: `query B($id: ID!) { tasks(where: { resident: { id: { equals: $id } }, status: { in: ["open", "in_progress"] } }, orderBy: { dueAt: asc }, take: 20) { id title status dueAt } orders(where: { resident: { id: { equals: $id } }, status: { equals: "active" } }, take: 50) { id summary needsCountersign } }`,
  notes: `query B($id: ID!) { progressNotes(where: { resident: { id: { equals: $id } } }, orderBy: { eventAt: desc }, take: 50) { id kind body status eventAt lateEntry author { name } } }`,
  vitals: `query B($id: ID!) { vitalSigns(where: { resident: { id: { equals: $id } } }, orderBy: { takenAt: desc }, take: 40) { id kind value unit takenAt } intakeRecords(where: { resident: { id: { equals: $id } } }, orderBy: { at: desc }, take: 30) { id kind amountMl percentEaten at } }`,
  care: `query B($id: ID!) { adlRecords(where: { resident: { id: { equals: $id } } }, orderBy: { at: desc }, take: 60) { id activity level at recordedBy { name } } }`,
  assessments: `query B($id: ID!) { assessmentTemplates(where: { status: { equals: "active" } }, orderBy: { templateVersion: desc }, take: 40) { code name templateVersion scorer definition } assessments(where: { resident: { id: { equals: $id } } }, orderBy: { completedAt: desc }, take: 30) { id templateCode score band status completedAt } }`,
  orders: `query B($id: ID!) { orders(where: { resident: { id: { equals: $id } } }, orderBy: { createdAt: desc }, take: 60) { id kind summary instructions status source needsCountersign countersignedAt allergyOverride prescriberName medication { id drugName dose doseUnit route prn prnReason times controlled } } authenticatedItem { ... on User { role { canEnterOrders canAdministerMeds } } } }`,
  careplan: `query B($id: ID!) { carePlans(where: { resident: { id: { equals: $id } } }, orderBy: { createdAt: desc }, take: 5) { id reference kind status proposal { id } items(orderBy: { createdAt: asc }) { id kind text frequency } } proposals(where: { resident: { id: { equals: $id } }, kind: { equals: "care_plan_update" }, status: { in: ["proposed", "accepted"] } }, orderBy: { createdAt: desc }, take: 10) { id status payload createdAt resultRecordId proposedByAgent { name } proposedByUser { name } sourceFinding { title } } }`,
  wounds: `query B($id: ID!) { wounds(where: { resident: { id: { equals: $id } } }, orderBy: { createdAt: desc }, take: 30) { id site kind status currentStage lastAssessedAt } }`,
};
