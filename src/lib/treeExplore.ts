import type { TreeMember } from './familyTreeMembers'
import { fetchMemberSubtreeRelatives } from './memberSubtree'
import { fetchUserProfile } from './userProfile'

/** UID of the account whose tree should load when exploring this node. */
export function getMemberExploreRootUid(member: TreeMember): string | null {
  if (member.joinedUid) return member.joinedUid
  if (member.id.startsWith('inviter-')) {
    return member.id.slice('inviter-'.length) || null
  }
  return null
}

export type ExploreAccessReason =
  | 'inviter'
  | 'invitee'
  | 'self'
  | 'unclaimed'
  | 'none'

export async function resolveExploreAccess(
  viewerUid: string,
  member: TreeMember,
  viewerInvitedByUid: string | null,
  options?: { treeHostUid?: string | null },
): Promise<{ allowed: boolean; rootUid: string | null; reason: ExploreAccessReason; focusMemberId?: string | null }> {
  const rootUid = getMemberExploreRootUid(member)
  if (rootUid) {
    if (rootUid === viewerUid) {
      return { allowed: false, rootUid, reason: 'self' }
    }
    if (viewerInvitedByUid && rootUid === viewerInvitedByUid) {
      return { allowed: true, rootUid, reason: 'inviter' }
    }

    try {
      const profile = await fetchUserProfile(rootUid)
      if (profile?.invitedByUid === viewerUid) {
        return { allowed: true, rootUid, reason: 'invitee' }
      }
    } catch {
      /* ignore */
    }

    return { allowed: false, rootUid, reason: 'none' }
  }

  // Unclaimed relative on this tree: allow explore when they have an admin-built
  // sub-tree (siblings/parents/children) so viewers can keep walking the family.
  if (member.id.startsWith('inviter-')) {
    return { allowed: false, rootUid: null, reason: 'none' }
  }

  const treeHostUid = (options?.treeHostUid || viewerInvitedByUid || viewerUid).trim()
  if (!treeHostUid) {
    return { allowed: false, rootUid: null, reason: 'none' }
  }

  try {
    const relatives = await fetchMemberSubtreeRelatives(treeHostUid, member.id)
    if (relatives.length > 0) {
      return {
        allowed: true,
        rootUid: treeHostUid,
        reason: 'unclaimed',
        focusMemberId: member.id,
      }
    }
  } catch {
    /* ignore */
  }

  // Still allow focusing this unclaimed person on the owner's ego tree.
  return {
    allowed: true,
    rootUid: treeHostUid,
    reason: 'unclaimed',
    focusMemberId: member.id,
  }
}

export function exploreAccessHint(reason: ExploreAccessReason): string {
  switch (reason) {
    case 'inviter':
      return 'View their branch of your extended family.'
    case 'invitee':
      return 'View the tree they are building from their perspective.'
    case 'unclaimed':
      return 'Explore their place on the family tree, including relatives already added for them.'
    default:
      return ''
  }
}

/** Build the Family Tree URL for an explore result. */
export function exploreTreeHref(rootUid: string, focusMemberId?: string | null) {
  const params = new URLSearchParams()
  params.set('explore', rootUid)
  if (focusMemberId?.trim()) params.set('focus', focusMemberId.trim())
  return `/home/tree?${params.toString()}`
}
