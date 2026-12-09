import { flattenSubs, type Teardown } from '@b-jones-rfd/tea-set'
import { NO_BACKGROUND } from '../../src/domain/background.js'
import { describe, expect, it } from 'vitest'
import type { Model, Msg } from '../../src/app/program.js'
import {
  MINE_POLL_MS,
  POLL_MS,
  RETRY_MS,
  every,
  subscriptions,
  visibility,
  type Page,
} from '../../src/app/subs.js'
import type { Board, Member } from '../../src/domain/board.js'
import { BoardId, MemberId } from '../../src/domain/ids.js'

/** A page whose visibility and timers the test drives. */
const fakePage = () => {
  const listeners = new Set<() => void>()
  const timers = new Map<number, () => void>()
  const state = { visibility: 'visible' }
  const page: Page = {
    document: {
      get visibilityState() {
        return state.visibility
      },
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
    },
    every: (ms, tick): Teardown => {
      timers.set(ms, tick)
      return () => void timers.delete(ms)
    },
  }
  const setVisibility = (value: string) => {
    state.visibility = value
    for (const listener of listeners) listener()
  }
  return { page, listeners, timers, setVisibility }
}

const ann: Member = {
  userId: 7,
  email: MemberId('ann@example.com'),
  name: 'Ann',
}

const theBoard: Board = {
  id: BoardId(1),
  title: 'Plans',
  description: '',
  members: [ann],
  archived: false,
  background: NO_BACKGROUND,
  modified: '2026-12-08T00:00:00.000Z',
  version: 1,
}

const boards = (visible: boolean, failures = 0): Model => ({
  screen: 'boards',
  user: ann,
  boards: [theBoard],
  due: null,
  counting: false,
  countAge: 0,
  busy: false,
  error: null,
  visible,
  polling: false,
  failures,
  images: [],
  loadingImages: false,
})

const board = (visible: boolean, failures = 0): Model => ({
  screen: 'board',
  user: ann,
  data: { board: theBoard, lists: [], cards: [] },
  cursor: theBoard.modified,
  today: '2026-12-08',
  openCard: null,
  panel: null,
  siteUsers: null,
  saving: [],
  removing: null,
  pollAgain: false,
  back: 'boards',
  busy: false,
  error: null,
  visible,
  polling: false,
  failures,
  images: [],
  loadingImages: false,
})

const mine = (visible: boolean, failures = 0): Model => ({
  screen: 'mine',
  user: ann,
  cards: [],
  today: '2026-12-08',
  opening: null,
  busy: false,
  error: null,
  visible,
  polling: false,
  failures,
  images: [],
  loadingImages: false,
})

/** Each source's key and params. */
const sources = (model: Model) =>
  flattenSubs(subscriptions(fakePage().page, model)).map((s) => [
    s.key,
    s.params,
  ])

describe('subscriptions', () => {
  it('only watches visibility while loading or hidden', () => {
    const only = [['page/visibility', null]]
    expect(
      sources({
        screen: 'loading',
        visible: true,
        error: null,
        images: [],
        loadingImages: false,
      })
    ).toEqual(only)
    expect(sources(boards(false))).toEqual(only)
    expect(sources(mine(false))).toEqual(only)
    expect(sources(board(false))).toEqual(only)
  })

  it('ticks every POLL_MS while visible on the board list or a board', () => {
    const ticking = [
      ['page/visibility', null],
      ['time/every', POLL_MS],
    ]
    expect(sources(boards(true))).toEqual(ticking)
    expect(sources(board(true))).toEqual(ticking)
    expect(sources(board(true, 1))).toEqual(ticking)
  })

  it('ticks every RETRY_MS after two failures in a row', () => {
    const retrying = [
      ['page/visibility', null],
      ['time/every', RETRY_MS],
    ]
    expect(sources(boards(true, 2))).toEqual(retrying)
    expect(sources(board(true, 5))).toEqual(retrying)
  })

  it('ticks every MINE_POLL_MS on My cards, failing or not', () => {
    const slow = [
      ['page/visibility', null],
      ['time/every', MINE_POLL_MS],
    ]
    expect(sources(mine(true))).toEqual(slow)
    expect(sources(mine(true, 5))).toEqual(slow)
  })
})

describe('visibility', () => {
  it('reports at start and on every change, and stops listening on teardown', () => {
    const { page, listeners, setVisibility } = fakePage()
    const seen: Msg[] = []
    const [source] = flattenSubs(visibility(page))
    if (source === undefined) throw new Error('no source')
    const stop = source.start(source.params, (msg: Msg) => seen.push(msg))
    setVisibility('hidden')
    setVisibility('visible')
    expect(seen).toEqual([
      { kind: 'VisibilityChanged', visible: true },
      { kind: 'VisibilityChanged', visible: false },
      { kind: 'VisibilityChanged', visible: true },
    ])
    stop()
    expect(listeners.size).toBe(0)
  })
})

describe('every', () => {
  it('sends PollTick on each tick at its interval, until torn down', () => {
    const { page, timers } = fakePage()
    const seen: Msg[] = []
    const [source] = flattenSubs(every(page, POLL_MS))
    if (source === undefined) throw new Error('no source')
    const stop = source.start(source.params, (msg: Msg) => seen.push(msg))
    timers.get(POLL_MS)?.()
    timers.get(POLL_MS)?.()
    expect(seen).toEqual([{ kind: 'PollTick' }, { kind: 'PollTick' }])
    stop()
    expect(timers.size).toBe(0)
  })
})
