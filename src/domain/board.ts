/**
 * The board as a fold over ops.
 *
 * Every field is a last-write-wins register holding the value from the op with
 * the latest clock reading, so applying ops is commutative, associative and
 * idempotent: any devices that have seen the same set of ops hold the same
 * board, whatever order the ops arrived in and however often they were seen.
 * That is what lets each device read the others' logs at its own pace.
 *
 * Entities are created lazily: an edit that arrives before its `CardCreated`
 * still lands in the right register, and the card shows up once the create
 * arrives.
 *
 * `boardView` turns the state into what the UI shows.
 *
 * @module
 */

import { compare, type Hlc } from './hlc.js'
import type { CardId, ListId, MemberId } from './ids.js'
import type { IsoDate, Op } from './ops.js'

/** A last-write-wins register. */
export type Reg<T> = { readonly value: T; readonly at: Hlc }

/** Keep the register unless `at` is later. Re-applying the same op changes nothing. */
const set = <T>(reg: Reg<T> | undefined, value: T, at: Hlc): Reg<T> =>
  reg !== undefined && compare(reg.at, at) >= 0 ? reg : { value, at }

export type MemberState = {
  readonly name?: Reg<string>
  readonly active?: Reg<boolean>
}

export type ListState = {
  readonly created?: Reg<MemberId>
  readonly title?: Reg<string>
  readonly position?: Reg<string>
  readonly archived?: Reg<boolean>
}

/** Which list a card is in and where. One register, so a move never splits. */
export type Placement = { readonly list: ListId; readonly position: string }

export type CardState = {
  readonly created?: Reg<MemberId>
  readonly title?: Reg<string>
  readonly description?: Reg<string>
  readonly placement?: Reg<Placement>
  readonly due?: Reg<IsoDate | null>
  readonly archived?: Reg<boolean>
  /** One register per member ever assigned; `true` means currently assigned. */
  readonly assignees: ReadonlyMap<MemberId, Reg<boolean>>
}

export type BoardState = {
  readonly created?: Reg<MemberId>
  readonly title?: Reg<string>
  readonly members: ReadonlyMap<MemberId, MemberState>
  readonly lists: ReadonlyMap<ListId, ListState>
  readonly cards: ReadonlyMap<CardId, CardState>
}

export const emptyBoard: BoardState = {
  members: new Map(),
  lists: new Map(),
  cards: new Map(),
}

const emptyCard: CardState = { assignees: new Map() }

const update = <K, V>(
  map: ReadonlyMap<K, V>,
  key: K,
  empty: V,
  f: (v: V) => V
): ReadonlyMap<K, V> => new Map(map).set(key, f(map.get(key) ?? empty))

const assertNever = (value: never): never => {
  throw new Error(`Unhandled op: ${JSON.stringify(value)}`)
}

/** Apply one op. */
export const apply = (board: BoardState, op: Op): BoardState => {
  const { at } = op
  const member = (
    id: MemberId,
    f: (m: MemberState) => MemberState
  ): BoardState => ({
    ...board,
    members: update(board.members, id, {}, f),
  })
  const list = (id: ListId, f: (l: ListState) => ListState): BoardState => ({
    ...board,
    lists: update(board.lists, id, {}, f),
  })
  const card = (id: CardId, f: (c: CardState) => CardState): BoardState => ({
    ...board,
    cards: update(board.cards, id, emptyCard, f),
  })

  switch (op.kind) {
    case 'BoardCreated':
      return {
        ...board,
        created: set(board.created, op.by, at),
        title: set(board.title, op.title, at),
      }
    case 'BoardRenamed':
      return { ...board, title: set(board.title, op.title, at) }
    case 'MemberJoined':
      return member(op.member, (m) => ({
        ...m,
        name: set(m.name, op.name, at),
        active: set(m.active, true, at),
      }))
    case 'MemberRenamed':
      return member(op.member, (m) => ({
        ...m,
        name: set(m.name, op.name, at),
      }))
    case 'MemberLeft':
      return member(op.member, (m) => ({
        ...m,
        active: set(m.active, false, at),
      }))
    case 'ListCreated':
      return list(op.list, (l) => ({
        ...l,
        created: set(l.created, op.by, at),
        title: set(l.title, op.title, at),
        position: set(l.position, op.position, at),
      }))
    case 'ListRenamed':
      return list(op.list, (l) => ({ ...l, title: set(l.title, op.title, at) }))
    case 'ListMoved':
      return list(op.list, (l) => ({
        ...l,
        position: set(l.position, op.position, at),
      }))
    case 'ListArchived':
      return list(op.list, (l) => ({
        ...l,
        archived: set(l.archived, op.archived, at),
      }))
    case 'CardCreated':
      return card(op.card, (c) => ({
        ...c,
        created: set(c.created, op.by, at),
        title: set(c.title, op.title, at),
        placement: set(
          c.placement,
          { list: op.list, position: op.position },
          at
        ),
      }))
    case 'CardRetitled':
      return card(op.card, (c) => ({ ...c, title: set(c.title, op.title, at) }))
    case 'CardDescribed':
      return card(op.card, (c) => ({
        ...c,
        description: set(c.description, op.description, at),
      }))
    case 'CardMoved':
      return card(op.card, (c) => ({
        ...c,
        placement: set(
          c.placement,
          { list: op.list, position: op.position },
          at
        ),
      }))
    case 'CardDueSet':
      return card(op.card, (c) => ({ ...c, due: set(c.due, op.due, at) }))
    case 'CardArchived':
      return card(op.card, (c) => ({
        ...c,
        archived: set(c.archived, op.archived, at),
      }))
    case 'CardAssigned':
    case 'CardUnassigned': {
      const assigned = op.kind === 'CardAssigned'
      return card(op.card, (c) => ({
        ...c,
        assignees: new Map(c.assignees).set(
          op.member,
          set(c.assignees.get(op.member), assigned, at)
        ),
      }))
    }
    default:
      return assertNever(op)
  }
}

