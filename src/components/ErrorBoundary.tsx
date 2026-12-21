import { RotateCcwIcon, TriangleAlertIcon } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'

function ErrorScreen({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 overflow-y-auto p-6 text-center">
      <TriangleAlertIcon className="size-8 shrink-0 text-warning" />
      <p className="text-base font-semibold text-foreground">{t.crash.title}</p>
      <p className="max-w-md text-[13px] leading-relaxed text-muted-foreground">{t.crash.text}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onRetry}><RotateCcwIcon />{t.crash.retry}</Button>
        <Button variant="outline" onClick={() => window.location.reload()}>{t.crash.reload}</Button>
      </div>
      <pre className="max-w-full rounded-md bg-surface-sunken px-3 py-2 text-left text-xs whitespace-pre-wrap text-subtlest select-text">{String(error)}</pre>
    </div>
  )
}

/**
 * Remplace une partie de l'appli par un message si son affichage échoue : sans cela, React retire tout et la fenêtre
 * reste vide. Une `key` différente (autre page, autre club) repart de zéro.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown; failed: boolean }> {
  state = { error: null as unknown, failed: false }

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Erreur d\'affichage', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <ErrorScreen error={this.state.error} onRetry={() => this.setState({ error: null, failed: false })} />
  }
}
