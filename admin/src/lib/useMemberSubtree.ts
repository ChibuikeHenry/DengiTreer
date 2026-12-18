import { useEffect, useMemo, useState } from 'react'
import { collection, onSnapshot } from 'firebase/firestore'
import { db } from '../firebase'
import type { AdminTreeMember, UserFamilyTreeData } from './useUserFamilyTree'

function formatDate(timestamp: unknown): string {
  if (!timestamp) return 'Recent'
  try {
    const date =
      typeof timestamp === 'object' &&
      timestamp &&
      'toDate' in timestamp &&
      typeof (timestamp as { toDate: () => Date }).toDate === 'function'
        ? (timestamp as { toDate: () => Date }).toDate()
        : new Date(timestamp as string | number | Date)
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  } catch {
    return 'Recent'
  }
}

function formatRoleLabel(role: string, parentSlot?: string | null, lineageSide?: string | null): string {
  const r = (role || 'member').toLowerCase().trim()
  if (r === 'father') return 'Father'
  if (r === 'mother') return 'Mother'
  if (r === 'parent') {
    if (parentSlot === 'father') return 'Father'
    if (parentSlot === 'mother') return 'Mother'
    return 'Parent'
  }
  if (r === 'spouse') return 'Spouse'
  if (r === 'child') return 'Child'
  if (r === 'sibling') return 'Sibling'
  if (r === 'grandparent') {
    const side = lineageSide ? `${lineageSide.charAt(0).toUpperCase() + lineageSide.slice(1)} ` : ''
    const slot =
      parentSlot === 'father' ? 'Grandfather' : parentSlot === 'mother' ? 'Grandmother' : 'Grandparent'
    return `${side}${slot}`
  }
  if (r === 'great-grandparent') return 'Great-Grandparent'
  return r.charAt(0).toUpperCase() + r.slice(1)
}

const NO_MEMBERS: AdminTreeMember[] = []

type HostRelation = 'parent' | 'spouse' | 'child' | 'sibling' | 'grandparent'

function hostRelationOf(role: string): HostRelation | null {
  const r = (role || '').toLowerCase().trim()
  if (r === 'father' || r === 'mother' || r === 'parent') return 'parent'
  if (r === 'spouse' || r === 'child' || r === 'sibling' || r === 'grandparent') return r
  return null
}

function slotOf(m: AdminTreeMember): 'father' | 'mother' | null {
  if (m.parentSlot === 'father' || m.rawRole === 'father') return 'father'
  if (m.parentSlot === 'mother' || m.rawRole === 'mother') return 'mother'
  return null
}

/** True when `m` has no shared-parent links, or one of them points at `parentId`. */
function sharesParent(m: AdminTreeMember, parentId: string): boolean {
  const ids = [m.sharedFatherMemberId, m.sharedMotherMemberId].filter(Boolean)
  return ids.length === 0 || ids.includes(parentId)
}

/**
 * Relatives of `focus` that already exist on the host account tree but not in
 * users/{host}/memberTrees/{focus}/familyMembers (e.g. host's other parent → spouse,
 * host and siblings → children). Read-only: edit them from the host tree.
 */
