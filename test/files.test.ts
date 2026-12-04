import { describe, expect, it } from 'vitest'
import { applyAll, emptyBoard } from '../src/domain/board.js'
import { DeviceId, MemberId } from '../src/domain/ids.js'
import type { Op } from '../src/domain/ops.js'
import {
  completeLines,
  decodeLines,
  decodeSnapshot,
  encodeSnapshot,
  opLine,
  parseName,
} from '../src/sync/files.js'

const op: Op = {
  kind: 'BoardCreated',
  title: 'Board',
  at: { wall: 5, counter: 0, device: DeviceId('dev-a') },
  by: MemberId('ann@example.com'),
}

describe('file names', () => {
  it.each([
    ['seg-000001.jsonl', { type: 'segment', seq: 1 }],
    ['snap-000042.json', { type: 'snapshot', seq: 42 }],
    ['seg-1234567.jsonl', { type: 'segment', seq: 1234567 }],
    ['snap-000042.json.tmp-1f2e', null],
    ['seg-000001.json', null],
    ['.DS_Store', null],
  ])('%s', (name, expected) => {
    expect(parseName(name)).toEqual(expected)
  })
})

describe('segment lines', () => {
  it('leaves a last line without its newline for next time', () => {
    expect(completeLines('')).toEqual([])
    expect(completeLines('{"a"')).toEqual([])
    expect(completeLines('one\ntwo')).toEqual(['one'])
    expect(completeLines('one\ntwo\n')).toEqual(['one', 'two'])
  })

  it('skips and reports bad lines, keeping the good ones', () => {
    const lines = completeLines(
      `${opLine(op)}not json\n{"kind":"Nope"}\n${opLine(op)}`
    )
    const { ops, errors } = decodeLines('seg-000001.jsonl', lines, 0)
    expect(ops).toEqual([op, op])
    expect(errors.map((e) => [e.line, e.error.kind])).toEqual([
      [2, 'InvalidJson'],
      [3, 'DecodeError'],
    ])
  })

  it('starts at the given line', () => {
    const lines = completeLines(`${opLine(op)}${opLine(op)}`)
    expect(decodeLines('f', lines, 1).ops).toHaveLength(1)
  })
})

describe('snapshot files', () => {
  it('round-trip', () => {
    const snapshot = {
      device: DeviceId('dev-a'),
      seq: 3,
      clock: op.at,
      vector: new Map([
        [DeviceId('dev-a'), { seq: 4, lines: 0 }],
        [DeviceId('dev-b'), { seq: 2, lines: 7 }],
      ]),
      state: applyAll(emptyBoard, [op]),
    }
    expect(
      decodeSnapshot(encodeSnapshot(snapshot)).getOrElse((e) => {
        throw new Error(JSON.stringify(e))
      })
    ).toEqual(snapshot)
  })

  it('refuses other formats and versions', () => {
    expect(decodeSnapshot('{').isLeft()).toBe(true)
    expect(
      decodeSnapshot('{"format":"cairn-snapshot","version":2}').isLeft()
    ).toBe(true)
  })
})
