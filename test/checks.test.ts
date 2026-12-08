import type { Either } from '@b-jones-rfd/func-help'
import { describe, expect, it } from 'vitest'
import type { Member } from '../src/domain/board.js'
import { MemberId } from '../src/domain/ids.js'
import {
  checkAssignees,
  checkListOpen,
  checkMembers,
  removedMembers,
  withoutPeople,
} from '../src/store/checks.js'

const person = (userId: number, name: string): Member => ({
  userId,
  email: MemberId(`${name.toLowerCase()}@example.com`),
  name,
})

const ann = person(7, 'Ann')
const bo = person(12, 'Bo')
const cy = person(15, 'Cy')

const refused = (message: string) => ({ kind: 'invalid', message })

/** The `Left` of `result`, or `null` for a `Right`. */
const leftOf = <L, R>(result: Either<L, R>): L | null =>
  result.fold<L | null>(
    (l) => l,
    () => null
  )

describe('checkAssignees', () => {
  it('passes a patch that leaves assignees alone', () => {
    expect(checkAssignees([bo], undefined, [ann]).isRight()).toBe(true)
  })

  it('passes members, and nobody', () => {
    expect(checkAssignees([], [ann, bo], [ann, bo]).isRight()).toBe(true)
    expect(checkAssignees([bo], [], [ann]).isRight()).toBe(true)
  })

  it('passes keeping an ex-member who is already assigned', () => {
    expect(checkAssignees([bo, ann], [bo], [ann]).isRight()).toBe(true)
    expect(checkAssignees([bo], [bo, ann], [ann]).isRight()).toBe(true)
  })

  it('refuses adding someone who is not a member', () => {
    expect(leftOf(checkAssignees([], [cy], [ann]))).toEqual(
      refused('Only board members can be assigned')
    )
    expect(checkAssignees([bo], [bo, cy], [ann]).isLeft()).toBe(true)
  })

  it('compares people by userId', () => {
    const renamed = { ...ann, name: 'Ann Lee' }
    expect(checkAssignees([], [renamed], [ann]).isRight()).toBe(true)
  })
})

describe('checkListOpen', () => {
  it('passes an open list and refuses an archived one', () => {
    expect(checkListOpen({ archived: false }).isRight()).toBe(true)
    expect(leftOf(checkListOpen({ archived: true }))).toEqual(
      refused('That list is archived')
    )
  })
})

describe('checkMembers', () => {
  it('passes no patch and any non-empty list, and refuses an empty one', () => {
    expect(checkMembers(undefined).isRight()).toBe(true)
    expect(checkMembers([ann]).isRight()).toBe(true)
    expect(leftOf(checkMembers([]))).toEqual(
      refused('A board needs at least one member')
    )
  })
})

describe('removedMembers', () => {
  it('gives the people taken off, by userId', () => {
    expect(removedMembers([ann, bo, cy], [cy, { ...ann, name: 'x' }])).toEqual([
      bo,
    ])
    expect(removedMembers([ann], [ann, bo])).toEqual([])
  })
})

describe('withoutPeople', () => {
  it('drops the removed people, keeping the order of the rest', () => {
    expect(withoutPeople([cy, bo, ann], [bo])).toEqual([cy, ann])
    expect(withoutPeople([bo], [bo, cy])).toEqual([])
  })

  it('is null when none of them is assigned', () => {
    expect(withoutPeople([ann], [bo])).toBe(null)
    expect(withoutPeople([], [bo])).toBe(null)
  })
})
