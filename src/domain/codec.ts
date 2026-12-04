/**
 * Ops to and from JSON. Everything read from the shared folder is untrusted:
 * another device, another app version or a half-synced file may have written
 * it, so decoding returns an `Either` and never throws.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import { encode as encodeHlc } from './hlc.js'
import { CardId, ListId } from './ids.js'
import {
  boolean,
  fail,
  field,
  hlc,
  id,
  isoDate,
  member,
  nullable,
  object,
  positionKey,
  string,
  text,
  type DecodeError,
  type Obj,
} from './json.js'
import type { Op, OpBody } from './ops.js'

export type { DecodeError } from './json.js'

/** An op as plain JSON: like {@link Op}, with `at` encoded as a string. */
export type EncodedOp = Readonly<Record<string, unknown>> & {
  readonly kind: string
  readonly at: string
}

/** Prepare an op for `JSON.stringify`. */
export const encodeOp = (op: Op): EncodedOp => ({ ...op, at: encodeHlc(op.at) })

const cardId = id(CardId)
const listId = id(ListId)

const body = (o: Obj): Either<DecodeError, OpBody> =>
  field(o, 'kind', string).bind((kind): Either<DecodeError, OpBody> => {
    const f = <T>(
      key: string,
      decoder: (input: unknown, path: string) => Either<DecodeError, T>
    ) => field(o, key, decoder)
    switch (kind) {
      case 'BoardCreated':
        return f('title', text).map((title): OpBody => ({
          kind: 'BoardCreated',
          title,
        }))
      case 'BoardRenamed':
        return f('title', text).map((title): OpBody => ({
          kind: 'BoardRenamed',
          title,
        }))
      case 'MemberJoined':
        return Either.sequence([f('member', member), f('name', text)]).map(
          ([m, name]): OpBody => ({ kind: 'MemberJoined', member: m, name })
        )
      case 'MemberRenamed':
        return Either.sequence([f('member', member), f('name', text)]).map(
          ([m, name]): OpBody => ({ kind: 'MemberRenamed', member: m, name })
        )
      case 'MemberLeft':
        return f('member', member).map((m): OpBody => ({
          kind: 'MemberLeft',
          member: m,
        }))
      case 'ListCreated':
        return Either.sequence([
          f('list', listId),
          f('title', text),
          f('position', positionKey),
        ]).map(([l, title, p]): OpBody => ({
          kind: 'ListCreated',
          list: l,
          title,
          position: p,
        }))
      case 'ListRenamed':
        return Either.sequence([f('list', listId), f('title', text)]).map(
          ([l, title]): OpBody => ({ kind: 'ListRenamed', list: l, title })
        )
      case 'ListMoved':
        return Either.sequence([
          f('list', listId),
          f('position', positionKey),
        ]).map(([l, p]): OpBody => ({
          kind: 'ListMoved',
          list: l,
          position: p,
        }))
      case 'ListArchived':
        return Either.sequence([f('list', listId), f('archived', boolean)]).map(
          ([l, archived]): OpBody => ({
            kind: 'ListArchived',
            list: l,
            archived,
          })
        )
      case 'CardCreated':
        return Either.sequence([
          f('card', cardId),
          f('list', listId),
          f('position', positionKey),
          f('title', text),
        ]).map(([c, l, p, title]): OpBody => ({
          kind: 'CardCreated',
          card: c,
          list: l,
          position: p,
          title,
        }))
      case 'CardRetitled':
        return Either.sequence([f('card', cardId), f('title', text)]).map(
          ([c, title]): OpBody => ({ kind: 'CardRetitled', card: c, title })
        )
      case 'CardDescribed':
        return Either.sequence([
          f('card', cardId),
          f('description', string),
        ]).map(([c, description]): OpBody => ({
          kind: 'CardDescribed',
          card: c,
          description,
        }))
      case 'CardMoved':
        return Either.sequence([
          f('card', cardId),
          f('list', listId),
          f('position', positionKey),
        ]).map(([c, l, p]): OpBody => ({
          kind: 'CardMoved',
          card: c,
          list: l,
          position: p,
        }))
      case 'CardDueSet':
        return Either.sequence([
          f('card', cardId),
          f('due', nullable(isoDate)),
        ]).map(([c, d]): OpBody => ({ kind: 'CardDueSet', card: c, due: d }))
      case 'CardArchived':
        return Either.sequence([f('card', cardId), f('archived', boolean)]).map(
          ([c, archived]): OpBody => ({
            kind: 'CardArchived',
            card: c,
            archived,
          })
        )
      case 'CardAssigned':
        return Either.sequence([f('card', cardId), f('member', member)]).map(
          ([c, m]): OpBody => ({ kind: 'CardAssigned', card: c, member: m })
        )
      case 'CardUnassigned':
        return Either.sequence([f('card', cardId), f('member', member)]).map(
          ([c, m]): OpBody => ({ kind: 'CardUnassigned', card: c, member: m })
        )
      default:
        return fail('kind', 'known op kind')
    }
  })

/** Read one op from parsed JSON. */
export const decodeOp = (input: unknown): Either<DecodeError, Op> =>
  object(input, '$').bind((o) =>
    Either.sequence([field(o, 'at', hlc), field(o, 'by', member), body(o)]).map(
      ([at, by, b]): Op => ({ ...b, at, by })
    )
  )

/**
 * Check that an op is one every reader will accept, before it is written.
 *
 * "Valid" has one definition: the op survives the trip a reader makes
 * (`encodeOp`, JSON text, `decodeOp`) and comes back unchanged. So a writer
 * can never be stricter or looser than the devices that read its log. An op
 * that decodes but comes back different (say a member email with capitals,
 * which readers lowercase) is rejected too, naming the field that changed.
 *
 * Returns the op itself on success.
 */
export const validateOp = (op: Op): Either<DecodeError, Op> => {
  const encoded = encodeOp(op)
  return decodeOp(JSON.parse(JSON.stringify(encoded))).bind((decoded) => {
    const back = encodeOp(decoded)
    const keys = new Set([...Object.keys(encoded), ...Object.keys(back)])
    for (const key of keys)
      if (!Object.is(encoded[key], back[key]))
        return fail<Op>(key, 'a value that reads back unchanged')
    return Either.right<Op, DecodeError>(op)
  })
}
