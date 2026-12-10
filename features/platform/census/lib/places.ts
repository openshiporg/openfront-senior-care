import { label } from '../../lib/format';

type Bed = { id: string; label: string; status: string; certification: string };
type Apartment = { id: string; number: string; status: string; capacity: number; occupantCount: number; type: string | null };
export type BoardUnit = { id: string; name: string; setting: string; secured: boolean; beds: Bed[]; apartments: Apartment[] };

/**
 * The places a person can go into right now, as select options. Each value is the JSON the command takes
 * (`bedKey`/`apartmentKey` name the variables), so the form sends exactly one bed or one apartment.
 */
export function openPlaces(units: BoardUnit[], keys: { bed: string; apartment: string }, only?: (unit: BoardUnit) => boolean) {
  const out: { value: string; label: string }[] = [];
  for (const unit of units) {
    if (only && !only(unit)) continue;
    const where = `${unit.name}${unit.secured ? ', secured' : ''}`;
    for (const bed of unit.beds) if (bed.status === 'available') out.push({ value: JSON.stringify({ [keys.bed]: bed.id }), label: `Bed ${bed.label} · ${where} · ${label(bed.certification)}` });
    for (const apt of [...unit.apartments].sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }))) {
      const shared = apt.status === 'occupied' && apt.occupantCount < apt.capacity;
      if (apt.status === 'available' || shared) out.push({ value: JSON.stringify({ [keys.apartment]: apt.id }), label: `Apt ${apt.number} · ${where}${apt.type ? ` · ${apt.type}` : ''}${shared ? ` · shared, ${apt.occupantCount} living there` : ''}` });
    }
  }
  return out;
}

export const options = (values: readonly string[]) => values.map(value => ({ value, label: label(value) }));

export const ADMISSION_SOURCES = ['acute_hospital', 'community_home', 'another_nursing_facility', 'assisted_living', 'psychiatric_hospital', 'irf', 'ltch', 'hospice', 'other'] as const;
export const DISPOSITIONS = ['community_home', 'acute_hospital', 'another_nursing_facility', 'assisted_living', 'psychiatric_hospital', 'irf', 'ltch', 'hospice', 'other'] as const;
export const REP_ROLES = ['family', 'healthcare_poa', 'financial_responsible', 'guardian', 'emergency_contact', 'hospice_contact', 'personal_representative_hipaa'] as const;
export const NOTICE_KINDS = ['bed_hold_policy', 'bed_hold_at_transfer', 'transfer_discharge', 'room_change', 'privacy_practices', 'other'] as const;
export const NOTICE_METHODS = ['in_person', 'mail', 'email', 'portal', 'phone_then_mail'] as const;
export const NOTICE_EXCEPTIONS = [
  { value: 'safety_of_individuals', label: 'Safety of people in the facility is endangered' },
  { value: 'health_of_individuals', label: 'Health of people in the facility is endangered' },
  { value: 'health_improved', label: 'Health improved; no longer needs the facility' },
  { value: 'urgent_medical_needs', label: 'Urgent medical needs require an immediate transfer' },
  { value: 'resided_less_than_30_days', label: 'Has lived here less than 30 days' },
];
