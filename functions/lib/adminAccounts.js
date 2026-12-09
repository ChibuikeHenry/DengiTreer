"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.revokeAdminAccess = exports.updateAdminPermissions = exports.listAdminAccounts = exports.createAdminAccount = exports.ADMIN_PERMISSIONS = void 0;
exports.requireAdminCaller = requireAdminCaller;
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const db = (0, firestore_1.getFirestore)();
exports.ADMIN_PERMISSIONS = [
    'manage_admins',
    'create_accounts',
    'create_family_trees',
    'manage_users',
    'manage_trees',
    'manage_invitations',
    'manage_claims',
    'manage_privacy',
];
const BOOTSTRAP_ADMIN_EMAILS = new Set([
    'ugwuhenry195@gmail.com',
    'kool4evar@yahoo.com',
]);
const ALL_PERMISSIONS = [...exports.ADMIN_PERMISSIONS];
function normalizeEmail(email) {
    return String(email ?? '')
        .trim()
        .toLowerCase();
}
function isAdminPermission(value) {
    return typeof value === 'string' && exports.ADMIN_PERMISSIONS.includes(value);
}
function parsePermissions(value) {
    if (!Array.isArray(value))
        return [];
    const unique = new Set();
    for (const item of value) {
        if (isAdminPermission(item))
            unique.add(item);
    }
    return [...unique];
}
function claimsPermissions(claims) {
    return parsePermissions(claims?.adminPermissions);
}
async function loadCallerAuth(uid) {
    return (0, auth_1.getAuth)().getUser(uid);
}
function callerIsBootstrap(email) {
    return Boolean(email && BOOTSTRAP_ADMIN_EMAILS.has(email.toLowerCase()));
}
function callerIsAdmin(user) {
    const claims = (user.customClaims ?? {});
    if (claims.admin === true)
        return true;
    return callerIsBootstrap(user.email);
}
function callerHasPermission(user, permission) {
    if (callerIsBootstrap(user.email))
        return true;
    const claims = (user.customClaims ?? {});
    if (claims.admin !== true)
        return false;
    const perms = claimsPermissions(claims);
    // Admins created before permissions existed: treat empty list as full access only for bootstrap.
    return perms.includes(permission);
}
async function requireAdminCaller(uid) {
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    const user = await loadCallerAuth(uid);
    if (!callerIsAdmin(user)) {
        throw new https_1.HttpsError('permission-denied', 'Admin access required.');
    }
    return user;
}
async function requireManageAdmins(uid) {
    const user = await requireAdminCaller(uid);
    if (!callerHasPermission(user, 'manage_admins')) {
        throw new https_1.HttpsError('permission-denied', 'You do not have permission to manage admins.');
    }
    return user;
}
function displayNameFromParts(firstName, lastName, email) {
    const name = [firstName, lastName].map((p) => p.trim()).filter(Boolean).join(' ');
    return name || email;
}
async function writeAdminUserDoc(uid, data) {
    await db.collection('adminUsers').doc(uid).set({
        uid,
        ...data,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
}
async function upsertMemberUserDoc(uid, data) {
    await db.collection('users').doc(uid).set({
        firstName: data.firstName,
        lastName: data.lastName,
        middleName: '',
        email: data.email,
        displayName: data.displayName,
        role: 'admin',
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
}
async function resolveExistingUserNames(uid, authUser, email) {
    const profileSnap = await db.collection('users').doc(uid).get();
    const profile = profileSnap.data() ?? {};
    const firstName = String(profile.firstName ?? '').trim();
    const lastName = String(profile.lastName ?? '').trim();
    const fromParts = displayNameFromParts(firstName, lastName, '');
    const displayName = fromParts ||
        String(profile.displayName ?? '').trim() ||
        authUser.displayName?.trim() ||
        email;
    if (firstName || lastName) {
        return { firstName, lastName, displayName };
    }
    const authParts = (authUser.displayName ?? '').trim().split(/\s+/).filter(Boolean);
    return {
        firstName: authParts[0] ?? '',
        lastName: authParts.slice(1).join(' '),
        displayName,
    };
}
/**
 * Grant CMS dashboard access to an existing DengiTree account (looked up by email).
 * Does not create Auth users or set passwords — the person must already have signed up.
 */
exports.createAdminAccount = (0, https_1.onCall)(async (request) => {
    const caller = await requireManageAdmins(request.auth?.uid);
    const email = normalizeEmail(request.data?.email);
    const permissions = parsePermissions(request.data?.permissions);
    if (!email || !email.includes('@')) {
        throw new https_1.HttpsError('invalid-argument', 'Enter a valid email address.');
    }
    if (permissions.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'Select at least one permission.');
    }
    const auth = (0, auth_1.getAuth)();
    let existing;
    try {
        existing = await auth.getUserByEmail(email);
    }
    catch (err) {
        const code = typeof err === 'object' && err && 'code' in err ? String(err.code) : '';
        if (code === 'auth/user-not-found') {
            throw new https_1.HttpsError('not-found', 'No DengiTree account found for this email. Ask them to sign up first, then grant access.');
        }
        const message = err instanceof Error ? err.message : 'Could not look up this email.';
        throw new https_1.HttpsError('internal', message);
    }
    const uid = existing.uid;
    const existingClaims = (existing.customClaims ?? {});
    if (existingClaims.admin === true) {
        throw new https_1.HttpsError('already-exists', 'This user already has dashboard access.');
    }
    const { firstName, lastName, displayName } = await resolveExistingUserNames(uid, existing, email);
    await auth.setCustomUserClaims(uid, {
        admin: true,
        adminPermissions: permissions,
    });
    await writeAdminUserDoc(uid, {
        email,
        firstName,
        lastName,
        displayName,
        permissions,
        status: 'active',
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        createdByUid: caller.uid,
        revokedAt: null,
        revokedByUid: null,
    });
    await upsertMemberUserDoc(uid, { email, firstName, lastName, displayName });
    return {
        ok: true,
        uid,
        email,
        displayName,
        created: false,
        permissions,
    };
});
exports.listAdminAccounts = (0, https_1.onCall)(async (request) => {
    await requireAdminCaller(request.auth?.uid);
    const snap = await db.collection('adminUsers').orderBy('email').get();
    const admins = snap.docs.map((doc) => {
        const data = doc.data();
        return {
            uid: doc.id,
            email: String(data.email ?? ''),
            firstName: String(data.firstName ?? ''),
            lastName: String(data.lastName ?? ''),
            displayName: String(data.displayName ?? ''),
            permissions: parsePermissions(data.permissions),
            status: data.status === 'revoked' ? 'revoked' : 'active',
            createdByUid: data.createdByUid ? String(data.createdByUid) : null,
        };
    });
    // Surface bootstrap allowlist entries even if they have no adminUsers doc yet.
    for (const email of BOOTSTRAP_ADMIN_EMAILS) {
        if (admins.some((a) => a.email === email))
            continue;
        try {
            const user = await (0, auth_1.getAuth)().getUserByEmail(email);
            admins.push({
                uid: user.uid,
                email,
                firstName: '',
                lastName: '',
                displayName: user.displayName?.trim() || email,
                permissions: ALL_PERMISSIONS,
                status: 'active',
                createdByUid: null,
            });
        }
        catch {
            admins.push({
                uid: `bootstrap:${email}`,
                email,
                firstName: '',
                lastName: '',
                displayName: email,
                permissions: ALL_PERMISSIONS,
                status: 'active',
                createdByUid: null,
            });
        }
    }
    admins.sort((a, b) => a.email.localeCompare(b.email));
    return { admins };
});
exports.updateAdminPermissions = (0, https_1.onCall)(async (request) => {
    const caller = await requireManageAdmins(request.auth?.uid);
    const targetUid = String(request.data?.uid ?? '').trim();
    const permissions = parsePermissions(request.data?.permissions);
    if (!targetUid || targetUid.startsWith('bootstrap:')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid admin user.');
    }
    if (permissions.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'Select at least one permission.');
    }
    const auth = (0, auth_1.getAuth)();
    const target = await auth.getUser(targetUid);
    const targetClaims = (target.customClaims ?? {});
    const adminDoc = await db.collection('adminUsers').doc(targetUid).get();
    const isActiveAdmin = targetClaims.admin === true ||
        adminDoc.exists ||
        callerIsBootstrap(target.email);
    if (!isActiveAdmin) {
        throw new https_1.HttpsError('failed-precondition', 'Target user is not an admin.');
    }
    await auth.setCustomUserClaims(targetUid, {
        admin: true,
        adminPermissions: permissions,
    });
    const firstName = String(request.data?.firstName ?? adminDoc.data()?.firstName ?? '').trim() ||
        String(target.displayName ?? '').split(/\s+/)[0] ||
        '';
    const lastName = String(request.data?.lastName ?? adminDoc.data()?.lastName ?? '').trim() ||
        String(target.displayName ?? '').split(/\s+/).slice(1).join(' ') ||
        '';
    const email = normalizeEmail(target.email);
    const displayName = displayNameFromParts(firstName, lastName, email);
    await writeAdminUserDoc(targetUid, {
        email,
        firstName,
        lastName,
        displayName,
        permissions,
        status: 'active',
        revokedAt: null,
        revokedByUid: null,
    });
    await upsertMemberUserDoc(targetUid, { email, firstName, lastName, displayName });
    return {
        ok: true,
        uid: targetUid,
        permissions,
        updatedByUid: caller.uid,
    };
});
exports.revokeAdminAccess = (0, https_1.onCall)(async (request) => {
    const caller = await requireManageAdmins(request.auth?.uid);
    const targetUid = String(request.data?.uid ?? '').trim();
    if (!targetUid || targetUid.startsWith('bootstrap:')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid admin user.');
    }
    if (targetUid === caller.uid) {
        throw new https_1.HttpsError('failed-precondition', 'You cannot revoke your own admin access.');
    }
    const auth = (0, auth_1.getAuth)();
    const target = await auth.getUser(targetUid);
    if (callerIsBootstrap(target.email)) {
        throw new https_1.HttpsError('failed-precondition', 'Bootstrap admins cannot be revoked from Settings.');
    }
    const existingClaims = { ...(target.customClaims ?? {}) };
    delete existingClaims.admin;
    delete existingClaims.adminPermissions;
    await auth.setCustomUserClaims(targetUid, existingClaims);
    const existingDoc = await db.collection('adminUsers').doc(targetUid).get();
    const existingData = existingDoc.data() ?? {};
    await writeAdminUserDoc(targetUid, {
        email: normalizeEmail(target.email),
        firstName: String(existingData.firstName ?? ''),
        lastName: String(existingData.lastName ?? ''),
        displayName: target.displayName?.trim() || normalizeEmail(target.email),
        permissions: [],
        status: 'revoked',
        revokedAt: firestore_1.FieldValue.serverTimestamp(),
        revokedByUid: caller.uid,
    });
    await db.collection('users').doc(targetUid).set({
        role: 'member',
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
    return { ok: true, uid: targetUid };
});
//# sourceMappingURL=adminAccounts.js.map