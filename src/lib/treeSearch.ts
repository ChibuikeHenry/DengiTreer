import {
  memberRelationshipLabel,
  roleLabel,
  treeMemberRoleLabel,
  type TreeMember,
} from './familyTreeMembers'
import { siblingRelationshipLabel } from './siblingRelationship'

export type TreeSearchEntry = {
  key: string
  name: string
  subtitle: string
  kind: 'self' | 'member'
  memberId?: string
  /** Whose tree hosts this person (deep hits from a relative's tree). */
  treeOwnerUid?: string
  /** How this person relates to you (search + display). */
  relationToYou?: string
}

/** Parse deep-index ids shaped like `via:<treeOwnerUid>:<invitationId>`. */
export function parseDeepSearchMemberId(memberId: string): {
  memberId: string
  treeOwnerUid?: string
} {
  if (!memberId.startsWith('via:')) return { memberId }
  const rest = memberId.slice(4)
  const split = rest.indexOf(':')
  if (split <= 0) return { memberId }
  return {
    treeOwnerUid: rest.slice(0, split),
    memberId: rest.slice(split + 1),
  }
}

/**
 * Precise synonym sets for relationship search.
 * A query token that matches any alias in a set only matches members who have
 * one of that same set in their relationship terms — never the whole "parent"
 * bucket (so "daddy" ≠ stepmother / grandfather).
 */
const FATHER_ALIASES = [
  'father',
  'dad',
  'daddy',
  'papa',
  'step-father',
  'stepfather',
  'adoptive father',
]
const MOTHER_ALIASES = [
  'mother',
  'mom',
  'mommy',
  'mama',
  'step-mother',
  'stepmother',
  'adoptive mother',
]
const PARENT_ALIASES = [
  'parent',
  'parents',
  'step-parent',
  'stepparent',
  'step parent',
  'adoptive parent',
]
const GRANDFATHER_ALIASES = [
  'grandfather',
  'grandpa',
  'step-grandfather',
  'paternal grandfather',
  'maternal grandfather',
]
const GRANDMOTHER_ALIASES = [
  'grandmother',
  'grandma',
  'step-grandmother',
  'paternal grandmother',
  'maternal grandmother',
]
const GRANDPARENT_ALIASES = ['grandparent', 'grandparents', 'paternal', 'maternal']
const GREAT_GRANDPARENT_ALIASES = [
  'great-grandparent',
  'great grandparent',
  'great-grandfather',
  'great grandfather',
  'great-grandmother',
  'great grandmother',
  'great grandma',
  'great grandpa',
]
const SON_ALIASES = ['son']
const DAUGHTER_ALIASES = ['daughter']
const CHILD_ALIASES = ['child', 'children', 'kid', 'kids']
const BROTHER_ALIASES = [
  'brother',
  'half-brother',
  'half brother',
  'step-brother',
  'step brother',
]
const SISTER_ALIASES = ['sister', 'half-sister', 'half sister', 'step-sister', 'step sister']
const SIBLING_ALIASES = ['sibling', 'siblings']
const HUSBAND_ALIASES = ['husband']
const WIFE_ALIASES = ['wife']
const SPOUSE_ALIASES = ['spouse', 'partner', 'married']
const FAMILY_ALIASES = ['family', 'relative', 'relatives', 'relation', 'relationship']

const RELATIONSHIP_SYNONYM_SETS: string[][] = [
  FATHER_ALIASES,
  MOTHER_ALIASES,
  PARENT_ALIASES,
  GRANDFATHER_ALIASES,
  GRANDMOTHER_ALIASES,
  GRANDPARENT_ALIASES,
  GREAT_GRANDPARENT_ALIASES,
  SON_ALIASES,
  DAUGHTER_ALIASES,
  CHILD_ALIASES,
  BROTHER_ALIASES,
  SISTER_ALIASES,
  SIBLING_ALIASES,
  HUSBAND_ALIASES,
  WIFE_ALIASES,
  SPOUSE_ALIASES,
  FAMILY_ALIASES,
]

