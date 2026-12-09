import type { Dispatch } from '@b-jones-rfd/tea-set'
import {
  DndContext,
  DragOverlay,
  useDroppable,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
} from '@dnd-kit/core'
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { cn } from 'cn'
import {
  ArchiveIcon,
  ArrowLeftIcon,
  EllipsisIcon,
  GripVerticalIcon,
  ImageIcon,
  UsersIcon,
} from 'lucide-react'
import { useState } from 'react'

import { colorClass, cssUrl } from '@/app/backgrounds'
import { CairnMark } from '@/app/components/CairnMark'
import { Button } from '@/app/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/app/components/ui/dropdown-menu'
import type { BoardScreen, Msg } from '@/app/program'
import { ArchiveBoardDialog } from '@/app/views/ArchiveBoardDialog'
import { ArchivedPanel } from '@/app/views/ArchivedPanel'
import { BackgroundDialog } from '@/app/views/BackgroundDialog'
import { CardDialog } from '@/app/views/CardDialog'
import { CardPreview, CardTile } from '@/app/views/CardTile'
import { InlineText } from '@/app/views/InlineText'
import { MembersDialog } from '@/app/views/MembersDialog'
import { TextForm } from '@/app/views/TextForm'
import {
  cardKey,
  cardsKey,
  listKey,
  useBoardDnd,
} from '@/app/views/useBoardDnd'
import { resolveBackground, type ResolvedBackground } from '@/domain/background'
import {
  cardsInList,
  visibleLists,
  type Card,
  type CardList,
} from '@/domain/board'

/**
 * One board: its background, its header (title, description, background,
 * members, archived items, archiving the board), its lists and cards, and
 * whichever dialog is open. Cards and lists drag to reorder (cards also
 * between lists), except while the board is busy or a dialog is open. Over
 * an image, the lists and the add-list box sit on translucent, blurred
 * panels; the header stays on the image, its title and description given a
 * glow in the page colour (and the image is dimmed in Dark) so they read.
 */
