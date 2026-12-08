/**
 * Sample data for `pnpm dev`: a signed-in person and a few boards, written
 * through the store port so every id and `modified` comes from the store.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type { Member } from '../domain/board.js'
import { MemberId, type BoardId, type ListId } from '../domain/ids.js'
import type {
  BoardStore,
  StoreError,
  StoreResult,
} from '../store/board-store.port.js'

/** The person `pnpm dev` signs in as. */
export const devUser: Member = {
  userId: 7,
  email: MemberId('ann.lee@example.com'),
  name: 'Ann Lee',
}

const bo: Member = {
  userId: 12,
  email: MemberId('bo.park@example.com'),
  name: 'Bo Park',
}

/** Carries a store error out of the seeding steps. */
class Stop {
  constructor(readonly error: StoreError) {}
}

/** The value of a store call, or stop seeding with its error. */
const step = async <A>(io: StoreResult<A>): Promise<A> =>
  (await io.run()).fold(
    (error) => {
      throw new Stop(error)
    },
    (value) => value
  )

/**
 * Fill `store` with sample boards: one with lists, cards and a second member,
 * an empty one, and an archived one that the board list hides.
 */
export const seed = (store: BoardStore): StoreResult<void> =>
  AsyncIO.from(async (): Promise<Either<StoreError, void>> => {
    try {
      const launch = await step(
        store.createBoard({
          title: 'Spring launch',
          description: 'Everything for the April release.',
        })
      )
      await step(
        store.updateBoard(launch.id, { members: [...launch.members, bo] })
      )
      const addList = (boardId: BoardId, title: string, position: string) =>
        step(store.createList({ boardId, title, position }))
      const addCard = (
        boardId: BoardId,
        listId: ListId,
        title: string,
        position: string
      ) => step(store.createCard({ boardId, listId, title, position }))

      const todo = await addList(launch.id, 'To do', 'V')
      const doing = await addList(launch.id, 'Doing', 'k')
      await addList(launch.id, 'Done', 't')
      await addCard(launch.id, todo.id, 'Write release notes', 'V')
      await addCard(launch.id, todo.id, 'Book the launch room', 'k')
      await addCard(launch.id, doing.id, 'Update the help pages', 'V')

      await step(store.createBoard({ title: 'Team admin' }))

      const old = await step(store.createBoard({ title: 'Winter planning' }))
      await step(store.updateBoard(old.id, { archived: true }))
      return Either.right<void, StoreError>(undefined)
    } catch (error) {
      if (error instanceof Stop)
        return Either.left<StoreError, void>(error.error)
      throw error
    }
  })
