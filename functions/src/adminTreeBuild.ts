import { randomBytes } from 'crypto'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { onCall, HttpsError } from 'firebase-functions/v2/https'

const db = getFirestore()
const APP_ORIGIN = process.env.APP_ORIGIN ?? 'https://dengitree.web.app'

const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'ugwuhenry195@gmail.com',
  'kool4evar@yahoo.com',
])

const ADMIN_PERMISSIONS = [
  'manage_admins',
  'create_accounts',
  'create_family_trees',
  'manage_users',
  'manage_trees',
  'manage_invitations',
  'manage_claims',
  'manage_privacy',
] as const

type AdminPermission = (typeof ADMIN_PERMISSIONS)[number]
type InviteRole = 'spouse' | 'parent' | 'grandparent' | 'great-grandparent' | 'child' | 'sibling' | 'member'
type ParentKind = 'biological' | 'step' | 'adoptive'
type ParentSlot = 'father' | 'mother' | 'unknown'

function normalizeEmail(email: unknown): string {
  return String(email ?? '')
    .trim()
    .toLowerCase()
}

function newToken(): string {
  return randomBytes(24).toString('hex')
}

function parsePermissions(value: unknown): AdminPermission[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is AdminPermission =>
    typeof item === 'string' && (ADMIN_PERMISSIONS as readonly string[]).includes(item),
  )
}

function parseParentSlot(value: unknown): ParentSlot | null {
  const v = String(value ?? '').trim()
  if (v === 'father' || v === 'mother' || v === 'unknown') return v
  return null
}

function parseParentKind(value: unknown): ParentKind {
  const v = String(value ?? '').trim()
  if (v === 'step' || v === 'adoptive' || v === 'biological') return v
  return 'biological'
}

function parseLineageSide(value: unknown): 'paternal' | 'maternal' | null {
  const v = String(value ?? '').trim()
  if (v === 'paternal' || v === 'maternal') return v
  return null
}

async function requireTreeBuilderAdmin(uid: string | undefined) {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.')
  const user = await getAuth().getUser(uid)
  const email = user.email?.toLowerCase()
  const claims = (user.customClaims ?? {}) as Record<string, unknown>
  const isBootstrap = Boolean(email && BOOTSTRAP_ADMIN_EMAILS.has(email))
  const isAdmin = claims.admin === true || isBootstrap
  if (!isAdmin) throw new HttpsError('permission-denied', 'Admin access required.')

  if (isBootstrap) return user
  const perms = parsePermissions(claims.adminPermissions)
  if (!perms.includes('create_family_trees') && !perms.includes('manage_trees')) {
    throw new HttpsError(
      'permission-denied',
      'You do not have permission to create family trees.',
    )
  }
  return user
}

/**
 * Admin creates a family member on a user's tree.
 * - Default: users/{treeOwnerUid}/familyMembers
 * - builtForMemberId set: users/{treeOwnerUid}/memberTrees/{builtForMemberId}/familyMembers
 *   (admin expansion for an unclaimed person in the host tree)
 */
