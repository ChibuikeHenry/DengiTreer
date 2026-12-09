import { useEffect, useState } from 'react'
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

/**
 * Live sub-tree for an unclaimed (or any) member being built by admin under a host account.
 * Path: users/{hostUid}/memberTrees/{memberId}/familyMembers
 */
export function useMemberSubtree(
  hostUid: string | null,
  focusMember: AdminTreeMember | null,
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
            [m.firstName, m.lastName].filter(Boolean).join(' ').trim() ||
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

  return data
}
