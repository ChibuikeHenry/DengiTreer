import { useEffect, useState } from 'react'
import { collection, doc, getDocs, onSnapshot, query, where } from 'firebase/firestore'
import { db } from '../firebase'

export type AdminTreeMember = {
  id: string
  name: string
  email: string | null
  photoUrl: string | null
  relationship: string
  rawRole: string
  parentSlot?: 'father' | 'mother' | 'unknown' | null
  parentKind?: 'biological' | 'step' | 'adoptive' | null
  lineageSide?: 'paternal' | 'maternal' | null
  siblingRelationship?: string | null
  /** Shared parent links for child/sibling nodes (member doc ids on the same tree). */
  sharedFatherMemberId?: string | null
  sharedMotherMemberId?: string | null
  firstName?: string | null
  middleName?: string | null
  lastName?: string | null
  gender?: string | null
  phone?: string | null
  bio?: string | null
  dateOfBirth?: string | null
  dateOfDeath?: string | null
  occupation?: string | null
  educationLevel?: string | null
  maritalStatus?: string | null
  anniversaryDate?: string | null
  memberStatus: 'living' | 'deceased'
  claimed: boolean
  claimedByUid: string | null
  targetTreeUid: string | null
  addedDate: string
  /** True when this node is a real familyMembers/invitation doc that admin can edit/remove. */
  editable?: boolean
  isSelf?: boolean
}

export type UserFamilyTreeData = {
  ownerName: string
  ownerEmail: string
  ownerPhotoUrl: string | null
  ownerRole: string
  ownerStatus: string
  ownerJoined: string
  members: AdminTreeMember[]
  loading: boolean
}

function formatDate(timestamp: any): string {
  if (!timestamp) return 'Recent'
  try {
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp)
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
    const slot = parentSlot === 'father' ? 'Grandfather' : parentSlot === 'mother' ? 'Grandmother' : 'Grandparent'
    return `${side}${slot}`
  }
  if (r === 'great-grandparent') return 'Great-Grandparent'
  return r.charAt(0).toUpperCase() + r.slice(1)
}

function extractPhoto(obj: any): string | null {
  if (!obj || typeof obj !== 'object') return null
  return (
    obj.photoURL ||
    obj.photoUrl ||
    obj.avatarUrl ||
    obj.avatar ||
    obj.profileImage ||
    obj.picture ||
    obj.inviteePhoto ||
    null
  )
}

function getReciprocalRoleString(role: string): string {
  const r = (role || '').toLowerCase().trim()
  if (r === 'child') return 'parent'
  if (r === 'parent') return 'child'
  if (r === 'sibling') return 'sibling'
  if (r === 'spouse') return 'spouse'
  if (r === 'grandparent') return 'grandchild'
  return 'relative'
}

/**
 * How `other` (role relative to the inviter) appears to the viewer, given the
 * viewer's role relative to the inviter. Must stay aligned with
 * `roleForViewer` / VIEWER_ROLE_TABLE in src/lib/familyTreeMembers.ts.
 * Returns null when the person should not appear on the viewer's tree.
 */
function mapInviterRoleToViewer(
  viewerRoleToInviter: string,
  otherRoleToInviter: string,
): string | null {
  const v = (viewerRoleToInviter || '').toLowerCase().trim()
  const o = (otherRoleToInviter || '').toLowerCase().trim()
  if (!v || v === 'member') return null

  const table: Record<string, Record<string, string>> = {
    child: {
      parent: 'grandparent',
      spouse: 'parent',
      child: 'sibling',
      grandparent: 'great-grandparent',
      'great-grandparent': 'great-grandparent',
    },
    parent: {
      grandparent: 'great-grandparent',
      parent: 'spouse',
      sibling: 'child',
    },
    sibling: {
      grandparent: 'grandparent',
      parent: 'parent',
      sibling: 'sibling',
      'great-grandparent': 'great-grandparent',
    },
    spouse: {
      child: 'child',
    },
  }

  return table[v]?.[o] ?? null
}