export const adminCreateFamilyMemberForTree = onCall(async (request) => {
  await requireTreeBuilderAdmin(request.auth?.uid)

  const treeOwnerUid = String(request.data?.treeOwnerUid ?? '').trim()
  const builtForMemberId = String(request.data?.builtForMemberId ?? '').trim() || null
  const role = String(request.data?.role ?? '').trim() as InviteRole
  const firstName = String(request.data?.firstName ?? '').trim()
  const lastName = String(request.data?.lastName ?? '').trim()
  const inviteeEmail = normalizeEmail(request.data?.inviteeEmail) || null
  const parentSlot =
    role === 'parent' || role === 'grandparent' || role === 'great-grandparent'
      ? parseParentSlot(request.data?.parentSlot)
      : null
  const parentKind = role === 'parent' ? parseParentKind(request.data?.parentKind) : null
  const lineageSide =
    role === 'grandparent' || role === 'great-grandparent'
      ? parseLineageSide(request.data?.lineageSide)
      : null
  const sharedFatherMemberId =
    role === 'sibling' || role === 'child'
      ? String(request.data?.sharedFatherMemberId ?? '').trim() || null
      : null
  const sharedMotherMemberId =
    role === 'sibling' || role === 'child'
      ? String(request.data?.sharedMotherMemberId ?? '').trim() || null
      : null

  if (!treeOwnerUid) {
    throw new HttpsError('invalid-argument', 'Missing tree owner.')
  }
  if (
    !['spouse', 'parent', 'grandparent', 'great-grandparent', 'child', 'sibling', 'member'].includes(
      role,
    )
  ) {
    throw new HttpsError('invalid-argument', 'Invalid relationship role.')
  }
  if (!firstName && !lastName) {
    throw new HttpsError('invalid-argument', 'Enter a name for this relative.')
  }

  const ownerSnap = await db.collection('users').doc(treeOwnerUid).get()
  if (!ownerSnap.exists) {
    throw new HttpsError('not-found', 'Tree owner account was not found.')
  }
  const owner = ownerSnap.data() ?? {}
  const inviterName =
    String(owner.displayName ?? '').trim() ||
    [owner.firstName, owner.lastName].filter(Boolean).join(' ').trim() ||
    String(owner.email ?? '').trim() ||
    'Family member'
  const inviterEmail = normalizeEmail(owner.email) || null
  const inviteeName = [firstName, lastName].filter(Boolean).join(' ')
  const token = newToken()
  const joinUrl = `${APP_ORIGIN}/join/${token}`

  const invitationPayload = {
    token,
    inviterUid: treeOwnerUid,
    inviterName,
    inviterEmail,
    inviteeEmail,
    inviteeName,
    inviteeFirstName: firstName || null,
    inviteeMiddleName: null,
    inviteeLastName: lastName || null,
    firstName: firstName || null,
    lastName: lastName || null,
    role,
    status: 'pending',
    memberStatus: 'living',
    personalMessage: null,
    photoURL: null,
    privacy: 'family_members',
    bio: null,
    parentSlot,
    parentKind,
    lineageSide,
    sharedFatherMemberId,
    sharedMotherMemberId,
    siblingRelationship: null,
    dateOfBirth: null,
    dateOfDeath: null,
    gender: null,
    builtForMemberId,
    createdByAdminUid: request.auth?.uid ?? null,
    createdAt: FieldValue.serverTimestamp(),
    joinedAt: null,
    joinedUid: null,
  }

  await db.collection('invitations').doc(token).set(invitationPayload)

  const memberDoc = {
    inviteToken: token,
    firstName: firstName || null,
    middleName: null,
    lastName: lastName || null,
    displayName: inviteeName || null,
    role,
    memberStatus: 'living',
    photoURL: null,
    inviteeEmail,
    privacy: 'family_members',
    bio: null,
    parentSlot,
    parentKind,
    lineageSide,
    sharedFatherMemberId,
    sharedMotherMemberId,
    siblingRelationship: null,
    dateOfBirth: null,
    dateOfDeath: null,
    gender: null,
    claimedByUid: null,
    claimedAt: null,
    builtForMemberId,
    createdByAdminUid: request.auth?.uid ?? null,
    createdAt: FieldValue.serverTimestamp(),
  }

  if (role !== 'member') {
    if (builtForMemberId) {
      await db
        .collection('users')
        .doc(treeOwnerUid)
        .collection('memberTrees')
        .doc(builtForMemberId)
        .set(
          {
            memberId: builtForMemberId,
            hostUid: treeOwnerUid,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      await db
        .collection('users')
        .doc(treeOwnerUid)
        .collection('memberTrees')
        .doc(builtForMemberId)
        .collection('familyMembers')
        .doc(token)
        .set(memberDoc)
    } else {
      await db.collection('users').doc(treeOwnerUid).collection('familyMembers').doc(token).set(memberDoc)

      if (role === 'parent' && parentSlot && parentSlot !== 'unknown' && parentKind !== 'step') {
        const userParentPatch: Record<string, string> = {}
        if (parentSlot === 'father') userParentPatch.treeFatherMemberId = token
        if (parentSlot === 'mother') userParentPatch.treeMotherMemberId = token
        if (Object.keys(userParentPatch).length) {
          await db.collection('users').doc(treeOwnerUid).set(userParentPatch, { merge: true })
        }
      }
    }
  }

  return {
    ok: true,
    token,
    joinUrl,
    treeOwnerUid,
    builtForMemberId,
    role,
    inviteeName,
  }
})