/** Flat list used only to detect whether a query token is a relationship word. */
const FAMILY_QUERY_ALIASES: Record<string, string[]> = {
  parent: [...FATHER_ALIASES, ...MOTHER_ALIASES, ...PARENT_ALIASES],
  grandparent: [...GRANDFATHER_ALIASES, ...GRANDMOTHER_ALIASES, ...GRANDPARENT_ALIASES],
  'great-grandparent': GREAT_GRANDPARENT_ALIASES,
  child: [...SON_ALIASES, ...DAUGHTER_ALIASES, ...CHILD_ALIASES],
  sibling: [...BROTHER_ALIASES, ...SISTER_ALIASES, ...SIBLING_ALIASES],
  spouse: [...HUSBAND_ALIASES, ...WIFE_ALIASES, ...SPOUSE_ALIASES],
  family: FAMILY_ALIASES,
}

/** Gender-neutral relationship terms shared by every parent (not mom/dad). */
const PARENT_SHARED_ALIASES = [
  'parent',
  'parents',
  'step-parent',
  'stepparent',
  'adoptive parent',
]

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** All phrases that describe this member's relationship to you. */
export function relationshipToYouTerms(member: TreeMember): string[] {
  const terms = new Set<string>()
  const add = (...values: Array<string | null | undefined>) => {
    for (const value of values) {
      if (!value?.trim()) continue
      terms.add(normalize(value))
    }
  }

  const role = treeMemberRoleLabel(member)
  const rel = memberRelationshipLabel(member)
  add(role, rel, roleLabel(member.role), member.role)

  const gender = (member.gender || '').toLowerCase()
  const isMale = gender === 'male' || gender === 'm'
  const isFemale = gender === 'female' || gender === 'f'
  const side = member.lineageSide
  const kind = member.parentKind
  const slot = member.parentSlot

  switch (member.role) {
    case 'parent':
      add(...PARENT_SHARED_ALIASES)
      if (slot === 'father' || isMale) {
        add('father', 'dad', 'daddy', 'papa', 'step-father', 'stepfather', 'adoptive father')
      } else if (slot === 'mother' || isFemale) {
        add('mother', 'mom', 'mommy', 'mama', 'step-mother', 'stepmother', 'adoptive mother')
      } else {
        // Unknown gender — keep both so relationship search still works.
        add('father', 'dad', 'daddy', 'papa', 'mother', 'mom', 'mommy', 'mama')
      }
      if (kind === 'step') add('step parent', 'step-parent', 'stepparent')
      if (kind === 'adoptive') add('adoptive parent')
      break
    case 'grandparent':
      add('grandparent', 'grandparents')
      if (slot === 'father' || isMale) add('grandfather', 'grandpa', 'step-grandfather')
      else if (slot === 'mother' || isFemale) add('grandmother', 'grandma', 'step-grandmother')
      else add('grandfather', 'grandpa', 'grandmother', 'grandma')
      if (side === 'paternal') {
        add('paternal', 'fathers side', "father's side")
        if (slot === 'father' || isMale) add('paternal grandfather')
        if (slot === 'mother' || isFemale) add('paternal grandmother')
      }
      if (side === 'maternal') {
        add('maternal', 'mothers side', "mother's side")
        if (slot === 'father' || isMale) add('maternal grandfather')
        if (slot === 'mother' || isFemale) add('maternal grandmother')
      }
      break
    case 'great-grandparent':
      add('great-grandparent', 'great grandparent', 'grandparent', 'grandparents')
      if (slot === 'father' || isMale) add('great-grandfather', 'great grandfather', 'grandfather', 'grandpa')
      else if (slot === 'mother' || isFemale)
        add('great-grandmother', 'great grandmother', 'grandmother', 'grandma')
      else {
        add(
          'great-grandfather',
          'great grandfather',
          'great-grandmother',
          'great grandmother',
          'grandfather',
          'grandma',
          'grandpa',
          'grandmother',
        )
      }
      if (side) add(side)
      break
    case 'child':
      add('child', 'children', 'kid', 'kids')
      if (isMale) add('son')
      else if (isFemale) add('daughter')
      else add('son', 'daughter')
      break
    case 'sibling':
      add('sibling', 'siblings')
      if (member.siblingRelationship) {
        add(siblingRelationshipLabel(member.siblingRelationship), member.siblingRelationship)
      }
      if (isMale) add('brother', 'half-brother', 'half brother', 'step-brother', 'step brother')
      else if (isFemale) add('sister', 'half-sister', 'half sister', 'step-sister', 'step sister')
      else add(...FAMILY_QUERY_ALIASES.sibling)
      break
    case 'spouse':
      add('spouse', 'partner', 'married')
      if (isMale) add('husband')
      else if (isFemale) add('wife')
      else add('husband', 'wife')
      break
    default:
      break
  }

  return [...terms]
}

