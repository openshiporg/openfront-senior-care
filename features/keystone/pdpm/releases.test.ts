import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { NTA_CMI, NURSING_CMI, OT_CMI, PDPM_RELEASES, PT_CMI, SLP_CMI, SNF_COINSURANCE, UNADJUSTED_URBAN, releaseOn } from './tables'

/**
 * The shipped CMS releases. FY2027 is checked against the case-mix adjusted rates CMS printed in the correction notice of
 * 30 Sep 2026 (Tables 5, 6 and 8): unadjusted rate x CMI, to the cent, must reproduce them. A wrong transcription fails here.
 */
const times = (rate: string, cmi: string) => new Decimal(rate).times(cmi).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)

describe('PDPM releases', () => {
  it('FY2026 is unchanged and every date has at most one release', () => {
    expect(PDPM_RELEASES[0]).toMatchObject({ code: 'FY2026', effectiveFrom: '2025-10-01', effectiveTo: '2026-09-30', urban: UNADJUSTED_URBAN, laborShare: '0.702' })
    expect(releaseOn('2026-09-30')?.code).toBe('FY2026')
    expect(releaseOn('2026-10-01')?.code).toBe('FY2027')
    expect(releaseOn('2027-09-30')?.code).toBe('FY2027')
    expect(releaseOn('2027-10-01')).toBeNull()
    for (let i = 1; i < PDPM_RELEASES.length; i += 1) expect(PDPM_RELEASES[i].effectiveFrom > PDPM_RELEASES[i - 1].effectiveTo).toBe(true)
  })

  it('FY2027 urban rates reproduce the CMS case-mix adjusted table', () => {
    const u = releaseOn('2026-11-15')!.urban
    expect(times(u.pt, PT_CMI.TA)).toBe('112.30')
    expect(times(u.pt, PT_CMI.TN)).toBe('108.43')
    expect(times(u.ot, OT_CMI.TA)).toBe('101.66')
    expect(times(u.ot, OT_CMI.TN)).toBe('102.38')
    expect(times(u.slp, SLP_CMI.SA)).toBe('18.51')
    expect(times(u.slp, SLP_CMI.SH)).toBe('78.08')
    expect(times(u.nursing, NURSING_CMI.ES3)).toBe('518.44')
    expect(times(u.nursing, NURSING_CMI.CBC2)).toBe('198.46')
    expect(times(u.nta, NTA_CMI.NA)).toBe('311.69')
    expect(times(u.nta, NTA_CMI.NC)).toBe('177.24')
    // Table 8: NHNC1 on day 1 (NTA x3) = $1,139.97.
    const total = new Decimal('108.43').plus('102.38').plus('78.08').plus('198.46').plus(new Decimal('177.24').times(3)).plus(u.nonCaseMix)
    expect(total.toFixed(2)).toBe('1139.97')
  })

  it('FY2027 rural rates reproduce the CMS case-mix adjusted table', () => {
    const r = releaseOn('2026-11-15')!.rural!
    expect(times(r.pt, PT_CMI.TA)).toBe('128.04')
    expect(times(r.pt, PT_CMI.TF)).toBe('134.22')
    expect(times(r.ot, OT_CMI.TA)).toBe('114.35')
    expect(times(r.slp, SLP_CMI.SA)).toBe('23.32')
    expect(times(r.nursing, NURSING_CMI.ES3)).toBe('495.32')
    expect(times(r.nta, NTA_CMI.NA)).toBe('297.80')
  })

  it('coinsurance years join without a gap', () => {
    expect(SNF_COINSURANCE.map(c => c.rate)).toEqual(['217.00', '222.00'])
    expect(SNF_COINSURANCE[1].effectiveFrom).toBe('2027-01-01')
  })
})
