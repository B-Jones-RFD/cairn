import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  archivedCards,
  archivedLists,
  cardsInList,
  endOfList,
  endOfLists,
  initials,
  isOverdue,
  positionAt,
  visibleLists,
  type Board,
  type BoardData,
  type Card,
  type CardList,
} from '../src/domain/board.js'
import { CardId, ListId, MemberId } from '../src/domain/ids.js'
import { DIGITS, isValidKey } from '../src/domain/position.js'
import { board, cardLists, cards, listIds } from './arbitraries.js'

const theBoard: Board = {
  id: board,
  title: 'Plans',
  description: '',
  members: [],
  archived: false,
  modified: '2026-01-01T00:00:00.000Z',
}

const data = (
  lists: readonly CardList[],
  cs: readonly Card[] = []
): BoardData => ({ board: theBoard, lists, cards: cs })

const list = (id: number, position: string, archived = false): CardList => ({
  id: ListId(id),
  boardId: board,
  title: `L${id}`,
  position,
  archived,
  modified: theBoard.modified,
})

const card = (
  id: number,
  listId: number,
  position: string,
  archived = false
): Card => ({
  id: CardId(id),
  boardId: board,
  listId: ListId(listId),
  title: `C${id}`,
  description: '',
  position,
  assignees: [],
  due: null,
  archived,
  modified: theBoard.modified,
})

/** True when `items` are in position order, ties broken by id. */
const ordered = (items: readonly { id: number; position: string }[]) =>
  items.every((item, i) => {
    const prev = items[i - 1]
    return (
      prev === undefined ||
      prev.position < item.position ||
      (prev.position === item.position && prev.id < item.id)
    )
  })

const ids = (items: readonly { id: number }[]) =>
  items.map((i) => i.id).sort((a, b) => a - b)

describe('board', () => {
  it('normalizes member emails', () => {
    expect(MemberId(' Ann@Example.com ')).toBe('ann@example.com')
  })

  it('sorts by code point, not locale: uppercase before lowercase', () => {
    const lists = [list(1, 'a'), list(2, 'B'), list(3, 'Z'), list(4, '9')]
    expect(visibleLists(data(lists)).map((l) => l.position)).toEqual([
      '9',
      'B',
      'Z',
      'a',
    ])
  })

  it('breaks position ties by id', () => {
    expect(
      visibleLists(data([list(3, 'V'), list(1, 'V'), list(2, 'V')])).map(
        (l) => l.id
      )
    ).toEqual([1, 2, 3])
  })

  it('hides archived lists and cards, and cards in other lists', () => {
    const d = data(
      [list(1, 'V'), list(2, 'k', true)],
      [card(1, 1, 'V'), card(2, 1, 'k', true), card(3, 2, 'V')]
    )
    expect(visibleLists(d).map((l) => l.id)).toEqual([1])
    expect(cardsInList(d, ListId(1)).map((c) => c.id)).toEqual([1])
  })

  it('does not reorder the data it was given', () => {
    const lists = [list(1, 'k'), list(2, 'V')]
    visibleLists(data(lists))
    expect(lists.map((l) => l.id)).toEqual([1, 2])
  })

  it('visibleLists: exactly the unarchived lists, in order', () => {
    fc.assert(
      fc.property(cardLists, (lists) => {
        const shown = visibleLists(data(lists))
        expect(ordered(shown)).toBe(true)
        expect(ids(shown)).toEqual(ids(lists.filter((l) => !l.archived)))
      })
    )
  })

  it('cardsInList: exactly the list’s unarchived cards, in order', () => {
    fc.assert(
      fc.property(cards, fc.constantFrom(...listIds), (cs, listId) => {
        const shown = cardsInList(data([], cs), listId)
        expect(ordered(shown)).toBe(true)
        expect(ids(shown)).toEqual(
          ids(cs.filter((c) => c.listId === listId && !c.archived))
        )
      })
    )
  })

  it('endOfLists and endOfList place after every item, archived ones included', () => {
    fc.assert(
      fc.property(
        cardLists,
        cards,
        fc.constantFrom(...listIds),
        (lists, cs, listId) => {
          const d = data(lists, cs)
          const afterLists = endOfLists(d).getOrElse(() => '')
          expect(lists.every((l) => l.position < afterLists)).toBe(true)
          const afterCards = endOfList(d, listId).getOrElse(() => '')
          expect(
            cs
              .filter((c) => c.listId === listId)
              .every((c) => c.position < afterCards)
          ).toBe(true)
        }
      )
    )
  })
})

