import { q, currentCommunity } from '../../lib/server';
import { label, when } from '../../lib/format';
import { Page, Section, Row, Empty, Meta, Title, CommunityTabs, Tabs } from '../../components/ui';
import Link from 'next/link';
import { ActionButton } from '../../components/ActionButton';
import { CommandForm } from '../../components/CommandForm';
import { openPlaces, type BoardUnit } from '../../census/lib/places';

type Entry = {
  id: string; reference: string; setting: string | null; priority: number; priorityReason: string | null; status: string; offerExpiresAt: string | null; version: number; createdAt: string;
  apartmentType: { name: string } | null;
  prospect: { id: string; firstName: string; lastName: string; desiredMoveIn: string | null } | null;
  lead: { reference: string; primaryContact: { firstName: string; lastName: string; phone: string } | null } | null;
  offeredReservation: { id: string; reference: string; bed: { label: string } | null; apartment: { number: string } | null } | null;
};

const VIEWS = [
  { key: 'waiting', label: 'Waiting', statuses: ['active', 'offered'] },
  { key: 'accepted', label: 'Accepted', statuses: ['accepted', 'converted'] },
  { key: 'closed', label: 'Closed', statuses: ['declined', 'expired', 'withdrawn'] },
];

/**
 * Waitlist by setting and apartment type, in priority then date order. An offer reserves a place for
 * a fixed number of hours; the reservation expires on its own if the family doesn't answer.
 */
export default async function WaitlistPage({ searchParams }: { searchParams?: Promise<{ community?: string; view?: string }> }) {
  const params = (await searchParams) ?? {};
  const { community, communities } = await currentCommunity(params.community);
  if (!community) return <Page title="Waitlist"><Empty>No community is assigned to you yet.</Empty></Page>;
  const view = VIEWS.find(v => v.key === params.view) ?? VIEWS[0];
  const data = await q<{ waitlistEntries: Entry[] }>(`query W($c: ID!, $statuses: [String!]!) {
    waitlistEntries(where: { community: { id: { equals: $c } }, status: { in: $statuses } }, orderBy: [{ priority: asc }, { createdAt: asc }], take: 200) {
      id reference setting priority priorityReason status offerExpiresAt version createdAt apartmentType { name }
      prospect { id firstName lastName desiredMoveIn } lead { reference primaryContact { firstName lastName phone } }
      offeredReservation { id reference bed { label } apartment { number } }
    }
  }`, { c: community.id, statuses: view.statuses });
  const tz = community.timeZone;
  const side = await q<{ bedBoard: BoardUnit[]; authenticatedItem: { role: { canManageSales: boolean; canAdmitDischarge: boolean } | null } | null }>(`query B($id: ID!) { bedBoard(communityId: $id) authenticatedItem { ... on User { role { canManageSales canAdmitDischarge } } } }`, { id: community.id }).catch(() => null);
  const can = side?.authenticatedItem?.role ?? null;
  const SETTING_OF: Record<string, string[]> = { nursing_facility: ['nursing_facility'], assisted_living: ['assisted_living'], memory_care: ['memory_care'], independent_living: ['independent_living'] };
  const placesFor = (setting: string | null) => openPlaces((side?.bedBoard ?? []).map(u => ({ ...u, apartments: u.apartments.filter(a => a.status === 'available') })), { bed: 'bedId', apartment: 'apartmentId' }, u => !setting || !SETTING_OF[setting] || SETTING_OF[setting].includes(u.setting));
  const groups = new Map<string, Entry[]>();
  for (const e of data.waitlistEntries) {
    const key = e.apartmentType?.name ?? label(e.setting ?? 'other');
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const base = `/dashboard/platform/sales/waitlist?community=${community.slug}`;
  const paths = ['/dashboard/platform/sales/waitlist'];
  return (
    <Page title="Waitlist" crumbs={[{ label: 'Sales', href: `/dashboard/platform/sales?community=${community.slug}` }]}>
      <CommunityTabs communities={communities} active={community.slug} path="/dashboard/platform/sales/waitlist" />
      <Tabs active={view.key} items={VIEWS.map(v => ({ key: v.key, label: v.label, href: `${base}&view=${v.key}` }))} />
      {groups.size ? [...groups.entries()].map(([group, entries]) => (
        <Section key={group} title={`${group} · ${entries.length}`}>
          {entries.map((e, i) => {
            const who = e.prospect ? `${e.prospect.firstName} ${e.prospect.lastName}` : e.lead?.primaryContact ? `${e.lead.primaryContact.firstName} ${e.lead.primaryContact.lastName}` : e.reference;
            const place = e.offeredReservation?.bed?.label ?? (e.offeredReservation?.apartment ? `Apt ${e.offeredReservation.apartment.number}` : null);
            return (
              <Row key={e.id}>
                <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                  <Title status={e.status} statusText={e.status === 'offered' && place ? `Offered ${place}` : undefined}>{view.key === 'waiting' ? `${i + 1}. ` : ''}{who}</Title>
                  <Meta>
                    {label(e.priorityReason ?? 'date_order')} · joined {when(e.createdAt, tz, 'day')}
                    {e.prospect?.desiredMoveIn ? ` · hoping to move ${when(e.prospect.desiredMoveIn, tz, 'date')}` : ''}
                    {e.lead?.primaryContact && e.prospect && `${e.lead.primaryContact.firstName} ${e.lead.primaryContact.lastName}` !== who ? ` · contact ${e.lead.primaryContact.firstName} ${e.lead.primaryContact.lastName}${e.lead.primaryContact.phone ? `, ${e.lead.primaryContact.phone}` : ''}` : ''}
                    {e.status === 'offered' && e.offerExpiresAt ? ` · answer by ${when(e.offerExpiresAt, tz)}` : ''}
                  </Meta>
                </div>
                {e.status === 'active' && can?.canManageSales ? (
                  <CommandForm op="offerWaitlistPlace" vars={{ waitlistEntryId: e.id, expectedVersion: e.version }} paths={paths} submitLabel="Offer and hold" fields={[
                    { name: 'place', label: 'Place to offer', type: 'select', spread: true, required: true, options: placesFor(e.setting) },
                    { name: 'hours', label: 'Hold for (hours)', type: 'number', required: true, defaultValue: '48' },
                  ]}>Offer a place</CommandForm>
                ) : null}
                {e.status === 'accepted' && e.prospect && e.offeredReservation && can?.canAdmitDischarge ? <Link className="text-sm underline underline-offset-4" href={`/dashboard/platform/census/admit?community=${community.slug}&prospect=${e.prospect.id}&reservation=${e.offeredReservation.id}`}>Admit</Link> : null}
                {e.status === 'offered' ? (
                  <div className="flex flex-wrap gap-2">
                    <ActionButton op="resolveWaitlistOffer" vars={{ waitlistEntryId: e.id, to: 'accepted', expectedVersion: e.version }} paths={paths}>Accepted</ActionButton>
                    <ActionButton op="resolveWaitlistOffer" vars={{ waitlistEntryId: e.id, to: 'declined', expectedVersion: e.version }} confirm="Record that the family declined? The place is released." paths={paths}>Declined</ActionButton>
                  </div>
                ) : null}
              </Row>
            );
          })}
        </Section>
      )) : <Empty>No one in this view.</Empty>}
    </Page>
  );
}
