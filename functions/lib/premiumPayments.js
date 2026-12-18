"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startPremiumTrial = exports.verifyPremiumPayment = exports.initializePremiumPayment = void 0;
const firestore_1 = require("firebase-admin/firestore");
const auth_1 = require("firebase-admin/auth");
const https_1 = require("firebase-functions/v2/https");
const secrets_1 = require("./secrets");
const db = (0, firestore_1.getFirestore)();
const APP_ORIGIN = process.env.APP_ORIGIN ?? 'https://dengitree.web.app';
const paystackCallableOpts = { secrets: [secrets_1.paystackSecretKey] };
const PLANS = {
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
};
function paystackSecret() {
    return String(process.env.PAYSTACK_SECRET_KEY ?? secrets_1.paystackSecretKey.value() ?? '').trim();
}
function parsePlanId(raw) {
    const id = String(raw ?? '').trim();
    if (id in PLANS)
        return id;
    throw new https_1.HttpsError('invalid-argument', 'Choose a valid premium plan.');
}
async function paystackRequest(path, init) {
    const secret = paystackSecret();
    if (!secret) {
        throw new https_1.HttpsError('failed-precondition', 'Payments are not configured yet. Contact support or try again later.');
    }
    const response = await fetch(`https://api.paystack.co${path}`, {
        ...init,
        headers: {
            Authorization: `Bearer ${secret}`,
            'Content-Type': 'application/json',
            ...(init.headers ?? {}),
        },
    });
    const body = (await response.json());
    if (!response.ok || body.status === false) {
        throw new https_1.HttpsError('internal', body.message?.trim() || 'Payment provider error. Try again.');
    }
    return body.data;
}
function addAccessDays(base, days) {
    const next = new Date(base.getTime());
    next.setUTCDate(next.getUTCDate() + days);
    return next;
}
function readPremiumExpiry(data) {
    const raw = data?.premiumExpiresAt;
    if (raw instanceof firestore_1.Timestamp)
        return raw.toDate();
    if (raw instanceof Date)
        return raw;
    return null;
}
exports.initializePremiumPayment = (0, https_1.onCall)(paystackCallableOpts, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to purchase premium.');
    }
    const planId = parsePlanId(request.data?.planId);
    const plan = PLANS[planId];
    const email = (typeof request.auth.token.email === 'string' && request.auth.token.email.trim()) || '';
    if (!email) {
        throw new https_1.HttpsError('failed-precondition', 'Your account needs an email address to pay.');
    }
    const uid = request.auth.uid;
    const callbackUrl = `${APP_ORIGIN}/home/premium?paid=1`;
    const initData = await paystackRequest('/transaction/initialize', {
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
    });
    const reference = String(initData.reference ?? '').trim();
    if (!reference || !initData.authorization_url) {
        throw new https_1.HttpsError('internal', 'Could not start payment.');
    }
    await db.collection('premiumPayments').doc(reference).set({
        uid,
        planId: plan.id,
        amountKobo: plan.amountKobo,
        accessDays: plan.accessDays,
        status: 'pending',
        nonRecurring: true,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    return { authorizationUrl: initData.authorization_url, reference };
});
exports.verifyPremiumPayment = (0, https_1.onCall)(paystackCallableOpts, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to confirm payment.');
    }
    const reference = String(request.data?.reference ?? '').trim();
    if (!reference) {
        throw new https_1.HttpsError('invalid-argument', 'Missing payment reference.');
    }
    const uid = request.auth.uid;
    const paymentRef = db.collection('premiumPayments').doc(reference);
    const verifyData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' });
    if (verifyData.status !== 'success') {
        throw new https_1.HttpsError('failed-precondition', 'Payment was not completed.');
    }
    const metaUid = String(verifyData.metadata?.uid ?? '').trim();
    if (!metaUid || metaUid !== uid) {
        throw new https_1.HttpsError('permission-denied', 'This payment belongs to another account.');
    }
    const planId = parsePlanId(verifyData.metadata?.planId);
    const plan = PLANS[planId];
    const resultExpiry = await db.runTransaction(async (tx) => {
        const paySnap = await tx.get(paymentRef);
        if (!paySnap.exists) {
            throw new https_1.HttpsError('not-found', 'Payment record not found. Start checkout again.');
        }
        const pay = paySnap.data();
        if (String(pay.uid ?? '').trim() !== uid) {
            throw new https_1.HttpsError('permission-denied', 'This payment belongs to another account.');
        }
        const expectedAmount = Number(pay.amountKobo) || plan.amountKobo;
        if (Number(verifyData.amount) !== expectedAmount) {
            throw new https_1.HttpsError('failed-precondition', 'Payment amount does not match this plan.');
        }
        const userRef = db.collection('users').doc(uid);
        const userSnap = await tx.get(userRef);
        if (pay.status === 'success') {
            return readPremiumExpiry(userSnap.data());
        }
        const resolvedPlanId = parsePlanId(pay.planId ?? planId);
        const resolvedPlan = PLANS[resolvedPlanId];
        const accessDays = Number(pay.accessDays) || resolvedPlan.accessDays;
        const now = new Date();
        // Entitlement fields are Admin SDK–only; stacking from the user doc is safe.
        const currentExpiry = readPremiumExpiry(userSnap.data());
        const base = currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
        const premiumExpiresAt = addAccessDays(base, accessDays);
        tx.set(userRef, {
            premiumPlanId: resolvedPlan.id,
            premiumExpiresAt: firestore_1.Timestamp.fromDate(premiumExpiresAt),
            premiumNonRecurring: true,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        tx.set(paymentRef, {
            uid,
            planId: resolvedPlan.id,
            amountKobo: expectedAmount,
            accessDays,
            status: 'success',
            nonRecurring: true,
            verifiedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        return premiumExpiresAt;
    });
    const expiresIso = resultExpiry ? resultExpiry.toISOString() : null;
    return {
        ok: true,
        premiumExpiresAt: expiresIso,
        planId,
    };
});
const PREMIUM_TRIAL_DAYS = 30;
/** Only brand-new accounts may start the free trial (guards against re-claiming). */
const PREMIUM_TRIAL_MAX_ACCOUNT_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/**
 * Grants the 30-day free premium trial once per account, right after signup.
 * Entitlement fields are Admin SDK–only (see firestore.rules), so this is a callable.
 */
exports.startPremiumTrial = (0, https_1.onCall)(async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to start your free trial.');
    }
    const uid = request.auth.uid;
    const authUser = await (0, auth_1.getAuth)().getUser(uid);
    const createdMs = new Date(authUser.metadata.creationTime).getTime();
    const isNewAccount = Number.isFinite(createdMs) && Date.now() - createdMs <= PREMIUM_TRIAL_MAX_ACCOUNT_AGE_MS;
    const userRef = db.collection('users').doc(uid);
    const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        const data = snap.data();
        const existingExpiry = readPremiumExpiry(data);
        if (data?.premiumTrialStartedAt || existingExpiry || !isNewAccount) {
            return { granted: false, premiumExpiresAt: existingExpiry };
        }
        const now = new Date();
        const premiumExpiresAt = addAccessDays(now, PREMIUM_TRIAL_DAYS);
        tx.set(userRef, {
            premiumTrialStartedAt: firestore_1.Timestamp.fromDate(now),
            premiumExpiresAt: firestore_1.Timestamp.fromDate(premiumExpiresAt),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        return { granted: true, premiumExpiresAt };
    });
    return {
        ok: true,
        granted: result.granted,
        premiumExpiresAt: result.premiumExpiresAt ? result.premiumExpiresAt.toISOString() : null,
    };
});
//# sourceMappingURL=premiumPayments.js.map