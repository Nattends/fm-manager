import { ArrowLeftRightIcon, EllipsisIcon, PencilIcon, RefreshCwIcon, SearchIcon, Trash2Icon, UserXIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useAppNavigation } from '@/lib/appNavigation'
import { askConfirm } from '@/lib/confirm'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LoanBadge, PositionChip, StatusBadge } from '@/components/chips'
import { PlayerClub } from '@/components/ClubLogo'
import { Nationality } from '@/components/Nationality'
import { PositionPitch } from '@/components/PositionPitch'
import { HistoryPanel } from '@/components/HistoryPanel'
import { EmptyState, SectionTitle } from '@/components/layout'
import { AttributeGrid, BestRoleList } from '@/components/RoleFocus'
import { useRoleFocus } from '@/lib/useRoleFocus'
import { Ability, AvgRating, PlayerAvatar, RatingBadge, Stars } from '@/components/ui'
import type { AttributeGroup } from '@/domain/attributes'
import { contractOwnership } from '@/domain/fmSave'
import { POSITIONS } from '@/domain/positions'
import { allRoleRatings, rolesForPlayer } from '@/domain/rating'
import { matchesSearch } from '@/domain/search'
import type { Player, RoleDefinition } from '@/domain/types'
import { useI18n } from '@/i18n'
import { usePlayerHistory } from '@/lib/usePlayerHistory'
import { useStore } from '@/store'
import { CompareDialog } from './CompareDialog'
import { PlayerForm } from './PlayerForm'
import { PlayerStatsTab } from './PlayerStatsTab'
import { ReplacementsTab } from './ReplacementsTab'

const TAB_TRIGGER = 'flex-none px-3 text-muted-foreground hover:text-foreground data-active:text-info-text data-active:after:bg-primary data-[state=active]:text-info-text data-[state=active]:after:bg-primary'

