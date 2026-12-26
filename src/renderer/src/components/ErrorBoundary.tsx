import { Component } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'

/** Keeps the menu usable when one page fails to draw. */
export class ErrorBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) { return { error } }

  componentDidCatch(error: Error) { console.error('[page]', error) }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="max-w-2xl space-y-4">
        <Notice tone="danger">
          <p className="font-medium">This page could not be shown.</p>
          <p className="mt-1 text-muted-foreground">{this.state.error.message}</p>
          <p className="mt-1 text-muted-foreground">Your data is safe, and scheduled posts keep running.</p>
        </Notice>
        {/* A page file that failed to load stays failed until the window reloads. */}
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </div>
    )
  }
}