export function useUserFamilyTree(uid: string | null) {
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
    if (!uid) {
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

    let unsubUsers: (() => void) | null = null
    let unsubUser: (() => void) | null = null
    let unsubFamily: (() => void) | null = null
    let unsubInvites1: (() => void) | null = null
    let unsubInvites2: (() => void) | null = null
    let unsubInvites3: (() => void) | null = null
    let unsubInviterTree: (() => void) | null = null

    type UserRecordInfo = { uid: string; photoUrl: string | null; name: string; email: string }
    const usersByEmail = new Map<string, UserRecordInfo>()
    const usersByUid = new Map<string, UserRecordInfo>()

    let ownerInfo = {
      ownerName: 'User',
      ownerEmail: '',
      ownerPhotoUrl: null as string | null,
      ownerRole: 'Member',
      ownerStatus: 'Active',
      ownerJoined: '',
      invitedByUid: null as string | null,
      invitedByEmail: null as string | null,
      familyRole: 'member' as string,
      selfMember: null as AdminTreeMember | null,
    }

    let rawFamilyMembers: any[] = []
    let rawInvitesSentByUid: any[] = []
    let rawInvitesSentByEmail: any[] = []
    let rawInvitesReceivedByEmail: any[] = []
    let rawInviterTreeRecords: any[] = []

    let subscribedInviterUid: string | null = null
    let subscribedEmail: string | null = null

    function getEffectiveInviter(): { inviterUid: string | null; familyRole: string } {
      if (ownerInfo.invitedByUid) {
        return { inviterUid: ownerInfo.invitedByUid, familyRole: ownerInfo.familyRole || 'member' }
      }
      if (rawInvitesReceivedByEmail.length > 0) {
        const withInviter = rawInvitesReceivedByEmail.find((m) => m.inviterUid && m.inviterUid !== uid)
        if (withInviter) {
          return { inviterUid: String(withInviter.inviterUid), familyRole: withInviter.role || 'member' }
        }
      }
      return { inviterUid: null, familyRole: ownerInfo.familyRole || 'member' }
    }

    function checkInviterSubscription() {
      const { inviterUid } = getEffectiveInviter()
      if (inviterUid && inviterUid !== uid && inviterUid !== subscribedInviterUid) {
        subscribedInviterUid = inviterUid
        unsubInviterTree?.()
        unsubInviterTree = onSnapshot(
          query(collection(db, 'invitations'), where('inviterUid', '==', inviterUid)),
          (snap) => {
            rawInviterTreeRecords = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
            updateResult()
          },
        )
      }
    }

    function checkEmailInvites(email: string) {
      if (!email || email === subscribedEmail) return
      subscribedEmail = email

      unsubInvites2?.()
      unsubInvites2 = onSnapshot(
        query(collection(db, 'invitations'), where('inviterEmail', '==', email.toLowerCase())),
        (snap) => {
          rawInvitesSentByEmail = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
          updateResult()
        },
      )

      unsubInvites3?.()
      unsubInvites3 = onSnapshot(
        query(collection(db, 'invitations'), where('inviteeEmail', '==', email.toLowerCase())),
        (snap) => {
          rawInvitesReceivedByEmail = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
          checkInviterSubscription()
          updateResult()
        },
      )
    }

    function updateResult() {
      const combinedMap = new Map<string, AdminTreeMember>()
      const { inviterUid: effectiveInviterUid, familyRole: effectiveFamilyRole } = getEffectiveInviter()

      if (ownerInfo.selfMember) {
        combinedMap.set(ownerInfo.selfMember.id, ownerInfo.selfMember)
      }

      const processRecord = (
        m: any,
        opts: { isInviterTree?: boolean; requireInviterUidMatch?: boolean } = {},
      ) => {
        if (!m || !m.id) return
        const isInviterTree = Boolean(opts.isInviterTree)
        const requireInviterUidMatch = Boolean(opts.requireInviterUidMatch)

        // Spouses/parents/etc. added while building someone else's sub-tree
        // (e.g. uncle's wife) must not appear on the tree owner's ego layout.
        const builtFor = String(m.builtForMemberId ?? '').trim()
        if (builtFor) return

        const recordInviterUid = m.inviterUid != null ? String(m.inviterUid).trim() : ''
        // inviterEmail matches can pull in invites owned by another account — skip those.
        if (requireInviterUidMatch && recordInviterUid && recordInviterUid !== uid) return

        const originalRole = (m.role || 'member').toLowerCase().trim()
        let rawRole = originalRole
        let parentSlot = (m.parentSlot as AdminTreeMember['parentSlot']) || null
        let parentKind = (m.parentKind as AdminTreeMember['parentKind']) || null
        let lineageSide = (m.lineageSide as AdminTreeMember['lineageSide']) || null

        if (isInviterTree) {
          // Ego-safe: drop unmapped inviter-tree people (matches main-app roleForViewer).
          const mapped = mapInviterRoleToViewer(effectiveFamilyRole, originalRole)
          if (!mapped) return
          rawRole = mapped

          if (effectiveFamilyRole === 'child' && mapped === 'parent' && originalRole === 'spouse') {
            parentKind = 'step'
          }
        }

        const email = m.inviteeEmail || m.email || null
        const emailKey = email ? email.toLowerCase().trim() : ''
        const claimedByUid = m.claimedByUid || m.joinedUid || null

        const matchedByUid = claimedByUid ? usersByUid.get(claimedByUid) : null
        const matchedByEmail = emailKey ? usersByEmail.get(emailKey) : null
        const matchedUser = matchedByUid || matchedByEmail

        const photoUrl = extractPhoto(m) || matchedUser?.photoUrl || null
        const claimed = Boolean(claimedByUid || m.claimedAt || m.profileClaimed || matchedUser)
        const targetTreeUid = claimedByUid || matchedUser?.uid || null

        const name =
          m.displayName ||
          [m.firstName || m.inviteeFirstName, m.middleName || m.inviteeMiddleName, m.lastName || m.inviteeLastName]
            .filter(Boolean)
            .join(' ') ||
          m.inviteeName ||
          matchedUser?.name ||
          email ||
          'Family member'

        const displayRole = formatRoleLabel(rawRole, parentSlot, lineageSide)
        // Dedup by person (uid/email), not invitation doc id — same relative can appear
        // on Self's tree and the inviter's tree as separate docs.
        const idKey = claimedByUid || emailKey || m.id
        // Admin edit/delete APIs need the invitation / familyMembers doc id (token).
        const docToken = String(m.inviteToken || m.token || m.id || '').trim()
        const ownedByThisTree =
          !recordInviterUid || recordInviterUid === uid || !requireInviterUidMatch
        const editable =
          !isInviterTree &&
          ownedByThisTree &&
          Boolean(docToken) &&
          !docToken.startsWith('inviter-')

        const nextMember: AdminTreeMember = {
          id: isInviterTree ? idKey : docToken || idKey,
          name,
          email,
          photoUrl,
          relationship: displayRole,
          rawRole,
          parentSlot,
          parentKind,
          lineageSide,
          siblingRelationship: m.siblingRelationship || null,
          sharedFatherMemberId: m.sharedFatherMemberId ? String(m.sharedFatherMemberId) : null,
          sharedMotherMemberId: m.sharedMotherMemberId ? String(m.sharedMotherMemberId) : null,
          firstName: m.firstName || m.inviteeFirstName || null,
          middleName: m.middleName || m.inviteeMiddleName || null,
          lastName: m.lastName || m.inviteeLastName || null,
          gender: m.gender || null,
          phone: m.phone || null,
          bio: m.bio || null,
          dateOfBirth: m.dateOfBirth || null,
          dateOfDeath: m.dateOfDeath || null,
          occupation: m.occupation || null,
          educationLevel: m.educationLevel || null,
          maritalStatus: m.maritalStatus || null,
          anniversaryDate: m.anniversaryDate || null,
          memberStatus: m.memberStatus === 'deceased' ? 'deceased' : 'living',
          claimed,
          claimedByUid,
          targetTreeUid,
          addedDate: formatDate(m.createdAt),
          editable,
        }

        const existing = combinedMap.get(idKey)
        if (!existing) {
          combinedMap.set(idKey, nextMember)
        } else if (existing.editable === false && editable) {
          // Prefer a real editable tree doc over an inferred inviter-tree copy.
          combinedMap.set(idKey, nextMember)
        }
      }

      rawFamilyMembers.forEach((m) => processRecord(m))
      rawInvitesSentByUid.forEach((m) => processRecord(m))
      rawInvitesSentByEmail.forEach((m) =>
        processRecord(m, { requireInviterUidMatch: true }),
      )

      rawInvitesReceivedByEmail.forEach((m) => {
        const inviterUid = m.inviterUid || null
        const inviterEmail = m.inviterEmail || null
        const matchedInviter = inviterUid ? usersByUid.get(inviterUid) : (inviterEmail ? usersByEmail.get(inviterEmail.toLowerCase()) : null)

        const inviterName = m.inviterName || matchedInviter?.name || inviterEmail || 'Family Member'
        const inviterPhoto = matchedInviter?.photoUrl || extractPhoto(m) || null
        const reciprocalRole = getReciprocalRoleString(m.role || 'member')

        const idKey = `inviter-${inviterUid || inviterEmail || m.id}`
        if (!combinedMap.has(idKey)) {
          combinedMap.set(idKey, {
            id: idKey,
            name: inviterName,
            email: inviterEmail,
            photoUrl: inviterPhoto,
            relationship: formatRoleLabel(reciprocalRole, null, null),
            rawRole: reciprocalRole,
            memberStatus: 'living',
            claimed: true,
            claimedByUid: inviterUid || matchedInviter?.uid || null,
            targetTreeUid: inviterUid || matchedInviter?.uid || null,
            addedDate: formatDate(m.createdAt),
          })
        }
      })

      if (effectiveInviterUid) {
        const matchedInviter = usersByUid.get(effectiveInviterUid) || (ownerInfo.invitedByEmail ? usersByEmail.get(ownerInfo.invitedByEmail.toLowerCase()) : null)

        if (matchedInviter) {
          const reciprocalRole = getReciprocalRoleString(effectiveFamilyRole)
          const idKey = `inviter-user-${matchedInviter.uid}`
          if (!combinedMap.has(idKey)) {
            combinedMap.set(idKey, {
              id: idKey,
              name: matchedInviter.name,
              email: matchedInviter.email || ownerInfo.invitedByEmail || null,
              photoUrl: matchedInviter.photoUrl,
              relationship: formatRoleLabel(reciprocalRole, null, null),
              rawRole: reciprocalRole,
              memberStatus: 'living',
              claimed: true,
              claimedByUid: matchedInviter.uid,
              targetTreeUid: matchedInviter.uid,
              addedDate: ownerInfo.ownerJoined,
            })
          }
        }

        // Only remap inviter-tree relatives when the viewer has a real invite role
        // (child/sibling/spouse/parent). familyRole "member" must not inherit the
        // inviter's parents/siblings as if they were Self's.
        if (effectiveFamilyRole && effectiveFamilyRole !== 'member') {
          rawInviterTreeRecords.forEach((m) => {
            if (m.joinedUid === uid) return
            if (
              m.inviteeEmail &&
              ownerInfo.ownerEmail &&
              m.inviteeEmail.toLowerCase() === ownerInfo.ownerEmail.toLowerCase()
            ) {
              return
            }
            if (effectiveInviterUid && m.joinedUid === effectiveInviterUid) return
            processRecord(m, { isInviterTree: true })
          })
        }
      }

      const allMembers = Array.from(combinedMap.values())

      setData({
        ownerName: ownerInfo.ownerName,
        ownerEmail: ownerInfo.ownerEmail,
        ownerPhotoUrl: ownerInfo.ownerPhotoUrl,
        ownerRole: ownerInfo.ownerRole,
        ownerStatus: ownerInfo.ownerStatus,
        ownerJoined: ownerInfo.ownerJoined,
        members: allMembers,
        loading: false,
      })

      // Promote parents-of-parents from memberTrees into ego grandparents.
      void (async () => {
        const parents = allMembers.filter(
          (m) =>
            !m.isSelf &&
            (m.rawRole === 'father' || m.rawRole === 'mother' || m.rawRole === 'parent'),
        )
        if (!parents.length || !uid) return

        const existingIds = new Set(allMembers.map((m) => m.id))
        const synthesized: AdminTreeMember[] = []

        await Promise.all(
          parents.map(async (parent) => {
            try {
              const snap = await getDocs(
                collection(db, 'users', uid, 'memberTrees', parent.id, 'familyMembers'),
              )
              const lineageSide: 'paternal' | 'maternal' | null =
                parent.parentSlot === 'father'
                  ? 'paternal'
                  : parent.parentSlot === 'mother'
                    ? 'maternal'
                    : null

              snap.docs.forEach((docSnap) => {
                const m = docSnap.data()
                const rawRole = String(m.role || 'member').toLowerCase().trim()
                if (rawRole !== 'parent' && rawRole !== 'father' && rawRole !== 'mother') return
                if (existingIds.has(docSnap.id)) return
                existingIds.add(docSnap.id)

                const parentSlot =
                  m.parentSlot === 'father' || m.parentSlot === 'mother'
                    ? m.parentSlot
                    : rawRole === 'father'
                      ? 'father'
                      : rawRole === 'mother'
                        ? 'mother'
                        : null
                const middleName = m.middleName ? String(m.middleName) : null
                const name =
                  String(m.displayName || '').trim() ||
                  [m.firstName, middleName, m.lastName].filter(Boolean).join(' ').trim() ||
                  String(m.inviteeEmail || '').trim() ||
                  'Family member'

                synthesized.push({
                  id: docSnap.id,
                  name,
                  email: m.inviteeEmail ? String(m.inviteeEmail) : null,
                  photoUrl: m.photoURL ? String(m.photoURL) : null,
                  relationship: formatRoleLabel('grandparent', parentSlot, lineageSide),
                  rawRole: 'grandparent',
                  parentSlot,
                  lineageSide,
                  firstName: m.firstName ? String(m.firstName) : null,
                  middleName,
                  lastName: m.lastName ? String(m.lastName) : null,
                  gender: m.gender ? String(m.gender) : null,
                  memberStatus: m.memberStatus === 'deceased' ? 'deceased' : 'living',
                  claimed: Boolean(m.claimedByUid || m.joinedUid || m.profileClaimed),
                  claimedByUid: m.claimedByUid || m.joinedUid || null,
                  targetTreeUid: m.claimedByUid || m.joinedUid || null,
                  addedDate: formatDate(m.createdAt),
                  editable: false,
                })
              })
            } catch {
              /* ignore missing sub-trees */
            }
          }),
        )

        if (synthesized.length === 0) return
        setData((prev) => {
          if (prev.loading) return prev
          const ids = new Set(prev.members.map((m) => m.id))
          const extra = synthesized.filter((m) => !ids.has(m.id))
          if (extra.length === 0) return prev
          return { ...prev, members: [...prev.members, ...extra] }
        })
      })()
    }

    // 0. Listen to all registered users
    unsubUsers = onSnapshot(collection(db, 'users'), (usersSnap) => {
      usersByEmail.clear()
      usersByUid.clear()
      usersSnap.docs.forEach((uDoc) => {
        const uData = uDoc.data()
        const email = typeof uData.email === 'string' ? uData.email.toLowerCase().trim() : ''
        const photo = extractPhoto(uData)
        const name =
          uData.displayName ||
          [uData.firstName, uData.middleName, uData.lastName].filter(Boolean).join(' ') ||
          (email ? email.split('@')[0] : 'User')

        const info: UserRecordInfo = { uid: uDoc.id, photoUrl: photo, name, email }
        if (email) usersByEmail.set(email, info)
        usersByUid.set(uDoc.id, info)
      })
      checkInviterSubscription()
      updateResult()
    })

    // 1. Listen to target user doc
    unsubUser = onSnapshot(doc(db, 'users', uid), (userSnap) => {
      if (userSnap.exists()) {
        const uData = userSnap.data()
        const name =
          uData.displayName ||
          [uData.firstName, uData.middleName, uData.lastName].filter(Boolean).join(' ') ||
          uData.email?.split('@')[0] ||
          'User'
        const email = uData.email || ''
        const photoUrl = extractPhoto(uData)
        const role = uData.customClaims?.admin === true || uData.role === 'admin' ? 'Admin' : 'Member'
        const status = uData.status === 'pending' ? 'Pending' : 'Active'
        const joined = formatDate(uData.createdAt || uData.updatedAt)

        const invitedByUid = uData.invitedByUid ? String(uData.invitedByUid) : null
        const invitedByEmail = uData.inviterEmail ? String(uData.inviterEmail) : null
        const familyRole = uData.familyRole || 'member'

        ownerInfo = {
          ownerName: name,
          ownerEmail: email,
          ownerPhotoUrl: photoUrl,
          ownerRole: role,
          ownerStatus: status,
          ownerJoined: joined,
          invitedByUid,
          invitedByEmail,
          familyRole,
          selfMember: {
            id: uid,
            name: `${name} (Self)`,
            email,
            photoUrl,
            relationship: 'Self (Tree Owner)',
            rawRole: 'self',
            gender: typeof uData.gender === 'string' ? uData.gender : null,
            firstName: typeof uData.firstName === 'string' ? uData.firstName : null,
            middleName: typeof uData.middleName === 'string' ? uData.middleName : null,
            lastName: typeof uData.lastName === 'string' ? uData.lastName : null,
            memberStatus: 'living',
            claimed: true,
            claimedByUid: uid,
            targetTreeUid: uid,
            addedDate: joined,
            isSelf: true,
            editable: false,
          },
        }

        checkEmailInvites(email)
        checkInviterSubscription()
      }
      updateResult()
    })

    // 2. Listen to users/{uid}/familyMembers
    unsubFamily = onSnapshot(
      collection(db, 'users', uid, 'familyMembers'),
      (snap) => {
        rawFamilyMembers = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        updateResult()
      },
    )

    // 3. Listen to invitations sent by UID
    unsubInvites1 = onSnapshot(
      query(collection(db, 'invitations'), where('inviterUid', '==', uid)),
      (snap) => {
        rawInvitesSentByUid = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        updateResult()
      },
    )

    return () => {
      unsubUsers?.()
      unsubUser?.()
      unsubFamily?.()
      unsubInvites1?.()
      unsubInvites2?.()
      unsubInvites3?.()
      unsubInviterTree?.()
    }
  }, [uid])

  return data
}
