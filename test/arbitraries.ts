import fc from 'fast-check'
import type { Hlc } from '../src/domain/hlc.js'
import { CardId, DeviceId, ListId, MemberId } from '../src/domain/ids.js'
import type { Op, OpBody } from '../src/domain/ops.js'
import { DIGITS, isValidKey } from '../src/domain/position.js'
import { encode } from '../src/domain/hlc.js'

/** Small id spaces so generated ops collide on the same cards, lists and members. */
export const members = [
  'ann@example.com',
  'bo@example.com',
  'cy@example.com',
].map(MemberId)
export const lists = ['todo', 'doing', 'done'].map(ListId)
export const cards = ['c1', 'c2', 'c3', 'c4'].map(CardId)
export const devices = ['dev-a', 'dev-b', 'dev-c'].map(DeviceId)

const member = fc.constantFrom(...members)
const list = fc.constantFrom(...lists)
const card = fc.constantFrom(...cards)
const title = fc
  .string({ minLength: 1, maxLength: 12 })
  .filter((s) => s.trim().length > 0)
const position = fc
  .string({ unit: fc.constantFrom(...DIGITS), minLength: 1, maxLength: 4 })
  .filter(isValidKey)
const due = fc.constantFrom(null, '2026-12-31', '2027-03-11', '2027-02-28')

export const opBody: fc.Arbitrary<OpBody> = fc.oneof(
  title.map((t): OpBody => ({ kind: 'BoardCreated', title: t })),
  title.map((t): OpBody => ({ kind: 'BoardRenamed', title: t })),
  fc
    .tuple(member, title)
    .map(([m, n]): OpBody => ({ kind: 'MemberJoined', member: m, name: n })),
  fc
    .tuple(member, title)
    .map(([m, n]): OpBody => ({ kind: 'MemberRenamed', member: m, name: n })),
  member.map((m): OpBody => ({ kind: 'MemberLeft', member: m })),
  fc
    .tuple(list, title, position)
    .map(([l, t, p]): OpBody => ({
      kind: 'ListCreated',
      list: l,
      title: t,
      position: p,
    })),
  fc
    .tuple(list, title)
    .map(([l, t]): OpBody => ({ kind: 'ListRenamed', list: l, title: t })),
  fc
    .tuple(list, position)
    .map(([l, p]): OpBody => ({ kind: 'ListMoved', list: l, position: p })),
  fc
    .tuple(list, fc.boolean())
    .map(([l, a]): OpBody => ({ kind: 'ListArchived', list: l, archived: a })),
  fc
    .tuple(card, list, position, title)
    .map(([c, l, p, t]): OpBody => ({
      kind: 'CardCreated',
      card: c,
      list: l,
      position: p,
      title: t,
    })),
  fc
    .tuple(card, title)
    .map(([c, t]): OpBody => ({ kind: 'CardRetitled', card: c, title: t })),
  fc
    .tuple(card, fc.string({ maxLength: 20 }))
    .map(([c, d]): OpBody => ({
      kind: 'CardDescribed',
      card: c,
      description: d,
    })),
  fc
    .tuple(card, list, position)
    .map(([c, l, p]): OpBody => ({
      kind: 'CardMoved',
      card: c,
      list: l,
      position: p,
    })),
  fc
    .tuple(card, due)
    .map(([c, d]): OpBody => ({ kind: 'CardDueSet', card: c, due: d })),
  fc
    .tuple(card, fc.boolean())
    .map(([c, a]): OpBody => ({ kind: 'CardArchived', card: c, archived: a })),
  fc
    .tuple(card, member)
    .map(([c, m]): OpBody => ({ kind: 'CardAssigned', card: c, member: m })),
  fc
    .tuple(card, member)
    .map(([c, m]): OpBody => ({ kind: 'CardUnassigned', card: c, member: m }))
)

/** Narrow clock ranges so concurrent edits to the same field are common. */
export const hlc: fc.Arbitrary<Hlc> = fc.record({
  wall: fc.integer({ min: 1, max: 20 }),
  counter: fc.integer({ min: 0, max: 3 }),
  device: fc.constantFrom(...devices),
})

export const op: fc.Arbitrary<Op> = fc
  .record({ body: opBody, at: hlc, by: member })
  .map(({ body, at, by }): Op => ({ ...body, at, by }))

/** A set of ops as several devices would produce them: every clock reading is unique. */
export const ops = (maxLength = 60): fc.Arbitrary<Op[]> =>
  fc.uniqueArray(op, { selector: (o) => encode(o.at), maxLength })