function deriveHostRelatives(
  hostUid: string,
  focus: AdminTreeMember,
  hostMembers: AdminTreeMember[],
): AdminTreeMember[] {
  const hostFocus = hostMembers.find((m) => m.id === focus.id && !m.isSelf)
  if (!hostFocus) return []
  const kind = hostRelationOf(hostFocus.rawRole)
  if (!kind) return []

  const hostSelf = hostMembers.find((m) => m.isSelf) ?? null
  const others = hostMembers.filter((m) => !m.isSelf && m.id !== hostFocus.id)
  const out: AdminTreeMember[] = []

  const add = (
    source: AdminTreeMember,
    rawRole: 'parent' | 'spouse' | 'child' | 'sibling',
    parentSlot: 'father' | 'mother' | null = null,
  ) => {
    const isHostSelf = Boolean(source.isSelf)
    out.push({
      ...source,
      id: isHostSelf ? hostUid : source.id,
      name: source.name.replace(/\s*\(Self\)\s*$/i, ''),
      relationship: formatRoleLabel(rawRole, parentSlot, null),
      rawRole,
      parentSlot,
      parentKind: rawRole === 'parent' ? source.parentKind ?? null : null,
      lineageSide: null,
      isSelf: false,
      editable: false,
      ...(isHostSelf
        ? { claimed: true, claimedByUid: hostUid, targetTreeUid: hostUid }
        : {}),
    })
  }

  const parentsOf = (list: AdminTreeMember[]) =>
    list.filter((m) => hostRelationOf(m.rawRole) === 'parent')

  if (kind === 'parent') {
    if (hostSelf) add(hostSelf, 'child')
    others
      .filter((m) => m.rawRole === 'sibling' && sharesParent(m, hostFocus.id))
      .forEach((m) => add(m, 'child'))
    if (hostFocus.parentKind !== 'step') {
      parentsOf(others)
        .filter((m) => m.parentKind !== 'step')
        .forEach((m) => add(m, 'spouse'))
    }
    const side = slotOf(hostFocus) === 'father' ? 'paternal' : slotOf(hostFocus) === 'mother' ? 'maternal' : null
    if (side) {
      others
        .filter((m) => m.rawRole === 'grandparent' && m.lineageSide === side)
        .forEach((m) => add(m, 'parent', slotOf(m)))
    }
  } else if (kind === 'spouse') {
    if (hostSelf) add(hostSelf, 'spouse')
    others
      .filter((m) => m.rawRole === 'child' && sharesParent(m, hostFocus.id))
      .forEach((m) => add(m, 'child'))
  } else if (kind === 'child') {
    if (hostSelf) add(hostSelf, 'parent', slotOf(hostSelf))
    const spouses = others.filter((m) => m.rawRole === 'spouse')
    const linkedIds = [hostFocus.sharedFatherMemberId, hostFocus.sharedMotherMemberId]
    spouses
      .filter((m) => linkedIds.includes(m.id) || (!linkedIds.some(Boolean) && spouses.length === 1))
      .forEach((m) => add(m, 'parent', slotOf(m)))
  } else if (kind === 'sibling') {
    if (hostSelf) add(hostSelf, 'sibling')
    const linkedIds = [hostFocus.sharedFatherMemberId, hostFocus.sharedMotherMemberId].filter(Boolean)
    parentsOf(others)
      .filter((m) => linkedIds.length === 0 || linkedIds.includes(m.id))
      .forEach((m) => add(m, 'parent', slotOf(m)))
    others.filter((m) => m.rawRole === 'sibling').forEach((m) => add(m, 'sibling'))
  } else if (kind === 'grandparent') {
    const slot = slotOf(hostFocus)
    parentsOf(others)
      .filter(
        (m) =>
          (hostFocus.lineageSide === 'paternal' && slotOf(m) === 'father') ||
          (hostFocus.lineageSide === 'maternal' && slotOf(m) === 'mother'),
      )
      .forEach((m) => add(m, 'child'))
    others
      .filter(
        (m) =>
          m.rawRole === 'grandparent' &&
          m.lineageSide === hostFocus.lineageSide &&
          Boolean(slot) &&
          Boolean(slotOf(m)) &&
          slotOf(m) !== slot,
      )
      .forEach((m) => add(m, 'spouse'))
  }

  return out
}

/**
 * Live sub-tree for an unclaimed (or any) member being built by admin under a host account.
 * Path: users/{hostUid}/memberTrees/{memberId}/familyMembers
 *
 * `hostMembers` (the host account's tree) is used to hydrate relatives that are already
 * linked to the focus person on the host tree but missing from the sparse sub-tree.
 */
