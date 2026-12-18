import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { requireAdminCaller } from './adminAccounts'

const db = getFirestore()

export const CONCESSION_DURATIONS = [
  { id: '1day', label: '1 day', days: 1 },
  { id: '7days', label: '7 days', days: 7 },
  { id: '1month', label: '1 month', days: 30 },
  { id: '3months', label: '3 months', days: 90 },
  { id: '6months', label: '6 months', days: 180 },
  { id: '1year', label: '1 year', days: 365 },
] as const

export type ConcessionDurationId = (typeof CONCESSION_DURATIONS)[number]['id']

function parseDurationId(raw: unknown): (typeof CONCESSION_DURATIONS)[number] {
  const id = String(raw ?? '').trim()
  const match = CONCESSION_DURATIONS.find((d) => d.id === id)
  if (!match) {
    throw new HttpsError(
      'invalid-argument',
      'Choose a concession duration (1 day, 7 days, 1 month, 3 months, 6 months, or 1 year).',
    )
  }
  return match
}

function readPremiumExpiry(data: Record<string, unknown> | undefined): Date | null {
  const raw = data?.premiumExpiresAt
  if (raw instanceof Timestamp) return raw.toDate()
  if (raw && typeof raw === 'object' && 'toDate' in raw) {
    try {
      return (raw as Timestamp).toDate()
    } catch {
      return null
    }
  }
  return null
}

function addAccessDays(base: Date, days: number): Date {
  const next = new Date(base.getTime())
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

/**
 * Admin approves a concession with an explicit premium duration, or rejects it.
 * On approve, grants non-recurring premium access on the requester's user doc.
 */
export const reviewConcessionRequest = onCall(async (request) => {
  const admin = await requireAdminCaller(request.auth?.uid)
  const data = (request.data ?? {}) as {
    requestId?: string
    status?: string
    durationId?: string
  }
  const requestId = String(data.requestId ?? '').trim()
  const status = String(data.status ?? '').trim()
  if (!requestId) throw new HttpsError('invalid-argument', 'Missing concession request.')
  if (status !== 'approved' && status !== 'rejected') {
    throw new HttpsError('invalid-argument', 'Choose approve or reject.')
  }

  const requestRef = db.collection('concessionRequests').doc(requestId)
  const snap = await requestRef.get()
  if (!snap.exists) throw new HttpsError('not-found', 'Concession request not found.')
  const row = snap.data() ?? {}
  if (String(row.status ?? '') !== 'pending') {
    throw new HttpsError('failed-precondition', 'This request was already reviewed.')
  }

  if (status === 'rejected') {
    await requestRef.set(
      {
        status: 'rejected',
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedByUid: admin.uid,
        reviewedByName: String(admin.displayName || admin.email || 'Admin'),
        concessionDurationId: null,
        concessionDays: null,
        premiumExpiresAt: null,
      },
      { merge: true },
    )
    return { ok: true, status: 'rejected' as const }
  }

  const duration = parseDurationId(data.durationId)
  const uid = String(row.uid ?? '').trim()
  if (!uid) {
    throw new HttpsError(
      'failed-precondition',
      'This concession has no linked DengiTree account, so premium cannot be granted automatically.',
    )
  }

  const userRef = db.collection('users').doc(uid)
  const now = new Date()
  const expiresIso = await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef)
    const currentExpiry = readPremiumExpiry(userSnap.data() as Record<string, unknown> | undefined)
    const base =
      currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now
    const premiumExpiresAt = addAccessDays(base, duration.days)

    tx.set(
      userRef,
      {
        premiumPlanId: 'concession',
        premiumExpiresAt: Timestamp.fromDate(premiumExpiresAt),
        premiumNonRecurring: true,
        premiumViaConcession: true,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

    tx.set(
      requestRef,
      {
        status: 'approved',
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedByUid: admin.uid,
        reviewedByName: String(admin.displayName || admin.email || 'Admin'),
        concessionDurationId: duration.id,
        concessionDays: duration.days,
        premiumExpiresAt: Timestamp.fromDate(premiumExpiresAt),
        grantedUid: uid,
      },
      { merge: true },
    )

    return premiumExpiresAt.toISOString()
  })

  return {
    ok: true,
    status: 'approved' as const,
    durationId: duration.id,
    premiumExpiresAt: expiresIso,
  }
})
