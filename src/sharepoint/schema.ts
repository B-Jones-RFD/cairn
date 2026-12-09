/**
 * The SharePoint lists cairn keeps its boards in, the picture library its
 * board backgrounds come from, and their fields, in one place. The setup page
 * creates them from {@link SCHEMA}; `SharePointStore` reads and writes them
 * through {@link LISTS}, {@link FIELDS} and {@link restName}.
 *
 * Every custom field's internal name starts with `Cairn`, so it can't clash
 * with a site column such as `DueDate` (a clash makes SharePoint quietly
 * rename the new field, for example to `DueDate0`). Display names stay plain.
 * Only the built-in `Title` field is reused.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'

/** A field's SharePoint type, as `TypeAsString` reports it. */
export type FieldKind =
  'Text' | 'Note' | 'Boolean' | 'Lookup' | 'User' | 'UserMulti'

/** Which of cairn's lists (or its library). */
export type ListKey = 'boards' | 'lists' | 'cards' | 'backgrounds'

/** One custom field on a list. */
export type FieldDef = {
  /** The internal (and static) name, such as `CairnBoard`. Always starts with `Cairn`. */
  readonly internalName: string
  /** The name people see, such as `Board`. */
  readonly displayName: string
  readonly kind: FieldKind
  /** Whether the field is indexed (lookups the store filters on). */
  readonly indexed?: boolean
  /** For a `Lookup`: the list it points at. Always a list created earlier. */
  readonly lookupList?: ListKey
  /** For a `Text`: the most characters it holds. */
  readonly maxLength?: number
}

/**
 * One of cairn's lists, or its library. A library is a list too, as far as
 * REST is concerned; only its template differs.
 */
export type ListDef = {
  readonly key: ListKey
  /** The list's title, which is also how the REST API finds it. */
  readonly title: string
  readonly description: string
  /**
   * The SharePoint template it is created from: 100 for a generic list, 109
   * for a Picture Library (which makes small copies of each JPG and PNG).
   */
  readonly baseTemplate: 100 | 109
  /** Its custom fields, in the order they are created. */
  readonly fields: readonly FieldDef[]
}

const archived: FieldDef = {
  internalName: 'CairnArchived',
  displayName: 'Archived',
  kind: 'Boolean',
}

const position = {
  internalName: 'CairnPosition',
  displayName: 'Position',
  kind: 'Text',
  maxLength: 255,
} as const satisfies FieldDef

const description: FieldDef = {
  internalName: 'CairnDescription',
  displayName: 'Description',
  kind: 'Note',
}

const board: FieldDef = {
  internalName: 'CairnBoard',
  displayName: 'Board',
  kind: 'Lookup',
  lookupList: 'boards',
  indexed: true,
}

const list: FieldDef = {
  internalName: 'CairnList',
  displayName: 'List',
  kind: 'Lookup',
  lookupList: 'lists',
  indexed: true,
}

const members: FieldDef = {
  internalName: 'CairnMembers',
  displayName: 'Members',
  kind: 'UserMulti',
}

const assignees: FieldDef = {
  internalName: 'CairnAssignees',
  displayName: 'Assignees',
  kind: 'UserMulti',
}

const due: FieldDef = {
  internalName: 'CairnDue',
  displayName: 'Due date',
  kind: 'Text',
  maxLength: 10,
}

/** A board's background, as `image:<id>`, `color:<key>` or `''` (see `background.ts`). */
const background = {
  internalName: 'CairnBackground',
  displayName: 'Background',
  kind: 'Text',
  maxLength: 64,
} as const satisfies FieldDef

/** Who to credit for a background image. */
const credit = {
  internalName: 'CairnCredit',
  displayName: 'Credit',
  kind: 'Text',
  maxLength: 255,
} as const satisfies FieldDef

/**
 * Every custom field, by name, so code that reads and writes items (the
 * store) refers to a definition rather than a hand-written internal name.
 * A field shared by two lists (`archived`, `position`, `description`,
 * `board`) is one definition.
 */
