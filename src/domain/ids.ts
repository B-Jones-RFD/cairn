/**
 * Branded identifiers. Every id is a string on disk; the brand keeps a
 * `CardId` from being passed where a `ListId` is expected.
 *
 * @module
 */

declare const brand: unique symbol

/** A `T` tagged with the name `B`, so differently named ids don't mix. */
export type Brand<T, B extends string> = T & { readonly [brand]: B }

/** One board: one shared folder. */
export type BoardId = Brand<string, 'BoardId'>
/** A column on a board. */
export type ListId = Brand<string, 'ListId'>
/** A card on a list. */
export type CardId = Brand<string, 'CardId'>
/** One installation of the app. A person may have several devices. */
export type DeviceId = Brand<string, 'DeviceId'>

export const BoardId = (value: string): BoardId => value as BoardId
export const ListId = (value: string): ListId => value as ListId
export const CardId = (value: string): CardId => value as CardId
export const DeviceId = (value: string): DeviceId => value as DeviceId

/** A person: their work email, trimmed and lowercased. Shared by all their devices. */
export type MemberId = Brand<string, 'MemberId'>

export const MemberId = (email: string): MemberId =>
  email.trim().toLowerCase() as MemberId

/**
 * Where new random ids come from: `crypto.randomUUID` in the app, a counter in
 * tests. Used for `DeviceId` and `BoardId`.
 */
export type IdSource = { readonly newId: () => string }
