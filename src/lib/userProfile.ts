import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore'
import { db } from './firebase'
import { parseMemberPrivacy, type MemberPrivacy } from './memberPrivacy'

export type UserProfile = {
  firstName: string
  lastName: string
  middleName: string
  /** Optional honorific (Mr, Mrs, Pastor, …). */
  title?: string
  email: string
  phone?: string
  photoURL?: string
  gender?: string
  dateOfBirth?: string
  bio?: string
  profilePrivacy?: MemberPrivacy
  defaultMemberPrivacy?: MemberPrivacy
  /** When false, others cannot start a chat from this user's profile. Default true. */
  chatEnabled?: boolean
  treeFatherMemberId?: string
  treeMotherMemberId?: string
  invitedByUid?: string
  familyRole?: string
  claimedInviteToken?: string
  inviteToken?: string
  /** Premium access end (paid plan or free trial). Written by Cloud Functions only. */
  premiumExpiresAt?: Date | null
  /** Set when the one-time 30-day free trial was granted at signup. */
  premiumTrialStartedAt?: Date | null
  premiumPlanId?: string
}

function parseFirestoreDate(value: unknown): Date | null {
  if (!value) return null
  if (value instanceof Date) return value
  if (typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    try {
      const date = (value as { toDate: () => Date }).toDate()
      return Number.isNaN(date.getTime()) ? null : date
    } catch {
      return null
    }
  }
  return null
}

/** True while `premiumExpiresAt` is in the future (paid plan or free trial). */
export function hasActivePremium(
  profile: Pick<UserProfile, 'premiumExpiresAt'> | null | undefined,
  now: Date = new Date(),
): boolean {
  const expires = profile?.premiumExpiresAt
  return Boolean(expires && expires.getTime() > now.getTime())
}

/** Whole days left on an active free trial (not yet upgraded to a paid plan), else null. */
export function premiumTrialDaysLeft(
  profile:
    | Pick<UserProfile, 'premiumExpiresAt' | 'premiumTrialStartedAt' | 'premiumPlanId'>
    | null
    | undefined,
  now: Date = new Date(),
): number | null {
  if (!profile?.premiumTrialStartedAt || profile.premiumPlanId) return null
  if (!hasActivePremium(profile, now)) return null
  const ms = (profile.premiumExpiresAt as Date).getTime() - now.getTime()
  return Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)))
}

export function isChatEnabled(profile: Pick<UserProfile, 'chatEnabled'> | null | undefined) {
  return profile?.chatEnabled !== false
}

export function parseDisplayName(displayName: string | null | undefined): {
  firstName: string
  middleName: string
  lastName: string
} {
  const trimmed = displayName?.trim()
  if (!trimmed) {
    return { firstName: '', middleName: '', lastName: '' }
  }

  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length === 1) {
    return { firstName: parts[0], middleName: '', lastName: '' }
  }
  if (parts.length === 2) {
    return { firstName: parts[0], middleName: '', lastName: parts[1] }
  }

  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    lastName: parts[parts.length - 1],
  }
}