describe('archived', () => {
  it('archivedLists: the archived lists, in position order', () => {
    const d = data([list(1, 'k', true), list(2, 'V'), list(3, 'V', true)])
    expect(archivedLists(d).map((l) => l.id)).toEqual([3, 1])
  })

  it('archivedLists: exactly the archived lists, in order', () => {
    fc.assert(
      fc.property(cardLists, (lists) => {
        const shown = archivedLists(data(lists))
        expect(ordered(shown)).toBe(true)
        expect(ids(shown)).toEqual(ids(lists.filter((l) => l.archived)))
      })
    )
  })

  it('archivedCards: grouped by list in list order, archived lists included', () => {
    const d = data(
      [list(1, 'k'), list(2, 'V', true), list(3, 't')],
      [
        card(1, 1, 'V', true),
        card(2, 1, 'k'),
        card(3, 1, 'B', true),
        card(4, 2, 'V', true),
        card(5, 3, 'V'),
      ]
    )
    expect(
      archivedCards(d).map((g) => ({
        list: g.list.id,
        cards: g.cards.map((c) => c.id),
      }))
    ).toEqual([
      { list: 2, cards: [4] },
      { list: 1, cards: [3, 1] },
    ])
  })

  it('archivedCards: every archived card in a known list, once, in order', () => {
    fc.assert(
      fc.property(cardLists, cards, (lists, cs) => {
        const groups = archivedCards(data(lists, cs))
        const known = new Set(lists.map((l) => l.id))
        for (const g of groups) {
          expect(g.cards.length).toBeGreaterThan(0)
          expect(ordered(g.cards)).toBe(true)
          expect(g.cards.every((c) => c.listId === g.list.id)).toBe(true)
        }
        expect(ids(groups.flatMap((g) => g.cards))).toEqual(
          ids(cs.filter((c) => c.archived && known.has(c.listId)))
        )
      })
    )
  })
})

describe('isOverdue', () => {
  const due = (d: string | null, archived = false): Card => ({
    ...card(1, 1, 'V', archived),
    due: d,
  })

  it('is overdue only before today', () => {
    expect(isOverdue(due('2026-12-07'), '2026-12-08')).toBe(true)
    expect(isOverdue(due('2026-12-08'), '2026-12-08')).toBe(false)
    expect(isOverdue(due('2026-12-09'), '2026-12-08')).toBe(false)
  })

  it('is never overdue with no due date or when archived', () => {
    expect(isOverdue(due(null), '2026-12-08')).toBe(false)
    expect(isOverdue(due('2026-01-01', true), '2026-12-08')).toBe(false)
  })
})

describe('initials', () => {
  const named = (name: string) => ({
    userId: 1,
    email: MemberId('x@example.com'),
    name,
  })

  it('takes the first and last words, reading "Last, First" as "First Last"', () => {
    expect(initials(named('Herndon, Chris'))).toBe('CH')
    expect(initials(named('Ann Lee'))).toBe('AL')
    expect(initials(named('ann marie lee'))).toBe('AL')
  })

  it('takes one letter from a single word, and the email for a blank name', () => {
    expect(initials(named('Cher'))).toBe('C')
    expect(initials(named('  '))).toBe('X')
  })

  it('is at most two letters', () => {
    fc.assert(
      fc.property(fc.string(), (name) => {
        expect(Array.from(initials(named(name))).length).toBeLessThanOrEqual(2)
      })
    )
  })
})

describe('positionAt', () => {
  const key = fc
    .string({ unit: fc.constantFrom(...DIGITS), minLength: 1, maxLength: 6 })
    .filter(isValidKey)
  /** Distinct valid keys in order, as a container's visible items. */
  const ordered = fc
    .uniqueArray(key, { maxLength: 12 })
    .map((keys) => [...keys].sort().map((position) => ({ position })))

  it('gives a key that lands the item at the index', () => {
    fc.assert(
      fc.property(ordered, fc.nat(), (items, n) => {
        const index = n % (items.length + 1)
        const k = positionAt(items, index).getOrElse((e) => {
          throw new Error(JSON.stringify(e))
        })
        expect(isValidKey(k)).toBe(true)
        const before = items[index - 1]?.position
        const after = items[index]?.position
        if (before !== undefined) expect(before < k).toBe(true)
        if (after !== undefined) expect(k < after).toBe(true)
        const keys = items.map((i) => i.position)
        keys.splice(index, 0, k)
        expect([...keys].sort()).toEqual(keys)
      })
    )
  })

  it('places into an empty container, at the start and at the end', () => {
    expect(positionAt([], 0).isRight()).toBe(true)
    const items = [{ position: 'V' }]
    expect(positionAt(items, 0).getOrElse(() => '')).not.toBe('')
    expect(positionAt(items, 0).getOrElse(() => 'z') < 'V').toBe(true)
    expect(positionAt(items, 1).getOrElse(() => '0') > 'V').toBe(true)
  })

  it('clamps an index outside the container', () => {
    const items = [{ position: 'V' }]
    expect(positionAt(items, -3)).toEqual(positionAt(items, 0))
    expect(positionAt(items, 9)).toEqual(positionAt(items, 1))
  })

  it('fails between two neighbours that share a key', () => {
    const tied = [{ position: 'V' }, { position: 'V' }]
    expect(positionAt(tied, 1).isLeft()).toBe(true)
  })
})