export function useMemberSubtree(
  hostUid: string | null,
  focusMember: AdminTreeMember | null,
  hostMembers: AdminTreeMember[] = NO_MEMBERS,
): UserFamilyTreeData {
  const [data, setData] = useState<UserFamilyTreeData>({
    ownerName: '',
    ownerEmail: '',
    ownerPhotoUrl: null,
    ownerRole: 'Member',
    ownerStatus: 'Active',
    ownerJoined: '',
    members: [],
    loading: true,
  })

  useEffect(() => {
    if (!hostUid || !focusMember) {
      setData({
        ownerName: '',
        ownerEmail: '',
        ownerPhotoUrl: null,
        ownerRole: 'Member',
        ownerStatus: 'Active',
        ownerJoined: '',
        members: [],
        loading: false,
      })
      return
    }

    const self: AdminTreeMember = {
      ...focusMember,
      id: focusMember.id,
      name: focusMember.name.replace(/\s*\(Self\)\s*$/i, ''),
      relationship: 'Self (Building)',
      rawRole: 'self',
      isSelf: true,
      claimed: focusMember.claimed,
      claimedByUid: focusMember.claimedByUid,
      targetTreeUid: focusMember.targetTreeUid,
    }

    setData((prev) => ({
      ...prev,
      ownerName: self.name,
      ownerEmail: self.email || '',
      ownerPhotoUrl: self.photoUrl,
      ownerRole: 'Member',
      ownerStatus: self.claimed ? 'Claimed' : 'Unclaimed',
      ownerJoined: self.addedDate,
      members: [self],
      loading: true,
    }))

    const unsub = onSnapshot(
      collection(db, 'users', hostUid, 'memberTrees', focusMember.id, 'familyMembers'),
      (snap) => {
        const relatives: AdminTreeMember[] = snap.docs.map((docSnap) => {
          const m = docSnap.data()
          const rawRole = String(m.role || 'member').toLowerCase().trim()
          const name =
            String(m.displayName || '').trim() ||
            [m.firstName, m.middleName, m.lastName].filter(Boolean).join(' ').trim() ||
            String(m.inviteeEmail || '').trim() ||
            'Family member'
          return {
            id: docSnap.id,
            name,
            email: m.inviteeEmail ? String(m.inviteeEmail) : null,
            photoUrl: m.photoURL ? String(m.photoURL) : null,
            relationship: formatRoleLabel(rawRole, m.parentSlot, m.lineageSide),
            rawRole,
            parentSlot: m.parentSlot || null,
            parentKind: m.parentKind || null,
            lineageSide: m.lineageSide || null,
            siblingRelationship: m.siblingRelationship || null,
            sharedFatherMemberId: m.sharedFatherMemberId ? String(m.sharedFatherMemberId) : null,
            sharedMotherMemberId: m.sharedMotherMemberId ? String(m.sharedMotherMemberId) : null,
            firstName: m.firstName ? String(m.firstName) : null,
            middleName: m.middleName ? String(m.middleName) : null,
            lastName: m.lastName ? String(m.lastName) : null,
            gender: m.gender ? String(m.gender) : null,
            phone: m.phone ? String(m.phone) : null,
            bio: m.bio ? String(m.bio) : null,
            dateOfBirth: m.dateOfBirth ? String(m.dateOfBirth) : null,
            dateOfDeath: m.dateOfDeath ? String(m.dateOfDeath) : null,
            occupation: m.occupation ? String(m.occupation) : null,
            educationLevel: m.educationLevel ? String(m.educationLevel) : null,
            maritalStatus: m.maritalStatus ? String(m.maritalStatus) : null,
            anniversaryDate: m.anniversaryDate ? String(m.anniversaryDate) : null,
            memberStatus: m.memberStatus === 'deceased' ? 'deceased' : 'living',
            claimed: Boolean(m.claimedByUid || m.joinedUid || m.profileClaimed),
            claimedByUid: m.claimedByUid || m.joinedUid || null,
            targetTreeUid: m.claimedByUid || m.joinedUid || null,
            addedDate: formatDate(m.createdAt),
            editable: true,
          }
        })

        setData({
          ownerName: self.name,
          ownerEmail: self.email || '',
          ownerPhotoUrl: self.photoUrl,
          ownerRole: 'Member',
          ownerStatus: self.claimed ? 'Claimed' : 'Unclaimed',
          ownerJoined: self.addedDate,
          members: [self, ...relatives],
          loading: false,
        })
      },
      () => {
        setData((prev) => ({ ...prev, loading: false }))
      },
    )

    return () => unsub()
  }, [
    hostUid,
    focusMember?.id,
    focusMember?.name,
    focusMember?.email,
    focusMember?.photoUrl,
    focusMember?.claimed,
    focusMember?.claimedByUid,
    focusMember?.targetTreeUid,
    focusMember?.addedDate,
  ])

  return useMemo(() => {
    if (!hostUid || !focusMember || data.loading || hostMembers.length === 0) return data
    const derived = deriveHostRelatives(hostUid, focusMember, hostMembers)
    if (derived.length === 0) return data
    const ids = new Set(data.members.map((m) => m.id))
    const claimedUids = new Set(
      data.members.map((m) => m.claimedByUid).filter((uid): uid is string => Boolean(uid)),
    )
    const extra = derived.filter(
      (m) => !ids.has(m.id) && !(m.claimedByUid && claimedUids.has(m.claimedByUid)),
    )
    return extra.length ? { ...data, members: [...data.members, ...extra] } : data
  }, [data, hostUid, focusMember, hostMembers])
}