export function BoardView({
  model,
  libraryUrl,
  dispatch,
}: {
  model: BoardScreen
  /** The backgrounds library's page, for the background dialog's link. */
  libraryUrl: string
  dispatch: Dispatch<Msg>
}) {
  const { data, busy, today } = model
  const { board } = data
  const backdrop = resolveBackground(board.background, model.images ?? [])
  const onImage = backdrop.kind === 'image'
  const saving = model.saving.length > 0
  const [confirming, setConfirming] = useState(false)
  const openCard =
    model.openCard === null
      ? undefined
      : data.cards.find((c) => c.id === model.openCard)
  const locked =
    busy || openCard !== undefined || model.panel !== null || confirming
  const dnd = useBoardDnd(data, locked, dispatch)
  const lists = visibleLists(data)
  const cardsById = new Map(data.cards.map((c) => [c.id, c]))
  const dragged = dnd.dragging
  const draggedCard =
    dragged?.kind === 'card' ? cardsById.get(dragged.id) : undefined

  return (
    <div className='flex h-full flex-col gap-4'>
      <BoardBackdrop backdrop={backdrop} />
      <header className='flex items-start gap-3'>
        <Button
          variant='ghost'
          size='icon'
          aria-label={
            model.back === 'mine' ? 'Back to my cards' : 'Back to boards'
          }
          disabled={busy || saving}
          onClick={() => dispatch({ kind: 'BackRequested' })}
        >
          <ArrowLeftIcon />
        </Button>
        <div
          className={cn(
            'flex min-w-0 flex-1 flex-col items-start gap-0.5',
            onImage &&
              '[text-shadow:0_0_2px_var(--background),0_0_8px_var(--background)]'
          )}
        >
          <div className='flex max-w-full items-center gap-2'>
            <CairnMark className='size-6' />
            <InlineText
              value={board.title}
              label='Board title'
              disabled={busy}
              className='text-xl font-semibold'
              onSave={(title) =>
                dispatch({ kind: 'BoardEdited', patch: { title } })
              }
            />
            {board.archived ? (
              <span className='shrink-0 rounded-md border px-1.5 text-xs text-muted-foreground'>
                Archived
              </span>
            ) : null}
          </div>
          <InlineText
            value={board.description}
            label='Board description'
            placeholder='Add a description'
            disabled={busy}
            className='text-sm text-muted-foreground'
            onSave={(description) =>
              dispatch({ kind: 'BoardEdited', patch: { description } })
            }
          />
        </div>
        <div className='flex items-center gap-1'>
          <Button
            variant='outline'
            onClick={() =>
              dispatch({ kind: 'PanelOpened', panel: 'background' })
            }
          >
            <ImageIcon data-icon='inline-start' />
            Background
          </Button>
          <Button
            variant='outline'
            onClick={() => dispatch({ kind: 'PanelOpened', panel: 'members' })}
          >
            <UsersIcon data-icon='inline-start' />
            Members ({board.members.length})
          </Button>
          <Button
            variant='outline'
            onClick={() => dispatch({ kind: 'PanelOpened', panel: 'archived' })}
          >
            <ArchiveIcon data-icon='inline-start' />
            Archived
          </Button>
          <Button
            variant='destructive'
            disabled={busy || saving}
            onClick={() => setConfirming(true)}
          >
            Archive board
          </Button>
        </div>
      </header>

      <DndContext {...dnd.context}>
        <div className='flex flex-1 items-start gap-4 overflow-x-auto pb-4'>
          <SortableContext
            items={lists.map((l) => listKey(l.id))}
            strategy={horizontalListSortingStrategy}
          >
            {lists.map((list) => (
              <ListColumn
                key={list.id}
                list={list}
                cards={dnd
                  .cardsOf(list.id)
                  .flatMap((id) => cardsById.get(id) ?? [])}
                today={today}
                busy={busy}
                locked={locked}
                onImage={onImage}
                dispatch={dispatch}
              />
            ))}
          </SortableContext>
          <section
            className={cn(
              'w-72 shrink-0 rounded-xl border border-dashed p-3',
              onImage && 'bg-background/80 backdrop-blur'
            )}
          >
            <TextForm
              placeholder='List title'
              label='Add list'
              disabled={busy}
              onSubmit={(title) => dispatch({ kind: 'ListAdded', title })}
            />
          </section>
        </div>
        <DragOverlay>
          {draggedCard !== undefined ? (
            <CardPreview card={draggedCard} today={today} />
          ) : dragged?.kind === 'list' ? (
            <ListPreview
              list={lists.find((l) => l.id === dragged.id)}
              cards={cardsInList(data, dragged.id)}
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      {openCard === undefined ? null : (
        <CardDialog
          data={data}
          card={openCard}
          today={today}
          busy={busy}
          dispatch={dispatch}
        />
      )}
      {model.panel === 'members' ? (
        <MembersDialog
          data={data}
          removing={model.removing}
          siteUsers={model.siteUsers}
          busy={busy}
          dispatch={dispatch}
        />
      ) : null}
      {model.panel === 'background' ? (
        <BackgroundDialog
          board={board}
          images={model.images}
          loadingImages={model.loadingImages}
          libraryUrl={libraryUrl}
          busy={busy}
          dispatch={dispatch}
        />
      ) : null}
      {model.panel === 'archived' ? (
        <ArchivedPanel data={data} busy={busy} dispatch={dispatch} />
      ) : null}
      {confirming ? (
        <ArchiveBoardDialog
          title={board.title}
          busy={busy || saving}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            dispatch({ kind: 'BoardArchived' })
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * What the board shows behind everything: a layer fixed to the whole window
 * (under `<main>`'s padding too), painted with the image (dimmed in Dark) or
 * the colour, or nothing. It sits at `-z-10`, under the page's content but
 * over the page background, which is painted on the canvas.
 */
function BoardBackdrop({ backdrop }: { backdrop: ResolvedBackground }) {
  switch (backdrop.kind) {
    case 'none':
      return null
    case 'color':
      return (
        <div
          aria-hidden
          className={cn('fixed inset-0 -z-10', colorClass(backdrop.key))}
        />
      )
    case 'image':
      return (
        <div
          aria-hidden
          className='fixed inset-0 -z-10 bg-cover bg-center'
          style={{ backgroundImage: cssUrl(backdrop.image.url) }}
        >
          <div className='absolute inset-0 dark:bg-black/40' />
        </div>
      )
  }
}

/**
 * A list on the board: its header, its cards and the add-card form. The list
 * drags by its header; its card area takes dropped cards, even when empty.
 */
function ListColumn({
  list,
  cards,
  today,
  busy,
  locked,
  onImage,
  dispatch,
}: {
  list: CardList
  /** The cards to show, in order: during a drag, where the dragged card is now. */
  cards: readonly Card[]
  today: string
  busy: boolean
  /** No dragging: the board is busy or a dialog is open. */
  locked: boolean
  /** The board has an image behind it: use a translucent, blurred panel. */
  onImage: boolean
  dispatch: Dispatch<Msg>
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: listKey(list.id),
    disabled: locked,
    attributes: { roleDescription: 'draggable list' },
  })
  const { setNodeRef: setCardsRef } = useDroppable({
    id: cardsKey(list.id),
    disabled: locked,
  })
  return (
    <section
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'flex w-72 shrink-0 flex-col gap-2 rounded-xl p-3',
        onImage ? 'bg-muted/90 backdrop-blur-sm' : 'bg-muted',
        isDragging && 'opacity-40'
      )}
    >
      <ListHeader
        list={list}
        busy={busy}
        locked={locked}
        handle={{ attributes, listeners, setActivatorNodeRef }}
        dispatch={dispatch}
      />
      <SortableContext
        items={cards.map((c) => cardKey(c.id))}
        strategy={verticalListSortingStrategy}
      >
        <ul ref={setCardsRef} className='flex min-h-8 flex-col gap-2'>
          {cards.map((card) => (
            <CardTile
              key={card.id}
              card={card}
              today={today}
              disabled={locked}
              dispatch={dispatch}
            />
          ))}
        </ul>
      </SortableContext>
      <TextForm
        placeholder='Card title'
        label='Add'
        disabled={busy}
        onSubmit={(title) =>
          dispatch({ kind: 'CardAdded', list: list.id, title })
        }
      />
    </section>
  )
}

/** How a list looks while it is dragged: its title and its cards' titles. */
function ListPreview({
  list,
  cards,
}: {
  list: CardList | undefined
  cards: readonly Card[]
}) {
  if (list === undefined) return null
  return (
    <section className='flex w-72 cursor-grabbing flex-col gap-2 rounded-xl bg-muted p-3 shadow-lg ring-1 ring-foreground/25'>
      <span className='px-1 font-medium'>{list.title}</span>
      {cards.map((card) => (
        <span
          key={card.id}
          className='rounded-lg bg-card p-2 text-sm shadow-xs ring-1 ring-foreground/10'
        >
          {card.title}
        </span>
      ))}
    </section>
  )
}

/** What a list header needs from `useSortable` to drag its list. */
type DragHandle = {
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  setActivatorNodeRef: (element: HTMLElement | null) => void
}

/**
 * A list's grip, title (click to edit) and menu. Pressing anywhere on the
 * header and moving drags the list, except on the title while it is being
 * edited and on the menu; from the keyboard, the grip picks it up.
 */
function ListHeader({
  list,
  busy,
  locked,
  handle,
  dispatch,
}: {
  list: CardList
  busy: boolean
  locked: boolean
  handle: DragHandle
  dispatch: Dispatch<Msg>
}) {
  return (
    <div
      {...handle.listeners}
      className={cn('flex items-center gap-1', !locked && 'cursor-grab')}
    >
      <button
        type='button'
        ref={handle.setActivatorNodeRef}
        {...handle.attributes}
        aria-label={`Move list ${list.title}`}
        disabled={locked}
        className='rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50'
      >
        <GripVerticalIcon className='size-4' />
      </button>
      <div className='min-w-0 flex-1'>
        <InlineText
          value={list.title}
          label='List title'
          disabled={busy}
          className='font-medium'
          onSave={(title) =>
            dispatch({ kind: 'ListEdited', list: list.id, patch: { title } })
          }
        />
      </div>
      {/* Pressing the menu opens it; it doesn't start a drag. */}
      <span onPointerDown={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={`Actions for ${list.title}`}
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end'>
            <DropdownMenuItem
              variant='destructive'
              disabled={busy}
              onClick={() =>
                dispatch({
                  kind: 'ListEdited',
                  list: list.id,
                  patch: { archived: true },
                })
              }
            >
              <ArchiveIcon />
              Archive list
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  )
}
