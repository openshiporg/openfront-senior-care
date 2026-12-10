import { addRepresentative, admitResident, changeRoom, recordAdmissionAgreement, dischargeResident, endLeave, recordDeath, recordNotice, releaseBedHold, startLeave, verifyCensusChain, verifyCensusProjection, type AdmitInput, type DischargeInput, type NoticeInput, type StartLeaveInput } from '../lib/census'
import { applyCorrection, requestClosedPeriodCorrection, type CorrectionPayload } from '../lib/censusCorrection'
import { closedThrough } from '../lib/census'
import { signOffCensusDay, snapshotCensusDay } from '../lib/censusDay'
import { localDate } from '../lib/calendar'
import { actorFor } from './actorFor'
import { requirePermission } from '../lib/actor'
import { assertCommunityAccess, communityOf, date, optionalDate, runDomain } from './run'
import { DomainError, Codes } from '../lib/errors'

type Ctx = { session: any; prisma: any }
const census = (name: string, community: RunSpecCommunity, permissions: Parameters<typeof runDomain>[2]['permissions'] = ['canRecordCensus', 'canAdmitDischarge']) => ({ name, permissions, serializable: true, community })
type RunSpecCommunity = Parameters<typeof runDomain>[2]['community']

export async function admitResidentMutation(_root: unknown, args: { input: AdmitInput & { effectiveAt: string; observedAt?: string | null }; idempotencyKey: string }, context: Ctx) {
  const input = args.input
  return runDomain(context, args, { name: 'census.admit', permissions: ['canAdmitDischarge'], serializable: true, community: async () => input.communityId }, (uow, actor) =>
    admitResident(uow, actor, { ...input, effectiveAt: date(input.effectiveAt, 'effectiveAt'), observedAt: optionalDate(input.observedAt, 'observedAt'), idempotencyKey: args.idempotencyKey }).then(result => ({ ...result })))
}

export async function changeRoomMutation(_root: unknown, args: { stayId: string; toBedId?: string | null; toApartmentId?: string | null; effectiveAt: string; observedAt?: string | null; reason?: string | null; companionRelationship?: string | null; reservationId?: string | null; expectedVersion?: number | null; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, census('census.room_change', tx => communityOf.stay(tx, args.stayId)), (uow, actor) =>
    changeRoom(uow, actor, { ...args, effectiveAt: date(args.effectiveAt, 'effectiveAt'), observedAt: optionalDate(args.observedAt, 'observedAt') }))
}

export async function startLeaveMutation(_root: unknown, args: Omit<StartLeaveInput, 'effectiveAt' | 'observedAt'> & { effectiveAt: string; observedAt?: string | null }, context: Ctx) {
  return runDomain(context, args, census('census.leave_start', tx => communityOf.stay(tx, args.stayId)), (uow, actor) =>
    startLeave(uow, actor, { ...args, effectiveAt: date(args.effectiveAt, 'effectiveAt'), observedAt: optionalDate(args.observedAt, 'observedAt') }))
}

export async function releaseBedHoldMutation(_root: unknown, args: { stayId: string; effectiveAt: string; reason: string; expectedVersion?: number | null; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, census('census.hold_release', tx => communityOf.stay(tx, args.stayId)), (uow, actor) =>
    releaseBedHold(uow, actor, { ...args, effectiveAt: date(args.effectiveAt, 'effectiveAt') }))
}

export async function endLeaveMutation(_root: unknown, args: { stayId: string; effectiveAt: string; observedAt?: string | null; toBedId?: string | null; toApartmentId?: string | null; reservationId?: string | null; expectedVersion?: number | null; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, census('census.leave_end', tx => communityOf.stay(tx, args.stayId)), (uow, actor) =>
    endLeave(uow, actor, { ...args, effectiveAt: date(args.effectiveAt, 'effectiveAt'), observedAt: optionalDate(args.observedAt, 'observedAt') }))
}

export async function dischargeResidentMutation(_root: unknown, args: Omit<DischargeInput, 'effectiveAt' | 'observedAt'> & { effectiveAt: string; observedAt?: string | null }, context: Ctx) {
  return runDomain(context, args, census('census.discharge', tx => communityOf.stay(tx, args.stayId), ['canAdmitDischarge']), (uow, actor) =>
    dischargeResident(uow, actor, { ...args, effectiveAt: date(args.effectiveAt, 'effectiveAt'), observedAt: optionalDate(args.observedAt, 'observedAt') }))
}

export async function recordDeathMutation(_root: unknown, args: { stayId: string; effectiveAt: string; pronouncedBy: string; observedAt?: string | null; expectedVersion?: number | null; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { ...census('census.death', tx => communityOf.stay(tx, args.stayId), ['canAdmitDischarge', 'canChartNursing']), humanOnly: true }, (uow, actor) =>
    recordDeath(uow, actor, { ...args, effectiveAt: date(args.effectiveAt, 'effectiveAt'), observedAt: optionalDate(args.observedAt, 'observedAt') }))
}

export async function recordNoticeMutation(_root: unknown, args: { input: NoticeInput; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { name: 'census.notice', permissions: ['canAdmitDischarge', 'canRecordCensus', 'canManageRepresentatives'], community: tx => communityOf.stay(tx, args.input.stayId) }, (uow, actor) =>
    recordNotice(uow, actor, args.input))
}

