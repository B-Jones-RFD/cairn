import type { Dispatch } from '@b-jones-rfd/tea-set'
import { cn } from 'cn'
import { CheckIcon, ExternalLinkIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { COLORS } from '@/app/backgrounds'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import type { Msg } from '@/app/program'
import {
  isLarge,
  NO_BACKGROUND,
  resolveBackground,
  sameBackground,
  type Background,
  type BackgroundImage,
} from '@/domain/background'
import type { Board } from '@/domain/board'

/**
 * Picking the board's background: one of the site library's images, one of
 * the preset colours, or none. A pick applies at once and the dialog stays
 * open. Images are added in SharePoint, through the link here; they show up
 * the next time this opens. Works on an archived board too. The note that the
 * board's image was removed shows only once the library has been read, so a
 * failed read never claims it.
 */
export function BackgroundDialog({
  board,
  images,
  loadingImages,
  libraryUrl,
  busy,
  dispatch,
}: {
  board: Board
  /** The library's images, or `null` until a read has succeeded. */
  images: readonly BackgroundImage[] | null
  /** Whether the images are being read. */
  loadingImages: boolean
  /** The library's page in SharePoint, where images are added. */
  libraryUrl: string
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const pick = (background: Background) =>
    dispatch({ kind: 'BoardEdited', patch: { background } })
  const isCurrent = (bg: Background) => sameBackground(bg, board.background)
  const removed =
    images !== null &&
    board.background.kind === 'image' &&
    resolveBackground(board.background, images).kind === 'none'

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dispatch({ kind: 'PanelClosed' })
      }}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>Background</DialogTitle>
          <DialogDescription>
            Shown behind this board’s lists, for everyone who opens it.
          </DialogDescription>
        </DialogHeader>

        {removed ? (
          <p role='status' className='rounded-md border p-2'>
            This board’s image was removed from the library.
          </p>
        ) : null}

        <section className='flex flex-col gap-2'>
          <h3 className='font-medium'>Images</h3>
          {images === null || images.length === 0 ? (
            <p className='text-muted-foreground'>
              {images !== null
                ? 'No images yet.'
                : loadingImages
                  ? 'Loading images…'
                  : 'Couldn’t load the images. Reopen this to try again.'}
            </p>
          ) : (
            <ul className='grid max-h-72 grid-cols-3 gap-3 overflow-y-auto p-1'>
              {images.map((image) => (
                <li key={image.id}>
                  <ImageTile
                    image={image}
                    selected={isCurrent({ kind: 'image', id: image.id })}
                    disabled={busy}
                    onPick={() => pick({ kind: 'image', id: image.id })}
                  />
                </li>
              ))}
            </ul>
          )}
          <a
            className='inline-flex items-center gap-1 self-start underline'
            href={libraryUrl}
            target='_blank'
            rel='noreferrer'
          >
            Add images in SharePoint
            <ExternalLinkIcon className='size-3.5' aria-hidden />
          </a>
          <p className='text-xs text-muted-foreground'>
            JPG or PNG. New images appear when you reopen this. Replacing a file
            clears its title.
          </p>
        </section>

        <section className='flex flex-col gap-2'>
          <h3 className='font-medium'>Colours</h3>
          <ul className='flex flex-wrap gap-2'>
            {COLORS.map((color) => (
              <li key={color.key}>
                <Option
                  label={`Background: ${color.label}`}
                  title={color.label}
                  selected={isCurrent({ kind: 'color', key: color.key })}
                  disabled={busy}
                  onPick={() => pick({ kind: 'color', key: color.key })}
                  className={cn('size-10', color.className)}
                />
              </li>
            ))}
          </ul>
        </section>

        <section className='flex flex-col gap-2'>
          <h3 className='font-medium'>None</h3>
          <Option
            label='Background: None'
            title='None'
            selected={isCurrent(NO_BACKGROUND)}
            disabled={busy}
            onPick={() => pick(NO_BACKGROUND)}
            className='h-10 w-16 bg-background'
          />
        </section>
      </DialogContent>
    </Dialog>
  )
}

/** One image: its picker-sized copy, title, credit as a tooltip and a mark when large. */
function ImageTile({
  image,
  selected,
  disabled,
  onPick,
}: {
  image: BackgroundImage
  selected: boolean
  disabled: boolean
  onPick: () => void
}) {
  return (
    <div className='flex flex-col gap-1'>
      <Option
        label={`Background: ${image.title}`}
        title={image.credit === '' ? image.title : `Credit: ${image.credit}`}
        selected={selected}
        disabled={disabled}
        onPick={onPick}
        className='aspect-16/10 w-full overflow-hidden'
      >
        <img
          src={image.pickerUrl}
          alt=''
          loading='lazy'
          decoding='async'
          className='size-full object-cover'
        />
        {isLarge(image) ? (
          <span
            className='absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] text-white'
            title='Large: may load slowly'
          >
            Large<span className='sr-only'>: may load slowly</span>
          </span>
        ) : null}
      </Option>
      <span className='truncate text-xs'>{image.title}</span>
    </div>
  )
}

/** A pickable option: a toggle button showing a ring and a check when it is the board's. */
function Option({
  label,
  title,
  selected,
  disabled,
  onPick,
  className,
  children,
}: {
  label: string
  title: string
  selected: boolean
  disabled: boolean
  onPick: () => void
  className: string
  children?: ReactNode
}) {
  return (
    <button
      type='button'
      aria-pressed={selected}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        'relative block rounded-md ring-1 ring-foreground/15 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50',
        selected && 'ring-2 ring-primary',
        className
      )}
    >
      {children}
      {selected ? (
        <CheckIcon
          aria-hidden
          className='absolute top-1 right-1 size-5 rounded-full bg-primary p-0.5 text-primary-foreground'
        />
      ) : null}
    </button>
  )
}
