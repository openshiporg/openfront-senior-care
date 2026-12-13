import Link from 'next/link';
import { notFound } from 'next/navigation';
import { q, currentCommunity } from '../../lib/server';
import { label, when, personName } from '../../lib/format';
import { Page, Section, Row, Empty, Meta, Title, Stat } from '../../components/ui';
import { BillingAction } from '../../components/BillingAction';
import { money } from '../../lib/format';
import { ActionButton } from '../../components/ActionButton';
import { CommandForm, LinkCommand } from '../../components/CommandForm';
import { DISPOSITIONS, NOTICE_EXCEPTIONS, NOTICE_KINDS, NOTICE_METHODS, REP_ROLES, openPlaces, options, type BoardUnit } from '../lib/places';

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

type Rep = { id: string; reference: string; self: boolean; roles: string[]; contactPriority: number; status: string; contact: { firstName: string; lastName: string; email: string; phone: string } | null; portalAccount: { id: string; reference: string; status: string } | null };
type Grant = { id: string; scope: string; status: string; version: number; representative: { id: string } | null; proposedBy: { id: string } | null };
type Me = { id: string; role: { canAdmitDischarge: boolean; canRecordCensus: boolean; canManageRepresentatives: boolean; canApprovePortalScopes: boolean; canChartNursing: boolean; canReadClinical: boolean } | null } | null;
const PORTAL_SCOPES = ['updates', 'photos', 'calendar', 'menus', 'visit_booking', 'care_summary', 'messages', 'documents', 'statements', 'payments', 'trust_balance'];
const SCOPE_TEXT: Record<string, string> = { updates: 'Updates', photos: 'Photos', calendar: 'Activity calendar', menus: 'Menus', visit_booking: 'Booking visits', care_summary: 'Care summary', messages: 'Messages', documents: 'Documents', statements: 'Statements', payments: 'Paying statements', trust_balance: 'Resident funds balance' };
type Event = { id: string; seq: number; kind: string; effectiveAt: string; leaveKind: string | null; holdElected: boolean; holdPaidBy: string | null; dischargeDisposition: string | null; initiatedBy: string | null; correctionReason: string; fromBed: { label: string } | null; toBed: { label: string } | null; fromApartment: { number: string } | null; toApartment: { number: string } | null; actor: { name: string } | null };
type Stay = {
  id: string; reference: string; setting: string; status: string; presence: string; admittedAt: string | null; dischargedAt: string | null; admissionSource: string | null; dischargeDisposition: string | null; leaveDaysUsedThisYear: number; version: number;
  currentBed: { label: string } | null; heldBed: { label: string } | null; currentApartment: { number: string } | null; agreement: { id: string } | null;
  coverage: { id: string; rank: string; startDate: string; endDate: string | null; status: string; payer: { name: string; kind: string } | null }[];
  events: Event[];
};
type Resident = {
  id: string; reference: string; firstName: string; lastName: string; preferredName: string; dateOfBirth: string | null; sex: string | null; primaryLanguage: string; interpreterNeeded: boolean; veteran: boolean; status: string;
  representatives: Rep[]; stays: Stay[];
};
type Notice = { id: string; kind: string; method: string; deliveredAt: string | null; acknowledgement: string; copyToOmbudsmanAt: string | null; recipientRepresentative: { contact: { firstName: string; lastName: string } | null } | null };
type Clock = { id: string; obligationCode: string; status: string; dueAt: string; satisfiedAt: string | null; ruleRef: string; verifyNote: string };

const age = (dob: string | null) => {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const now = new Date();
  return now.getUTCFullYear() - y - (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d) ? 1 : 0);
};

