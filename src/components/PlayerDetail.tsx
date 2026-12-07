import { ArrowLeftRightIcon } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LoanBadge } from '@/components/chips'
import { Flag } from '@/components/Nationality'
import { PositionPitch } from '@/components/PositionPitch'
import { AttributeGrid, BestRoleList } from '@/components/RoleFocus'
import { useRoleFocus } from '@/lib/useRoleFocus'
import { Ability, AvgRating } from '@/components/ui'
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
  return (
    <div className="@container space-y-5 p-4 @[42rem]:p-5">
      <div className="grid grid-cols-1 gap-4 @[42rem]:grid-cols-[minmax(0,1fr)_15rem_7rem] @[64rem]:grid-cols-[minmax(0,1fr)_18rem_8rem]">
        <div className="min-w-0 space-y-1">
          <div className="flex items-start justify-between gap-2 @[42rem]:justify-start @[42rem]:gap-3">
            <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold">
              {p.nationality && <Flag code={p.nationality} />}<span className="truncate">{p.name}</span>
            </h2>
            <span className="flex shrink-0 items-center gap-1">
              {actions}
              <Button variant="outline" size="sm" onClick={() => onCompare(p)}><ArrowLeftRightIcon />{t.compare.action}</Button>
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {t.squad.col.age} {p.age} · {p.club || t.scouting.free} · {t.foot[p.foot]}
            {p.contractEnd && ` · ${t.player.contractEnd} ${p.contractEnd}`}
          </p>
          <p className="text-sm text-muted-foreground">
            {t.squad.col.ca} <Ability value={p.ca} kind="ca" />{' · '}{t.squad.col.pa} <Ability value={p.pa} kind="pa" />{' · '}
            {t.scouting.value} <span className="font-medium text-slate-200" title={t.scouting.valueTitle}>{valueText(p.value)}</span>
            {' · '}{t.rating.avg} <AvgRating value={p.avgRating ?? null} matches={p.ratedMatches ?? 0} />
            {(p.ratedMatches ?? 0) > 0 && <span className="text-xs"> ({t.rating.matches(p.ratedMatches ?? 0)})</span>}
            {p.wage !== null && <> · {t.player.wage} <span className="font-medium text-slate-200">{t.scouting.perWeek(p.wage.toLocaleString(lang))}</span></>}
          </p>
          {owner && <LoanBadge club={owner} />}
        </div>

        <div className="grid grid-cols-[1fr_7rem] gap-4 @[42rem]:contents">
          <BestRoleList items={best} focus={focus} />
          <PositionPitch positions={p.positions} highlight={focus.focus?.positions} />
        </div>
      </div>

      {extra}

      <AttributeGrid attributes={p.attributes} groups={ATTRIBUTE_GROUP_IDS} focus={focus}
        className="grid grid-cols-2 gap-x-5 gap-y-4 @[36rem]:grid-cols-3 @[52rem]:grid-cols-4" />
    </div>
  )
}
