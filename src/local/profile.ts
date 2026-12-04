/**
 * This install's profile: its {@link DeviceId}, and who uses it. Created once,
 * on first run, and saved to `profile.json` in the local data folder.
 *
 * @module
 */

import { AsyncIO, Either, Reader } from '@b-jones-rfd/func-help'
import { DeviceId, type IdSource, type MemberId } from '../domain/ids.js'
import {
  field,
  id,
  member,
  object,
  parseJson,
  string,
  text,
  type DecodeError,
} from '../domain/json.js'
import type { LocalEnv } from './env.js'

/** The profile's path in the local data folder. */
export const PROFILE_FILE = 'profile.json'

const FORMAT = 'cairn-profile'
const VERSION = 1

/** One install and its user. `member` is the user's lowercased work email. */
export type Profile = {
  readonly device: DeviceId
  readonly member: MemberId
  readonly name: string
}

/**
 * A new profile with a new device id. The email is trimmed and lowercased.
 * The email and name are checked the way a saved profile is decoded, so a
 * profile that saves always loads back.
 */
export const createProfile = (
  email: string,
  name: string
): Reader<IdSource, Either<DecodeError, Profile>> =>
  Reader.asks((env: IdSource) =>
    Either.sequence([member(email.trim(), 'member'), text(name, 'name')]).map(
      ([m, n]): Profile => ({
        device: DeviceId(env.newId()),
        member: m,
        name: n,
      })
    )
  )

/** Encode a profile as file text. */
export const encodeProfile = (profile: Profile): string =>
  JSON.stringify({
    format: FORMAT,
    version: VERSION,
    device: profile.device,
    member: profile.member,
    name: profile.name,
  })

/** Decode a profile file's text. */
export const decodeProfile = (input: string): Either<DecodeError, Profile> =>
  parseJson(input)
    .bind((json) => object(json, '$'))
    .bind((o) =>
      field(o, 'format', string).bind((format) =>
        format !== FORMAT || o['version'] !== VERSION
          ? Either.left<DecodeError, Profile>({
              kind: 'DecodeError',
              path: 'version',
              expected: `${FORMAT} version ${VERSION}`,
            })
          : Either.sequence([
              field(o, 'device', id(DeviceId)),
              field(o, 'member', member),
              field(o, 'name', text),
            ]).map(([device, m, name]): Profile => ({
              device,
              member: m,
              name,
            }))
      )
    )

/** Save the profile, replacing any saved before. */
export const saveProfile = (
  profile: Profile
): Reader<LocalEnv, AsyncIO<void>> =>
  Reader.asks((env: LocalEnv) =>
    env.local.write(PROFILE_FILE, encodeProfile(profile))
  )

/** Load the saved profile: `null` on first run, a `Left` if the file is unreadable. */
export const loadProfile = (): Reader<
  LocalEnv,
  AsyncIO<Either<DecodeError, Profile | null>>
> =>
  Reader.asks((env: LocalEnv) =>
    env.local
      .list('')
      .bind((names) =>
        names.includes(PROFILE_FILE)
          ? env.local
              .read(PROFILE_FILE)
              .map((t) => decodeProfile(t).map((p): Profile | null => p))
          : AsyncIO.of(Either.right<Profile | null, DecodeError>(null))
      )
  )