export function PlayerSheet({ playerId, onClose }: { playerId: number; onClose: () => void }) {
  const { players, roles, activeClub, deletePlayer, resetPhoto, setActiveClub } = useStore()
  const { navigate, requestClubSquad } = useAppNavigation()
  const { t, roleName, money, date } = useI18n()
  const [editing, setEditing] = useState(false)
  // comparaison ouverte : avec un joueur et un rôle déjà choisis (onglet Remplaçants) ou à choisir
  const [comparing, setComparing] = useState<{ with: Player | null; role: RoleDefinition | null } | null>(null)
  const [roleSearch, setRoleSearch] = useState('')
  const [playedOnly, setPlayedOnly] = useState(true)
  const playerHistory = usePlayerHistory({ playerId })
  const subjectsKey = useMemo(
    () => [...new Set(playerHistory.map((entry) => entry.subject))].sort().join('\n'),
    [playerHistory],
  )
  const [tab, setTab] = useState('attributes')
  // rôle survolé / épinglé : ses attributs clés ressortent dans l'onglet Attributs, ses postes sur le mini-terrain
  const focus = useRoleFocus()
  const player = players.find((p) => p.id === playerId)
  if (!player) return null

  const { contractOwner, loanOwner, contractOwnerName } = contractOwnership(player, activeClub)
  const best5 = rolesForPlayer(player, roles).slice(0, 5)
  const best = best5[0]
  const isGk = player.positions.GK !== undefined
  const groups: AttributeGroup[] = isGk ? ['goalkeeping', 'technical', 'mental', 'physical'] : ['technical', 'mental', 'physical']
  const hasAttrs = Object.keys(player.attributes).length > 0
  const ratings = allRoleRatings(player, roles)
    .filter((r) => !playedOnly || r.playsPosition)
    .filter((r) => matchesSearch(roleSearch, roleName(r.role)))

  const openOwnerSquad = () => {
    setActiveClub(player.clubId)
    navigate({ section: 'squad', sub: 'first' })
    onClose()
  }
  const openDestinationSquad = () => {
    if (!player.club.trim()) return
    requestClubSquad(player.club)
    onClose()
  }

  const remove = async () => {
    if (!(await askConfirm(t.player.deleteConfirm(player.name)))) return
    await deletePlayer(player.id)
    onClose()
  }

  if (editing) return <PlayerForm player={player} onClose={() => setEditing(false)} />
  if (comparing) {
    return <CompareDialog first={player} second={comparing.with} role={comparing.role} source="database" onClose={() => setComparing(null)} />
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[70vh] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden bg-background p-0 sm:max-w-5xl">
        {/* En-tête : identité du joueur ; en < xl les stats passent dans une bande dédiée sous l'identité. */}
        <div className="flex shrink-0 flex-col gap-3 border-b border-border bg-card p-4 xl:flex-row xl:items-start xl:gap-5 xl:p-5">
          <div className="flex min-w-0 flex-1 items-start gap-4 xl:gap-5">
            <div className="relative shrink-0">
              <PlayerAvatar player={player} size={76} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="icon-xs" className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-card"
                    aria-label={t.photo.actions}>
                    <EllipsisIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => void resetPhoto(player.id, 'search')}>
                    <RefreshCwIcon />{t.photo.retry}
                  </DropdownMenuItem>
                  {player.photo && (
                    <DropdownMenuItem onSelect={() => void resetPhoto(player.id, 'wrong')} title={t.photo.wrongTitle}>
                      <UserXIcon />{t.photo.wrong}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="min-w-0 flex-1 space-y-1.5 pr-6 xl:space-y-2 xl:pr-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className={cn('truncate text-xl font-semibold tracking-tight', loanOwner ? 'text-info-text' : 'text-foreground')}>{player.name}</DialogTitle>
                <StatusBadge status={player.status} />
                {player.onLoan && <LoanBadge club={player.club} />}
                {loanOwner && <LoanBadge club={loanOwner} direction="from" />}
                {!loanOwner && contractOwner !== undefined && (
                  <span title={t.player.contractOwnedBy(activeClub.name)}
                    className="inline-flex h-5 items-center rounded-[4px] bg-lime-soft px-1.5 text-[11px] font-medium text-lime-text ring-1 ring-lime-line/35">
                    {t.player.ownContract}
                  </span>
                )}
              </div>
              <DialogDescription className="text-sm text-muted-foreground">
                <span className="inline-flex flex-wrap items-center gap-x-1.5">
                  {t.player.ageValue(player.age)}
                  {player.nationality.trim() && <> · <Nationality value={player.nationality} /></>}
                  {' · '}{t.player.footValue(t.foot[player.foot])}
                </span>
              </DialogDescription>
              <PlayerClub player={player} size={22} className="text-sm font-medium text-foreground"
                onOwnerClick={openOwnerSquad} onDestinationClick={openDestinationSquad} />
              <div className="flex flex-wrap gap-1.5">
                {POSITIONS.filter((p) => player.positions[p] !== undefined).map((p) => (
                  <PositionChip key={p} position={p} familiarity={player.positions[p]} />
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface-sunken px-4 py-2.5 xl:mr-6 xl:flex-nowrap">
            {/* CA / PA lus dans la sauvegarde, à défaut les étoiles (information seulement, n'entrent pas dans les notes) */}
            <div className="flex shrink-0 flex-col gap-1.5 xl:border-r xl:border-border xl:pr-5" title={t.player.starsHint}>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">{t.squad.col.ca}</span>
                {player.ca != null ? <Ability value={player.ca} kind="ca" className="text-base" /> : <Stars value={player.caStars} className="text-base" />}
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">{t.squad.col.pa}</span>
                {player.pa != null ? <Ability value={player.pa} kind="pa" className="text-base" /> : <Stars value={player.paStars} className="text-base" />}
              </div>
            </div>

            {/* Note moyenne en match de la saison (lue dans la sauvegarde FM) */}
            <div className="flex shrink-0 flex-col items-center gap-1 xl:border-r xl:border-border xl:pr-5">
              <span className="text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">{t.rating.avg}</span>
              <AvgRating value={player.avgRating} matches={player.ratedMatches} className="px-2 py-0.5 text-base" />
              {player.ratedMatches ? <span className="text-[11px] text-subtlest">{t.rating.matches(player.ratedMatches)}</span> : null}
            </div>

            {best && (
              <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                <span className="text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">{t.squad.col.bestRole}</span>
                <RatingBadge rating={best.rating} size="lg" />
                {best.rating.rated && <span className="max-w-44 truncate text-xs text-muted-foreground">{roleName(best.role)}</span>}
              </div>
            )}
          </div>
        </div>

        {/* Corps : onglets, et le mini-terrain des postes sur le côté en ≥ xl (intégré sous les attributs en < xl) */}
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 min-w-0 flex-1 gap-0">
          <TabsList variant="line" className="w-full justify-start overflow-x-auto border-b border-border bg-card px-4 xl:px-5">
            <TabsTrigger value="attributes" className={TAB_TRIGGER}>{t.player.tabAttributes}</TabsTrigger>
            <TabsTrigger value="roles" className={TAB_TRIGGER}>{t.player.tabRoles}</TabsTrigger>
            <TabsTrigger value="stats" className={TAB_TRIGGER}>{t.player.tabStats}</TabsTrigger>
            <TabsTrigger value="replacements" className={TAB_TRIGGER}>{t.player.tabReplacements}</TabsTrigger>
            <TabsTrigger value="contract" className={TAB_TRIGGER}>{t.player.tabContract}</TabsTrigger>
            <TabsTrigger value="history" className={TAB_TRIGGER}>{t.history.tab}</TabsTrigger>
          </TabsList>

          <TabsContent value="history" className="min-h-0 overflow-y-auto bg-background p-4 xl:p-5">
            <HistoryPanel history={playerHistory} roles={roles} />
          </TabsContent>

          <TabsContent value="attributes" className="min-h-0 overflow-y-auto bg-background p-4 xl:p-5">
            {hasAttrs ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-border bg-card p-4">
                  <AttributeGrid attributes={player.attributes} groups={groups} focus={focus}
                    className={cn('grid gap-5', groups.length === 4 ? 'grid-cols-2 xl:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3')} />
                </div>
                {/* < xl : meilleurs rôles et postes côte à côte sous les attributs, sur toute la largeur */}
                <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-4 sm:grid-cols-[minmax(0,1fr)_11rem] xl:hidden">
                  <div className="min-w-0 rounded-lg border border-border bg-card p-3.5">
                    <BestRoleList items={best5} focus={focus} />
                  </div>
                  <div className="min-w-0 rounded-lg border border-border bg-card p-3">
                    <SectionTitle>{t.player.positions.replace(' *', '')}</SectionTitle>
                    <PositionPitch positions={player.positions} highlight={focus.focus?.positions} />
                  </div>
                </div>
              </div>
            ) : (
              <EmptyState message={t.player.noAttributes}
                action={<Button variant="outline" onClick={() => setEditing(true)}><PencilIcon />{t.common.edit}</Button>} />
            )}
          </TabsContent>

          <TabsContent value="roles" className="flex min-h-0 flex-col bg-background">
            <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface-sunken px-4 py-2.5 xl:px-5">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input className="h-8 w-52 pl-8 sm:w-64" placeholder={t.player.searchRole} value={roleSearch}
                  onChange={(e) => setRoleSearch(e.target.value)} />
              </div>
              <div className="flex items-center gap-2">
                <Switch id="played-only" checked={playedOnly} onCheckedChange={setPlayedOnly} />
                <Label htmlFor="played-only" className="text-xs text-muted-foreground">{t.player.playedOnly}</Label>
              </div>
              <span className="ml-auto text-xs text-subtlest">{t.player.roleCount(ratings.length)}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 xl:px-5">
              <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 md:grid-cols-2">
                {ratings.map(({ role, rating, playsPosition }) => (
                  <button key={role.id} type="button" title={t.player.focusRoleOpen}
                    onClick={() => { focus.pin(role); setTab('attributes') }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors',
                      focus.pinned?.id === role.id
                        ? 'border-primary bg-info-soft/40'
                        : 'border-border/70 bg-card hover:border-border hover:bg-secondary/65',
                    )}>
                    <span className="min-w-0">
                      <span className={cn('block truncate text-[13px] font-medium', playsPosition ? 'text-foreground' : 'text-subtlest')}>{roleName(role)}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {role.positions.map((p) => t.positions[p]).join(' / ')}
                        {!playsPosition && <> · {t.player.positionNotPlayed}</>}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {rating.rated && rating.familiarityFactor < 1 && (
                        <span className="text-[11px] text-subtlest tabular-nums" title={t.player.baseRatingTitle}>
                          {rating.base.toFixed(0)} ×{rating.familiarityFactor.toFixed(2)}
                        </span>
                      )}
                      <RatingBadge rating={rating} />
                    </span>
                  </button>
                ))}
              </div>
              {ratings.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t.tactic.noRole}</p>}
            </div>
          </TabsContent>

          <TabsContent value="stats" className="flex min-h-0 flex-col bg-background">
            <PlayerStatsTab player={player} subjectsKey={subjectsKey} />
          </TabsContent>

          <TabsContent value="replacements" className="flex min-h-0 flex-col bg-background">
            <ReplacementsTab player={player} onCompare={(other, role) => setComparing({ with: other, role })} />
          </TabsContent>

          <TabsContent value="contract" className="min-h-0 overflow-y-auto bg-background p-4 xl:p-5">
            <dl className="grid grid-cols-3 gap-x-6 gap-y-4 rounded-lg border border-border bg-card p-4">
              <Info label={t.player.contractOwner} title={contractOwner === undefined ? t.player.contractOwnerUnknown : t.player.contractOwnedBy(contractOwnerName)}>
                {contractOwner === undefined ? t.common.none : contractOwnerName}
              </Info>
              <Info label={t.player.contractEnd}>{date(player.contractEnd)}</Info>
              <Info label={t.player.wage}>{money(player.wage)}</Info>
              <Info label={t.player.value}>{money(player.value)}</Info>
              <Info label={t.player.ca} title={t.player.starsHint}>
                {player.ca != null ? <Ability value={player.ca} kind="ca" /> : <Stars value={player.caStars} />}
              </Info>
              <Info label={t.player.pa} title={t.player.starsHint}>
                {player.pa != null ? <Ability value={player.pa} kind="pa" /> : <Stars value={player.paStars} />}
              </Info>
              <Info label={t.player.foot}>{t.foot[player.foot]}</Info>
            </dl>
            <div className="mt-5">
              <SectionTitle>{t.player.notes}</SectionTitle>
              {player.notes
                ? <p className="rounded-lg border border-border bg-surface-sunken p-3.5 text-[13px] whitespace-pre-wrap text-foreground/90 select-text">{player.notes}</p>
                : <p className="text-sm text-subtlest">{t.common.none}</p>}
            </div>
          </TabsContent>
        </Tabs>
          <aside className="hidden w-64 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-surface-sunken p-3.5 xl:flex">
            <div className="rounded-lg border border-border bg-card p-3">
              <BestRoleList items={best5} focus={focus} />
            </div>
            <div className="flex min-h-56 flex-1 flex-col rounded-lg border border-border bg-card p-3">
              <SectionTitle>{t.player.positions.replace(' *', '')}</SectionTitle>
              <PositionPitch positions={player.positions} highlight={focus.focus?.positions} fill className="min-h-0 flex-1" />
            </div>
          </aside>
        </div>

        {/* Pied */}
        <div className="flex shrink-0 items-center justify-between border-t border-border bg-card px-5 py-3">
          <Button variant="destructive" onClick={remove}><Trash2Icon />{t.common.delete}</Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{t.common.close}</Button>
            <Button variant="outline" onClick={() => setComparing({ with: null, role: null })}><ArrowLeftRightIcon />{t.compare.action}</Button>
            <Button onClick={() => setEditing(true)}><PencilIcon />{t.common.edit}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Info({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div title={title}>
      <dt className="text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">{label}</dt>
      <dd className="mt-1 text-sm text-foreground">{children}</dd>
    </div>
  )
}
