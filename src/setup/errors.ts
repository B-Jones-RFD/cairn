/**
 * Every failure the setup page shows, and the sentence the error banner uses
 * for it.
 *
 * @module
 */

import type { SetupError } from '../sharepoint/setup.js'

/**
 * What went wrong.
 *
 * - `Setup`: a SharePoint call failed, or the page couldn't tell which site
 *   it is on.
 * - `Io`: an effect failed unexpectedly (a bug).
 */
export type PageError =
  | { readonly kind: 'Setup'; readonly error: SetupError }
  | { readonly kind: 'Io'; readonly message: string }

const describeSetupError = (error: SetupError): string => {
  switch (error.kind) {
    case 'http':
      return error.status === 401 || error.status === 403
        ? `SharePoint refused the request (${error.status}): ${error.message}`
        : `SharePoint answered ${error.status}: ${error.message}`
    case 'network':
      return `SharePoint can’t be reached: ${error.message}`
    case 'decode':
      return `SharePoint sent something unexpected: ${error.message}`
    case 'no-web':
      return `Can’t tell which site this is: ${error.message}`
    case 'schema':
      return `The list definitions are out of order: ${error.message}`
  }
}

/** A sentence for the error banner. */
export const describeError = (error: PageError): string =>
  error.kind === 'Setup'
    ? describeSetupError(error.error)
    : `Unexpected error: ${error.message}`