function eventText(e: Event) {
  const bed = (b: { label: string } | null, a: { number: string } | null) => b?.label ?? (a ? `Apt ${a.number}` : '');
  switch (e.kind) {
    case 'admission': case 'readmission': return `${label(e.kind)} to ${bed(e.toBed, e.toApartment)}`;
    case 'room_change': return `Moved ${bed(e.fromBed, e.fromApartment)} → ${bed(e.toBed, e.toApartment)}`;
    case 'leave_start': return `${label(e.leaveKind ?? 'other')} leave · ${e.holdElected ? `bed held${e.holdPaidBy ? `, paid by ${label(e.holdPaidBy).toLowerCase()}` : ''}` : 'no bed hold'}`;
    case 'leave_end': return `Returned${e.toBed || e.toApartment ? ` to ${bed(e.toBed, e.toApartment)}` : ''}`;
    case 'discharge': return `Discharged · ${label(e.dischargeDisposition ?? 'other')}${e.initiatedBy === 'facility' ? ' · facility-initiated' : ''}`;
    case 'correction': return `Correction · ${e.correctionReason}`;
    default: return label(e.kind);
  }
}

/** Resident face sheet: who they are, where they are, who speaks for them, the census trail and open clocks. */
export default async function ResidentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ community?: string }> }) {
  const { id } = await params;
  const { community } = await currentCommunity((await searchParams)?.community);
  const tz = community?.timeZone ?? 'America/New_York';
  const data = await q<{ resident: Resident | null; noticeDeliveries: Notice[]; complianceClocks: Clock[]; authenticatedItem: Me }>(`query Face($id: ID!) {
    authenticatedItem { ... on User { id role { canAdmitDischarge canRecordCensus canManageRepresentatives canApprovePortalScopes canChartNursing canReadClinical } } }
    resident(where: { id: $id }) {
      id reference firstName lastName preferredName dateOfBirth sex primaryLanguage interpreterNeeded veteran status
      representatives(orderBy: { contactPriority: asc }) { id reference self roles contactPriority status contact { firstName lastName email phone } portalAccount { id reference status } }
      stays(orderBy: { createdAt: desc }) {
        id reference setting status presence admittedAt dischargedAt admissionSource dischargeDisposition leaveDaysUsedThisYear version
        currentBed { label } heldBed { label } currentApartment { number } agreement { id }
        coverage(orderBy: { startDate: desc }) { id rank startDate endDate status payer { name kind } }
        events(orderBy: { seq: desc }) { id seq kind effectiveAt leaveKind holdElected holdPaidBy dischargeDisposition initiatedBy correctionReason fromBed { label } toBed { label } fromApartment { number } toApartment { number } actor { name } }
      }
    }
    noticeDeliveries(where: { resident: { id: { equals: $id } } }, orderBy: { deliveredAt: desc }, take: 30) { id kind method deliveredAt acknowledgement copyToOmbudsmanAt recipientRepresentative { contact { firstName lastName } } }
    complianceClocks(where: { resident: { id: { equals: $id } }, current: { equals: true } }, orderBy: { dueAt: desc }, take: 40) { id obligationCode status dueAt satisfiedAt ruleRef verifyNote }
  }`, { id });
  const r = data.resident;
  if (!r) notFound();
  const name = personName(r, r.reference ?? 'Resident');
  const stay = r.stays[0];
  const place = stay?.currentBed?.label ?? (stay?.currentApartment ? `Apt ${stay.currentApartment.number}` : stay?.heldBed ? `${stay.heldBed.label} (held)` : '—');
  const primary = stay?.coverage.find(c => c.rank === 'primary' && !c.endDate);
  const openClocks = data.complianceClocks.filter(c => c.status === 'open' || c.status === 'overdue');
  const slug = community?.slug ?? '';
  const me = data.authenticatedItem;
  const can = me?.role ?? null;
  const admitted = stay?.status === 'admitted';
  const canMove = Boolean(can?.canAdmitDischarge || can?.canRecordCensus);
  const reps = r.representatives.filter(rep => !rep.self && rep.status === 'active');
  const repOptions = reps.map(rep => ({ value: rep.id, label: rep.contact ? `${rep.contact.firstName} ${rep.contact.lastName}` : rep.reference }));
  const board = admitted && canMove && community ? (await q<{ bedBoard: BoardUnit[] }>(`query B($id: ID!) { bedBoard(communityId: $id) }`, { id: community.id }).catch(() => null))?.bedBoard ?? [] : [];
  const places = openPlaces(board, { bed: 'toBedId', apartment: 'toApartmentId' });
  const grants = can?.canManageRepresentatives || can?.canApprovePortalScopes ? (await q<{ portalScopeGrants: Grant[] }>(`query G($id: ID!) { portalScopeGrants(where: { resident: { id: { equals: $id } }, status: { in: ["proposed", "granted"] } }, orderBy: { scope: asc }, take: 100) { id scope status version representative { id } proposedBy { id } } }`, { id }).catch(() => null))?.portalScopeGrants ?? [] : [];
  const here = [`/dashboard/platform/census/residents/${r.id}`, '/dashboard/platform/census'];
  const at = { name: 'effectiveAt', label: 'When', type: 'datetime' as const, now: true, required: true };
  // Billing set-up for this resident: each read needs its own permission; without it that part is not shown.
  const residentCommunity = community?.id ?? null;
  const deposits = (await q<{ deposits: { id: string; kind: string; amountMinor: string; status: string; receivedOn: string | null }[] }>(`query D($id: ID!) { deposits(where: { resident: { id: { equals: $id } } }, orderBy: { createdAt: desc }, take: 20) { id kind amountMinor status receivedOn } }`, { id }).catch(() => null))?.deposits ?? null;
  const openStatements = deposits ? (await q<{ statements: { id: string; number: string }[] }>(`query S($id: ID!) { statements(where: { resident: { id: { equals: $id } }, status: { equals: "issued" } }, orderBy: { issuedAt: desc }, take: 12) { id number } }`, { id }).catch(() => ({ statements: [] }))).statements : [];
  const careLevels = stay && (stay.setting === 'assisted_living' || stay.setting === 'memory_care') ? (await q<{ careLevels: { id: string; name: string }[] }>(`query L($s: String!) { careLevels(where: { setting: { equals: $s }, status: { equals: "active" } }, orderBy: { minPoints: asc }) { id name } }`, { s: stay.setting }).catch(() => null))?.careLevels ?? null : null;
  const funds = (await q<{ trustAccounts: { id: string; name: string; status: string }[]; residentTrustLedgers: { id: string; reference: string; status: string }[] }>(`query F($id: ID!) { trustAccounts(where: { status: { equals: "active" } }, take: 5) { id name status } residentTrustLedgers(where: { resident: { id: { equals: $id } } }, take: 5) { id reference status } }`, { id }).catch(() => null));
  return (
    <Page title={name} crumbs={[{ label: 'Census', href: `/dashboard/platform/census?community=${slug}` }, { label: 'Residents', href: `/dashboard/platform/census/residents?community=${slug}` }]}>
      <div className="space-y-1">
        <Title status={stay ? (stay.status === 'admitted' ? stay.presence : stay.status) : r.status}>{r.firstName ? <>{r.firstName}{r.preferredName && r.preferredName !== r.firstName ? ` “${r.preferredName}”` : ''} {r.lastName}</> : name}</Title>
        <Meta>{r.reference}{r.dateOfBirth ? ` · born ${when(r.dateOfBirth, tz, 'date')} (${age(r.dateOfBirth)})` : ''}{r.sex ? ` · ${label(r.sex)}` : ''}{r.primaryLanguage ? ` · ${r.primaryLanguage}${r.interpreterNeeded ? ', interpreter needed' : ''}` : ''}{r.veteran ? ' · veteran' : ''}</Meta>
      </div>
      {stay ? (
        <section className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-4">
          <Stat name="Place" value={place} />
          <Stat name="Setting" value={label(stay.setting)} />
          <Stat name="Primary payer" value={primary?.payer?.name ?? '—'} />
          <Stat name={stay.status === 'admitted' ? 'Admitted' : 'Left'} value={when(stay.status === 'admitted' ? stay.admittedAt : stay.dischargedAt, tz, 'day') || '—'} />
        </section>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {can?.canReadClinical ? <Link className="underline underline-offset-4" href={`/dashboard/platform/clinical/${r.id}?community=${slug}`}>Clinical chart</Link> : null}
        {!admitted && r.status !== 'deceased' && can?.canAdmitDischarge ? <Link className="underline underline-offset-4" href={`/dashboard/platform/census/admit?community=${slug}&resident=${r.id}`}>Readmit</Link> : null}
      </div>
      {stay && admitted && (canMove || can?.canChartNursing || can?.canManageRepresentatives) ? (
        <Section title="Census actions">
          <div className="flex flex-wrap items-start gap-2 p-1">
            {canMove && stay.presence === 'in_house' ? (
              <CommandForm op="changeRoom" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Move" fields={[
                { name: 'place', label: 'Move to', type: 'select', spread: true, required: true, options: places },
                at,
                { name: 'reason', label: 'Reason', hint: 'Needed for a move into a secured unit.' },
                { name: 'companionRelationship', label: 'Relationship to the person already there', hint: 'Only for a shared apartment.' },
              ]}>Move room</CommandForm>
            ) : null}
            {canMove && stay.presence === 'in_house' ? (
              <CommandForm op="startLeave" shape="leave" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Start leave" fields={[
                { name: 'leaveKind', label: 'Kind of leave', type: 'select', required: true, options: [{ value: 'hospital', label: 'Hospital' }, { value: 'therapeutic', label: 'Therapeutic (home visit)' }, { value: 'other', label: 'Other' }] },
                at,
                { name: 'destination', label: 'Going to', placeholder: 'Riverside Methodist Hospital' },
                { name: 'holdElected', label: 'Hold the bed while they are away', type: 'checkbox', defaultValue: 'true' },
                { name: 'holdPaidBy', label: 'Who pays for the hold', type: 'select', options: [{ value: 'private', label: 'Resident or family' }, { value: 'medicaid', label: 'Medicaid' }], defaultValue: 'private', showWhen: { field: 'holdElected', in: ['true'] } },
                { name: 'facilityInitiated', label: 'The facility started this transfer', type: 'checkbox', hint: 'Starts the notice deadlines for a facility-initiated transfer.' },
                ...(stay.setting === 'nursing_facility' ? [{ name: 'noticeGiven', label: 'The bed-hold notice was given at transfer', type: 'checkbox' as const }] : []),
              ]}>Start leave</CommandForm>
            ) : null}
            {canMove && stay.presence === 'on_leave_hold' ? (
              <CommandForm op="endLeave" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Record return" fields={[at]}>Returned from leave</CommandForm>
            ) : null}
            {canMove && stay.presence === 'on_leave_hold' && stay.heldBed ? (
              <CommandForm op="releaseBedHold" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Release the bed" fields={[at, { name: 'reason', label: 'Why the hold ends', required: true, placeholder: 'Will not return; paid days ran out' }]}>Release bed hold</CommandForm>
            ) : null}
            {canMove && stay.presence === 'on_leave_no_hold' ? (
              <CommandForm op="endLeave" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Record return" fields={[{ name: 'place', label: 'Returning to', type: 'select', spread: true, required: true, options: places }, at]}>Returned from leave</CommandForm>
            ) : null}
            {can?.canAdmitDischarge || can?.canRecordCensus || can?.canManageRepresentatives ? (
              <CommandForm op="recordNotice" wrap="input" input={{ stayId: stay.id }} paths={here} submitLabel="Record notice" fields={[
                { name: 'kind', label: 'Notice', type: 'select', required: true, options: options(NOTICE_KINDS) },
                { name: 'method', label: 'How it was given', type: 'select', required: true, options: options(NOTICE_METHODS), defaultValue: 'in_person' },
                { name: 'deliveredAt', label: 'Given at', type: 'datetime', now: true, required: true },
                { name: 'recipientRepresentativeId', label: 'Given to (leave empty for the resident)', type: 'select', options: repOptions },
                { name: 'acknowledgement', label: 'Acknowledgement', type: 'select', options: options(['signed', 'refused_witnessed', 'not_required']), defaultValue: 'not_required' },
                { name: 'copyToOmbudsmanAt', label: 'Copy sent to the Ombudsman at', type: 'datetime', hint: 'Needed for a facility-initiated transfer or discharge.' },
                { name: 'note', label: 'Note' },
              ]}>Record a notice</CommandForm>
            ) : null}
            {!stay.agreement && (can?.canAdmitDischarge || can?.canManageRepresentatives) ? (
              <CommandForm op="recordAdmissionAgreement" vars={{ stayId: stay.id }} paths={here} submitLabel="File agreement" fields={[
                { name: 'signedAt', label: 'Signed at', type: 'datetime', now: true, required: true },
                { name: 'signedByRepresentativeId', label: 'Signed by (leave empty for the resident)', type: 'select', options: repOptions },
                { name: 'note', label: 'Note', placeholder: 'Paper copy in the business office' },
              ]}>{stay.setting === 'nursing_facility' ? 'File the admission agreement' : 'File the residency agreement'}</CommandForm>
            ) : null}
            {can?.canAdmitDischarge ? (
              <CommandForm op="dischargeResident" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Discharge" confirm={`Discharge ${name}? This ends the stay and frees the ${stay.currentApartment ? 'apartment' : 'bed'}.`} fields={[
                { name: 'disposition', label: 'Going to', type: 'select', required: true, options: options(DISPOSITIONS) },
                at,
                { name: 'initiatedBy', label: 'Who decided', type: 'select', required: true, defaultValue: 'resident', options: [{ value: 'resident', label: 'The resident or family' }, { value: 'facility', label: 'The facility' }] },
                { name: 'noticeException', label: 'Why less than 30 days of notice', type: 'select', options: NOTICE_EXCEPTIONS, showWhen: { field: 'initiatedBy', in: ['facility'] }, hint: 'A facility-initiated discharge from the nursing facility needs the written notice and the Ombudsman copy on file first.' },
              ]}>Discharge</CommandForm>
            ) : null}
            {can?.canAdmitDischarge || can?.canChartNursing ? (
              <CommandForm op="recordDeath" vars={{ stayId: stay.id, expectedVersion: stay.version }} paths={here} submitLabel="Record death" confirm={`Record that ${name} has died? This ends the stay and cannot be undone here.`} fields={[
                { name: 'effectiveAt', label: 'Time of death', type: 'datetime', now: true, required: true },
                { name: 'pronouncedBy', label: 'Pronounced by', required: true, placeholder: 'Dr. Patel' },
              ]}>Record a death</CommandForm>
            ) : null}
            {canMove ? (
              <CommandForm op="correctCensus" wrap="input" shape="correction" input={{ stayId: stay.id, expectedStayVersion: stay.version }} paths={here} submitLabel="Correct"
                says={{ applied: 'Corrected.', approval_requested: 'That day is signed off, so the correction is waiting on Approvals for a second person.' }}
                fields={[
                  { name: 'what', label: 'What went wrong', type: 'select', required: true, defaultValue: 'void', options: [{ value: 'void', label: 'Something was recorded that did not happen' }, { value: 'late', label: 'Something happened and was not recorded' }] },
                  { name: 'voidsEventId', label: 'Take back', type: 'select', required: true, showWhen: { field: 'what', in: ['void'] }, options: stay.events.filter(e => ['room_change', 'leave_start', 'hold_release', 'leave_end'].includes(e.kind)).map(e => ({ value: e.id, label: `#${e.seq} ${eventText(e)} · ${when(e.effectiveAt, tz)}` })) },
                  { name: 'kind', label: 'What happened', type: 'select', required: true, showWhen: { field: 'what', in: ['late'] }, options: [{ value: 'room_change', label: 'Moved room' }, { value: 'leave_start', label: 'Went on leave' }, { value: 'leave_end', label: 'Came back from leave' }, { value: 'hold_release', label: 'Bed hold released' }] },
                  { name: 'effectiveAt', label: 'When it happened', type: 'datetime', required: true, showWhen: { field: 'what', in: ['late'] } },
                  { name: 'place', label: 'Moved to', type: 'select', spread: true, showWhen: { field: 'kind', in: ['room_change'] }, options: places },
                  { name: 'leaveKind', label: 'Kind of leave', type: 'select', showWhen: { field: 'kind', in: ['leave_start'] }, defaultValue: 'hospital', options: [{ value: 'hospital', label: 'Hospital' }, { value: 'therapeutic', label: 'Therapeutic (home visit)' }, { value: 'other', label: 'Other' }] },
                  { name: 'holdElected', label: 'The bed was held', type: 'checkbox', defaultValue: 'true', showWhen: { field: 'kind', in: ['leave_start'] } },
                  { name: 'reason', label: 'Why this is being corrected', required: true, hint: 'At least 10 characters. A signed-off day needs a second person to approve.' },
                ]}>Correct the census</CommandForm>
            ) : null}
          </div>
        </Section>
      ) : null}
      {openClocks.length ? (
        <Section title={`Open deadlines · ${openClocks.length}`}>
          {openClocks.map(c => (
            <Row key={c.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={c.status}>{label(c.obligationCode.toLowerCase())}</Title>
                <Meta>Due {when(c.dueAt, tz)} · {c.ruleRef}</Meta>
              </div>
            </Row>
          ))}
        </Section>
      ) : null}
      <Section title="Representatives" aside={can?.canManageRepresentatives && r.status !== 'deceased' ? (
        <CommandForm op="addRepresentative" vars={{ residentId: r.id }} wrap="input" paths={here} submitLabel="Add" fields={[
          { name: 'firstName', label: 'First name', required: true },
          { name: 'lastName', label: 'Last name' },
          { name: 'role', label: 'Their authority', type: 'select', required: true, options: options(REP_ROLES), defaultValue: 'family', hint: 'Statements and payments in the family portal need the financial responsible party, or a court guardian.' },
          { name: 'phone', label: 'Phone' },
          { name: 'email', label: 'Email', hint: 'Needed to invite them to the family portal.' },
        ]}>Add a representative</CommandForm>
      ) : null}>
        {r.representatives.filter(rep => !rep.self).length ? r.representatives.filter(rep => !rep.self).map(rep => (
          <Row key={rep.id}>
            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
              <Title status={rep.status === 'active' ? null : rep.status}>{rep.contact ? `${rep.contact.firstName} ${rep.contact.lastName}` : rep.reference}</Title>
              <Meta>{rep.roles.map(label).join(', ')}{rep.contactPriority === 1 ? ' · first to call' : rep.contactPriority > 1 ? ` · call ${ordinal(rep.contactPriority)}` : ''}{rep.contact?.phone ? ` · ${rep.contact.phone}` : ''}{rep.contact?.email ? ` · ${rep.contact.email}` : ''}</Meta>
            </div>
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              {rep.portalAccount ? <span className="text-xs text-muted-foreground">Family portal: {label(rep.portalAccount.status).toLowerCase()}</span> : null}
              {can?.canManageRepresentatives && rep.status === 'active' && rep.contact?.email && (!rep.portalAccount || rep.portalAccount.status === 'invited') ? (
                <LinkCommand op="invitePortalRepresentative" vars={{ representativeId: rep.id }} label="Give this link to the family member. It works once, for 7 days, and is not shown again.">{rep.portalAccount ? 'New invite link' : 'Invite to the family portal'}</LinkCommand>
              ) : null}
              {can?.canManageRepresentatives && rep.status === 'active' && rep.portalAccount && rep.portalAccount.status !== 'revoked' ? (
                <CommandForm op="proposePortalScope" vars={{ representativeId: rep.id }} paths={here} submitLabel="Give access" fields={[
                  { name: 'scope', label: 'What they can see or do', type: 'select', required: true, options: PORTAL_SCOPES.filter(sc => !grants.some(g => g.representative?.id === rep.id && g.scope === sc)).map(sc => ({ value: sc, label: SCOPE_TEXT[sc] })), hint: 'Anything beyond updates waits for a second person to approve it.' },
                ]}>Portal access</CommandForm>
              ) : null}
            </div>
            {grants.some(g => g.representative?.id === rep.id) ? (
              <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                {grants.filter(g => g.representative?.id === rep.id).map(g => (
                  <span key={g.id} className="inline-flex flex-wrap items-center gap-2">
                    <span>{SCOPE_TEXT[g.scope] ?? label(g.scope)}{g.status === 'proposed' ? ' · waiting for approval' : ''}</span>
                    {g.status === 'proposed' && can?.canApprovePortalScopes && g.proposedBy?.id !== me?.id ? <ActionButton op="grantPortalScope" vars={{ grantId: g.id, expectedVersion: g.version }} paths={here} className="h-7 px-2 text-xs">Approve</ActionButton> : null}
                    <ActionButton op="revokePortalScope" vars={{ grantId: g.id, expectedVersion: g.version }} ask="Why is this access removed?" paths={here} className="h-7 px-2 text-xs">Remove</ActionButton>
                  </span>
                ))}
              </div>
            ) : null}
          </Row>
        )) : <Empty>{r.representatives.some(rep => rep.self) ? 'Represents themself; no one else is on file.' : 'No representative on file.'}</Empty>}
      </Section>
      {stay ? (
        <Section title="Coverage">
          {stay.coverage.map(c => (
            <Row key={c.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={c.endDate ? 'ended' : null}>{c.payer?.name ?? 'Payer'}</Title>
                <Meta>{label(c.rank)} · from {when(c.startDate, tz, 'date')}{c.endDate ? ` to ${when(c.endDate, tz, 'date')}` : ''}</Meta>
              </div>
            </Row>
          ))}
          {stay.setting === 'nursing_facility' ? <Meta>Bed-hold days used this year: {stay.leaveDaysUsedThisYear}</Meta> : null}
        </Section>
      ) : null}
      {r.stays.map(s => (
        <Section key={s.id} title={`Census · stay ${s.reference}`} aside={<Link className="text-xs underline underline-offset-4" href={`/dashboard/platform/census/events?community=${slug}&stay=${s.id}`}>All events</Link>}>
          {s.events.map(e => (
            <Row key={e.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <span className="break-words font-medium">{eventText(e)}</span>
                <Meta>{when(e.effectiveAt, tz)}{e.actor ? ` · ${e.actor.name}` : ''}</Meta>
              </div>
              <span className="font-mono text-xs text-muted-foreground">#{e.seq}</span>
            </Row>
          ))}
        </Section>
      ))}
      {deposits ? (
        <Section title="Deposits" aside={residentCommunity ? <BillingAction op="deposit.receive" input={{ communityId: residentCommunity, residentId: r.id }} fields={[
          { name: 'kind', label: 'Kind', type: 'select', required: true, options: [['security', 'Security'], ['pet', 'Pet'], ['reservation', 'Reservation'], ['community_fee', 'Community fee'], ['other', 'Other']].map(([value, text]) => ({ value, label: text })) },
          { name: 'amountMinor', label: 'Amount', type: 'money', required: true },
          { name: 'method', label: 'How it was paid', type: 'select', required: true, options: [['check', 'Check'], ['cash', 'Cash'], ['card', 'Card'], ['ach', 'Bank transfer'], ['other', 'Other']].map(([value, text]) => ({ value, label: text })) },
          { name: 'receivedOn', label: 'Received on', type: 'date', required: true },
          { name: 'note', label: 'Note' },
        ]}>Record a deposit</BillingAction> : null}>
          {deposits.length ? deposits.map(d => (
            <Row key={d.id}>
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <Title status={d.status}>{label(d.kind)} deposit · {label(d.status)}</Title>
                <Meta>{d.receivedOn ? `Received ${when(d.receivedOn, tz, 'date')}` : ''}</Meta>
              </div>
              <span className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
                {money(d.amountMinor)}
                {d.status === 'held' && openStatements.length ? <BillingAction op="deposit.apply" input={{ depositId: d.id }} fields={[{ name: 'statementId', label: 'Statement', type: 'select', required: true, options: openStatements.map(st => ({ value: st.id, label: st.number })) }]}>Apply to a statement</BillingAction> : null}
                {d.status === 'held' ? <BillingAction op="refund.request" input={{ depositId: d.id, amountMinor: d.amountMinor }} fields={[{ name: 'reason', label: 'Why', required: true }]}>Refund</BillingAction> : null}
                {d.status === 'held' ? <BillingAction op="deposit.forfeit" input={{ depositId: d.id }} fields={[{ name: 'reason', label: 'Why the deposit is kept', required: true }]}>Keep deposit</BillingAction> : null}
              </span>
            </Row>
          )) : <Empty>No deposit on file.</Empty>}
        </Section>
      ) : null}
      {stay && careLevels ? (
        <Section title="Care level">
          <div className="flex flex-wrap items-start gap-3">
            <BillingAction op="care_level.assign" input={{ stayId: stay.id }} fields={[
              { name: 'careLevelId', label: 'Care level', type: 'select', required: true, options: careLevels.map(l => ({ value: l.id, label: l.name })) },
              { name: 'effectiveFrom', label: 'Starts on', type: 'date', required: true },
              { name: 'noticeDeliveredOn', label: 'Notice given on', type: 'date' },
              { name: 'reason', label: 'Why' },
            ]}>Set the care level</BillingAction>
          </div>
        </Section>
      ) : null}
      {stay && deposits && stay.coverage.some(c => !c.endDate && ['medicaid_ffs', 'medicaid_mco'].includes(c.payer?.kind ?? '')) ? (
        <Section title="Medicaid patient liability">
          <div className="flex flex-wrap items-start gap-3">
            <BillingAction op="medicaid.record" input={{ stayId: stay.id }} fields={[
              { name: 'month', label: 'Month (first day)', type: 'date', required: true },
              { name: 'liabilityMinor', label: 'Liability for the month', type: 'money', required: true },
              { name: 'noticeReceivedOn', label: 'Notice received on', type: 'date' },
              { name: 'note', label: 'Note' },
            ]}>Record one month</BillingAction>
            <BillingAction op="liability_schedule.record" input={{ residentId: r.id, stayId: stay.id }} says="Schedule recorded from {effectiveFrom}. Each month's patient liability charge now uses it." fields={[
              { name: 'monthlyAmountMinor', label: 'Monthly patient liability', type: 'money', required: true },
              { name: 'personalNeedsAllowanceMinor', label: 'Personal needs allowance', type: 'money', required: true },
              { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true },
              { name: 'note', label: 'Notice reference' },
            ]}>Record the standing liability</BillingAction>
            <Meta>The standing liability is charged every month until a new determination replaces it. A single month recorded here overrides it for that month.</Meta>
          </div>
        </Section>
      ) : null}
      {funds && residentCommunity && funds.trustAccounts.length && !funds.residentTrustLedgers.some(l => l.status === 'open') ? (
        <Section title="Resident funds">
          <div className="flex flex-wrap items-start gap-3">
            <BillingAction op="trust.open_ledger" input={{ communityId: residentCommunity, residentId: r.id }} fields={[
              { name: 'accountId', label: 'Bank account', type: 'select', required: true, defaultValue: funds.trustAccounts[0].id, options: funds.trustAccounts.map(a => ({ value: a.id, label: a.name })) },
              { name: 'consentOnFile', label: 'Written consent is on file', type: 'checkbox', required: true },
            ]}>Open a funds ledger</BillingAction>
          </div>
        </Section>
      ) : null}
      <Section title="Notices">
        {data.noticeDeliveries.length ? data.noticeDeliveries.map(n => (
          <Row key={n.id}>
            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
              <Title status={n.acknowledgement === 'signed' ? 'signed' : null}>{label(n.kind)}</Title>
              <Meta>{label(n.method)} · {when(n.deliveredAt, tz)}{n.recipientRepresentative?.contact ? ` · to ${n.recipientRepresentative.contact.firstName} ${n.recipientRepresentative.contact.lastName}` : ''}{n.copyToOmbudsmanAt ? ` · ombudsman copy ${when(n.copyToOmbudsmanAt, tz, 'day')}` : ''}</Meta>
            </div>
          </Row>
        )) : <Empty>No notices recorded.</Empty>}
      </Section>
    </Page>
  );
}
