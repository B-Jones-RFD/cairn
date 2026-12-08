import fc from 'fast-check'
import type { Card, CardList } from '../src/domain/board.js'
import { BoardId, CardId, ListId } from '../src/domain/ids.js'
import { DIGITS, isValidKey } from '../src/domain/position.js'

/** One board for every generated list and card. */
export const board = BoardId(1)

/** A small list-id space, so generated cards share lists. */
export const listIds = [1, 2, 3].map(ListId)

export const title = fc
  .string({ minLength: 1, maxLength: 12 })
  .filter((s) => s.trim().length > 0)

/** Short keys from few digits, so equal positions (ties) are common. */
export const position = fc
  .string({
    unit: fc.constantFrom(...DIGITS.slice(0, 4)),
    minLength: 1,
    maxLength: 3,
  })
  .filter(isValidKey)

const modified = fc
  .integer({ min: 0, max: 1_000_000 })
  .map((ms) => new Date(Date.UTC(2026, 0, 1) + ms).toISOString())

/** A store item version: 1 or more, from a small range so equal versions are common. */
export const version = fc.integer({ min: 1, max: 5 })

/** Lists with unique ids on {@link board}. */
export const cardLists: fc.Arbitrary<CardList[]> = fc.uniqueArray(
  fc.record({
    id: fc.integer({ min: 1, max: 50 }).map(ListId),
    boardId: fc.constant(board),
    title,
    position,
    archived: fc.boolean(),
    modified,
    version,
  }),
  { selector: (l) => l.id, maxLength: 20 }
)

/** Cards with unique ids on {@link board}, spread over {@link listIds}. */
export const cards: fc.Arbitrary<Card[]> = fc.uniqueArray(
  fc.record({
    id: fc.integer({ min: 1, max: 100 }).map(CardId),
    boardId: fc.constant(board),
    listId: fc.constantFrom(...listIds),
    title,
    description: fc.string({ maxLength: 20 }),
    position,
    assignees: fc.constant([]),
    due: fc.constantFrom(null, '2026-12-31', '2027-02-28'),
    archived: fc.boolean(),
    modified,
    version,
  }),
  { selector: (c) => c.id, maxLength: 30 }
)
