import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'flag-icons/css/flag-icons.min.css'
import './index.css'
// paramètres de la note réglés dans Settings : appliqués avant le premier calcul
import './lib/scoringParams'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { I18nProvider } from './i18n'
import { StoreProvider } from './store'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      {/* dernier recours : les erreurs d'une page sont arrêtées dans App */}
      <div className="h-screen bg-background">
        <ErrorBoundary>
          <StoreProvider>
            <App />
          </StoreProvider>
        </ErrorBoundary>
      </div>
    </I18nProvider>
  </StrictMode>,
)
