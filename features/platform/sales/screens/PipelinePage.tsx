import { q, currentCommunity } from '../../lib/server';
import { label, when } from '../../lib/format';
import { Page, Section, Row, Empty, Meta, Title, CommunityTabs, Tabs, Count } from '../../components/ui';
import Link from 'next/link';
import { ActionButton } from '../../components/ActionButton';
import { CommandForm } from '../../components/CommandForm';
import { openPlaces, options, type BoardUnit } from '../../census/lib/places';

type Lead = {
  id: string; reference: string; status: string; lostReason: string | null; nextActionAt: string | null; version: number; createdAt: string; updatedAt: string;
  primaryContact: { firstName: string; lastName: string; phone: string; email: string } | null;
  prospects: { id: string; convertedResident: { id: string } | null; firstName: string; lastName: string; desiredSetting: string | null; desiredMoveIn: string | null }[];
  referralSource: { name: string } | null;
  tours: { id: string; status: string; kind: string; version: number; slot: { startsAt: string } | null }[];
};
type Referral = {
  id: string; reference: string; status: string; receivedAt: string; responseDueAt: string | null; expectedPayer: string | null; declineReason: string | null; version: number;
  source: { name: string } | null; prospect: { id: string; firstName: string; lastName: string } | null;
};
type Tour = { id: string; status: string; kind: string; version: number; slot: { startsAt: string } | null; lead: { id: string; reference: string; primaryContact: { firstName: string; lastName: string } | null } | null };

const OPEN_LEAD = ['new', 'contacted', 'tour_scheduled', 'toured', 'assessment_scheduled', 'assessed', 'deposit_received', 'move_in_scheduled', 'waitlisted', 'nurture'];
const STAGES = [
  { key: 'open', label: 'Open', statuses: OPEN_LEAD.filter(s => s !== 'nurture') },
  { key: 'nurture', label: 'Nurture', statuses: ['nurture'] },
  { key: 'moved_in', label: 'Moved in', statuses: ['moved_in'] },
  { key: 'lost', label: 'Lost', statuses: ['lost'] },
];
const OPEN_REFERRAL = ['received', 'clinical_review', 'payer_check', 'accepted'];

