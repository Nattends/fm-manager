import { toast } from 'sonner'
import { installUpdate, type Update } from '@/lib/updates'
import type { Messages } from '@/i18n/en'

/** Première ligne utile des notes de version (sans titre ni puce). */
const summary = (update: Update) =>
  update.body?.split('\n').find((l) => l.trim() && !l.startsWith('#'))?.replace(/^[-*]\s*/, '').replace(/\*\*/g, '')

/** Télécharge et installe, avec la progression dans une notification. */
function install(update: Update, t: Messages) {
  const id = toast.loading(t.updates.downloading(null), { duration: Infinity })
  installUpdate(update, (p) => toast.loading(t.updates.downloading(p), { id, duration: Infinity }))
    .catch((e) => toast.error(t.updates.failed(String(e)), { id, duration: 8000 }))
}

/** Propose d'installer une mise à jour (notification qui reste affichée), avec la progression du téléchargement. */
export function offerUpdate(update: Update, t: Messages) {
  toast(t.updates.available(update.version), {
    description: summary(update),
    duration: Infinity,
    action: { label: t.updates.install, onClick: () => install(update, t) },
  })
}

/**
 * Installe la mise à jour sans attendre (lancement de l'appli) : téléchargement en arrière-plan, puis installation et
 * redémarrage. « Later » pendant le téléchargement annule l'installation et laisse la proposition affichée.
 */
export function autoInstallUpdate(update: Update, t: Messages) {
  let cancelled = false
  const options = (percent: number | null) => ({
    description: t.updates.autoDescription(percent),
    duration: Infinity,
    action: {
      label: t.updates.later,
      onClick: () => {
        cancelled = true
        toast.dismiss(id)
        offerUpdate(update, t)
      },
    },
  })
  const id = toast.loading(t.updates.autoInstalling(update.version), options(null))
  installUpdate(update, (p) => { if (!cancelled) toast.loading(t.updates.autoInstalling(update.version), { id, ...options(p) }) }, () => !cancelled)
    .catch((e) => {
      if (cancelled) return
      toast.error(t.updates.failed(String(e)), { id, duration: 8000, action: undefined, description: undefined })
    })
}
