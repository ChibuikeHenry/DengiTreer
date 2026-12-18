/** Standard Nigerian / common honorifics shown in a single Title dropdown. */
export const PERSON_TITLES = [
  'Mr',
  'Mrs',
  'Alhaji',
  'Alhaja',
  'Hajiya',
  'Malam',
  'Pastor',
  'Doctor',
  'Apostle',
  'Deacon',
  'Deaconess',
] as const

export type PersonTitle = (typeof PERSON_TITLES)[number]

/** Accepts legacy titles saved before the dropdown list was trimmed. */
export function normalizePersonTitle(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const aliases: Record<string, PersonTitle> = {
    dr: 'Doctor',
    mallam: 'Malam',
    alaji: 'Alhaji',
    alaja: 'Alhaja',
    hajaya: 'Hajiya',
  }
  const key = raw.toLowerCase()
  if (aliases[key]) return aliases[key]
  const match = PERSON_TITLES.find((t) => t.toLowerCase() === key)
  return match ?? raw
}
