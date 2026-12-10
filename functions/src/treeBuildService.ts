import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { paystackSecretKey } from './secrets'

const db = getFirestore()
const APP_ORIGIN = process.env.APP_ORIGIN ?? 'https://dengitree.web.app'
const paystackCallableOpts = { secrets: [paystackSecretKey] }

export const TREE_BUILD_AMOUNT_KOBO = 25_000_00

/**
 * Keep in sync with `src/lib/buildMyTreeService.ts` → BUILD_MY_TREE_CHECKOUT_ENABLED.
 * When false, `queueTreeBuildRequestWithoutPayment` may promote awaiting_payment → queued.
 */
export const TREE_BUILD_CHECKOUT_ENABLED = false

function paystackSecret(): string {
  return String(process.env.PAYSTACK_SECRET_KEY ?? paystackSecretKey.value() ?? '').trim()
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

export const initializeTreeBuildPayment = onCall(paystackCallableOpts, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to pay for Build my tree.')
  }

  const requestId = String((request.data as { requestId?: string })?.requestId ?? '').trim()
  if (!requestId) {
    throw new HttpsError('invalid-argument', 'Missing build request.')
  }

  const reqRef = db.collection('treeBuildRequests').doc(requestId)
  const reqSnap = await reqRef.get()
  if (!reqSnap.exists) {
    throw new HttpsError('not-found', 'Build request not found.')
  }
  const req = reqSnap.data() as { uid?: string; status?: string; paymentStatus?: string }
  if (req.uid !== request.auth.uid) {
    throw new HttpsError('permission-denied', 'This request belongs to another account.')
  }
  if (req.paymentStatus === 'paid') {
    throw new HttpsError('failed-precondition', 'This request is already paid.')
  }

  const email =
    (typeof request.auth.token.email === 'string' && request.auth.token.email.trim()) || ''
  if (!email) {
    throw new HttpsError('failed-precondition', 'Your account needs an email address to pay.')
  }

  const uid = request.auth.uid
  const callbackUrl = `${APP_ORIGIN}/home/build-my-tree?paid=1`

  const initData = await paystackRequest<{
    authorization_url: string
    reference: string
  }>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email,
      amount: TREE_BUILD_AMOUNT_KOBO,
      currency: 'NGN',
      callback_url: callbackUrl,
      metadata: {
        uid,
        requestId,
        kind: 'tree_build',
      },
    }),
  })

  const reference = String(initData.reference ?? '').trim()
  if (!reference || !initData.authorization_url) {
    throw new HttpsError('internal', 'Could not start payment.')
  }

  await db.collection('treeBuildPayments').doc(reference).set({
    uid,
    requestId,
    amountKobo: TREE_BUILD_AMOUNT_KOBO,
    status: 'pending',
    createdAt: FieldValue.serverTimestamp(),
  })

  await reqRef.update({
    paymentReference: reference,
    status: 'awaiting_payment',
    updatedAt: FieldValue.serverTimestamp(),
  })

  return { authorizationUrl: initData.authorization_url, reference }
})

