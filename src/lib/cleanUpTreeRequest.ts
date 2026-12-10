import { addDoc, collection, serverTimestamp } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from './firebase'
import { CLEAN_UP_MY_TREE_PRICE_NAIRA } from './cleanUpMyTreeService'

export type CleanUpTreeRequestInput = {
  uid: string
  fullName: string
  email: string
  phone: string
  notes: string
  issues: string[]
  checkoutEnabled: boolean
}

const queueTreeCleanupRequestWithoutPaymentFn = httpsCallable<
  { requestId: string },
  { ok: boolean; requestId: string; status: string }
>(functions, 'queueTreeCleanupRequestWithoutPayment')

export async function createCleanUpTreeRequest(input: CleanUpTreeRequestInput): Promise<string> {
  void input.checkoutEnabled
  const doc = await addDoc(collection(db, 'treeCleanupRequests'), {
    uid: input.uid,
    fullName: input.fullName.trim(),
    email: input.email.trim().toLowerCase(),
    phone: input.phone.trim() || null,
    notes: input.notes.trim() || null,
    issues: input.issues.filter(Boolean),
    amountNaira: CLEAN_UP_MY_TREE_PRICE_NAIRA,
    status: 'awaiting_payment',
    paymentStatus: 'pending',
    createdAt: serverTimestamp(),
  })
  return doc.id
}

export async function queueTreeCleanupRequestWithoutPayment(requestId: string) {
  const result = await queueTreeCleanupRequestWithoutPaymentFn({ requestId })
  return result.data
}