/** Name (+ email) only — no bios / "child of …" text that false-match name fragments like "chi". */
function memberTextHaystack(member: TreeMember): string {
  const parts = [
    member.displayName,
    member.firstName,
    member.lastName,
    member.inviteeEmail,
  ]
  return normalize(
    parts.filter((p): p is string => Boolean(p && String(p).trim())).join(' '),
  )
}

function memberRelationTermSet(member: TreeMember): Set<string> {
  return new Set(relationshipToYouTerms(member).map(normalize))
}

function selfSearchHaystack(name: string, position: string | null): string {
  return normalize([name, position, 'you', 'self', 'me', 'profile'].filter(Boolean).join(' '))
}

/** Short abbreviations users intentionally type for relationships. */
const SHORT_RELATION_PREFIXES = new Set(['bro', 'sis', 'mom', 'dad', 'kid', 'mum', 'pop'])

/**
 * True when `token` is a relationship word (exact or clear prefix), not a name fragment.
 * "chi" must NOT match "child" — that broke name search for Chinyere / chichi.
 */
function tokenMatchesAlias(token: string, alias: string): boolean {
  if (!token || !alias) return false
  if (token === alias) return true
  // Intentional short abbreviations: "bro" → brother, "dad" → daddy (via extension rule below)
  if (SHORT_RELATION_PREFIXES.has(token) && alias.startsWith(token)) return true
  // Longer prefixes only: "chil" → child, "moth" → mother, "grand" → grandfather
  if (token.length >= 4 && alias.startsWith(token)) return true
  // "daddy" → dad, "mommy" → mom (token extends a short alias)
  if (alias.length >= 3 && token.startsWith(alias) && token.length <= alias.length + 3) return true
  return false
}

function tokenMatchesAnyAlias(token: string, aliases: string[]): boolean {
  return aliases.some((alias) => tokenMatchesAlias(token, alias))
}

/** Synonym set(s) a relationship token maps to (exact term match, not substring). */
function synonymSetsForToken(token: string): string[][] {
  const matched: string[][] = []
  for (const set of RELATIONSHIP_SYNONYM_SETS) {
    const normalized = set.map(normalize)
    if (tokenMatchesAnyAlias(token, normalized)) matched.push(normalized)
  }
  return matched
}

function relationTermsMatchToken(token: string, relationTerms: Set<string>): boolean {
  const sets = synonymSetsForToken(token)
  if (sets.length === 0) return false
  return sets.some((synonyms) => synonyms.some((alias) => relationTerms.has(alias)))
}

function queryMatchesMember(
  query: string,
  haystack: string,
  relationTerms: Set<string>,
): boolean {
  const q = normalize(query)
  if (!q) return true
  // Direct text match against name / bio / etc. (not relationship expansion).
  if (haystack.includes(q)) return true

  const tokens = q.split(' ').filter(Boolean)
  if (tokens.length > 1 && tokens.every((token) => haystack.includes(token))) {
    return true
  }

  // Relationship search: match only when a query *token* is a relationship term.
  // Match against this member's relationship terms with precise synonym sets —
  // never substring-scan the full haystack (that made "father" hit "grandfather"
  // and "mama" hit names like "akwa mama" when searching "daddy").
  const allAliases = Object.values(FAMILY_QUERY_ALIASES).flat().map(normalize)
  const familyWideAliases = FAMILY_QUERY_ALIASES.family.map(normalize)
  const relationshipTokens = tokens.filter((token) => tokenMatchesAnyAlias(token, allAliases))
  const nameTokens = tokens.filter((token) => !relationshipTokens.includes(token))

  if (relationshipTokens.length === 0) return false

  const isFamilyWide = relationshipTokens.every((token) =>
    tokenMatchesAnyAlias(token, familyWideAliases),
  )
  if (isFamilyWide) {
    // "family" / "relative" → everyone; with a name token, filter by name
    return nameTokens.length === 0 || nameTokens.every((token) => haystack.includes(token))
  }

  const relationshipOk = relationshipTokens.every((token) =>
    relationTermsMatchToken(token, relationTerms),
  )
  if (!relationshipOk) return false

  // "daddy jennifer" → must be a dad/father AND mention Jennifer
  if (nameTokens.length > 0) {
    return nameTokens.every((token) => haystack.includes(token))
  }

  return true
}

