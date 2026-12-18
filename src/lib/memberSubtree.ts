import { collection, getDocs } from 'firebase/firestore'
import { db } from './firebase'
import type { InviteRole } from './invitations'
import { parseMemberPrivacy } from './memberPrivacy'
import { parseParentKind, parseParentSlot, type ParentSlot } from './siblingRelationship'
import type { TreeMember } from './familyTreeMembers'

function asTrimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Load admin-built relatives under users/{hostUid}/memberTrees/{memberId}/familyMembers.
 */
export async function fetchMemberSubtreeRelatives(
  hostUid: string,
  memberId: string,
): Promise<TreeMember[]> {
  const host = hostUid.trim()
  const focus = memberId.trim()
  if (!host || !focus || focus.startsWith('inviter-')) return []

  try {
    const snap = await getDocs(
      collection(db, 'users', host, 'memberTrees', focus, 'familyMembers'),
    )
    return snap.docs.map((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>
      const firstName = asTrimmed(data.firstName)
      const middleName = asTrimmed(data.middleName)
      const lastName = asTrimmed(data.lastName)
      const title = asTrimmed(data.title) || null
      const baseName =
        asTrimmed(data.displayName) ||
        [firstName, middleName, lastName].filter(Boolean).join(' ') ||
        'Family member'
      const role = (asTrimmed(data.role) || 'member') as InviteRole
      const parentSlot = data.parentSlot ? parseParentSlot(data.parentSlot) : null
      return {
        id: docSnap.id,
        firstName,
        middleName,
        lastName,
        title,
        displayName: title ? `${title} ${baseName}` : baseName,
        role,
        photoURL: asTrimmed(data.photoURL) || null,
        memberStatus: data.memberStatus === 'deceased' ? 'deceased' : 'living',
        inviteStatus: 'pending',
        joinedUid: asTrimmed(data.claimedByUid) || asTrimmed(data.joinedUid) || null,
        profileClaimed: Boolean(data.claimedByUid || data.joinedUid),
        chatEnabled: true,
        inviterCanEdit: false,
        inviterCanRemove: false,
        privacy: parseMemberPrivacy(data.privacy),
        bio: asTrimmed(data.bio),
        parentSlot,
        parentKind: data.parentKind ? parseParentKind(data.parentKind) : null,
        lineageSide: null,
        sharedFatherMemberId: asTrimmed(data.sharedFatherMemberId) || null,
        sharedMotherMemberId: asTrimmed(data.sharedMotherMemberId) || null,
        siblingRelationship: null,
        dateOfBirth: asTrimmed(data.dateOfBirth) || null,
        dateOfDeath: asTrimmed(data.dateOfDeath) || null,
        inviteeEmail: asTrimmed(data.inviteeEmail) || null,
        gender: asTrimmed(data.gender) || null,
      } satisfies TreeMember
    })
  } catch {
    return []
  }
}

/**
 * Promote parents-of-parents from a parent's memberTrees into ego grandparents.
 */
export async function synthesizeGrandparentsFromParentSubtrees(
  hostUid: string,
  parents: TreeMember[],
  existingIds: Set<string>,
): Promise<TreeMember[]> {
  const synthesized: TreeMember[] = []

  await Promise.all(
    parents.map(async (parent) => {
      const relatives = await fetchMemberSubtreeRelatives(hostUid, parent.id)
      const lineageSide: 'paternal' | 'maternal' | null =
        parent.parentSlot === 'father'
          ? 'paternal'
          : parent.parentSlot === 'mother'
            ? 'maternal'
            : null

      for (const relative of relatives) {
        if (relative.role !== 'parent') continue
        if (existingIds.has(relative.id)) continue
        existingIds.add(relative.id)
        synthesized.push({
          ...relative,
          role: 'grandparent',
          lineageSide,
          parentSlot: (relative.parentSlot as ParentSlot | null) ?? null,
          inviterCanEdit: false,
          inviterCanRemove: false,
        })
      }
    }),
  )

  return synthesized
}
