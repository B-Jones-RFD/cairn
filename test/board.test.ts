import fc from 'fast-check'
import { NO_BACKGROUND } from '../src/domain/background.js'
import { describe, expect, it } from 'vitest'
import {
  addDays,
  applyChanges,
  archivedCards,
  assignedCards,
  dueCount,
  dueStatus,
  groupByDue,
  type AssignedCard,
  assignedCount,
  archivedLists,
  cardsInList,
  endOfList,
  endOfLists,
  firstLast,
  initials,
  isOverdue,
  newestModified,
  MAX_DROP_KEY_LENGTH,
  placeDrop,
  positionAt,
  visibleLists,
  type Placed,
  type Rebalance,
  type Board,
  type BoardChanges,
  type BoardData,
  type Card,
  type CardList,
} from '../src/domain/board.js'
import { BoardId, CardId, ListId, MemberId } from '../src/domain/ids.js'
import { DIGITS, isValidKey } from '../src/domain/position.js'
import { board, cardLists, cards, listIds, position } from './arbitraries.js'

const theBoard: Board = {
  id: board,
  title: 'Plans',
  description: '',
  members: [],
  archived: false,
  background: NO_BACKGROUND,
  modified: '2026-01-01T00:00:00.000Z',
  version: 1,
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
  version: 1,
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
  version: 1,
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

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-08', 1)).toBe('2026-12-09')
    expect(addDays('2026-04-30', 1)).toBe('2026-05-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('knows leap days, century rules included', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01')
    expect(addDays('2100-02-28', 1)).toBe('2100-03-01')
    expect(addDays('2000-02-28', 1)).toBe('2000-02-29')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })

  it('keeps four-digit years below 1000', () => {
    expect(addDays('0099-12-31', 1)).toBe('0100-01-01')
  })

  /**
   * A date from year 2 to 9997, as `YYYY-MM-DD`: 400 days either way stays
   * within four-digit years, where `toISOString` writes the same form.
   */
  const date = fc
    .date({
      min: new Date('0002-02-01T00:00:00Z'),
      max: new Date('9997-01-01T00:00:00Z'),
      noInvalidDate: true,
    })
    .map((d) => d.toISOString().slice(0, 10))
  const days = fc.integer({ min: -400, max: 400 })

  it('agrees with UTC calendar arithmetic', () => {
    fc.assert(
      fc.property(date, days, (d, n) => {
        const utc = new Date(`${d}T00:00:00Z`)
        utc.setUTCDate(utc.getUTCDate() + n)
        expect(addDays(d, n)).toBe(utc.toISOString().slice(0, 10))
      })
    )
  })

  it('has 0 as identity and composes by adding', () => {
    fc.assert(
      fc.property(date, days, days, (d, a, b) => {
        expect(addDays(d, 0)).toBe(d)
        expect(addDays(addDays(d, a), b)).toBe(addDays(d, a + b))
      })
    )
  })
})

describe('dueStatus', () => {
  const due = (d: string | null, archived = false): Card => ({
    ...card(1, 1, 'V', archived),
    due: d,
  })
  const today = '2026-12-31'

  it('is overdue before today, due soon today and tomorrow, and later after', () => {
    expect(dueStatus(due('2026-12-30'), today)).toBe('overdue')
    expect(dueStatus(due('2026-12-31'), today)).toBe('due-soon')
    expect(dueStatus(due('2027-01-01'), today)).toBe('due-soon')
    expect(dueStatus(due('2027-01-02'), today)).toBe('later')
  })

  it('is none with no due date or when archived', () => {
    expect(dueStatus(due(null), today)).toBe('none')
    expect(dueStatus(due('2026-12-30', true), today)).toBe('none')
    expect(dueStatus(due('2026-12-31', true), today)).toBe('none')
  })

  it('is overdue exactly when isOverdue says so', () => {
    fc.assert(
      fc.property(cards, (cs) => {
        for (const c of cs)
          expect(dueStatus(c, today) === 'overdue').toBe(isOverdue(c, today))
      })
    )
  })
})

