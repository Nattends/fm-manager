import { ArrowLeftRightIcon } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LoanBadge } from '@/components/chips'
import { ClubLogo } from '@/components/ClubLogo'
import { Flag } from '@/components/Nationality'
import { PositionPitch } from '@/components/PositionPitch'
import { AttributeGrid, BestRoleList } from '@/components/RoleFocus'
import { useRoleFocus } from '@/lib/useRoleFocus'
import { useScoutPhoto } from '@/lib/scoutPhoto'
import { Ability, AvgRating, PlayerAvatar } from '@/components/ui'
import { ATTRIBUTE_GROUP_IDS } from '@/domain/attributes'
import { rolesForPlayer } from '@/domain/rating'
import type { Player, RoleDefinition } from '@/domain/types'
import { useValueFormat } from '@/lib/useValueFormat'
import { useI18n } from '@/i18n'

/** Fiche d'un joueur hors de l'effectif (base de scouting, équipes de jeunes) : infos, meilleurs rôles, terrain et attributs. */
export function PlayerDetail({ player: p, roles, owner, actions, extra, onCompare }: {
  player: Player
  roles: RoleDefinition[]
  /** Club propriétaire d'un joueur prêté. */
  owner?: string
  /** Boutons supplémentaires à côté de « Comparer ». */
  actions?: ReactNode
  /** Bloc affiché entre les meilleurs rôles et les attributs (stats de la saison, par exemple). */
  extra?: ReactNode
  onCompare: (p: Player) => void
}) {
  const { t, lang } = useI18n()
  const best = useMemo(() => rolesForPlayer(p, roles).slice(0, 5), [p, roles])
  // rôle survolé ou épinglé : gardé d'un joueur à l'autre pour comparer le même profil
  const focus = useRoleFocus()
  const valueText = useValueFormat()
  // Photo résolue à la demande (cache partagé nom + nationalité, puis Transfermarkt) si la fiche n'en a pas.
  const photo = useScoutPhoto(p)
  return (
    <div className="@container space-y-4 bg-background p-4 @[42rem]:p-5">
      <div className="grid grid-cols-1 gap-3 @[42rem]:grid-cols-[minmax(0,1fr)_15rem_7rem] @[64rem]:grid-cols-[minmax(0,1fr)_18rem_8rem]">
        {/* En-tête du joueur : photo et logo du club, carte surélevée et pastilles de synthèse en puits encastré */}
        <div className="min-w-0 rounded-lg border border-border bg-card p-3.5">
          <div className="flex items-start gap-3">
            {/* PlayerAvatar déduit « recherche en cours » de photoLookup : null pendant la résolution, le nom ensuite. */}
            <PlayerAvatar player={{ name: p.name, photo: photo ?? null, photoLookup: photo === undefined ? null : p.name }} size={64} />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex items-start justify-between gap-2 @[42rem]:justify-start @[42rem]:gap-3">
                <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight text-foreground">
                  {p.nationality && <Flag code={p.nationality} />}<span className="truncate">{p.name}</span>
                </h2>
                <span className="flex shrink-0 items-center gap-1.5">
                  {actions}
                  <Button variant="outline" size="sm" onClick={() => onCompare(p)}><ArrowLeftRightIcon />{t.compare.action}</Button>
                </span>
              </div>
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground">
                <span>{t.squad.col.age} {p.age}</span>
                <span>·</span>
                {p.club ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <ClubLogo name={p.club} size={15} /><span className="truncate">{p.club}</span>
                  </span>
                ) : <span>{t.scouting.free}</span>}
                <span>·</span>
                <span>{t.foot[p.foot]}</span>
                {p.contractEnd && <><span>·</span><span>{t.player.contractEnd} {p.contractEnd}</span></>}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5">
                  <span className="text-[10px] font-semibold tracking-wider text-subtlest uppercase">{t.squad.col.ca}</span>
                  <Ability value={p.ca} kind="ca" />
                </span>
                <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5">
                  <span className="text-[10px] font-semibold tracking-wider text-subtlest uppercase">{t.squad.col.pa}</span>
                  <Ability value={p.pa} kind="pa" />
                </span>
                <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5" title={t.scouting.valueTitle}>
                  <span className="text-[10px] font-semibold tracking-wider text-subtlest uppercase">{t.scouting.value}</span>
                  <span className="font-medium text-foreground">{valueText(p.value)}</span>
                </span>
                {p.wage !== null && (
                  <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5">
                    <span className="text-[10px] font-semibold tracking-wider text-subtlest uppercase">{t.player.wage}</span>
                    <span className="font-medium text-foreground">{t.scouting.perWeek(p.wage.toLocaleString(lang))}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5">
                  <span className="text-[10px] font-semibold tracking-wider text-subtlest uppercase">{t.rating.avg}</span>
                  <AvgRating value={p.avgRating ?? null} matches={p.ratedMatches ?? 0} />
                  {(p.ratedMatches ?? 0) > 0 && <span className="text-[11px] text-subtlest">({t.rating.matches(p.ratedMatches ?? 0)})</span>}
                </span>
              </div>
              {owner && (
                <span className="inline-flex items-center gap-1.5">
                  <ClubLogo name={owner} size={14} />
                  <LoanBadge club={owner} />
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-[1fr_7rem] gap-3 @[42rem]:contents">
          <div className="min-w-0 rounded-lg border border-border bg-card p-3">
            <BestRoleList items={best} focus={focus} />
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-card p-2">
            <PositionPitch positions={p.positions} highlight={focus.focus?.positions} />
          </div>
        </div>
      </div>

      {extra}

      <div className="rounded-lg border border-border bg-card p-3.5">
        <AttributeGrid attributes={p.attributes} groups={ATTRIBUTE_GROUP_IDS} focus={focus}
          className="grid grid-cols-2 gap-x-5 gap-y-4 @[36rem]:grid-cols-3 @[52rem]:grid-cols-4" />
      </div>
    </div>
  )
}
