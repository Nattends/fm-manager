import { invoke } from '@tauri-apps/api/core'
import { clubQueries, matchClub, pickClub, type ClubCandidate } from '../domain/clubMatch'
import { englishNationality } from '../domain/nationalities'
import { pickCandidate, type PhotoCandidate } from '../domain/photoMatch'
import type { Player } from '../domain/types'

const SEARCH_URL = 'https://www.transfermarkt.com/schnellsuche/ergebnis/schnellsuche?query='

/** Téléchargement via le backend Rust (le webview est bloqué par le CORS). */
async function get(url: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('transfermarkt_get', { url })
}

/** Bloc de résultats de la page de recherche dont le titre commence par `title`. */
function resultBox(html: string, title: string): Element | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return [...doc.querySelectorAll('.box')].find((b) => b.querySelector('h2')?.textContent?.trim().startsWith(title))
}

/** Lit le tableau « Search results for players » de la page de recherche. */
export function parseSearchResults(html: string): PhotoCandidate[] {
  const box = resultBox(html, 'Search results for players')
  if (!box) return []
  return [...box.querySelectorAll('table.items > tbody > tr')].flatMap((row) => {
    const cells = row.querySelectorAll(':scope > td')
    const name = row.querySelector('td.hauptlink a')?.getAttribute('title')?.trim()
    if (!name || cells.length < 5) return []
    const img = row.querySelector('img.bilderrahmen-fixed')?.getAttribute('src') ?? ''
    const age = Number.parseInt(cells[3].textContent ?? '', 10)
    return [{
      name,
      age: Number.isFinite(age) ? age : null,
      nationalities: [...cells[4].querySelectorAll('img.flaggenrahmen')].map((f) => f.getAttribute('title') ?? ''),
      photoUrl: img.includes('/portrait/') && !img.includes('default') ? img : null,
    }]
  })
}

function toDataUrl(bytes: ArrayBuffer, url: string): string {
  const mime = /\.png(\?|$)/i.test(url) ? 'image/png' : 'image/jpeg'
  const arr = new Uint8Array(bytes)
  let binary = ''
  for (let i = 0; i < arr.length; i += 0x8000) {
    binary += String.fromCharCode(...arr.subarray(i, i + 0x8000))
  }
  return `data:${mime};base64,${btoa(binary)}`
}

/**
 * Cherche la photo du joueur sur Transfermarkt. Renvoie null si aucun joueur réel ne
 * correspond ou s'il n'a pas de photo ; lève une erreur si le site est injoignable.
 */
export async function findTransfermarktPhoto(player: Pick<Player, 'name' | 'age' | 'nationality'>): Promise<string | null> {
  const html = new TextDecoder().decode(await get(SEARCH_URL + encodeURIComponent(player.name.trim())))
  // Nationalité enregistrée en code (« br ») : Transfermarkt affiche le nom anglais.
  const match = pickCandidate({ ...player, nationality: englishNationality(player.nationality) }, parseSearchResults(html))
  if (!match?.photoUrl) return null
  // Plus grande version de la même photo ; repli sur la petite si elle n'existe pas.
  const large = match.photoUrl.replace('/portrait/small/', '/portrait/header/')
  try {
    return toDataUrl(await get(large), large)
  } catch {
    return toDataUrl(await get(match.photoUrl), match.photoUrl)
  }
}

/** Lit le tableau « Search results: Clubs » de la page de recherche. */
export function parseClubResults(html: string): ClubCandidate[] {
  const box = resultBox(html, 'Search results: Clubs')
  if (!box) return []
  return [...box.querySelectorAll('table.items > tbody > tr')].flatMap((row) => {
    const name = row.querySelector('td.hauptlink a')?.getAttribute('title')?.trim()
    if (!name) return []
    const img = row.querySelector('td.suche-vereinswappen img')?.getAttribute('src') ?? ''
    return [{ name, logoUrl: img.includes('/wappen/') && !img.includes('default') ? img : null }]
  })
}

/** Pause entre deux recherches d'un même club. */
const QUERY_PAUSE_MS = 500

/**
 * Cherche le logo d'un club sur Transfermarkt d'après son nom. La recherche du site compare le texte
 * presque mot pour mot et FM abrège les noms : on essaie plusieurs écritures (`clubQueries`) jusqu'à un
 * club qui correspond sûrement, sinon le meilleur résultat de la première. Renvoie null si aucun club ne
 * correspond ; lève une erreur si le site est injoignable.
 */
export async function findClubLogo(name: string): Promise<string | null> {
  let match: ClubCandidate | null = null
  let fallback: ClubCandidate | null = null
  for (const [i, { query, match: wanted }] of clubQueries(name).entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, QUERY_PAUSE_MS))
    const results = parseClubResults(new TextDecoder().decode(await get(SEARCH_URL + encodeURIComponent(query))))
    match = matchClub(wanted, results)
    if (match) break
    if (i === 0) fallback = pickClub(query, results)
  }
  match ??= fallback
  if (!match?.logoUrl) return null
  // Version « head » (plus grande) du même logo ; repli sur la petite.
  const large = match.logoUrl.replace('/wappen/small/', '/wappen/head/')
  try {
    return toDataUrl(await get(large), large)
  } catch {
    return toDataUrl(await get(match.logoUrl), match.logoUrl)
  }
}