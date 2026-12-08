import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  cardsInList,
  endOfList,
  endOfLists,
  visibleLists,
  type Board,
  type BoardData,
  type Card,
  type CardList,
} from '../src/domain/board.js'
import { CardId, ListId, MemberId } from '../src/domain/ids.js'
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