function matchScore(query: string, name: string, haystack: string): number {
  const q = normalize(query)
  const n = normalize(name)
  if (!q) return 0
  if (n === q) return 100
  if (n.startsWith(q)) return 90
  if (n.includes(q)) return 80
  if (haystack.includes(q)) return 60
  const tokens = q.split(' ').filter(Boolean)
  if (tokens.length > 1 && tokens.every((t) => haystack.includes(t))) return 50
  return 40
}

export function buildTreeSearchEntries(options: {
  selfName: string
  selfPosition: string | null
  members: TreeMember[]
  includeSelf: boolean
}): TreeSearchEntry[] {
  const entries: TreeSearchEntry[] = []

  if (options.includeSelf) {
    entries.push({
      key: 'self',
      kind: 'self',
      name: options.selfName.trim() || 'You',
      subtitle: options.selfPosition ? `You · ${options.selfPosition}` : 'Your profile',
      relationToYou: 'You',
    })
  }

  for (const member of options.members) {
    const relation = treeMemberRoleLabel(member)
    const deep = parseDeepSearchMemberId(member.id)
    const viaNote = member.bio.includes('Related via')
      ? member.bio.split('Related via').pop()?.trim()
      : null
    entries.push({
      key: member.id,
      kind: 'member',
      memberId: deep.memberId,
      treeOwnerUid: deep.treeOwnerUid,
      name: member.displayName,
      relationToYou: relation,
      subtitle:
        relation +
        (viaNote ? ` · via ${viaNote}` : '') +
        (member.memberStatus === 'deceased' ? ' · Deceased' : '') +
        (member.inviteStatus === 'pending' ? ' · Invite pending' : ''),
    })
  }

  return entries
}

export function filterTreeSearchEntries(
  query: string,
  entries: TreeSearchEntry[],
  members: TreeMember[],
  options: { selfName: string; selfPosition: string | null; includeSelf: boolean },
  limit = 50,
): TreeSearchEntry[] {
  const q = query.trim()
  if (!q) return []

  const memberById = new Map(members.map((m) => [m.id, m]))

  const matched = entries
    .map((entry) => {
      if (entry.kind === 'self') {
        const haystack = selfSearchHaystack(options.selfName, options.selfPosition)
        const relationTerms = new Set(
          ['you', 'self', 'me', 'profile', options.selfPosition]
            .filter((value): value is string => Boolean(value?.trim()))
            .map(normalize),
        )
        if (!queryMatchesMember(q, haystack, relationTerms)) return null
        return { entry, score: matchScore(q, entry.name, haystack) }
      }
      // Prefer full index key (includes via:<owner>:<id> for deep hits).
      const member = memberById.get(entry.key) ??
        (entry.memberId ? memberById.get(entry.memberId) : null)
      if (!member) return null
      const haystack = memberTextHaystack(member)
      const relationTerms = memberRelationTermSet(member)
      if (!queryMatchesMember(q, haystack, relationTerms)) return null
      return { entry, score: matchScore(q, entry.name, haystack) }
    })
    .filter((row): row is { entry: TreeSearchEntry; score: number } => Boolean(row))
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .map((row) => row.entry)

  if (limit <= 0) return matched
  return matched.slice(0, limit)
}
