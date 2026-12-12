export const actionGroups = ['shopping', 'order', 'prep', 'icoi'] as const

type Item = {
  unit: string, item_type: string, check_frequency: string,
  par_level: number | null, reorder_level: number | null
}
type StoreTarget = { unit: string, minimum_quantity: number | null, action_group: string, note: string }

export function shortageFor(item: Item, stored: StoreTarget | undefined, available: number | null) {
  const target = stored?.unit === item.unit ? stored : undefined
  const minimum = target ? target.minimum_quantity : (item.par_level ?? item.reorder_level ?? null)
  const quantity = available != null && minimum != null && item.check_frequency !== 'as_needed'
    ? Math.max(0, Math.round((minimum - available) * 1000) / 1000) : null
  return {
    minimum_quantity: minimum,
    action_group: target?.action_group ?? (item.item_type === 'prepared' ? 'prep' : 'shopping'),
    shortage_note: target?.note ?? '',
    shortage_quantity: quantity,
  }
}