export function profileFullName(
  profile: Pick<UserProfile, 'firstName' | 'middleName' | 'lastName' | 'title'>,
) {
  const name = [profile.firstName, profile.middleName, profile.lastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ')
  const title = profile.title?.trim()
  return title && name ? `${title} ${name}` : name
}

export function hasSavedProfileName(
  profile: Pick<UserProfile, 'firstName' | 'middleName' | 'lastName'>,
) {
  return Boolean(profile.firstName.trim() || profile.lastName.trim())
}

export function profileFirstName(displayName: string, fallback = 'You') {
  const trimmed = displayName.trim()
  if (!trimmed) return fallback
  return trimmed.split(/\s+/)[0] ?? fallback
}

export function timeOfDayGreeting(now: Date = new Date()): string {
  const hour = now.getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export function personalizedHomeGreeting(firstName: string, now?: Date): string {
  const name = firstName.trim() || 'there'
  return `${timeOfDayGreeting(now)}, ${name}!`
}

/** Subtitle under the signed-in home dashboard greeting (matches product UI). */
export function signedInHomeTagline(): string {
  return 'Continue building your family legacy.'
}

export function greetingFirstNameFromUser(
  profile: Pick<UserProfile, 'firstName'> | null | undefined,
  user: { displayName: string | null; email: string | null },
): string {
  const fromProfile = profile?.firstName?.trim()
  if (fromProfile) return fromProfile
  const fromDisplay = user.displayName?.trim()
  if (fromDisplay) return profileFirstName(fromDisplay, 'there')
  const fromEmail = user.email?.split('@')[0]?.trim()
  if (fromEmail) return fromEmail
  return 'there'
}

export function profileFromAuthUser(user: {
  displayName: string | null
  email: string | null
}): UserProfile {
  const names = parseDisplayName(user.displayName)
  return {
    ...names,
    email: user.email?.trim() ?? '',
  }
}

export async function saveUserProfile(
  uid: string,
  profile: Partial<UserProfile>,
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  }

  if (profile.firstName !== undefined) payload.firstName = profile.firstName
  if (profile.middleName !== undefined) payload.middleName = profile.middleName
  if (profile.lastName !== undefined) payload.lastName = profile.lastName
  if (profile.title !== undefined) payload.title = profile.title.trim() || null
  if (profile.email !== undefined) payload.email = profile.email.toLowerCase()
  if (profile.phone !== undefined) payload.phone = profile.phone
  if (profile.photoURL !== undefined) payload.photoURL = profile.photoURL
  if (profile.gender !== undefined) payload.gender = profile.gender
  if (profile.dateOfBirth !== undefined) payload.dateOfBirth = profile.dateOfBirth
  if (profile.bio !== undefined) payload.bio = profile.bio.trim()
  if (profile.profilePrivacy !== undefined) payload.profilePrivacy = profile.profilePrivacy
  if (profile.defaultMemberPrivacy !== undefined) {
    payload.defaultMemberPrivacy = profile.defaultMemberPrivacy
  }
  if (profile.chatEnabled !== undefined) payload.chatEnabled = profile.chatEnabled
  if (profile.treeFatherMemberId !== undefined) {
    const id = profile.treeFatherMemberId?.trim()
    payload.treeFatherMemberId = id || null
  }
  if (profile.treeMotherMemberId !== undefined) {
    const id = profile.treeMotherMemberId?.trim()
    payload.treeMotherMemberId = id || null
  }

  await setDoc(doc(db, 'users', uid), payload, { merge: true })
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(db, 'users', uid))
  if (!snap.exists()) return null

  const data = snap.data()
  return {
    firstName: String(data.firstName ?? ''),
    middleName: String(data.middleName ?? ''),
    lastName: String(data.lastName ?? ''),
    title: data.title ? String(data.title).trim() : undefined,
    email: String(data.email ?? ''),
    phone: data.phone ? String(data.phone) : undefined,
    photoURL: data.photoURL ? String(data.photoURL) : undefined,
    gender: data.gender ? String(data.gender) : undefined,
    dateOfBirth: data.dateOfBirth ? String(data.dateOfBirth) : undefined,
    bio: data.bio ? String(data.bio) : undefined,
    profilePrivacy: data.profilePrivacy
      ? parseMemberPrivacy(data.profilePrivacy)
      : undefined,
    defaultMemberPrivacy: data.defaultMemberPrivacy
      ? parseMemberPrivacy(data.defaultMemberPrivacy)
      : undefined,
    chatEnabled: data.chatEnabled === false ? false : true,
    treeFatherMemberId: data.treeFatherMemberId
      ? String(data.treeFatherMemberId)
      : undefined,
    treeMotherMemberId: data.treeMotherMemberId
      ? String(data.treeMotherMemberId)
      : undefined,
    invitedByUid: data.invitedByUid ? String(data.invitedByUid) : undefined,
    familyRole: data.familyRole ? String(data.familyRole) : undefined,
    claimedInviteToken: data.claimedInviteToken
      ? String(data.claimedInviteToken)
      : undefined,
    inviteToken: data.inviteToken ? String(data.inviteToken) : undefined,
    premiumExpiresAt: parseFirestoreDate(data.premiumExpiresAt),
    premiumTrialStartedAt: parseFirestoreDate(data.premiumTrialStartedAt),
    premiumPlanId: data.premiumPlanId ? String(data.premiumPlanId) : undefined,
  }
}

export async function resolveUserProfileForForm(user: {
  uid: string
  displayName: string | null
  email: string | null
}): Promise<UserProfile> {
  const fromAuth = profileFromAuthUser(user)

  try {
    const stored = await fetchUserProfile(user.uid)
    if (!stored) return fromAuth

    return {
      firstName: stored.firstName || fromAuth.firstName,
      middleName: stored.middleName || fromAuth.middleName,
      lastName: stored.lastName || fromAuth.lastName,
      title: stored.title,
      email: stored.email || fromAuth.email,
      phone: stored.phone,
      photoURL: stored.photoURL,
      gender: stored.gender,
      dateOfBirth: stored.dateOfBirth,
      bio: stored.bio,
      profilePrivacy: stored.profilePrivacy,
      defaultMemberPrivacy: stored.defaultMemberPrivacy,
      chatEnabled: stored.chatEnabled !== false,
      treeFatherMemberId: stored.treeFatherMemberId,
      treeMotherMemberId: stored.treeMotherMemberId,
      invitedByUid: stored.invitedByUid,
      familyRole: stored.familyRole,
      claimedInviteToken: stored.claimedInviteToken,
      inviteToken: stored.inviteToken,
      premiumExpiresAt: stored.premiumExpiresAt,
      premiumTrialStartedAt: stored.premiumTrialStartedAt,
      premiumPlanId: stored.premiumPlanId,
    }
  } catch {
    return fromAuth
  }
}