export const verifyTreeBuildPayment = onCall(paystackCallableOpts, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to confirm payment.')
  }

  const reference = String((request.data as { reference?: string })?.reference ?? '').trim()
  if (!reference) {
    throw new HttpsError('invalid-argument', 'Missing payment reference.')
  }

  const uid = request.auth.uid
  const paymentRef = db.collection('treeBuildPayments').doc(reference)

  const verifyData = await paystackRequest<{
    status: string
    amount: number
    metadata?: { uid?: string; requestId?: string; kind?: string }
  }>(`/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' })

  if (verifyData.status !== 'success') {
    throw new HttpsError('failed-precondition', 'Payment was not completed.')
  }

  const metaUid = String(verifyData.metadata?.uid ?? '').trim()
  if (!metaUid || metaUid !== uid) {
    throw new HttpsError('permission-denied', 'This payment belongs to another account.')
  }

  const requestId = String(verifyData.metadata?.requestId ?? '').trim()
  if (!requestId) {
    throw new HttpsError('failed-precondition', 'Payment is not linked to a build request.')
  }

  await db.runTransaction(async (tx) => {
    const paySnap = await tx.get(paymentRef)
    if (!paySnap.exists) {
      throw new HttpsError('not-found', 'Payment record not found. Start checkout again.')
    }
    const pay = paySnap.data() as {
      uid?: string
      status?: string
      requestId?: string
      amountKobo?: number
    }
    if (String(pay.uid ?? '').trim() !== uid) {
      throw new HttpsError('permission-denied', 'This payment belongs to another account.')
    }
    const payRequestId = String(pay.requestId ?? '').trim()
    if (payRequestId && payRequestId !== requestId) {
      throw new HttpsError('permission-denied', 'Payment does not match this build request.')
    }

    const expectedAmount = Number(pay.amountKobo) || TREE_BUILD_AMOUNT_KOBO
    if (Number(verifyData.amount) !== expectedAmount) {
      throw new HttpsError('failed-precondition', 'Payment amount does not match this request.')
    }

    const reqRef = db.collection('treeBuildRequests').doc(requestId)
    const reqSnap = await tx.get(reqRef)
    if (!reqSnap.exists) {
      throw new HttpsError('not-found', 'Build request not found.')
    }
    const req = reqSnap.data() as { uid?: string }
    if (req.uid !== uid) {
      throw new HttpsError('permission-denied', 'This request belongs to another account.')
    }

    if (pay.status === 'success') {
      return
    }

    tx.set(
      paymentRef,
      {
        uid,
        requestId,
        amountKobo: expectedAmount,
        status: 'success',
        verifiedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

    tx.update(reqRef, {
      paymentStatus: 'paid',
      status: 'queued',
      paidAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })
  })

  return { ok: true, requestId }
})

/**
 * When checkout is temporarily disabled, promote an awaiting_payment request to
 * queued without Paystack. Blocked when TREE_BUILD_CHECKOUT_ENABLED is true.
 */
export const queueTreeBuildRequestWithoutPayment = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to submit your build request.')
  }
  if (TREE_BUILD_CHECKOUT_ENABLED) {
    throw new HttpsError(
      'failed-precondition',
      'Checkout is required for Build my tree. Complete payment to continue.',
    )
  }

  const requestId = String((request.data as { requestId?: string })?.requestId ?? '').trim()
  if (!requestId) {
    throw new HttpsError('invalid-argument', 'Missing build request.')
  }

  const uid = request.auth.uid
  const reqRef = db.collection('treeBuildRequests').doc(requestId)
  const reqSnap = await reqRef.get()
  if (!reqSnap.exists) {
    throw new HttpsError('not-found', 'Build request not found.')
  }
  const req = reqSnap.data() as { uid?: string; status?: string; paymentStatus?: string }
  if (req.uid !== uid) {
    throw new HttpsError('permission-denied', 'This request belongs to another account.')
  }
  if (req.paymentStatus === 'paid' || req.status === 'queued' || req.status === 'completed') {
    return { ok: true, requestId, status: req.status ?? 'queued' }
  }
  if (req.status !== 'awaiting_payment') {
    throw new HttpsError('failed-precondition', 'This request cannot be queued yet.')
  }

  await reqRef.update({
    status: 'queued',
    paymentStatus: 'waived',
    updatedAt: FieldValue.serverTimestamp(),
  })

  return { ok: true, requestId, status: 'queued' }
})

/** Keep in sync with `src/lib/cleanUpMyTreeService.ts` → CLEAN_UP_MY_TREE_CHECKOUT_ENABLED. */
export const TREE_CLEANUP_CHECKOUT_ENABLED = false

export const queueTreeCleanupRequestWithoutPayment = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to submit your cleanup request.')
  }
  if (TREE_CLEANUP_CHECKOUT_ENABLED) {
    throw new HttpsError(
      'failed-precondition',
      'Checkout is required for Clean up my tree. Complete payment to continue.',
    )
  }

  const requestId = String((request.data as { requestId?: string })?.requestId ?? '').trim()
  if (!requestId) {
    throw new HttpsError('invalid-argument', 'Missing cleanup request.')
  }

  const uid = request.auth.uid
  const reqRef = db.collection('treeCleanupRequests').doc(requestId)
  const reqSnap = await reqRef.get()
  if (!reqSnap.exists) {
    throw new HttpsError('not-found', 'Cleanup request not found.')
  }
  const req = reqSnap.data() as { uid?: string; status?: string; paymentStatus?: string }
  if (req.uid !== uid) {
    throw new HttpsError('permission-denied', 'This request belongs to another account.')
  }
  if (req.paymentStatus === 'paid' || req.status === 'queued' || req.status === 'completed') {
    return { ok: true, requestId, status: req.status ?? 'queued' }
  }
  if (req.status !== 'awaiting_payment') {
    throw new HttpsError('failed-precondition', 'This request cannot be queued yet.')
  }

  await reqRef.update({
    status: 'queued',
    paymentStatus: 'waived',
    updatedAt: FieldValue.serverTimestamp(),
  })

  return { ok: true, requestId, status: 'queued' }
})
