/**
 * Operations: the only thing written to the shared folder. Each records one
 * change, who made it (`by`) and when (`at`, whose device part says which
 * device wrote it). `at` is unique per operation, so it doubles as the op's id.
 *
 * Cards and lists are archived, never deleted, so there are no tombstones yet.
 *
 * @module
 */

import { State } from '@b-jones-rfd/func-help'
import { tick, type Hlc } from './hlc.js'
import type { CardId, ListId, MemberId } from './ids.js'

/** A calendar date, `YYYY-MM-DD`. */
export type IsoDate = string

/** What changed. */
export type OpBody =
  | { readonly kind: 'BoardCreated'; readonly title: string }
  | { readonly kind: 'BoardRenamed'; readonly title: string }
  | {
      readonly kind: 'MemberJoined'
      readonly member: MemberId
      readonly name: string
    }
  | {
      readonly kind: 'MemberRenamed'
      readonly member: MemberId
      readonly name: string
    }
  | { readonly kind: 'MemberLeft'; readonly member: MemberId }
  | {
      readonly kind: 'ListCreated'
      readonly list: ListId
      readonly title: string
      readonly position: string
    }
  | {
      readonly kind: 'ListRenamed'
      readonly list: ListId
      readonly title: string
    }
  | {
      readonly kind: 'ListMoved'
      readonly list: ListId
      readonly position: string
    }
  | {
      readonly kind: 'ListArchived'
      readonly list: ListId
      readonly archived: boolean
    }
  | {
      readonly kind: 'CardCreated'
      readonly card: CardId
      readonly list: ListId
      readonly position: string
      readonly title: string
    }
  | {
      readonly kind: 'CardRetitled'
      readonly card: CardId
      readonly title: string
    }
  | {
      readonly kind: 'CardDescribed'
      readonly card: CardId
      readonly description: string
    }
  | {
      readonly kind: 'CardMoved'
      readonly card: CardId
      readonly list: ListId
      readonly position: string
    }
  | {
      readonly kind: 'CardDueSet'
      readonly card: CardId
      readonly due: IsoDate | null
    }
  | {
      readonly kind: 'CardArchived'
      readonly card: CardId
      readonly archived: boolean
    }
  | {
      readonly kind: 'CardAssigned'
      readonly card: CardId
      readonly member: MemberId
    }
  | {
      readonly kind: 'CardUnassigned'
      readonly card: CardId
      readonly member: MemberId
    }

/** Who made the change and when. */
export type OpMeta = { readonly at: Hlc; readonly by: MemberId }

/** One change to a board. */
export type Op = OpBody & OpMeta

/** Every op kind, for exhaustiveness checks and decoding. */
export type OpKind = OpBody['kind']

/**
 * Stamp a change made locally: advance the device clock to `now` and attach
 * the clock reading and the member making the change.
 */
export const stamp = (
  body: OpBody,
  by: MemberId,
  now: number
): State<Hlc, Op> =>
  State.get<Hlc>().bind((clock) => {
    const at = tick(clock, now)
    return State.put(at).map((): Op => ({ ...body, at, by }))
  })
