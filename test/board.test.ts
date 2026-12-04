import { describe, expect, it } from 'vitest'
import { applyAll, boardView, emptyBoard } from '../src/domain/board.js'
import type { Hlc } from '../src/domain/hlc.js'
import { CardId, DeviceId, ListId, MemberId } from '../src/domain/ids.js'
import type { Op, OpBody } from '../src/domain/ops.js'

const ann = MemberId('Ann@Example.com')
const bo = MemberId('bo@example.com')
const todo = ListId('todo')
const doing = ListId('doing')
const c1 = CardId('c1')

const at = (wall: number, device = 'dev-a', counter = 0): Hlc => ({
  wall,
  counter,
  device: DeviceId(device),
})
const op = (body: OpBody, when: Hlc, by: MemberId = ann): Op => ({
  ...body,
  at: when,
  by,
})

const setup: Op[] = [
  op({ kind: 'BoardCreated', title: 'Team board' }, at(1)),
  op({ kind: 'MemberJoined', member: ann, name: 'Ann' }, at(2)),
  op({ kind: 'MemberJoined', member: bo, name: 'Bo' }, at(3, 'dev-b'), bo),
  op({ kind: 'ListCreated', list: todo, title: 'To do', position: 'V' }, at(4)),
  op(
    { kind: 'ListCreated', list: doing, title: 'Doing', position: 'k' },
    at(5)
  ),
  op(
    {
      kind: 'CardCreated',
      card: c1,
      list: todo,
      position: 'V',
      title: 'Write brief',
    },
    at(6)
  ),
]

const view = (extra: Op[] = []) =>
  boardView(applyAll(emptyBoard, [...setup, ...extra]))

describe('board', () => {
  it('normalizes member emails', () => {
    expect(ann).toBe('ann@example.com')
  })

  it('shows lists and cards in position order', () => {
    const v = view()
    expect(v.title).toBe('Team board')
    expect(v.lists.map((l) => l.title)).toEqual(['To do', 'Doing'])
    expect(v.lists[0]?.cards.map((c) => c.title)).toEqual(['Write brief'])
  })

  it('keeps the later of two concurrent edits to the same field', () => {
    const v = view([
      op(
        { kind: 'CardRetitled', card: c1, title: 'From Bo' },
        at(10, 'dev-b'),
        bo
      ),
      op({ kind: 'CardRetitled', card: c1, title: 'From Ann' }, at(9, 'dev-a')),
    ])
    expect(v.lists[0]?.cards[0]?.title).toBe('From Bo')
  })

  it('breaks exact clock ties by device id', () => {
    const v = view([
      op(
        { kind: 'CardRetitled', card: c1, title: 'dev-b wins' },
        at(10, 'dev-b'),
        bo
      ),
      op(
        { kind: 'CardRetitled', card: c1, title: 'dev-a loses' },
        at(10, 'dev-a')
      ),
    ])
    expect(v.lists[0]?.cards[0]?.title).toBe('dev-b wins')
  })

  it('keeps concurrent edits to different fields', () => {
    const v = view([
      op({ kind: 'CardRetitled', card: c1, title: 'Renamed' }, at(10, 'dev-a')),
      op(
        { kind: 'CardDueSet', card: c1, due: '2027-01-15' },
        at(10, 'dev-b'),
        bo
      ),
    ])
    expect(v.lists[0]?.cards[0]).toMatchObject({
      title: 'Renamed',
      due: '2027-01-15',
    })
  })

  it('allows several assignees, and the later of assign and unassign wins per member', () => {
    const v = view([
      op({ kind: 'CardAssigned', card: c1, member: ann }, at(10, 'dev-a')),
      op({ kind: 'CardAssigned', card: c1, member: bo }, at(10, 'dev-b'), bo),
      op(
        { kind: 'CardUnassigned', card: c1, member: ann },
        at(11, 'dev-b'),
        bo
      ),
    ])
    expect(v.lists[0]?.cards[0]?.assignees).toEqual([bo])
  })

  it('moves a card between lists', () => {
    const v = view([
      op({ kind: 'CardMoved', card: c1, list: doing, position: 'V' }, at(10)),
    ])
    expect(v.lists[0]?.cards).toEqual([])
    expect(v.lists[1]?.cards.map((c) => c.id)).toEqual([c1])
  })

  it('hides archived cards and archived lists with their cards', () => {
    expect(
      view([op({ kind: 'CardArchived', card: c1, archived: true }, at(10))])
        .lists[0]?.cards
    ).toEqual([])
    const v = view([
      op({ kind: 'ListArchived', list: todo, archived: true }, at(10)),
    ])
    expect(v.lists.map((l) => l.id)).toEqual([doing])
  })

  it('shows an edit made before its card arrived once the card arrives', () => {
    const early = op(
      { kind: 'CardRetitled', card: CardId('c2'), title: 'Edited' },
      at(20, 'dev-b'),
      bo
    )
    expect(view([early]).lists[0]?.cards.map((c) => c.title)).toEqual([
      'Write brief',
    ])
    const created = op(
      {
        kind: 'CardCreated',
        card: CardId('c2'),
        list: todo,
        position: 'k',
        title: 'Draft',
      },
      at(15, 'dev-b'),
      bo
    )
    expect(view([early, created]).lists[0]?.cards.map((c) => c.title)).toEqual([
      'Write brief',
      'Edited',
    ])
  })

  it('keeps former members so their assignments still have a name', () => {
    const v = view([
      op({ kind: 'CardAssigned', card: c1, member: bo }, at(10)),
      op({ kind: 'MemberLeft', member: bo }, at(11, 'dev-b'), bo),
    ])
    expect(v.members).toEqual([
      { id: ann, name: 'Ann', active: true },
      { id: bo, name: 'Bo', active: false },
    ])
    expect(v.lists[0]?.cards[0]?.assignees).toEqual([bo])
  })
})
