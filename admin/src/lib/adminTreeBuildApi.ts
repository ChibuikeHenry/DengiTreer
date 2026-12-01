import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'

export type AdminCreateFamilyMemberInput = {
  treeOwnerUid: string
  /** When set, write under users/{treeOwnerUid}/memberTrees/{builtForMemberId}/familyMembers */
  builtForMemberId?: string | null
  role: string
  firstName: string
  middleName?: string
  lastName?: string
  inviteeEmail?: string | null
  phone?: string | null
  memberStatus?: 'living' | 'deceased'
  gender?: string | null
  bio?: string | null
  dateOfBirth?: string | null
  dateOfDeath?: string | null
  privacy?: string | null
  parentSlot?: 'father' | 'mother' | 'unknown' | null
  parentKind?: 'biological' | 'step' | 'adoptive' | null
  lineageSide?: 'paternal' | 'maternal' | null
  siblingRelationship?: string | null
  sharedFatherMemberId?: string | null
  sharedMotherMemberId?: string | null
  maritalStatus?: string | null
  anniversaryDate?: string | null
  occupation?: string | null
  educationLevel?: string | null
}

export type AdminCreateFamilyMemberResult = {
  ok: boolean
  token: string
  joinUrl: string
  treeOwnerUid: string
  builtForMemberId?: string | null
  role: string
  inviteeName: string
}

const adminCreateFamilyMemberForTreeFn = httpsCallable<
  AdminCreateFamilyMemberInput,
  AdminCreateFamilyMemberResult
>(functions, 'adminCreateFamilyMemberForTree')

function callableErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err && 'message' in err) {
    const message = String((err as { message: string }).message || '')
    if (message) return message.replace(/^Firebase:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '')
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export async function adminCreateFamilyMemberForTree(input: AdminCreateFamilyMemberInput) {
  try {
    const result = await adminCreateFamilyMemberForTreeFn(input)
    return result.data
  } catch (err) {
    throw new Error(callableErrorMessage(err, 'Could not add family member.'))
  }
}
