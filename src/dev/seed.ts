/**
 * Sample data for `pnpm dev`: a signed-in person, the site's other users, the
 * site's background images and a few boards, written through the store port
 * so every id, `modified` and `version` comes from the store.
 *
 * The images are small SVGs in `./backgrounds/` (dev fixtures, not company
 * images). Only this module refers to them, and only the dev build imports
 * it, so they stay out of `dist/app`.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type { Member } from '../domain/board.js'
import { ImageId, MemberId, type BoardId, type ListId } from '../domain/ids.js'
import type {
  BoardStore,
  StoreError,
  StoreResult,
} from '../store/board-store.port.js'
import type { MemoryImage } from '../store/memory-store.js'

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

/**
 * The site's other users in `pnpm dev`, for the member picker: pass them to
 * `memoryStore` as `users`. One has a "Last, First" display name, as
 * directory-synced accounts often do.
 */
export const devSiteUsers: readonly Member[] = [
  bo,
  {
    userId: 15,
    email: MemberId('cy.diaz@example.com'),
    name: 'Cy Diaz',
  },
  {
    userId: 21,
    email: MemberId('dee.ito@example.com'),
    name: 'Ito, Dee',
  },
  {
    userId: 30,
    email: MemberId('eli.okafor@example.com'),
    name: 'Eli Okafor',
  },
]

/** A dev image: `href` is the file's URL, which serves as all three of its URLs. */
const devImage = (
  id: number,
  title: string,
  href: string,
  more: Partial<Pick<MemoryImage, 'credit' | 'bytes' | 'archived'>> = {}
): MemoryImage => {
  // No `?v=`: Vite inlines small files as `data:` URLs, where a query would
  // become part of the SVG text and break it.
  const url = href
  return {
    id: ImageId(id),
    title,
    url,
    thumbUrl: url,
    pickerUrl: url,
    credit: more.credit ?? '',
    bytes: more.bytes ?? 2_000,
    version: 1,
    ...(more.archived === undefined ? {} : { archived: more.archived }),
  }
}

/**
 * The site's background images in `pnpm dev`: pass them to `memoryStore` as
 * `images`. One has a credit, one is marked large (its size is made up), and
 * one is archived, so the picker leaves it out.
 */
export const devImages: readonly MemoryImage[] = [
  devImage(
    1,
    'Harbour at dusk',
    new URL('./backgrounds/dusk.svg', import.meta.url).href,
    {
      credit: 'cairn dev fixtures',
    }
  ),
  devImage(
    2,
    'Meadow',
    new URL('./backgrounds/meadow.svg', import.meta.url).href,
    {
      bytes: 2_400_000,
    }
  ),
  devImage(
    3,
    'Contours',
    new URL('./backgrounds/contours.svg', import.meta.url).href
  ),
  devImage(
    4,
    'Lagoon',
    new URL('./backgrounds/lagoon.svg', import.meta.url).href,
    {
      archived: true,
    }
  ),
]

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
 * Fill `store` with sample boards: one with lists, cards (overdue, due today,
 * due later, assigned, archived) and a second member, plus an archived list;
 * an empty board; a board with one card assigned to you and no due date; and
 * an archived board that the board list keeps under **Archived boards**.
 * Spring launch and the archived board have images from {@link devImages}
 * as backgrounds, Office move a colour.
 * `today` (`YYYY-MM-DD`) dates the due-today card, so it is always due soon.
 */
export const seed = (store: BoardStore, today: string): StoreResult<void> =>
  AsyncIO.from(async (): Promise<Either<StoreError, void>> => {
    try {
      const launch = await step(
        store.createBoard({
          title: 'Spring launch',
          description: 'Everything for the April release.',
        })
      )
      await step(
        store.updateBoard(launch.id, {
          members: [...launch.members, bo],
          background: { kind: 'image', id: ImageId(1) },
        })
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
      const parked = await addList(launch.id, 'Parked', 'w')
      const notes = await addCard(
        launch.id,
        todo.id,
        'Write release notes',
        'V'
      )
      await step(
        store.updateCard(notes.id, {
          description: 'One page: what’s new, what changed, known issues.',
          assignees: [devUser, bo],
          due: '2026-03-20',
        })
      )
      const room = await addCard(
        launch.id,
        todo.id,
        'Book the launch room',
        'k'
      )
      await step(
        store.updateCard(room.id, { assignees: [devUser], due: '2099-04-01' })
      )
      const help = await addCard(
        launch.id,
        doing.id,
        'Update the help pages',
        'V'
      )
      await step(store.updateCard(help.id, { assignees: [bo] }))
      const caterer = await addCard(
        launch.id,
        doing.id,
        'Confirm the caterer',
        'n'
      )
      await step(
        store.updateCard(caterer.id, { assignees: [devUser], due: today })
      )
      const swag = await addCard(launch.id, doing.id, 'Order stickers', 'k')
      await step(store.updateCard(swag.id, { archived: true }))
      await addCard(launch.id, parked.id, 'Launch video', 'V')
      await step(store.updateList(parked.id, { archived: true }))

      await step(store.createBoard({ title: 'Team admin' }))

      const office = await step(store.createBoard({ title: 'Office move' }))
      await step(
        store.updateBoard(office.id, {
          background: { kind: 'color', key: 'teal' },
        })
      )
      const officeTodo = await addList(office.id, 'To do', 'V')
      const licence = await addCard(
        office.id,
        officeTodo.id,
        'Renew the design tool licence',
        'V'
      )
      await step(store.updateCard(licence.id, { assignees: [devUser] }))

      const old = await step(store.createBoard({ title: 'Winter planning' }))
      await step(
        store.updateBoard(old.id, {
          archived: true,
          background: { kind: 'image', id: ImageId(3) },
        })
      )
      return Either.right<void, StoreError>(undefined)
    } catch (error) {
      if (error instanceof Stop)
        return Either.left<StoreError, void>(error.error)
      throw error
    }
  })
