import { ChevronsUpDownIcon, TriangleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { roleInitials, setRoleAbbrev, useRoleAbbrevs } from '@/lib/roleAbbrev'
import { Input } from '@/components/ui/input'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { Position } from '@/domain/positions'
import { rateRole, type RoleRating } from '@/domain/rating'
import type { Cell } from '@/domain/pitch'
import { roleFits, roleRule } from '@/domain/roleRules'
import { roleRuleText } from '@/lib/roleRuleText'
import { commandFilter } from '@/domain/search'
import type { Phase, Player, RoleDefinition } from '@/domain/types'
import { RatingBadge } from '@/components/ui'
import { useI18n } from '@/i18n'

/**
 * Choix d'un rôle avec recherche : les rôles prévus pour le poste (et la phase, si elle est donnée) d'abord,
 * puis tous les autres (avec leurs postes d'origine). Remplace le menu déroulant natif, illisible avec ~80 rôles.
 * Avec un joueur, chaque rôle affiche sa note à ce poste et les rôles du poste sont triés
 * de la meilleure à la moins bonne note.
 * Les rôles que FM27 ne propose pas à cette place sont grisés, avec la raison.
 */
export function RolePicker({ roles, value, current, position, phase, cell, cells, player, onChange, className }: {
  roles: RoleDefinition[]
  value: string
  /** Rôle affiché (résolu), utile si l'identifiant enregistré n'existe plus. */
  current: RoleDefinition
  position: Position
  /** Phase du terrain : les rôles FM de l'autre phase ne sont pas proposés. */
  phase: Phase
  /** Case du poste et cases de toute l'équipe dans cette phase : certains rôles dépendent de la forme. */
  cell: Cell
  cells: readonly Cell[]
  /** Joueur placé sur le poste : sa note pour chaque rôle. */
  player?: Player | null
  onChange: (roleId: string) => void
  className?: string
}) {
  const { t, roleName } = useI18n()
  const [open, setOpen] = useState(false)
  const abbrevs = useRoleAbbrevs()
  const fullName = roleName(current)
  const shortName = abbrevs[current.id] ?? roleInitials(fullName)
  // Notes calculées seulement à l'ouverture (environ 80 rôles).
  const ratings = new Map<string, RoleRating>()
  if (open && player) for (const r of roles) ratings.set(r.id, rateRole(player, r, position))
  const byRating = (a: RoleDefinition, b: RoleDefinition) => (ratings.get(b.id)?.score ?? 0) - (ratings.get(a.id)?.score ?? 0)
  const rule = (r: RoleDefinition) => roleRule(r, cell, cells, phase)
  const currentRule = rule(current)
  const issue = currentRule && roleRuleText(t, current, currentRule, phase)
  const fits = open ? roles.filter((r) => roleFits(r, position, phase)) : []
  const forPosition = fits.filter((r) => !rule(r))
  const blocked = fits.filter(rule)
  const others = open ? roles.filter((r) => !roleFits(r, position, phase)) : []
  if (player) {
    forPosition.sort(byRating)
    others.sort(byRating)
  }
  const pick = (id: string) => {
    onChange(id)
    setOpen(false)
  }
  const item = (r: RoleDefinition, withPositions: boolean) => (
    <CommandItem key={r.id} value={`${roleName(r)} ${r.id}`} data-checked={r.id === value} disabled={rule(r) !== null} onSelect={() => pick(r.id)}
      className="text-xs">
      <span className="truncate">{roleName(r)}</span>
      {withPositions && (
        <span className="ml-auto shrink-0 pl-2 text-[10px] text-muted-foreground">
          {r.positions.map((p) => t.positions[p]).join('/')}
        </span>
      )}
      {ratings.has(r.id) && <RatingBadge rating={ratings.get(r.id)!} size="sm" className={withPositions ? 'ml-2' : 'ml-auto'} />}
    </CommandItem>
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title={issue ? `${fullName} — ${issue}` : fullName}
          onPointerDown={(e) => e.stopPropagation()}
          className={cn('flex min-w-0 items-center gap-1 rounded px-1 text-left text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50', className)}>
          {/* note du joueur placé pour le rôle choisi, juste avant le nom du rôle */}
          {/* tailles en em : suit le texte de la carte, qui grandit avec le terrain */}
          {player && <RatingBadge rating={rateRole(player, current, position)} size="sm" className="h-[1.35em] min-w-[2.2em] shrink-0 px-[0.25em] text-[0.9em] font-bold shadow-none" />}
          {issue && <TriangleAlertIcon className="size-[1.1em] shrink-0 text-danger-text" aria-label={issue} />}
          <span className={cn('min-w-0 flex-1 truncate', issue && 'text-danger-text')}>{shortName}</span>
          <ChevronsUpDownIcon className="size-[1em] shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className={cn('p-0', player ? 'w-80' : 'w-72')} align="start">
        <div className="flex items-center gap-2 border-b border-border px-2 py-1.5" title={t.tactic.roleAbbrevHint}>
          <span className="shrink-0 text-xs text-muted-foreground">{t.tactic.roleAbbrev}</span>
          <Input className="h-7 flex-1 text-xs" value={abbrevs[current.id] ?? ''} placeholder={roleInitials(fullName)}
            onChange={(e) => setRoleAbbrev(current.id, e.target.value)} />
        </div>
        <Command filter={commandFilter}>
          <CommandInput placeholder={t.tactic.searchRole} />
          <CommandList className="max-h-80">
            <CommandEmpty>{t.tactic.noRole}</CommandEmpty>
            <CommandGroup heading={t.tactic.rolesForPosition(t.positions[position])}>
              {forPosition.map((r) => item(r, false))}
            </CommandGroup>
            {blocked.length > 0 && (
              <CommandGroup heading={t.tactic.unavailableRoles}>
                {blocked.map((r) => (
                  <CommandItem key={r.id} value={`${roleName(r)} ${r.id}`} disabled className="text-xs">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{roleName(r)}</span>
                      <span className="block text-[10px] text-muted-foreground">{roleRuleText(t, r, rule(r)!, phase)}</span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {others.length > 0 && (
              <CommandGroup heading={t.tactic.otherRoles}>
                {others.map((r) => item(r, true))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