export const FIELDS = {
  archived,
  position,
  description,
  board,
  list,
  members,
  assignees,
  due,
  background,
  credit,
} as const satisfies Readonly<Record<string, FieldDef>>

/** Each of cairn's lists, by key. */
export const LISTS: Readonly<Record<ListKey, ListDef>> = {
  boards: {
    key: 'boards',
    title: 'CairnBoards',
    description: 'cairn boards.',
    baseTemplate: 100,
    fields: [description, members, archived, background],
  },
  lists: {
    key: 'lists',
    title: 'CairnLists',
    description: 'cairn lists: the columns on each board.',
    baseTemplate: 100,
    fields: [board, position, archived],
  },
  cards: {
    key: 'cards',
    title: 'CairnCards',
    description: 'cairn cards.',
    baseTemplate: 100,
    fields: [board, list, position, description, assignees, due, archived],
  },
  backgrounds: {
    key: 'backgrounds',
    title: 'CairnBackgrounds',
    description:
      'cairn board background images. Upload JPG or PNG images and give each a Title. Replacing a file clears its Title, so set it again.',
    baseTemplate: 109,
    fields: [credit, archived],
  },
}

/**
 * cairn's lists and library, in creation order: a lookup names its target
 * list by id, so each list comes after the lists its lookups point at. The
 * library has no lookups, so it comes last. Delete the lists in reverse.
 */
export const SCHEMA: readonly ListDef[] = [
  LISTS.boards,
  LISTS.lists,
  LISTS.cards,
  LISTS.backgrounds,
]

/** Whether `def` is a library (a Picture Library) rather than a list. */
export const isLibrary = (def: ListDef): boolean => def.baseTemplate === 109

/**
 * The name a field has in REST item payloads. Lookup and person fields are
 * read and written by id, as `<internal name>Id` (`CairnBoardId`,
 * `CairnMembersId`); the rest use the internal name.
 */
export const restName = (field: FieldDef): string =>
  field.kind === 'Lookup' || field.kind === 'User' || field.kind === 'UserMulti'
    ? `${field.internalName}Id`
    : field.internalName

const escapeXml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

/** A list id in the `{guid}` form field XML wants. */
const braced = (id: string): string => `{${id.replace(/[{}]/g, '')}}`

/**
 * The `SchemaXml` that creates `field` with `createfieldasxml`. A lookup
 * needs its target list's id in `listIds`; without it the result is a `Left`
 * naming the missing list.
 */
export const fieldXml = (
  field: FieldDef,
  listIds: Partial<Record<ListKey, string>>
): Either<ListKey, string> => {
  const attrs: [string, string][] = [
    ['Type', field.kind],
    ['Name', field.internalName],
    ['StaticName', field.internalName],
    ['DisplayName', field.displayName],
  ]
  let body = ''
  switch (field.kind) {
    case 'Text':
      attrs.push(['MaxLength', String(field.maxLength ?? 255)])
      break
    case 'Note':
      attrs.push(['NumLines', '6'], ['RichText', 'FALSE'])
      break
    case 'Boolean':
      body = '<Default>0</Default>'
      break
    case 'Lookup': {
      const target = field.lookupList
      const id = target === undefined ? undefined : listIds[target]
      if (target === undefined) return Either.left<ListKey, string>('boards')
      if (id === undefined) return Either.left<ListKey, string>(target)
      attrs.push(['List', braced(id)], ['ShowField', 'Title'])
      break
    }
    case 'User':
      attrs.push(['UserSelectionMode', 'PeopleOnly'])
      break
    case 'UserMulti':
      attrs.push(['UserSelectionMode', 'PeopleOnly'], ['Mult', 'TRUE'])
      break
  }
  if (field.indexed === true) attrs.push(['Indexed', 'TRUE'])
  const attrText = attrs.map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ')
  return Either.right<string, ListKey>(
    body === '' ? `<Field ${attrText} />` : `<Field ${attrText}>${body}</Field>`
  )
}
