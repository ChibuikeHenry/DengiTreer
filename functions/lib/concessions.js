"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reviewConcessionRequest = exports.CONCESSION_DURATIONS = void 0;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const adminAccounts_1 = require("./adminAccounts");
const db = (0, firestore_1.getFirestore)();
exports.CONCESSION_DURATIONS = [
    { id: '1day', label: '1 day', days: 1 },
    { id: '7days', label: '7 days', days: 7 },
    { id: '1month', label: '1 month', days: 30 },
    { id: '3months', label: '3 months', days: 90 },
    { id: '6months', label: '6 months', days: 180 },
    { id: '1year', label: '1 year', days: 365 },
];
function parseDurationId(raw) {
    const id = String(raw ?? '').trim();
    const match = exports.CONCESSION_DURATIONS.find((d) => d.id === id);
    if (!match) {
        throw new https_1.HttpsError('invalid-argument', 'Choose a concession duration (1 day, 7 days, 1 month, 3 months, 6 months, or 1 year).');
    }
    return match;
}
function readPremiumExpiry(data) {
    const raw = data?.premiumExpiresAt;
    if (raw instanceof firestore_1.Timestamp)
        return raw.toDate();
    if (raw && typeof raw === 'object' && 'toDate' in raw) {
        try {
            return raw.toDate();
        }
        catch {
            return null;
        }
    }
    return null;
}
function addAccessDays(base, days) {
    const next = new Date(base.getTime());
    next.setUTCDate(next.getUTCDate() + days);
    return next;
}
/**
 * Admin approves a concession with an explicit premium duration, or rejects it.
 * On approve, grants non-recurring premium access on the requester's user doc.
 */
exports.reviewConcessionRequest = (0, https_1.onCall)(async (request) => {
    const admin = await (0, adminAccounts_1.requireAdminCaller)(request.auth?.uid);
    const data = (request.data ?? {});
    const requestId = String(data.requestId ?? '').trim();
    const status = String(data.status ?? '').trim();
    if (!requestId)
        throw new https_1.HttpsError('invalid-argument', 'Missing concession request.');
    if (status !== 'approved' && status !== 'rejected') {
        throw new https_1.HttpsError('invalid-argument', 'Choose approve or reject.');
    }
    const requestRef = db.collection('concessionRequests').doc(requestId);
    const snap = await requestRef.get();
    if (!snap.exists)
        throw new https_1.HttpsError('not-found', 'Concession request not found.');
    const row = snap.data() ?? {};
    if (String(row.status ?? '') !== 'pending') {
        throw new https_1.HttpsError('failed-precondition', 'This request was already reviewed.');
    }
    if (status === 'rejected') {
        await requestRef.set({
            status: 'rejected',
            reviewedAt: firestore_1.FieldValue.serverTimestamp(),
            reviewedByUid: admin.uid,
            reviewedByName: String(admin.displayName || admin.email || 'Admin'),
            concessionDurationId: null,
            concessionDays: null,
            premiumExpiresAt: null,
        }, { merge: true });
        return { ok: true, status: 'rejected' };
    }
    const duration = parseDurationId(data.durationId);
    const uid = String(row.uid ?? '').trim();
    if (!uid) {
        throw new https_1.HttpsError('failed-precondition', 'This concession has no linked DengiTree account, so premium cannot be granted automatically.');
    }
    const userRef = db.collection('users').doc(uid);
    const now = new Date();
    const expiresIso = await db.runTransaction(async (tx) => {
        const userSnap = await tx.get(userRef);
        const currentExpiry = readPremiumExpiry(userSnap.data());
        const base = currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
        const premiumExpiresAt = addAccessDays(base, duration.days);
        tx.set(userRef, {
            premiumPlanId: 'concession',
            premiumExpiresAt: firestore_1.Timestamp.fromDate(premiumExpiresAt),
            premiumNonRecurring: true,
            premiumViaConcession: true,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        tx.set(requestRef, {
            status: 'approved',
            reviewedAt: firestore_1.FieldValue.serverTimestamp(),
            reviewedByUid: admin.uid,
            reviewedByName: String(admin.displayName || admin.email || 'Admin'),
            concessionDurationId: duration.id,
            concessionDays: duration.days,
            premiumExpiresAt: firestore_1.Timestamp.fromDate(premiumExpiresAt),
            grantedUid: uid,
        }, { merge: true });
        return premiumExpiresAt.toISOString();
    });
    return {
        ok: true,
        status: 'approved',
        durationId: duration.id,
        premiumExpiresAt: expiresIso,
    };
});
//# sourceMappingURL=concessions.js.map