export async function recordAdmissionAgreementMutation(_root: unknown, args: { stayId: string; signedAt: string; signedByRepresentativeId?: string | null; note?: string | null; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { name: 'census.agreement', permissions: ['canAdmitDischarge', 'canManageRepresentatives'], humanOnly: true, community: tx => communityOf.stay(tx, args.stayId) }, (uow, actor) =>
    recordAdmissionAgreement(uow, actor, { stayId: args.stayId, signedAt: args.signedAt, signedByRepresentativeId: args.signedByRepresentativeId, note: args.note }))
}

const REP_ROLES = ['healthcare_poa', 'financial_responsible', 'guardian', 'family', 'emergency_contact', 'hospice_contact', 'personal_representative_hipaa']

/** Adds a representative (a family member, a POA, the person who pays) to a resident already on file. */
export async function addRepresentativeMutation(_root: unknown, args: { residentId: string; input: { firstName: string; lastName?: string | null; email?: string | null; phone?: string | null; role: string; contactPriority?: number | null }; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { name: 'census.representative_add', permissions: ['canManageRepresentatives'], humanOnly: true, community: tx => communityOf.resident(tx, args.residentId) }, async (uow, actor) => {
    const input = args.input ?? ({} as typeof args.input)
    if (!input.firstName?.trim()) throw new DomainError(Codes.INVALID_INPUT, 'Enter the representative\'s first name.', { field: 'firstName' })
    if (!REP_ROLES.includes(input.role)) throw new DomainError(Codes.INVALID_INPUT, 'Choose their authority.', { field: 'role' })
    const email = input.email?.trim() ?? ''
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new DomainError(Codes.INVALID_INPUT, 'That email address does not look right.', { field: 'email' })
    const resident = await uow.tx.resident.findUnique({ where: { id: args.residentId }, select: { id: true, communityId: true, status: true, synthetic: true } })
    if (!resident?.communityId) throw new DomainError(Codes.NOT_FOUND, 'Resident not found.')
    if (resident.status === 'deceased') throw new DomainError(Codes.GUARD_FAILED, 'The resident is recorded as deceased.')
    const others = await uow.tx.representative.count({ where: { residentId: resident.id, status: 'active', self: false } })
    const priority = Number.isInteger(input.contactPriority) && (input.contactPriority as number) >= 1 && (input.contactPriority as number) <= 20 ? (input.contactPriority as number) : others + 1
    const row = await addRepresentative(uow, actor, resident.id, resident.communityId, { firstName: input.firstName, lastName: input.lastName, email, phone: input.phone, roles: [input.role], contactPriority: priority }, Boolean(resident.synthetic))
    return { representativeId: row.id, reference: row.reference }
  })
}

/**
 * A census correction. Inside an open period it applies now; for a signed-off day it opens a
 * maker-checker request that a second person approves (and the approval applies it).
 */
export async function correctCensus(_root: unknown, args: { input: CorrectionPayload; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { name: 'census.correct', permissions: ['canRecordCensus', 'canAdmitDischarge'], serializable: true, humanOnly: true, community: tx => communityOf.stay(tx, args.input.stayId) }, async (uow, actor) => {
    const stay = await uow.tx.stay.findUnique({ where: { id: args.input.stayId }, select: { communityId: true, community: { select: { timeZone: true } } } })
    const closed = await closedThrough(uow.tx, stay!.communityId!)
    const touchesClosed = closed && args.input.events.some(event => localDate(stay!.community!.timeZone, new Date(event.effectiveAt)) <= closed)
    if (touchesClosed) {
      const request = await requestClosedPeriodCorrection(uow, actor, args.input)
      return { status: 'approval_requested', approvalRequestId: request.id }
    }
    return { status: 'applied', ...(await applyCorrection(uow, actor, args.input, null)) }
  })
}

export async function snapshotCensusDayMutation(_root: unknown, args: { communityId: string; date: string; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { name: 'census.snapshot', permissions: ['canRecordCensus'], serializable: true, community: async () => args.communityId }, (uow, actor) =>
    snapshotCensusDay(uow, actor, { communityId: args.communityId, date: args.date }))
}

export async function signOffCensusDayMutation(_root: unknown, args: { communityId: string; date: string; note?: string | null; idempotencyKey: string }, context: Ctx) {
  return runDomain(context, args, { name: 'census.sign_off', permissions: ['canRecordCensus'], serializable: true, humanOnly: true, community: async () => args.communityId }, (uow, actor) =>
    signOffCensusDay(uow, actor, args))
}

/** Read: rebuilds a stay's projection from its events and checks the hash chain (exit gate). */
export async function verifyStay(_root: unknown, args: { stayId: string }, context: Ctx) {
  const actor = await actorFor(context)
  requirePermission(actor, 'canRecordCensus', 'canAdmitDischarge', 'canReadAudit')
  return context.prisma.$transaction(async (tx: any) => {
    await assertCommunityAccess(tx, actor, await communityOf.stay(tx, args.stayId))
    return { projection: await verifyCensusProjection(tx, args.stayId), chain: await verifyCensusChain(tx, args.stayId) }
  })
}
