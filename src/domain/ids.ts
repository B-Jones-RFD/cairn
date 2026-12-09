/**
 * Branded identifiers. Boards, lists and cards are SharePoint list items, so
 * their ids are the integer item IDs the store assigns; the brand keeps a
 * `CardId` from being passed where a `ListId` is expected.
 *
 * @module
 */

declare const brand: unique symbol

/** A `T` tagged with the name `B`, so differently named ids don't mix. */
export type Brand<T, B extends string> = T & { readonly [brand]: B }

/** A board: an item in the store's boards list. */
export type BoardId = Brand<number, 'BoardId'>
/** A column on a board: an item in the store's lists list. */
export type ListId = Brand<number, 'ListId'>
/** A card on a list: an item in the store's cards list. */
export type CardId = Brand<number, 'CardId'>

/** Brand a store-assigned item ID as a {@link BoardId}. */
export const BoardId = (value: number): BoardId => value as BoardId
/** Brand a store-assigned item ID as a {@link ListId}. */
export const ListId = (value: number): ListId => value as ListId
/** Brand a store-assigned item ID as a {@link CardId}. */
export const CardId = (value: number): CardId => value as CardId

/** A person: their work email, trimmed and lowercased. */
export type MemberId = Brand<string, 'MemberId'>

/** Normalize an email into a {@link MemberId}. */
export const MemberId = (email: string): MemberId =>
  email.trim().toLowerCase() as MemberId

/** An image in the site's backgrounds library: its item ID there. */
export type ImageId = Brand<number, 'ImageId'>

/** Brand a backgrounds-library item ID as an {@link ImageId}. */
export const ImageId = (value: number): ImageId => value as ImageId