/** Apply ops in any order. */
export const applyAll = (board: BoardState, ops: Iterable<Op>): BoardState => {
  let next = board
  for (const op of ops) next = apply(next, op)
  return next
}

/* --------------------------------------------------------------------------
 * Merge
 * ----------------------------------------------------------------------- */

const join = <T>(
  a: Reg<T> | undefined,
  b: Reg<T> | undefined
): Reg<T> | undefined => (b === undefined ? a : set(a, b.value, b.at))

/** Join the named registers of two versions of one entity. */
const joinRegs = <O extends object>(
  a: O,
  b: O,
  keys: readonly (keyof O & string)[]
): O => {
  const out = { ...a } as Record<string, unknown>
  for (const key of keys) {
    const reg = join(
      a[key] as Reg<unknown> | undefined,
      b[key] as Reg<unknown> | undefined
    )
    if (reg !== undefined) out[key] = reg
  }
  return out as O
}

const joinMaps = <K, V>(
  a: ReadonlyMap<K, V>,
  b: ReadonlyMap<K, V>,
  f: (x: V, y: V) => V
): ReadonlyMap<K, V> => {
  const out = new Map(a)
  for (const [key, value] of b) {
    const mine = out.get(key)
    out.set(key, mine === undefined ? value : f(mine, value))
  }
  return out
}

const joinMember = (a: MemberState, b: MemberState): MemberState =>
  joinRegs(a, b, ['name', 'active'])

const joinList = (a: ListState, b: ListState): ListState =>
  joinRegs(a, b, ['created', 'title', 'position', 'archived'])

const joinCard = (a: CardState, b: CardState): CardState => ({
  ...joinRegs(a, b, [
    'created',
    'title',
    'description',
    'placement',
    'due',
    'archived',
  ]),
  assignees: joinMaps(a.assignees, b.assignees, (x, y) =>
    set(x, y.value, y.at)
  ),
})

/**
 * Combine two boards, as if every op behind either had been applied to one.
 * Used to load another device's snapshot. Commutative, associative and idempotent.
 */
export const merge = (a: BoardState, b: BoardState): BoardState => ({
  ...joinRegs(a, b, ['created', 'title']),
  members: joinMaps(a.members, b.members, joinMember),
  lists: joinMaps(a.lists, b.lists, joinList),
  cards: joinMaps(a.cards, b.cards, joinCard),
})

/* --------------------------------------------------------------------------
 * View
 * ----------------------------------------------------------------------- */

export type MemberView = {
  readonly id: MemberId
  readonly name: string
  readonly active: boolean
}

export type CardView = {
  readonly id: CardId
  readonly title: string
  readonly description: string
  readonly due: IsoDate | null
  readonly assignees: readonly MemberId[]
  readonly createdBy: MemberId
}

export type ListView = {
  readonly id: ListId
  readonly title: string
  readonly cards: readonly CardView[]
}

export type BoardView = {
  readonly title: string
  /** Everyone who ever joined; `active: false` for former members, so old assignments still have a name. */
  readonly members: readonly MemberView[]
  readonly lists: readonly ListView[]
}

const byPositionThenId = <I extends string>(
  a: { id: I; position: string },
  b: { id: I; position: string }
) =>
  a.position < b.position
    ? -1
    : a.position > b.position
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0

/**
 * What the UI shows: active lists in order, each with its active cards in
 * order. A card whose list hasn't arrived yet, or is archived, is not shown.
 */
export const boardView = (board: BoardState): BoardView => {
  const members = [...board.members]
    .filter(([, m]) => m.active !== undefined)
    .map(([id, m]): MemberView => ({
      id,
      name: m.name?.value ?? id,
      active: m.active?.value ?? false,
    }))
    .sort((a, b) =>
      a.name < b.name
        ? -1
        : a.name > b.name
          ? 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0
    )

  const lists = [...board.lists]
    .filter(([, l]) => l.created !== undefined && l.archived?.value !== true)
    .map(([id, l]) => ({
      id,
      position: l.position?.value ?? '',
      title: l.title?.value ?? '',
    }))
    .sort(byPositionThenId)

  const cardsByList = new Map<
    ListId,
    { id: CardId; position: string; view: CardView }[]
  >()
  for (const [id, c] of board.cards) {
    if (
      c.created === undefined ||
      c.placement === undefined ||
      c.archived?.value === true
    )
      continue
    const { list, position } = c.placement.value
    const view: CardView = {
      id,
      title: c.title?.value ?? '',
      description: c.description?.value ?? '',
      due: c.due?.value ?? null,
      assignees: [...c.assignees]
        .filter(([, r]) => r.value)
        .map(([m]) => m)
        .sort(),
      createdBy: c.created.value,
    }
    const bucket = cardsByList.get(list) ?? []
    bucket.push({ id, position, view })
    cardsByList.set(list, bucket)
  }

  return {
    title: board.title?.value ?? '',
    members,
    lists: lists.map(({ id, title }) => ({
      id,
      title,
      cards: (cardsByList.get(id) ?? [])
        .sort(byPositionThenId)
        .map((c) => c.view),
    })),
  }
}
