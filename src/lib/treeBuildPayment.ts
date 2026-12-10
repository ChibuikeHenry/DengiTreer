import { httpsCallable } from 'firebase/functions'
import { functions } from './firebase'

const initializeTreeBuildPaymentFn = httpsCallable<
  { requestId: string },
  { authorizationUrl: string; reference: string }
>(functions, 'initializeTreeBuildPayment')

const verifyTreeBuildPaymentFn = httpsCallable<
  { reference: string },
  { ok: boolean; requestId: string | null }
>(functions, 'verifyTreeBuildPayment')

const queueTreeBuildRequestWithoutPaymentFn = httpsCallable<
  { requestId: string },
  { ok: boolean; requestId: string; status: string }
>(functions, 'queueTreeBuildRequestWithoutPayment')

export async function initializeTreeBuildPayment(requestId: string) {
  const result = await initializeTreeBuildPaymentFn({ requestId })
  return result.data
}

export async function verifyTreeBuildPayment(reference: string) {
  const result = await verifyTreeBuildPaymentFn({ reference })
  return result.data
}

/** When Build-my-tree checkout is disabled, promote awaiting_payment → queued. */
export async function queueTreeBuildRequestWithoutPayment(requestId: string) {
  const result = await queueTreeBuildRequestWithoutPaymentFn({ requestId })
  return result.data
}