/** Sales pipeline: hospital referrals with their response clock, upcoming tours, then leads by stage. */
export default async function PipelinePage({ searchParams }: { searchParams?: Promise<{ community?: string; stage?: string }> }) {
  const params = (await searchParams) ?? {};
  const { community, communities } = await currentCommunity(params.community);
  if (!community) return <Page title="Pipeline"><Empty>No community is assigned to you yet.</Empty></Page>;
  const stage = STAGES.find(s => s.key === params.stage) ?? STAGES[0];
  const now = new Date().toISOString();
  const data = await q<{ leads: Lead[]; referrals: Referral[]; tours: Tour[]; counts: { status: string }[] }>(`query Pipeline($c: ID!, $statuses: [String!]!, $openRef: [String!]!, $now: DateTime!) {
    leads(where: { community: { id: { equals: $c } }, status: { in: $statuses } }, orderBy: { updatedAt: desc }, take: 80) {
      id reference status lostReason nextActionAt version createdAt updatedAt
      primaryContact { firstName lastName phone email } prospects { id convertedResident { id } firstName lastName desiredSetting desiredMoveIn } referralSource { name }
      tours(orderBy: { createdAt: desc }, take: 1) { id status kind version slot { startsAt } }
    }
    referrals(where: { community: { id: { equals: $c } }, status: { in: $openRef } }, orderBy: { receivedAt: asc }) { id reference status receivedAt responseDueAt expectedPayer declineReason version source { name } prospect { id firstName lastName } }
    tours(where: { community: { id: { equals: $c } }, status: { in: ["requested", "confirmed"] }, slot: { startsAt: { gte: $now } } }, orderBy: { createdAt: asc }, take: 20) { id status kind version slot { startsAt } lead { id reference primaryContact { firstName lastName } } }
    counts: leads(where: { community: { id: { equals: $c } } }) { status }
  }`, { c: community.id, statuses: stage.statuses, openRef: OPEN_REFERRAL, now });
  const tz = community.timeZone;
  const extra = await q<{ tourSlots: { id: string; startsAt: string; capacity: number; kind: string; tours: { status: string }[] }[]; referralSources: { id: string; name: string }[]; apartmentTypes: { id: string; name: string }[]; placeReservations: { id: string; referral: { id: string } | null }[]; authenticatedItem: { role: { canManageSales: boolean; canAdmitDischarge: boolean } | null } | null }>(`query X($c: ID!, $now: DateTime!) {
    tourSlots(where: { community: { id: { equals: $c } }, startsAt: { gte: $now } }, orderBy: { startsAt: asc }, take: 40) { id startsAt capacity kind tours { status } }
    referralSources(where: { community: { id: { equals: $c } } }, orderBy: { name: asc }, take: 100) { id name }
    apartmentTypes(where: { community: { id: { equals: $c } } }, orderBy: { name: asc }, take: 50) { id name }
    placeReservations(where: { community: { id: { equals: $c } }, status: { equals: "active" }, purpose: { equals: "referral" } }, take: 100) { id referral { id } }
    authenticatedItem { ... on User { role { canManageSales canAdmitDischarge } } }
  }`, { c: community.id, now }).catch(() => null);
  const can = extra?.authenticatedItem?.role ?? null;
  const board = can?.canAdmitDischarge ? (await q<{ bedBoard: BoardUnit[] }>(`query B($id: ID!) { bedBoard(communityId: $id) }`, { id: community.id }).catch(() => null))?.bedBoard ?? [] : [];
  const beds = openPlaces(board.map(u => ({ ...u, apartments: [] })), { bed: 'bedId', apartment: 'apartmentId' });
  const slots = (extra?.tourSlots ?? []).filter(sl => sl.tours.filter(t => t.status === 'requested' || t.status === 'confirmed').length < sl.capacity).map(sl => ({ value: sl.id, label: `${when(sl.startsAt, tz)}${sl.kind === 'either' ? '' : ` · ${label(sl.kind).toLowerCase()} only`}` }));
  const sources = (extra?.referralSources ?? []).map(src => ({ value: src.id, label: src.name }));
  const settings = options(['assisted_living', 'memory_care', 'independent_living', 'nursing_facility']);
  const held = new Map((extra?.placeReservations ?? []).filter(h => h.referral).map(h => [h.referral!.id, h.id]));
  const base = `/dashboard/platform/sales?community=${community.slug}`;
  const paths = ['/dashboard/platform/sales'];
  const byStatus = new Map<string, number>();
  for (const l of data.counts) byStatus.set(l.status, (byStatus.get(l.status) ?? 0) + 1);
  const tours = [...data.tours].sort((a, b) => (a.slot?.startsAt ?? '').localeCompare(b.slot?.startsAt ?? ''));
  return (
    <Page title="Pipeline" crumbs={[{ label: 'Sales' }]}>
      <CommunityTabs communities={communities} active={community.slug} path="/dashboard/platform/sales" />
      <div className="flex flex-wrap gap-x-5 gap-y-2">{OPEN_LEAD.filter(s => byStatus.get(s)).map(s => <Count key={s} status={s} n={byStatus.get(s)!} />)}</div>
      {can?.canManageSales ? (
        <div className="flex flex-wrap items-start gap-2">
          <CommandForm op="recordInquiry" wrap="input" input={{ communityId: community.id }} paths={paths} submitLabel="Save inquiry" fields={[
            { name: 'source', label: 'How they reached us', type: 'select', required: true, defaultValue: 'phone', options: [{ value: 'phone', label: 'Phone call' }, { value: 'walk_in', label: 'Walk-in' }, { value: 'referral_agency', label: 'Referral agency' }, { value: 'hospital', label: 'Hospital' }, { value: 'resident_referral', label: 'Referred by a resident or family' }, { value: 'other', label: 'Other' }] },
            { name: 'contactName', label: 'Caller name', required: true },
            { name: 'contactPhone', label: 'Phone' },
            { name: 'contactEmail', label: 'Email' },
            { name: 'relationship', label: 'Relationship to the person', placeholder: 'Daughter' },
            { name: 'forWhomFirstName', label: 'Looking for: first name' },
            { name: 'forWhomLastName', label: 'Looking for: last name' },
            { name: 'desiredSetting', label: 'Kind of care', type: 'select', options: settings },
            { name: 'referralSourceId', label: 'Referred by', type: 'select', options: sources },
            { name: 'consentToContact', label: 'They agreed to be contacted', type: 'checkbox', defaultValue: 'true' },
            { name: 'message', label: 'Notes', type: 'textarea' },
          ]}>Record an inquiry</CommandForm>
          <CommandForm op="recordReferral" wrap="input" input={{ communityId: community.id }} paths={paths} submitLabel="Save referral" fields={[
            { name: 'firstName', label: 'Patient first name', required: true },
            { name: 'lastName', label: 'Patient last name', required: true },
            { name: 'dateOfBirth', label: 'Date of birth', type: 'date' },
            { name: 'sourceId', label: 'Referred by', type: 'select', options: sources },
            { name: 'expectedPayer', label: 'Expected payer', type: 'select', required: true, options: [{ value: 'medicare_a', label: 'Medicare Part A' }, { value: 'medicare_advantage', label: 'Medicare Advantage' }, { value: 'medicaid', label: 'Medicaid' }, { value: 'medicaid_pending', label: 'Medicaid pending' }, { value: 'private_pay', label: 'Private pay' }, { value: 'commercial', label: 'Commercial insurance' }, { value: 'hospice', label: 'Hospice' }, { value: 'other', label: 'Other' }] },
            { name: 'desiredSetting', label: 'Kind of care', type: 'select', options: settings, defaultValue: 'nursing_facility' },
            { name: 'clinicalSummary', label: 'Clinical summary', type: 'textarea' },
            { name: 'pasrrLevel1.completedAt', label: 'PASRR Level I completed on', type: 'date', hint: 'Needed before a Medicaid referral can be accepted.' },
            { name: 'pasrrLevel1.result', label: 'PASRR Level I result', type: 'select', options: [{ value: 'negative', label: 'Negative (no Level II needed)' }, { value: 'positive', label: 'Positive (Level II needed)' }], defaultValue: 'negative' },
          ]}>Record a referral</CommandForm>
        </div>
      ) : null}
      <Section title={`Hospital and agency referrals · ${data.referrals.length}`}>
        {data.referrals.length ? data.referrals.map(r => {
          const overdue = r.status !== 'accepted' && r.responseDueAt && r.responseDueAt < now;
          const next = r.status === 'received' ? 'clinical_review' : r.status === 'clinical_review' ? 'payer_check' : null;
          return (
            <Row key={r.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={overdue ? 'overdue' : r.status} statusText={overdue ? 'Response overdue' : undefined}>{r.prospect ? `${r.prospect.firstName} ${r.prospect.lastName}` : r.reference}</Title>
                <Meta>{r.source?.name ?? 'Direct'} · received {when(r.receivedAt, tz)}{r.expectedPayer ? ` · ${label(r.expectedPayer)}` : ''}{r.responseDueAt && r.status !== 'accepted' ? ` · answer by ${when(r.responseDueAt, tz)}` : ''}</Meta>
              </div>
              <div className="flex flex-wrap gap-2">
                {next ? <ActionButton op="moveReferral" vars={{ referralId: r.id, to: next, expectedVersion: r.version }} paths={paths}>{next === 'clinical_review' ? 'Start review' : 'Check payer'}</ActionButton> : null}
                {r.status === 'payer_check' && can?.canAdmitDischarge ? (
                  <CommandForm op="moveReferral" vars={{ referralId: r.id, to: 'accepted', expectedVersion: r.version }} paths={paths} submitLabel="Accept and hold the bed" fields={[
                    { name: 'bed', label: 'Bed to hold', type: 'select', spread: true, required: true, options: beds },
                    { name: 'reservationHours', label: 'Hold for (hours)', type: 'number', defaultValue: '48' },
                  ]}>Accept</CommandForm>
                ) : null}
                {r.status === 'accepted' && r.prospect && can?.canAdmitDischarge ? <Link className="text-sm underline underline-offset-4" href={`/dashboard/platform/census/admit?community=${community.slug}&prospect=${r.prospect.id}${held.get(r.id) ? `&reservation=${held.get(r.id)}` : ''}`}>Admit</Link> : null}
                {r.status !== 'accepted' ? (
                  <CommandForm op="moveReferral" vars={{ referralId: r.id, to: 'declined', expectedVersion: r.version }} paths={paths} submitLabel="Decline" confirm="Decline this referral? Record that the community can't take the patient." fields={[
                    { name: 'declineReason', label: 'Why', type: 'select', required: true, options: [{ value: 'no_bed', label: 'No bed' }, { value: 'clinical_needs', label: 'Clinical needs we cannot meet' }, { value: 'payer', label: 'Payer' }, { value: 'pasrr', label: 'PASRR' }, { value: 'family_choice', label: 'Family chose elsewhere' }, { value: 'other', label: 'Other' }] },
                  ]}>Decline</CommandForm>
                ) : null}
              </div>
            </Row>
          );
        }) : <Empty>No open referrals.</Empty>}
      </Section>
      <Section title={`Upcoming tours · ${tours.length}`}>
        {tours.length ? tours.map(t => (
          <Row key={t.id}>
            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
              <Title status={t.status}>{t.lead?.primaryContact ? `${t.lead.primaryContact.firstName} ${t.lead.primaryContact.lastName}` : t.lead?.reference ?? 'Guest'}</Title>
              <Meta>{when(t.slot?.startsAt, tz)} · {label(t.kind).toLowerCase()} tour</Meta>
            </div>
            <div className="flex flex-wrap gap-2">
              {t.status === 'requested' ? <ActionButton op="moveTour" vars={{ tourId: t.id, to: 'confirmed', expectedVersion: t.version }} paths={paths}>Confirm</ActionButton> : null}
              <ActionButton op="moveTour" vars={{ tourId: t.id, to: 'cancelled', expectedVersion: t.version }} ask="Why is this tour cancelled?" paths={paths}>Cancel</ActionButton>
            </div>
          </Row>
        )) : <Empty>No tours booked ahead.</Empty>}
      </Section>
      <Tabs active={stage.key} items={STAGES.map(s => ({ key: s.key, label: s.label, href: `${base}&stage=${s.key}`, count: s.statuses.reduce((n, st) => n + (byStatus.get(st) ?? 0), 0) }))} />
      <Section title={`${stage.label} leads`}>
        {data.leads.length ? data.leads.map(l => {
          const contact = l.primaryContact ? `${l.primaryContact.firstName} ${l.primaryContact.lastName}` : l.reference;
          const prospect = l.prospects[0];
          const tour = l.tours[0];
          return (
            <Row key={l.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={l.status}>{contact}</Title>
                <Meta>
                  {prospect && `${prospect.firstName} ${prospect.lastName}` !== contact ? `For ${prospect.firstName} ${prospect.lastName} · ` : ''}
                  {prospect?.desiredSetting ? `${label(prospect.desiredSetting)} · ` : ''}
                  {l.referralSource ? `${l.referralSource.name} · ` : ''}
                  {l.status === 'lost' && l.lostReason ? `${label(l.lostReason)} · ` : ''}
                  {tour?.slot ? `tour ${when(tour.slot.startsAt, tz, 'day')} (${label(tour.status).toLowerCase()}) · ` : ''}
                  updated {when(l.updatedAt, tz, 'day')} · <span className="font-mono">{l.reference}</span>
                </Meta>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tour?.status === 'confirmed' && tour.slot && tour.slot.startsAt < now ? <ActionButton op="moveTour" vars={{ tourId: tour.id, to: 'completed', expectedVersion: tour.version }} paths={paths}>Toured</ActionButton> : null}
                {can?.canManageSales && l.status !== 'moved_in' && l.status !== 'lost' ? (
                  <>
                    <CommandForm op="scheduleTour" vars={{ leadId: l.id }} paths={paths} submitLabel="Book tour" fields={[
                      { name: 'slotId', label: 'Tour time', type: 'select', required: true, options: slots, hint: slots.length ? undefined : 'No tour time is open. Open tour times on the Storefront screen first.' },
                      { name: 'kind', label: 'Kind', type: 'select', required: true, defaultValue: 'in_person', options: [{ value: 'in_person', label: 'In person' }, { value: 'virtual', label: 'Virtual' }] },
                      { name: 'notes', label: 'Notes' },
                    ]}>Book a tour</CommandForm>
                    <CommandForm op="logSalesActivity" vars={{ leadId: l.id }} paths={paths} submitLabel="Log" fields={[
                      { name: 'kind', label: 'Contact', type: 'select', required: true, defaultValue: 'call', options: options(['call', 'email', 'text', 'tour', 'assessment', 'note']) },
                      { name: 'summary', label: 'What happened', type: 'textarea', required: true },
                    ]}>Log contact</CommandForm>
                    <CommandForm op="addToWaitlist" vars={{ communityId: community.id, leadId: l.id, prospectId: prospect?.id }} paths={[...paths, '/dashboard/platform/sales/waitlist']} submitLabel="Add to waitlist" fields={[
                      { name: 'setting', label: 'Kind of care', type: 'select', required: true, options: settings, defaultValue: prospect?.desiredSetting ?? 'assisted_living' },
                      { name: 'apartmentTypeId', label: 'Apartment type', type: 'select', options: (extra?.apartmentTypes ?? []).map(t => ({ value: t.id, label: t.name })) },
                      { name: 'priorityReason', label: 'Priority', type: 'select', defaultValue: 'date_order', options: [{ value: 'date_order', label: 'In date order' }, { value: 'internal_transfer', label: 'Moving from another unit here' }, { value: 'continuing_care', label: 'Continuing-care contract' }] },
                    ]}>Waitlist</CommandForm>
                    {prospect && !prospect.convertedResident && can?.canAdmitDischarge ? <Link className="text-sm underline underline-offset-4" href={`/dashboard/platform/census/admit?community=${community.slug}&prospect=${prospect.id}`}>Admit</Link> : null}
                  </>
                ) : null}
                {l.status !== 'moved_in' && l.status !== 'lost' ? <ActionButton op="moveLead" vars={{ leadId: l.id, to: 'lost', lostReason: 'no_response', expectedVersion: l.version }} confirm="Mark this lead lost (no response)?" paths={paths}>Lost</ActionButton> : null}
              </div>
            </Row>
          );
        }) : <Empty>No leads at this stage.</Empty>}
      </Section>
    </Page>
  );
}
