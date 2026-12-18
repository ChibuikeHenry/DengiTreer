import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { paystackSecretKey } from './secrets'

const db = getFirestore()
const APP_ORIGIN = process.env.APP_ORIGIN ?? 'https://dengitree.web.app'
const paystackCallableOpts = { secrets: [paystackSecretKey] }

export type PremiumPlanId = 'daily' | '7day' | 'monthly' | 'quarterly' | 'yearly'

type PremiumPlanDef = {
  id: PremiumPlanId
  amountKobo: number
  accessDays: number
  label: string
}

const PLANS: Record<PremiumPlanId, PremiumPlanDef> = {
  daily: { id: 'daily', amountKobo: 100_00, accessDays: 1, label: 'Premium — 1 day' },
  '7day': { id: '7day', amountKobo: 500_00, accessDays: 7, label: 'Premium — 7 days' },
  monthly: { id: 'monthly', amountKobo: 1_000_00, accessDays: 30, label: 'Premium — 1 month' },
  quarterly: {
    id: 'quarterly',
    amountKobo: 2_500_00,
    accessDays: 90,
    label: 'Premium — 3 months',
  },
  yearly: { id: 'yearly', amountKobo: 5_000_00, accessDays: 365, label: 'Premium — 1 year' },
}

function paystackSecret(): string {
  return String(process.env.PAYSTACK_SECRET_KEY ?? paystackSecretKey.value() ?? '').trim()
}

function parsePlanId(raw: unknown): PremiumPlanId {
  const id = String(raw ?? '').trim()
  if (id in PLANS) return id as PremiumPlanId
  throw new HttpsError('invalid-argument', 'Choose a valid premium plan.')
}

