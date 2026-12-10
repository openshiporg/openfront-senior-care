import { q, currentCommunity } from '../../lib/server';
import { perDiem, type PdpmRates } from '@/features/keystone/pdpm/classify';
import { HIPPS_SOURCE_NOTE, PDPM_VERIFY_NOTE } from '@/features/keystone/pdpm/tables';
import { label, money, when } from '../../lib/format';
import { Page, Section, Row, Empty, Meta, Title, CommunityTabs } from '../../components/ui';
import { BillingAction } from '../../components/BillingAction';

const residentName = (r: { firstName: string | null; lastName: string | null } | null) => (r && (r.firstName || r.lastName) ? [r.lastName, r.firstName].filter(Boolean).join(', ') : 'Resident');
type Classification = { id: string; hipps: string | null; indicator: string; effectiveFrom: string; status: string; cmi: Record<string, string> | null; groups: Record<string, unknown> | null; resident: { firstName: string; lastName: string } | null; assessment: { id: string; reference: string } | null };
type Rate = { id: string; sourceNote: string; component: string; geography: string; rate: string; laborShare: string | null; verifyNote: string; effectiveFrom: string | null; effectiveTo: string | null };

const DAYS = [1, 4, 21, 28, 100];

/** Current PDPM classifications and what each pays per day across the variable per diem (rates as loaded, wage index of the community). */
export default async function PdpmPage({ searchParams }: { searchParams?: Promise<{ community?: string; classification?: string }> }) {
  const params = (await searchParams) ?? {};
  const { community, communities } = await currentCommunity(params.community);
  if (!community) return <Page title="PDPM"><Empty>No community is assigned to you yet.</Empty></Page>;
  const data = await q<{ pdpmClassifications: Classification[]; referenceRates: Rate[]; community: { identifiers: Record<string, string> | null } | null }>(`query P($id: ID!) {
    pdpmClassifications(where: { community: { id: { equals: $id } }, status: { equals: "current" } }, orderBy: { effectiveFrom: desc }, take: 300) { id hipps indicator effectiveFrom status cmi groups resident { firstName lastName } assessment { id reference } }
    referenceRates(orderBy: [{ effectiveFrom: desc }, { createdAt: desc }], take: 400) { id sourceNote component geography rate laborShare verifyNote effectiveFrom effectiveTo }
    community(where: { id: $id }) { identifiers }
  }`, { id: community.id }).catch(() => null);
  if (!data) return <Page title="PDPM"><Empty>Your role doesn&apos;t include PDPM. Use the menu for the screens you can open.</Empty></Page>;
  const tz = community.timeZone;
  const geography = data.community?.identifiers?.pdpmGeography === 'rural' ? 'rural' : 'urban';
  const cbsa = data.community?.identifiers?.cbsa ?? '';
  const today = new Date().toISOString().slice(0, 10);
  const current = data.referenceRates.filter(r => (!r.effectiveFrom || r.effectiveFrom.slice(0, 10) <= today) && (!r.effectiveTo || r.effectiveTo.slice(0, 10) >= today));
  const shown = (c: string, g: string) => current.find(r => r.component === c && r.geography === g);
  const wageNow = cbsa ? shown('wage_index', cbsa) : undefined;
  const fyStart = `${Number(today.slice(5, 7)) >= 10 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-10-01`;
  // Rates only count when their period covers the classification's pay-from date. Never show a dollar figure outside a loaded period.
  const ratesOn = (date: string) => {
    const d = date.slice(0, 10);
    const inForce = data.referenceRates.filter(r => (!r.effectiveFrom || r.effectiveFrom.slice(0, 10) <= d) && (!r.effectiveTo || r.effectiveTo.slice(0, 10) >= d));
    const pick = (c: string, g = geography) => inForce.find(r => r.component === c && r.geography === g);
    const comps = ['pt', 'ot', 'slp', 'nursing', 'nta', 'non_case_mix'].map(c => pick(c));
    const wage = data.community?.identifiers?.cbsa ? pick('wage_index', data.community.identifiers.cbsa)?.rate ?? '1' : '1';
    const rates: PdpmRates | null = comps.every(Boolean) ? { pt: comps[0]!.rate, ot: comps[1]!.rate, slp: comps[2]!.rate, nursing: comps[3]!.rate, nta: comps[4]!.rate, nonCaseMix: comps[5]!.rate } : null;
    return { rates, wage, labor: comps[0]?.laborShare ?? '0.702', from: comps[0]?.effectiveFrom ?? null, to: comps[0]?.effectiveTo ?? null };
  };
  const fiscalYear = (date: string) => { const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)); return m >= 10 ? y + 1 : y; };
  const list = params.classification ? data.pdpmClassifications.filter(c => c.id === params.classification) : data.pdpmClassifications;
  return (
    <Page title="PDPM" crumbs={[{ label: 'MDS calendar', href: '/dashboard/platform/mds' }]}>
      <CommunityTabs communities={communities} active={community.slug} path="/dashboard/platform/mds/pdpm" />
      <Meta>{PDPM_VERIFY_NOTE}</Meta>
      <Section title="Current classifications">
        {list.length ? list.map(c => {
          const { rates, wage, labor, from, to } = ratesOn(c.effectiveFrom);
          const fy = fiscalYear(c.effectiveFrom);
          const schedule = rates && c.cmi ? DAYS.map(d => ({ d, p: perDiem({ cmi: c.cmi as never, aids: Boolean(c.groups?.aids) }, rates, d, { wageIndex: wage, labor: { pt: labor, ot: labor, slp: labor, nursing: labor, nta: labor, nonCaseMix: labor } }) })) : [];
          return (
            <Row key={c.id}>
              <div className="min-w-0 flex-1 space-y-0.5">
                <Title status="active">{residentName(c.resident)} · {c.hipps}</Title>
                <Meta>{label(c.indicator)} · pays from {when(c.effectiveFrom, tz, 'date')}{c.assessment ? ` · ${c.assessment.reference}` : ''}{c.groups ? ` · ${String(c.groups.pt)}/${String(c.groups.slp)}/${String(c.groups.nursing)}/${String(c.groups.nta)}` : ''}</Meta>
                {rates ? <Meta>{`FY${fy} ${geography} rates in force ${from ? when(from, tz, 'date') : ''}${to ? ` to ${when(to, tz, 'date')}` : ''} · wage index ${wage} · labor share ${labor}`}</Meta> : <Meta>{`FY${fy} rates not loaded: unverified. No dollar rate is shown for a classification paid from ${when(c.effectiveFrom, tz, 'date')}.`}</Meta>}
                {schedule.map(({ d, p }) => (
                  <Meta key={d}>Day {d}: {money(p.totalMinor.toString())} (PT {money(p.componentsMinor.pt.toString())} · OT {money(p.componentsMinor.ot.toString())} · SLP {money(p.componentsMinor.slp.toString())} · Nursing {money(p.componentsMinor.nursing.toString())} · NTA {money(p.componentsMinor.nta.toString())} · non-case-mix {money(p.componentsMinor.nonCaseMix.toString())}; VPD PT/OT ×{p.vpd.ptOt}, NTA ×{p.vpd.nta})</Meta>
                ))}
              </div>
              {c.assessment ? <a className="inline-flex min-h-11 items-center text-sm underline" href={`/dashboard/platform/mds/${c.assessment.id}`}>Assessment</a> : null}
            </Row>
          );
        }) : <Empty>No current classifications.</Empty>}
      </Section>
      <Section title="CMS rates in force today" aside={
        <span className="flex flex-wrap gap-2">
          <BillingAction op="mds.load_reference" input={{ communityId: community.id }} confirm="Load every CMS release this version ships (rates already loaded are left as they are)?" says="{rates} rate rows and {versions} releases added.">Load CMS rates</BillingAction>
          <BillingAction op="reference.wage_index" input={{ communityId: community.id }} says="Wage index {rate} recorded for {geography} from {effectiveFrom}." fields={[
            { name: 'cbsa', label: 'CBSA code of the community', required: true, placeholder: '18140', defaultValue: cbsa.replace(/^cbsa_/, '') },
            { name: 'rate', label: 'SNF PPS wage index', required: true, placeholder: '0.9471' },
            { name: 'effectiveFrom', label: 'From (start of the fiscal year)', type: 'date', required: true, defaultValue: fyStart },
            { name: 'sourceNote', label: 'Where the figure comes from', required: true, placeholder: 'CMS FY2027 SNF PPS wage index table A' },
          ]}>Set the wage index</BillingAction>
        </span>
      }>
        {['pt', 'ot', 'slp', 'nursing', 'nta', 'non_case_mix'].some(c => shown(c, geography)) ? (
          <Row>
            <div className="min-w-0 flex-1 space-y-0.5">
              <Title status="active">Unadjusted federal per diem · {label(geography)}</Title>
              <Meta>{['pt', 'ot', 'slp', 'nursing', 'nta', 'non_case_mix'].map(c => `${label(c)} $${shown(c, geography)?.rate ?? '—'}`).join(' · ')}</Meta>
              <Meta>{`In force ${when(shown('pt', geography)?.effectiveFrom ?? null, 'UTC', 'date')} to ${when(shown('pt', geography)?.effectiveTo ?? null, 'UTC', 'date')} · labor share ${shown('pt', geography)?.laborShare ?? '—'}`}</Meta>
              <Meta>{shown('pt', geography)?.sourceNote}</Meta>
            </div>
          </Row>
        ) : <Empty>No per diem rates cover today. Use “Load CMS rates”; Part A days cannot be billed without them.</Empty>}
        <Row>
          <div className="min-w-0 flex-1 space-y-0.5">
            <Title status={wageNow ? 'active' : 'overdue'}>Wage index · {cbsa ? cbsa.replace(/^cbsa_/, 'CBSA ') : 'no CBSA set'} · {wageNow?.rate ?? 'not recorded for this fiscal year'}</Title>
            <Meta>{wageNow ? `${wageNow.sourceNote} · in force ${when(wageNow.effectiveFrom, 'UTC', 'date')} to ${when(wageNow.effectiveTo, 'UTC', 'date')}` : 'Until it is recorded, Part A days are priced at wage index 1.0000. Use “Set the wage index” with the figure CMS publishes for your CBSA.'}</Meta>
          </div>
        </Row>
        <Row>
          <div className="min-w-0 flex-1 space-y-0.5">
            <Title status={shown('snf_coinsurance', 'national') ? 'active' : 'overdue'}>SNF coinsurance, days 21 to 100 · {shown('snf_coinsurance', 'national') ? `$${shown('snf_coinsurance', 'national')!.rate} a day` : 'not loaded'}</Title>
            <Meta>{shown('snf_coinsurance', 'national')?.sourceNote}</Meta>
          </div>
        </Row>
      </Section>
      <Meta>{HIPPS_SOURCE_NOTE}</Meta>
      {current.filter(r => r.verifyNote && r.component === 'pt').slice(0, 1).map(r => <Meta key={r.id}>{r.verifyNote}</Meta>)}
    </Page>
  );
}
