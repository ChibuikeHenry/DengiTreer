import { defineSecret } from 'firebase-functions/params'

/** Paystack secret key (sk_live_… or sk_test_…). Set with: firebase functions:secrets:set PAYSTACK_SECRET_KEY */
export const paystackSecretKey = defineSecret('PAYSTACK_SECRET_KEY')