async function paystackRequest<T>(
  path: string,
  init: RequestInit & { method: 'GET' | 'POST' },
): Promise<T> {
  const secret = paystackSecret()
  if (!secret) {
    throw new HttpsError(
      'failed-precondition',
      'Payments are not configured yet. Contact support or try again later.',
    )
  }

  const response = await fetch(`https://api.paystack.co${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })

  const body = (await response.json()) as { status?: boolean; message?: string; data?: T }
  if (!response.ok || body.status === false) {
    throw new HttpsError(
      'internal',
      body.message?.trim() || 'Payment provider error. Try again.',
    )
  }
  return body.data as T
}

function addAccessDays(base: Date, days: number): Date {
  const next = new Date(base.getTime())
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

function readPremiumExpiry(data: Record<string, unknown> | undefined): Date | null {
  const raw = data?.premiumExpiresAt
  if (raw instanceof Timestamp) return raw.toDate()
  if (raw instanceof Date) return raw
  return null
}

export const initializePremiumPayment = onCall(paystackCallableOpts, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to purchase premium.')
  }

  const planId = parsePlanId((request.data as { planId?: string })?.planId)
  const plan = PLANS[planId]
  const email =
    (typeof request.auth.token.email === 'string' && request.auth.token.email.trim()) || ''
  if (!email) {
    throw new HttpsError('failed-precondition', 'Your account needs an email address to pay.')
  }

  const uid = request.auth.uid
  const callbackUrl = `${APP_ORIGIN}/home/premium?paid=1`

  const initData = await paystackRequest<{
    authorization_url: string
    reference: string
  }>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email,
      amount: plan.amountKobo,
      currency: 'NGN',
      callback_url: callbackUrl,
      metadata: {
        uid,
        planId: plan.id,
        nonRecurring: true,
      },
    }),
  })

  const reference = String(initData.reference ?? '').trim()
  if (!reference || !initData.authorization_url) {
    throw new HttpsError('internal', 'Could not start payment.')
  }

  await db.collection('premiumPayments').doc(reference).set({
    uid,
    planId: plan.id,
    amountKobo: plan.amountKobo,
    accessDays: plan.accessDays,
    status: 'pending',
    nonRecurring: true,
    createdAt: FieldValue.serverTimestamp(),
  })

  return { authorizationUrl: initData.authorization_url, reference }
})

export const verifyPremiumPayment = onCall(paystackCallableOpts, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to confirm payment.')
  }

  const reference = String((request.data as { reference?: string })?.reference ?? '').trim()
  if (!reference) {
    throw new HttpsError('invalid-argument', 'Missing payment reference.')
  }

  const uid = request.auth.uid
  const paymentRef = db.collection('premiumPayments').doc(reference)

  const verifyData = await paystackRequest<{
    status: string
    amount: number
    metadata?: { uid?: string; planId?: string }
  }>(`/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' })

  if (verifyData.status !== 'success') {
    throw new HttpsError('failed-precondition', 'Payment was not completed.')
  }

  const metaUid = String(verifyData.metadata?.uid ?? '').trim()
  if (!metaUid || metaUid !== uid) {
    throw new HttpsError('permission-denied', 'This payment belongs to another account.')
  }

  const planId = parsePlanId(verifyData.metadata?.planId)
  const plan = PLANS[planId]

  const resultExpiry = await db.runTransaction(async (tx): Promise<Date | null> => {
    const paySnap = await tx.get(paymentRef)
    if (!paySnap.exists) {
      throw new HttpsError('not-found', 'Payment record not found. Start checkout again.')
    }
    const pay = paySnap.data() as {
      uid?: string
      status?: string
      amountKobo?: number
      planId?: string
      accessDays?: number
    }
    if (String(pay.uid ?? '').trim() !== uid) {
      throw new HttpsError('permission-denied', 'This payment belongs to another account.')
    }

    const expectedAmount = Number(pay.amountKobo) || plan.amountKobo
    if (Number(verifyData.amount) !== expectedAmount) {
      throw new HttpsError('failed-precondition', 'Payment amount does not match this plan.')
    }

    const userRef = db.collection('users').doc(uid)
    const userSnap = await tx.get(userRef)

    if (pay.status === 'success') {
      return readPremiumExpiry(userSnap.data())
    }

    const resolvedPlanId = parsePlanId(pay.planId ?? planId)
    const resolvedPlan = PLANS[resolvedPlanId]
    const accessDays = Number(pay.accessDays) || resolvedPlan.accessDays

    const now = new Date()
    // Entitlement fields are Admin SDK–only; stacking from the user doc is safe.
    const currentExpiry = readPremiumExpiry(userSnap.data())
    const base =
      currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now
    const premiumExpiresAt = addAccessDays(base, accessDays)

    tx.set(
      userRef,
      {
        premiumPlanId: resolvedPlan.id,
        premiumExpiresAt: Timestamp.fromDate(premiumExpiresAt),
        premiumNonRecurring: true,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

    tx.set(
      paymentRef,
      {
        uid,
        planId: resolvedPlan.id,
        amountKobo: expectedAmount,
        accessDays,
        status: 'success',
        nonRecurring: true,
        verifiedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

    return premiumExpiresAt
  })

  const expiresIso = resultExpiry ? resultExpiry.toISOString() : null

  return {
    ok: true,
    premiumExpiresAt: expiresIso,
    planId,
  }
})

const PREMIUM_TRIAL_DAYS = 30
/** Only brand-new accounts may start the free trial (guards against re-claiming). */
const PREMIUM_TRIAL_MAX_ACCOUNT_AGE_MS = 3 * 24 * 60 * 60 * 1000

/**
 * Grants the 30-day free premium trial once per account, right after signup.
 * Entitlement fields are Admin SDK–only (see firestore.rules), so this is a callable.
 */
export const startPremiumTrial = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to start your free trial.')
  }

  const uid = request.auth.uid
  const authUser = await getAuth().getUser(uid)
  const createdMs = new Date(authUser.metadata.creationTime).getTime()
  const isNewAccount =
    Number.isFinite(createdMs) && Date.now() - createdMs <= PREMIUM_TRIAL_MAX_ACCOUNT_AGE_MS

  const userRef = db.collection('users').doc(uid)
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef)
    const data = snap.data()
    const existingExpiry = readPremiumExpiry(data)
    if (data?.premiumTrialStartedAt || existingExpiry || !isNewAccount) {
      return { granted: false, premiumExpiresAt: existingExpiry }
    }

    const now = new Date()
    const premiumExpiresAt = addAccessDays(now, PREMIUM_TRIAL_DAYS)
    tx.set(
      userRef,
      {
        premiumTrialStartedAt: Timestamp.fromDate(now),
        premiumExpiresAt: Timestamp.fromDate(premiumExpiresAt),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    return { granted: true, premiumExpiresAt }
  })

  return {
    ok: true,
    granted: result.granted,
    premiumExpiresAt: result.premiumExpiresAt ? result.premiumExpiresAt.toISOString() : null,
  }
})