describe('assignedCards, groupByDue and dueCount', () => {
  const dee = { userId: 4, email: MemberId('dee@example.com'), name: 'Dee' }
  const eve = { userId: 5, email: MemberId('eve@example.com'), name: 'Eve' }
  const today = '2026-12-08'

  it('keeps only the user’s unarchived cards in unarchived lists, by userId', () => {
    const d = data(
      [list(1, 'V'), list(2, 'k', true)],
      [
        { ...card(1, 1, 'G'), assignees: [{ ...dee, name: 'D' }] },
        { ...card(2, 1, 'O'), assignees: [eve, dee] },
        { ...card(3, 1, 'V'), assignees: [eve] },
        { ...card(4, 1, 'k', true), assignees: [dee] },
        { ...card(5, 2, 'V'), assignees: [dee] },
        { ...card(6, 9, 'V'), assignees: [dee] },
      ]
    )
    expect(assignedCards(d, dee).map((a) => [a.card.id, a.list.id])).toEqual([
      [1, 1],
      [2, 1],
    ])
    expect(assignedCards(d, dee)[0]?.board).toBe(theBoard)
    expect(
      assignedCards({ ...d, board: { ...theBoard, archived: true } }, dee)
    ).toEqual([])
  })

  /** A card due `due` on a board titled `boardTitle`, at list and card positions. */
  const at = (
    id: number,
    due: string | null,
    boardTitle: string,
    listPosition = 'V',
    cardPosition = 'V',
    listId = id
  ): AssignedCard => ({
    board: {
      ...theBoard,
      id: BoardId(boardTitle.charCodeAt(0)),
      title: boardTitle,
    },
    list: list(listId, listPosition),
    card: { ...card(id, listId, cardPosition), due },
  })

  it('groups overdue, due soon, later and no due date, in that order, leaving out empty groups', () => {
    const groups = groupByDue(
      [
        at(1, null, 'A'),
        at(2, '2026-12-20', 'A'),
        at(3, '2026-12-09', 'A'),
        at(4, '2026-12-01', 'A'),
      ],
      today
    )
    expect(
      groups.map((g) => [g.status, g.cards.map((c) => c.card.id)])
    ).toEqual([
      ['overdue', [4]],
      ['due-soon', [3]],
      ['later', [2]],
      ['none', [1]],
    ])
    expect(groupByDue([at(1, null, 'A')], today).map((g) => g.status)).toEqual([
      'none',
    ])
    expect(groupByDue([], today)).toEqual([])
  })

  it('sorts a group by due date, then board title, then list position, then card position', () => {
    const groups = groupByDue(
      [
        at(1, '2026-12-08', 'B'),
        at(2, '2026-12-09', 'A'),
        at(3, '2026-12-08', 'A', 'k'),
        at(4, '2026-12-08', 'A', 'G', 'k', 9),
        at(5, '2026-12-08', 'A', 'G', 'G', 9),
      ],
      today
    )
    expect(groups.map((g) => g.cards.map((c) => c.card.id))).toEqual([
      [5, 4, 3, 1, 2],
    ])
  })

  it('counts overdue and due-soon cards', () => {
    expect(
      dueCount(
        [
          at(1, '2026-12-01', 'A'),
          at(2, '2026-12-08', 'A'),
          at(3, '2026-12-09', 'A'),
          at(4, '2026-12-10', 'A'),
          at(5, null, 'A'),
        ],
        today
      )
    ).toBe(3)
  })
})

