/**
 * Board state to and from JSON, for snapshot files. Maps are stored as
 * `[key, value]` pairs and clocks as encoded strings. Snapshots come from the
 * shared folder, so decoding checks everything an op decoder would.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import type {
  BoardState,
  CardState,
  ListState,
  MemberState,
  Placement,
  Reg,
} from './board.js'
import { encode as encodeHlc } from './hlc.js'
import { CardId, ListId } from './ids.js'
import {
  boolean,
  entries,
  field,
  hlc,
  id,
  isoDate,
  member,
  nullable,
  object,
  optional,
  positionKey,
  string,
  text,
  type DecodeError,
  type Decoder,
} from './json.js'

type EncodedReg = { readonly value: unknown; readonly at: string }

const reg = <T>(r: Reg<T> | undefined): EncodedReg | undefined =>
  r === undefined ? undefined : { value: r.value, at: encodeHlc(r.at) }

const pairs = <K, V>(map: ReadonlyMap<K, V>, f: (v: V) => unknown): unknown[] =>
  [...map].map(([k, v]) => [k, f(v)])

/** Prepare a board for `JSON.stringify`. Absent registers are left out. */
export const encodeState = (state: BoardState): unknown => ({
  created: reg(state.created),
  title: reg(state.title),
  members: pairs(state.members, (m) => ({
    name: reg(m.name),
    active: reg(m.active),
  })),
  lists: pairs(state.lists, (l) => ({
    created: reg(l.created),
    title: reg(l.title),
    position: reg(l.position),
    archived: reg(l.archived),
  })),
  cards: pairs(state.cards, (c) => ({
    created: reg(c.created),
    title: reg(c.title),
    description: reg(c.description),
    placement: reg(c.placement),
    due: reg(c.due),
    archived: reg(c.archived),
    assignees: pairs(c.assignees, (r) => reg(r)),
  })),
})

const decodeReg =
  <T>(value: Decoder<T>): Decoder<Reg<T>> =>
  (input, path) =>
    object(input, path).bind((o) =>
      Either.sequence([
        field(o, 'value', value, path),
        field(o, 'at', hlc, path),
      ]).map(([v, a]): Reg<T> => ({ value: v, at: a }))
    )

/** Drop keys whose value is `undefined`, for types with optional properties. */
const defined = <O extends object>(o: {
  readonly [K in keyof O]-?: O[K] | undefined
}): O =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as O

const placement: Decoder<Placement> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'list', id(ListId), path),
      field(o, 'position', positionKey, path),
    ]).map(([list, position]): Placement => ({ list, position }))
  )

const memberState: Decoder<MemberState> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'name', optional(decodeReg(text)), path),
      field(o, 'active', optional(decodeReg(boolean)), path),
    ]).map(([name, active]) => defined<MemberState>({ name, active }))
  )

const listState: Decoder<ListState> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'created', optional(decodeReg(member)), path),
      field(o, 'title', optional(decodeReg(text)), path),
      field(o, 'position', optional(decodeReg(positionKey)), path),
      field(o, 'archived', optional(decodeReg(boolean)), path),
    ]).map(([created, title, position, archived]) =>
      defined<ListState>({ created, title, position, archived })
    )
  )

const cardState: Decoder<CardState> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'created', optional(decodeReg(member)), path),
      field(o, 'title', optional(decodeReg(text)), path),
      field(o, 'description', optional(decodeReg(string)), path),
      field(o, 'placement', optional(decodeReg(placement)), path),
      field(o, 'due', optional(decodeReg(nullable(isoDate))), path),
      field(o, 'archived', optional(decodeReg(boolean)), path),
      field(o, 'assignees', entries(member, decodeReg(boolean)), path),
    ]).map(
      ([created, title, description, place, due, archived, assignees]) => ({
        ...defined<Omit<CardState, 'assignees'>>({
          created,
          title,
          description,
          placement: place,
          due,
          archived,
        }),
        assignees,
      })
    )
  )

/** Read a board from parsed JSON. */
export const decodeState = (
  input: unknown,
  path = 'state'
): Either<DecodeError, BoardState> =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'created', optional(decodeReg(member)), path),
      field(o, 'title', optional(decodeReg(text)), path),
      field(o, 'members', entries(member, memberState), path),
      field(o, 'lists', entries(id(ListId), listState), path),
      field(o, 'cards', entries(id(CardId), cardState), path),
    ]).map(([created, title, members, lists, cards]) => ({
      ...defined<Omit<BoardState, 'members' | 'lists' | 'cards'>>({
        created,
        title,
      }),
      members,
      lists,
      cards,
    }))
  )
