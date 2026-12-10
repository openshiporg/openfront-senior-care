import { q, currentCommunity } from '../../lib/server';
import { label } from '../../lib/format';
import { Page, Section, Empty, Meta, CommunityTabs } from '../../components/ui';
import { CommandForm, type FormField } from '../../components/CommandForm';
import { ADMISSION_SOURCES, REP_ROLES, openPlaces, options, type BoardUnit } from '../lib/places';

type Me = { role: { canAdmitDischarge: boolean } | null } | null;
type Person = { id: string; firstName: string; lastName: string } | null;
const ID = /^[a-z0-9_-]{6,64}$/i;

/**
 * Admit a resident: who they are, the bed or apartment, who pays, where they came from and who speaks for them.
 * `?resident=` readmits someone already on file; `?prospect=` (with `?reservation=` for a held place) admits from the pipeline.
 */
export default async function AdmitPage({ searchParams }: { searchParams?: Promise<{ community?: string; resident?: string; prospect?: string; reservation?: string }> }) {
  const params = (await searchParams) ?? {};
  const { community, communities } = await currentCommunity(params.community);
  if (!community) return <Page title="Admit a resident"><Empty>No community is assigned to you yet.</Empty></Page>;
  const crumbs = [{ label: 'Census', href: `/dashboard/platform/census?community=${community.slug}` }];
  const data = await q<{ bedBoard: BoardUnit[]; payers: { id: string; name: string; kind: string }[]; authenticatedItem: Me }>(`query A($id: ID!) {
    bedBoard(communityId: $id) payers(orderBy: { name: asc }, take: 100) { id name kind } authenticatedItem { ... on User { role { canAdmitDischarge } } }
  }`, { id: community.id }).catch(() => null);
  if (!data || !data.authenticatedItem?.role?.canAdmitDischarge) return <Page title="Admit a resident" crumbs={crumbs}><Empty>Your role doesn&apos;t include admitting residents. Ask Admissions, or use the menu for the screens you can open.</Empty></Page>;

  const residentId = ID.test(params.resident ?? '') ? params.resident! : null;
  const prospectId = ID.test(params.prospect ?? '') ? params.prospect! : null;
  const reservationId = ID.test(params.reservation ?? '') ? params.reservation! : null;
  const known = residentId ? (await q<{ resident: Person }>(`query R($id: ID!) { resident(where: { id: $id }) { id firstName lastName } }`, { id: residentId }).catch(() => null))?.resident ?? null : null;
  const prospect = prospectId ? (await q<{ prospect: (NonNullable<Person> & { dateOfBirth: string | null }) | null }>(`query P($id: ID!) { prospect(where: { id: $id }) { id firstName lastName dateOfBirth } }`, { id: prospectId }).catch(() => null))?.prospect ?? null : null;
  const held = reservationId ? (await q<{ placeReservation: { id: string; status: string; bed: { id: string; label: string } | null; apartment: { id: string; number: string } | null } | null }>(`query H($id: ID!) { placeReservation(where: { id: $id }) { id status bed { id label } apartment { id number } } }`, { id: reservationId }).catch(() => null))?.placeReservation ?? null : null;
  const heldPlace = held?.status === 'active' ? (held.bed ? { value: JSON.stringify({ bedId: held.bed.id }), label: `Bed ${held.bed.label} · held for this person` } : held.apartment ? { value: JSON.stringify({ apartmentId: held.apartment.id }), label: `Apt ${held.apartment.number} · held for this person` } : null) : null;
  const places = [...(heldPlace ? [heldPlace] : []), ...openPlaces(data.bedBoard, { bed: 'bedId', apartment: 'apartmentId' })];

  const fields: FormField[] = [
    ...(known ? [] : [
      { name: 'h1', label: 'Resident', type: 'heading' },
      { name: 'resident.firstName', label: 'First name', required: true, defaultValue: prospect?.firstName },
      { name: 'resident.lastName', label: 'Last name', required: true, defaultValue: prospect?.lastName },
      { name: 'resident.preferredName', label: 'Goes by' },
      { name: 'resident.dateOfBirth', label: 'Date of birth', type: 'date', defaultValue: prospect?.dateOfBirth ?? undefined },
      { name: 'resident.sex', label: 'Sex', type: 'select', options: [{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }], hint: 'Checked against rooms that are women-only or men-only.' },
      { name: 'resident.primaryLanguage', label: 'Language', placeholder: 'English' },
    ] satisfies FormField[]),
    { name: 'h2', label: 'Place and payer', type: 'heading' },
    { name: 'place', label: 'Bed or apartment', type: 'select', spread: true, required: true, options: places, defaultValue: heldPlace?.value },
    { name: 'effectiveAt', label: 'Admitted at', type: 'datetime', now: true, required: true },
    { name: 'payerId', label: 'Who pays', type: 'select', required: true, options: data.payers.map(p => ({ value: p.id, label: `${p.name} (${label(p.kind)})` })) },
    { name: 'memberReference', label: 'Member or policy number' },
    { name: 'admissionSource', label: 'Coming from', type: 'select', required: true, options: options(ADMISSION_SOURCES) },
    { name: 'placementReason', label: 'Reason for a secured-unit placement', hint: 'Needed for memory care and other secured units.' },
    { name: 'companionRelationship', label: 'Relationship to the person already in the apartment', hint: 'Only for a shared apartment: spouse, partner, sibling.' },
    { name: 'h3', label: 'Who speaks for the resident', type: 'heading' },
    { name: 'selfRepresented', label: 'The resident represents themself', type: 'checkbox', hint: 'Tick this, add a representative below, or both.' },
    { name: 'rep.firstName', label: 'Representative first name' },
    { name: 'rep.lastName', label: 'Representative last name' },
    { name: 'rep.role', label: 'Their authority', type: 'select', options: options(REP_ROLES), defaultValue: 'family' },
    { name: 'rep.phone', label: 'Phone' },
    { name: 'rep.email', label: 'Email', hint: 'Needed to invite them to the family portal.' },
    { name: 'h4', label: 'Nursing facility only', type: 'heading' },
    { name: 'pasrr.completedAt', label: 'PASRR Level I completed on', type: 'date', hint: 'Required before admission to a Medicaid-certified nursing bed.' },
    { name: 'pasrr.result', label: 'PASRR Level I result', type: 'select', options: [{ value: 'negative', label: 'Negative (no Level II needed)' }, { value: 'positive', label: 'Positive (Level II needed)' }] },
    { name: 'qualifyingStayFrom', label: 'Qualifying hospital stay from', type: 'date', hint: 'Medicare Part A: the 3-day inpatient stay.' },
    { name: 'qualifyingStayTo', label: 'Qualifying hospital stay to', type: 'date' },
    { name: 'bedHoldPolicyGiven', label: 'The bed-hold policy was given to the resident or representative today', type: 'checkbox', hint: 'It has to be on file before any hospital transfer or leave.' },
  ];
  return (
    <Page title="Admit a resident" crumbs={crumbs}>
      <CommunityTabs communities={communities} active={community.slug} path="/dashboard/platform/census/admit" />
      <Section title={known ? `Readmit ${known.firstName} ${known.lastName}` : prospect ? `Admit ${prospect.firstName} ${prospect.lastName}` : 'New admission'}>
        {places.length ? (
          <div className="p-1">
            <CommandForm
              op="admitResident" wrap="input" shape="admit" open wide submitLabel="Admit"
              input={{ communityId: community.id, ...(known ? { residentId: known.id } : {}), ...(prospect ? { prospectId: prospect.id } : {}), ...(heldPlace ? { reservationId: held!.id } : {}) }}
              fields={fields} paths={['/dashboard/platform/census', '/dashboard/platform/census/residents']}
              goTo={`/dashboard/platform/census/residents/{residentId}?community=${community.slug}`}
            />
          </div>
        ) : <Empty>No bed or apartment is ready. Mark a cleaned bed or a turned-over apartment ready on the bed board first.</Empty>}
      </Section>
      <Meta>Admission starts the stay, opens the payer&apos;s coverage, takes the bed or apartment and starts the admission deadlines. The time cannot be in the future or on a day whose census is already signed off.</Meta>
    </Page>
  );
}