describe('assignedCount', () => {
  it('counts the cards a member is assigned to, archived ones included, by userId', () => {
    const dee = { userId: 4, email: MemberId('dee@example.com'), name: 'Dee' }
    const eve = { userId: 5, email: MemberId('eve@example.com'), name: 'Eve' }
    const d = data(
      [list(1, 'V')],
      [
        { ...card(1, 1, 'G'), assignees: [dee, eve] },
        { ...card(2, 1, 'O', true), assignees: [{ ...dee, name: 'D' }] },
        { ...card(3, 1, 'V'), assignees: [eve] },
        card(4, 1, 'k'),
      ]
    )
    expect(assignedCount(d, dee)).toBe(2)
    expect(assignedCount(d, eve)).toBe(2)
    expect(assignedCount(data([]), dee)).toBe(0)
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

  /** `initials` as it was before it shared `nameParts`, to check it hasn't changed. */
  const oldInitials = (member: { name: string; email: string }): string => {
    const [last = '', first = ''] = member.name.includes(',')
      ? member.name.split(',', 2)
      : ['', member.name]
    const words = `${first} ${last}`.trim().split(/\s+/).filter(Boolean)
    const letter = (word: string | undefined): string =>
      Array.from(Array.from(word ?? '')[0]?.toUpperCase() ?? '')[0] ?? ''
    if (words.length === 0) return letter(member.email)
    return words.length === 1
      ? letter(words[0])
      : letter(words[0]) + letter(words[words.length - 1])
  }

  it('gives the same letters as before it shared nameParts', () => {
    const name = fc.oneof(
      fc.string(),
      fc.string({ unit: fc.constantFrom('a', 'B', ',', ' ', '\t', 'ß') })
    )
    fc.assert(
      fc.property(name, (n) => {
        expect(initials(named(n))).toBe(oldInitials(named(n)))
      })
    )
    expect(initials(named('Lee,,John'))).toBe('L')
    expect(initials(named('Smith, Jr., John'))).toBe('JS')
  })
})

describe('firstLast', () => {
  const named = (name: string) => ({
    userId: 1,
    email: MemberId('dee@example.com'),
    name,
  })

  it('shows "Last, First" as "First Last"', () => {
    expect(firstLast(named('Ito, Dee'))).toBe('Dee Ito')
    expect(firstLast(named('Herndon, Chris A.'))).toBe('Chris A. Herndon')
    expect(firstLast(named('  Lee ,  Ann '))).toBe('Ann Lee')
  })

  it('shows a name with no comma as it is', () => {
    expect(firstLast(named('Ann Lee'))).toBe('Ann Lee')
  })

  it('splits on the first comma only', () => {
    expect(firstLast(named('Smith, Jr., John'))).toBe('Jr., John Smith')
  })

  it('keeps a lone last name, and falls back to the email for a blank name', () => {
    expect(firstLast(named('Lee,'))).toBe('Lee')
    expect(firstLast(named(''))).toBe('dee@example.com')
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

describe('applyChanges', () => {
  const at = (second: number) =>
    new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString()
  const changes = (c: Partial<Omit<BoardChanges, 'cursor'>>): BoardChanges => ({
    board: null,
    lists: [],
    cards: [],
    cursor: at(59),
    ...c,
  })
  const base = data(
    [{ ...list(1, '1'), version: 3 }],
    [{ ...card(1, 1, '1'), version: 3 }]
  )

  it('replaces a list or card when the incoming version is higher', () => {
    const l = { ...list(1, '1'), title: 'higher', version: 4 }
    const c = { ...card(1, 1, '1'), title: 'higher', version: 4 }
    const next = applyChanges(base, changes({ lists: [l], cards: [c] }))
    expect(next.lists).toEqual([l])
    expect(next.cards).toEqual([c])
  })

  it('keeps the copy shown when the incoming version is equal or lower', () => {
    const equal = { ...card(1, 1, '1'), title: 'equal', version: 3 }
    const lower = { ...list(1, '1'), title: 'lower', version: 2 }
    const next = applyChanges(base, changes({ lists: [lower], cards: [equal] }))
    expect(next).toEqual(base)
  })

  it('orders by version, not by modified', () => {
    // Same second, lower version: the pre-save copy a poll can bring back.
    const stale = { ...card(1, 1, '1'), title: 'stale', version: 2 }
    expect(applyChanges(base, changes({ cards: [stale] })).cards).toEqual(
      base.cards
    )
    // An earlier modified with a higher version still wins.
    const later = {
      ...card(1, 1, '1'),
      title: 'later',
      modified: at(-5),
      version: 4,
    }
    expect(applyChanges(base, changes({ cards: [later] })).cards).toEqual([
      later,
    ])
  })

  it('adds lists and cards with unknown ids', () => {
    const newList = list(2, '2')
    const newCard = card(5, 2, '1')
    const next = applyChanges(
      base,
      changes({ lists: [newList], cards: [newCard] })
    )
    expect(next.lists.map((l) => l.id)).toEqual([1, 2])
    expect(next.cards.map((c) => c.id)).toEqual([1, 5])
  })

  it('replaces the board on a higher version, and ignores an equal or lower one or another board', () => {
    const shown = data([], [])
    const higher = { ...theBoard, title: 'Renamed', version: 2 }
    expect(applyChanges(shown, changes({ board: higher })).board).toEqual(
      higher
    )
    const equal = { ...theBoard, title: 'Same write' }
    expect(applyChanges(shown, changes({ board: equal })).board).toEqual(
      theBoard
    )
    const other = { ...higher, id: BoardId(99), version: 9 }
    expect(applyChanges(shown, changes({ board: other })).board).toEqual(
      theBoard
    )
  })

  const boardAt = fc
    .tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 0, max: 99 }))
    .map(([v, n]): Board => ({
      ...theBoard,
      title: `B${v}.${n}`,
      version: v,
    }))
  const someData = fc
    .tuple(boardAt, cardLists, cards)
    .map(([b, ls, cs]): BoardData => ({ board: b, lists: ls, cards: cs }))
  const someChanges = fc
    .tuple(fc.option(boardAt), cardLists, cards)
    .map(([b, ls, cs]) => changes({ board: b, lists: ls, cards: cs }))

  it('is idempotent', () => {
    fc.assert(
      fc.property(someData, someChanges, (d, c) => {
        const once = applyChanges(d, c)
        expect(applyChanges(once, c)).toEqual(once)
      })
    )
  })

  it('never goes back to a lower version, and loses no id', () => {
    fc.assert(
      fc.property(someData, someChanges, (d, c) => {
        const next = applyChanges(d, c)
        expect(next.board.version).toBeGreaterThanOrEqual(d.board.version)
        for (const before of [...d.lists, ...c.lists]) {
          const after = next.lists.find((l) => l.id === before.id)
          expect(after?.version).toBeGreaterThanOrEqual(before.version)
        }
        for (const before of [...d.cards, ...c.cards]) {
          const after = next.cards.find((x) => x.id === before.id)
          expect(after?.version).toBeGreaterThanOrEqual(before.version)
        }
        expect(new Set(next.cards.map((x) => x.id)).size).toBe(
          next.cards.length
        )
      })
    )
  })

  it('ends with the highest version of each item, whatever order changes arrive in', () => {
    const highest = <T extends { id: number; version: number }>(
      items: readonly T[]
    ): Map<number, number> => {
      const out = new Map<number, number>()
      for (const x of items)
        out.set(x.id, Math.max(out.get(x.id) ?? 0, x.version))
      return out
    }
    const versions = <T extends { id: number; version: number }>(
      items: readonly T[]
    ): Map<number, number> => new Map(items.map((x) => [x.id, x.version]))
    fc.assert(
      fc.property(
        someData,
        fc.array(someChanges, { maxLength: 4 }).chain((bs) =>
          fc.tuple(
            fc.constant(bs),
            fc.shuffledSubarray(bs, {
              minLength: bs.length,
              maxLength: bs.length,
            })
          )
        ),
        (d, [batches, shuffled]) => {
          const inOrder = batches.reduce(applyChanges, d)
          const reordered = shuffled.reduce(applyChanges, d)
          const allLists = [d.lists, ...batches.map((c) => c.lists)].flat()
          const allCards = [d.cards, ...batches.map((c) => c.cards)].flat()
          for (const result of [inOrder, reordered]) {
            expect(versions(result.lists)).toEqual(highest(allLists))
            expect(versions(result.cards)).toEqual(highest(allCards))
            expect(result.board.version).toBe(
              Math.max(
                d.board.version,
                ...batches.map((c) => c.board?.version ?? 0)
              )
            )
          }
        }
      )
    )
  })
})

describe('newestModified', () => {
  const at = (second: number) =>
    new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString()
  const withTimes = (b: number, l: number, c: number): BoardData => ({
    board: { ...theBoard, modified: at(b) },
    lists: [{ ...list(1, '1'), modified: at(l) }],
    cards: [{ ...card(1, 1, '1'), modified: at(c) }],
  })

  it('is the newest of the board, its lists and its cards', () => {
    expect(newestModified(withTimes(9, 1, 2))).toBe(at(9))
    expect(newestModified(withTimes(1, 9, 2))).toBe(at(9))
    expect(newestModified(withTimes(1, 2, 9))).toBe(at(9))
  })

  it('is the board’s on an empty board', () => {
    expect(newestModified(data([]))).toBe(theBoard.modified)
  })
})

describe('placeDrop', () => {
  const byKey = (a: Placed, b: Placed) =>
    a.position < b.position ? -1 : a.position > b.position ? 1 : a.id - b.id
  const ok = (result: ReturnType<typeof placeDrop>): Rebalance =>
    result.getOrElse((e) => {
      throw new Error(JSON.stringify(e))
    })

  it('gives one key when there is room', () => {
    const all = [
      { id: 1, position: 'G' },
      { id: 2, position: 'V' },
    ]
    expect(ok(placeDrop(all, all, 9, 1))).toEqual({
      kind: 'single',
      position: 'O',
    })
  })

  it('places a single key clear of an archived item between the visible neighbours', () => {
    const all = [
      { id: 1, position: 'G' },
      { id: 2, position: 'O' },
      { id: 3, position: 'V' },
    ]
    const visible = [all[0]!, all[2]!]
    // Between G and V alone, the key would be O: the archived item's key.
    const result = ok(placeDrop(all, visible, 9, 1))
    expect(result.kind).toBe('single')
    expect(result.position > 'G' && result.position < 'O').toBe(true)
  })

  it('rebalances between tied neighbours', () => {
    const all = [
      { id: 1, position: 'V' },
      { id: 2, position: 'V' },
    ]
    const result = ok(placeDrop(all, all, 9, 1))
    expect(result.kind).toBe('rebalance')
  })

  it('rebalances when the key would be too long', () => {
    const before = 'V'.repeat(MAX_DROP_KEY_LENGTH)
    const all = [
      { id: 1, position: before },
      { id: 2, position: before + '1' },
    ]
    expect(positionAt(all, 1).isRight()).toBe(true)
    const result = ok(placeDrop(all, all, 9, 1))
    expect(result.kind).toBe('rebalance')
    expect(result.position.length).toBeLessThanOrEqual(MAX_DROP_KEY_LENGTH)
  })

  /** A container: items with tie-prone keys, some archived, and a dragged item. */
  const container = fc
    .uniqueArray(
      fc.record({
        id: fc.integer({ min: 1, max: 60 }),
        position: fc.oneof(
          position,
          fc.constant('V'.repeat(MAX_DROP_KEY_LENGTH))
        ),
        archived: fc.boolean(),
      }),
      { selector: (i) => i.id, maxLength: 25 }
    )
    .chain((items) =>
      fc.record({
        items: fc.constant(items),
        dragged: fc.oneof(
          fc.constant(100),
          ...(items.length === 0
            ? []
            : [fc.constantFrom(...items.map((i) => i.id))])
        ),
        index: fc.integer({ min: -2, max: 30 }),
      })
    )

  it('never gives a single key equal to any key in the container, archived ones included', () => {
    fc.assert(
      fc.property(container, ({ items, dragged, index }) => {
        const visible = items.filter((i) => !i.archived).sort(byKey)
        const result = ok(placeDrop(items, visible, dragged, index))
        if (result.kind !== 'single') return
        for (const item of items)
          if (item.id !== dragged)
            expect(item.position).not.toBe(result.position)
        // And it still shows at `index` among the visible items.
        const shown = visible.filter((i) => i.id !== dragged)
        const at = Math.max(0, Math.min(index, shown.length))
        const before = shown[at - 1]
        const after = shown[at]
        if (before !== undefined)
          expect(before.position < result.position).toBe(true)
        if (after !== undefined)
          expect(result.position < after.position).toBe(true)
      })
    )
  })

  it('always places the dragged item at the index, keeping every other order', () => {
    fc.assert(
      fc.property(container, ({ items, dragged, index }) => {
        const all = items
        const visible = items.filter((i) => !i.archived).sort(byKey)
        const result = ok(placeDrop(all, visible, dragged, index))
        expect(isValidKey(result.position)).toBe(true)
        expect(result.position.length).toBeLessThanOrEqual(MAX_DROP_KEY_LENGTH)
        const others = all.filter((i) => i.id !== dragged)
        const shown = visible.filter((i) => i.id !== dragged)
        const at = Math.max(0, Math.min(index, shown.length))
        const fresh = others.map((i) => ({
          ...i,
          position:
            result.kind === 'rebalance'
              ? (result.positions.get(i.id) ?? i.position)
              : i.position,
        }))
        const after = [
          ...fresh,
          { id: dragged, position: result.position, archived: false },
        ].sort(byKey)
        // The dragged item shows at `index` among the visible ones.
        const shownAfter = after.filter((i) => !i.archived).map((i) => i.id)
        const expected = shown.map((i) => i.id)
        expected.splice(at, 0, dragged)
        expect(shownAfter).toEqual(expected)
        if (result.kind === 'single') return
        // Every other item keeps its order, archived ones included, and no
        // two keys tie any more.
        expect(after.filter((i) => i.id !== dragged).map((i) => i.id)).toEqual(
          [...others].sort(byKey).map((i) => i.id)
        )
        expect(new Set(after.map((i) => i.position)).size).toBe(after.length)
        // Only changed keys are listed.
        for (const [id, key] of result.positions)
          expect(others.find((i) => i.id === id)?.position).not.toBe(key)
      })
    )
  })
})
