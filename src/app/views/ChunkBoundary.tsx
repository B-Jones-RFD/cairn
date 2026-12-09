import { Component, type ErrorInfo, type ReactNode } from 'react'

import { Button } from '@/app/components/ui/button'

/**
 * Catches a screen that failed to load or render, such as a lazy chunk that a
 * deploy replaced while this page was open, and offers a reload instead of a
 * blank page. Reloading fetches the new page and its new chunks.
 */
export class ChunkBoundary extends Component<
  { readonly children: ReactNode },
  { readonly error: unknown }
> {
  /** No error until a child throws. */
  override state: { readonly error: unknown } = { error: undefined }

  /** Remember the error, so the next render shows the reload message. */
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('unknown error') }
  }

  /** Log the failure for whoever opens the console. */
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('cairn: a screen failed to load', error, info.componentStack)
  }

  /** The children, or the reload message once one of them has thrown. */
  override render() {
    if (this.state.error === undefined) return this.props.children
    const text =
      this.state.error instanceof Error
        ? this.state.error.message
        : String(this.state.error)
    return (
      <div className='flex flex-col items-start gap-3'>
        <p className='text-destructive'>
          cairn couldn’t load this screen: {text}
        </p>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    )
  }
}
