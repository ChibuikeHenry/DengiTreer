"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.adminRemoveFamilyMemberFromTree = exports.adminUpdateFamilyMemberForTree = exports.adminCreateFamilyMemberForTree = void 0;
const crypto_1 = require("crypto");
const firestore_1 = require("firebase-admin/firestore");
const auth_1 = require("firebase-admin/auth");
const https_1 = require("firebase-functions/v2/https");
const db = (0, firestore_1.getFirestore)();
const APP_ORIGIN = process.env.APP_ORIGIN ?? 'https://dengitree.web.app';
const BOOTSTRAP_ADMIN_EMAILS = new Set([
    'ugwuhenry195@gmail.com',
    'kool4evar@yahoo.com',
]);
const ADMIN_PERMISSIONS = [
    'manage_admins',
    'create_accounts',
    'create_family_trees',
    'manage_users',
    'manage_trees',
    'manage_invitations',
    'manage_claims',
    'manage_privacy',
];
const MEMBER_PRIVACY_VALUES = new Set([
    'public',
    'family_members',
    'close_family',
    'private',
]);
function normalizeEmail(email) {
    return String(email ?? '')
        .trim()
        .toLowerCase();
}
function newToken() {
    return (0, crypto_1.randomBytes)(24).toString('hex');
}
function parsePermissions(value) {
    if (!Array.isArray(value))
        return [];
    return value.filter((item) => typeof item === 'string' && ADMIN_PERMISSIONS.includes(item));
}
function parseParentSlot(value) {
    const v = String(value ?? '').trim();
    if (v === 'father' || v === 'mother' || v === 'unknown')
        return v;
    return null;
}
function parseParentKind(value) {
    const v = String(value ?? '').trim();
    if (v === 'step' || v === 'adoptive' || v === 'biological')
        return v;
    return 'biological';
}
function parseLineageSide(value) {
    const v = String(value ?? '').trim();
    if (v === 'paternal' || v === 'maternal')
        return v;
    return null;
}
function parseSiblingRelationship(value) {
    const v = String(value ?? '').trim();
    if (v === 'brother' ||
        v === 'sister' ||
        v === 'half-brother' ||
        v === 'half-sister' ||
        v === 'step-brother' ||
        v === 'step-sister' ||
        v === 'sibling') {
        return v;
    }
    return null;
}
function parseMemberPrivacy(value) {
    const v = String(value ?? '').trim();
    return MEMBER_PRIVACY_VALUES.has(v) ? v : 'family_members';
}
function optionalTrim(value) {
    const v = String(value ?? '').trim();
    return v || null;
}
function genderFromParentSlot(slot) {
    if (slot === 'father')
        return 'male';
    if (slot === 'mother')
        return 'female';
    return null;
}
function genderFromSiblingRelationship(type) {
    if (!type)
        return null;
    if (type === 'brother' || type === 'half-brother' || type === 'step-brother')
        return 'male';
    if (type === 'sister' || type === 'half-sister' || type === 'step-sister')
        return 'female';
    return null;
}
async function requireTreeBuilderAdmin(uid) {
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    const user = await (0, auth_1.getAuth)().getUser(uid);
    const email = user.email?.toLowerCase();
    const claims = (user.customClaims ?? {});
    const isBootstrap = Boolean(email && BOOTSTRAP_ADMIN_EMAILS.has(email));
    const isAdmin = claims.admin === true || isBootstrap;
    if (!isAdmin)
        throw new https_1.HttpsError('permission-denied', 'Admin access required.');
    if (isBootstrap)
        return user;
    const perms = parsePermissions(claims.adminPermissions);
    if (!perms.includes('create_family_trees') && !perms.includes('manage_trees')) {
        throw new https_1.HttpsError('permission-denied', 'You do not have permission to create family trees.');
    }
    return user;
}
/**
 * Admin creates a family member on a user's tree.
 * - Default: users/{treeOwnerUid}/familyMembers
 * - builtForMemberId set: users/{treeOwnerUid}/memberTrees/{builtForMemberId}/familyMembers
 *   (admin expansion for an unclaimed person in the host tree)
 */
exports.adminCreateFamilyMemberForTree = (0, https_1.onCall)(async (request) => {
    await requireTreeBuilderAdmin(request.auth?.uid);
    const treeOwnerUid = String(request.data?.treeOwnerUid ?? '').trim();
    const builtForMemberId = String(request.data?.builtForMemberId ?? '').trim() || null;
    const role = String(request.data?.role ?? '').trim();
    const firstName = String(request.data?.firstName ?? '').trim();
    const middleName = String(request.data?.middleName ?? '').trim();
    const lastName = String(request.data?.lastName ?? '').trim();
    const inviteeEmail = normalizeEmail(request.data?.inviteeEmail) || null;
    const phone = optionalTrim(request.data?.phone);
    const memberStatus = request.data?.memberStatus === 'deceased' ? 'deceased' : 'living';
    const bio = optionalTrim(request.data?.bio);
    const dateOfBirth = optionalTrim(request.data?.dateOfBirth);
    const dateOfDeath = memberStatus === 'deceased' ? optionalTrim(request.data?.dateOfDeath) : null;
    const privacy = parseMemberPrivacy(request.data?.privacy);
    const maritalStatus = optionalTrim(request.data?.maritalStatus);
    const anniversaryDate = optionalTrim(request.data?.anniversaryDate);
    const occupation = optionalTrim(request.data?.occupation);
    const educationLevel = optionalTrim(request.data?.educationLevel);
    const parentSlot = role === 'parent' || role === 'grandparent' || role === 'great-grandparent'
        ? parseParentSlot(request.data?.parentSlot)
        : null;
    const parentKind = role === 'parent' ? parseParentKind(request.data?.parentKind) : null;
    const lineageSide = role === 'grandparent' || role === 'great-grandparent'
        ? parseLineageSide(request.data?.lineageSide)
        : null;
    const siblingRelationship = role === 'sibling' ? parseSiblingRelationship(request.data?.siblingRelationship) : null;
    const sharedFatherMemberId = role === 'sibling' || role === 'child'
        ? optionalTrim(request.data?.sharedFatherMemberId)
        : null;
    const sharedMotherMemberId = role === 'sibling' || role === 'child'
        ? optionalTrim(request.data?.sharedMotherMemberId)
        : null;
    let gender = optionalTrim(request.data?.gender);
    if (!gender) {
        gender =
            genderFromParentSlot(parentSlot) ||
                genderFromSiblingRelationship(siblingRelationship) ||
                null;
    }
    if (!treeOwnerUid) {
        throw new https_1.HttpsError('invalid-argument', 'Missing tree owner.');
    }
    if (!['spouse', 'parent', 'grandparent', 'great-grandparent', 'child', 'sibling', 'member'].includes(role)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid relationship role.');
    }
    if (!firstName && !lastName) {
        throw new https_1.HttpsError('invalid-argument', 'Enter a name for this relative.');
    }
    const ownerSnap = await db.collection('users').doc(treeOwnerUid).get();
    if (!ownerSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Tree owner account was not found.');
    }
    const owner = ownerSnap.data() ?? {};
    const inviterName = String(owner.displayName ?? '').trim() ||
        [owner.firstName, owner.lastName].filter(Boolean).join(' ').trim() ||
        String(owner.email ?? '').trim() ||
        'Family member';
    const inviterEmail = normalizeEmail(owner.email) || null;
    const inviteeName = [firstName, middleName, lastName].filter(Boolean).join(' ');
    const token = newToken();
    const joinUrl = `${APP_ORIGIN}/join/${token}`;
    const invitationPayload = {
        token,
        inviterUid: treeOwnerUid,
        inviterName,
        inviterEmail,
        inviteeEmail,
        inviteeName,
        inviteeFirstName: firstName || null,
        inviteeMiddleName: middleName || null,
        inviteeLastName: lastName || null,
        firstName: firstName || null,
        middleName: middleName || null,
        lastName: lastName || null,
        role,
        status: 'pending',
        memberStatus,
        personalMessage: null,
        photoURL: null,
        privacy,
        bio,
        phone,
        parentSlot,
        parentKind,
        lineageSide,
        sharedFatherMemberId,
        sharedMotherMemberId,
        siblingRelationship,
        dateOfBirth,
        dateOfDeath,
        gender,
        maritalStatus,
        anniversaryDate,
        occupation,
        educationLevel,
        builtForMemberId,
        createdByAdminUid: request.auth?.uid ?? null,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        joinedAt: null,
        joinedUid: null,
    };
    await db.collection('invitations').doc(token).set(invitationPayload);
    const memberDoc = {
        inviteToken: token,
        firstName: firstName || null,
        middleName: middleName || null,
        lastName: lastName || null,
        displayName: inviteeName || null,
        role,
        memberStatus,
        photoURL: null,
        inviteeEmail,
        privacy,
        bio,
        phone,
        parentSlot,
        parentKind,
        lineageSide,
        sharedFatherMemberId,
        sharedMotherMemberId,
        siblingRelationship,
        dateOfBirth,
        dateOfDeath,
        gender,
        maritalStatus,
        anniversaryDate,
        occupation,
        educationLevel,
        claimedByUid: null,
        claimedAt: null,
        builtForMemberId,
        createdByAdminUid: request.auth?.uid ?? null,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    };
    if (role !== 'member') {
        if (builtForMemberId) {
            await db
                .collection('users')
                .doc(treeOwnerUid)
                .collection('memberTrees')
                .doc(builtForMemberId)
                .set({
                memberId: builtForMemberId,
                hostUid: treeOwnerUid,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            }, { merge: true });
            await db
                .collection('users')
                .doc(treeOwnerUid)
                .collection('memberTrees')
                .doc(builtForMemberId)
                .collection('familyMembers')
                .doc(token)
                .set(memberDoc);
            // If we're adding a parent under an ego parent (dad/mom), also mirror them
            // onto the owner's tree as grandparents so the pedigree shows arrows without
            // asking the member to re-add grandparents.
            if (role === 'parent') {
                const hostInvite = await db.collection('invitations').doc(builtForMemberId).get();
                const host = hostInvite.data() ?? {};
                const hostRole = String(host.role ?? '').trim();
                const hostSlot = String(host.parentSlot ?? '').trim();
                if (hostRole === 'parent') {
                    const lineageSide = hostSlot === 'father' ? 'paternal' : hostSlot === 'mother' ? 'maternal' : null;
                    await db.collection('invitations').doc(token).set({
                        role: 'grandparent',
                        lineageSide,
                        builtForMemberId: null,
                        parentSlot: parentSlot && parentSlot !== 'unknown' ? parentSlot : null,
                        parentKind,
                    }, { merge: true });
                    await db
                        .collection('users')
                        .doc(treeOwnerUid)
                        .collection('familyMembers')
                        .doc(token)
                        .set({
                        ...memberDoc,
                        role: 'grandparent',
                        lineageSide,
                        builtForMemberId: null,
                    }, { merge: true });
                }
            }
        }
        else {
            await db.collection('users').doc(treeOwnerUid).collection('familyMembers').doc(token).set(memberDoc);
            if (role === 'parent' && parentSlot && parentSlot !== 'unknown' && parentKind !== 'step') {
                const userParentPatch = {};
                if (parentSlot === 'father')
                    userParentPatch.treeFatherMemberId = token;
                if (parentSlot === 'mother')
                    userParentPatch.treeMotherMemberId = token;
                if (Object.keys(userParentPatch).length) {
                    await db.collection('users').doc(treeOwnerUid).set(userParentPatch, { merge: true });
                }
            }
        }
    }
    return {
        ok: true,
        token,
        joinUrl,
        treeOwnerUid,
        builtForMemberId,
        role,
        inviteeName,
    };
});
function familyMemberRef(treeOwnerUid, token, builtForMemberId) {
    if (builtForMemberId) {
        return db
            .collection('users')
            .doc(treeOwnerUid)
            .collection('memberTrees')
            .doc(builtForMemberId)
            .collection('familyMembers')
            .doc(token);
    }
    return db.collection('users').doc(treeOwnerUid).collection('familyMembers').doc(token);
}
/**
 * Admin updates an existing family member / connection on a user's tree.
 */
exports.adminUpdateFamilyMemberForTree = (0, https_1.onCall)(async (request) => {
    await requireTreeBuilderAdmin(request.auth?.uid);
    const treeOwnerUid = String(request.data?.treeOwnerUid ?? '').trim();
    const builtForMemberId = String(request.data?.builtForMemberId ?? '').trim() || null;
    const token = String(request.data?.token ?? '').trim();
    const role = String(request.data?.role ?? '').trim();
    const firstName = String(request.data?.firstName ?? '').trim();
    const middleName = String(request.data?.middleName ?? '').trim();
    const lastName = String(request.data?.lastName ?? '').trim();
    const inviteeEmail = normalizeEmail(request.data?.inviteeEmail) || null;
    const phone = optionalTrim(request.data?.phone);
    const memberStatus = request.data?.memberStatus === 'deceased' ? 'deceased' : 'living';
    const bio = optionalTrim(request.data?.bio);
    const dateOfBirth = optionalTrim(request.data?.dateOfBirth);
    const dateOfDeath = memberStatus === 'deceased' ? optionalTrim(request.data?.dateOfDeath) : null;
    const privacy = parseMemberPrivacy(request.data?.privacy);
    const maritalStatus = optionalTrim(request.data?.maritalStatus);
    const anniversaryDate = optionalTrim(request.data?.anniversaryDate);
    const occupation = optionalTrim(request.data?.occupation);
    const educationLevel = optionalTrim(request.data?.educationLevel);
    const parentSlot = role === 'parent' || role === 'grandparent' || role === 'great-grandparent'
        ? parseParentSlot(request.data?.parentSlot)
        : null;
    const parentKind = role === 'parent' ? parseParentKind(request.data?.parentKind) : null;
    const lineageSide = role === 'grandparent' || role === 'great-grandparent'
        ? parseLineageSide(request.data?.lineageSide)
        : null;
    const siblingRelationship = role === 'sibling' ? parseSiblingRelationship(request.data?.siblingRelationship) : null;
    // Only touch shared-parent links when the client explicitly sends them for child/sibling
    // edits. Omitted keys (incidental edits) must not wipe existing links.
    const sharedParentPatch = {};
    if (role === 'sibling' || role === 'child') {
        if (Object.prototype.hasOwnProperty.call(request.data ?? {}, 'sharedFatherMemberId')) {
            sharedParentPatch.sharedFatherMemberId = optionalTrim(request.data?.sharedFatherMemberId);
        }
        if (Object.prototype.hasOwnProperty.call(request.data ?? {}, 'sharedMotherMemberId')) {
            sharedParentPatch.sharedMotherMemberId = optionalTrim(request.data?.sharedMotherMemberId);
        }
    }
    let gender = optionalTrim(request.data?.gender);
    if (!gender) {
        gender =
            genderFromParentSlot(parentSlot) ||
                genderFromSiblingRelationship(siblingRelationship) ||
                null;
    }
    if (!treeOwnerUid)
        throw new https_1.HttpsError('invalid-argument', 'Missing tree owner.');
    if (!token)
        throw new https_1.HttpsError('invalid-argument', 'Missing family member id.');
    if (!['spouse', 'parent', 'grandparent', 'great-grandparent', 'child', 'sibling', 'member'].includes(role)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid relationship role.');
    }
    if (!firstName && !lastName) {
        throw new https_1.HttpsError('invalid-argument', 'Enter a name for this relative.');
    }
    const memberRef = familyMemberRef(treeOwnerUid, token, builtForMemberId);
    const inviteRef = db.collection('invitations').doc(token);
    const [memberSnap, inviteSnap] = await Promise.all([memberRef.get(), inviteRef.get()]);
    if (!memberSnap.exists && !inviteSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Family member was not found on this tree.');
    }
    const inviteData = inviteSnap.exists ? inviteSnap.data() ?? {} : null;
    const inviteOwnerUid = inviteData ? String(inviteData.inviterUid ?? '').trim() : '';
    const inviteBelongsToTree = Boolean(inviteData) && inviteOwnerUid === treeOwnerUid;
    // Same rule as remove: foreign invitations are only blocked when there is also no
    // familyMembers doc on this tree. Member-doc edits stay allowed for admin repair.
    if (inviteData && inviteOwnerUid && !inviteBelongsToTree && !memberSnap.exists) {
        throw new https_1.HttpsError('permission-denied', 'This connection does not belong to the selected tree.');
    }
    const inviteeName = [firstName, middleName, lastName].filter(Boolean).join(' ');
    const invitationUpdate = {
        inviteeEmail,
        inviteeName,
        inviteeFirstName: firstName || null,
        inviteeMiddleName: middleName || null,
        inviteeLastName: lastName || null,
        firstName: firstName || null,
        middleName: middleName || null,
        lastName: lastName || null,
        role,
        memberStatus,
        privacy,
        bio,
        phone,
        parentSlot,
        parentKind,
        lineageSide,
        ...sharedParentPatch,
        siblingRelationship,
        dateOfBirth,
        dateOfDeath,
        gender,
        maritalStatus,
        anniversaryDate,
        occupation,
        educationLevel,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        updatedByAdminUid: request.auth?.uid ?? null,
    };
    const memberUpdate = {
        firstName: firstName || null,
        middleName: middleName || null,
        lastName: lastName || null,
        displayName: inviteeName || null,
        role,
        memberStatus,
        inviteeEmail,
        privacy,
        bio,
        phone,
        parentSlot,
        parentKind,
        lineageSide,
        ...sharedParentPatch,
        siblingRelationship,
        dateOfBirth,
        dateOfDeath,
        gender,
        maritalStatus,
        anniversaryDate,
        occupation,
        educationLevel,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        updatedByAdminUid: request.auth?.uid ?? null,
    };
    const batch = db.batch();
    // Only mutate the invitation when it is owned by this tree (never rewrite another user's invite).
    if (inviteBelongsToTree) {
        batch.update(inviteRef, invitationUpdate);
    }
    if (memberSnap.exists) {
        batch.update(memberRef, memberUpdate);
    }
    else if (role !== 'member') {
        batch.set(memberRef, {
            ...memberUpdate,
            inviteToken: token,
            photoURL: inviteData?.photoURL ?? null,
            claimedByUid: inviteData?.joinedUid ?? null,
            claimedAt: inviteData?.joinedAt ?? null,
            builtForMemberId,
            createdByAdminUid: inviteData?.createdByAdminUid ?? request.auth?.uid ?? null,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
    if (!builtForMemberId && role === 'parent' && parentSlot && parentSlot !== 'unknown') {
        const ownerPatch = {};
        if (parentSlot === 'father')
            ownerPatch.treeFatherMemberId = token;
        if (parentSlot === 'mother')
            ownerPatch.treeMotherMemberId = token;
        if (Object.keys(ownerPatch).length) {
            batch.set(db.collection('users').doc(treeOwnerUid), ownerPatch, { merge: true });
        }
    }
    await batch.commit();
    return {
        ok: true,
        token,
        treeOwnerUid,
        builtForMemberId,
        role,
        inviteeName,
    };
});
/**
 * Admin removes an existing family member / connection from a user's tree.
 */
exports.adminRemoveFamilyMemberFromTree = (0, https_1.onCall)(async (request) => {
    await requireTreeBuilderAdmin(request.auth?.uid);
    const treeOwnerUid = String(request.data?.treeOwnerUid ?? '').trim();
    const builtForMemberId = String(request.data?.builtForMemberId ?? '').trim() || null;
    const token = String(request.data?.token ?? '').trim();
    if (!treeOwnerUid)
        throw new https_1.HttpsError('invalid-argument', 'Missing tree owner.');
    if (!token)
        throw new https_1.HttpsError('invalid-argument', 'Missing family member id.');
    if (token.startsWith('inviter-') || token === 'self') {
        throw new https_1.HttpsError('failed-precondition', 'This connection cannot be removed from here.');
    }
    const memberRef = familyMemberRef(treeOwnerUid, token, builtForMemberId);
    const inviteRef = db.collection('invitations').doc(token);
    const mergeRef = db.collection('treeMergeRequests').doc(token);
    const subtreeRoot = db
        .collection('users')
        .doc(treeOwnerUid)
        .collection('memberTrees')
        .doc(token);
    const [memberSnap, inviteSnap, ownerSnap] = await Promise.all([
        memberRef.get(),
        inviteRef.get(),
        db.collection('users').doc(treeOwnerUid).get(),
    ]);
    if (!memberSnap.exists && !inviteSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Family member was not found on this tree.');
    }
    if (inviteSnap.exists) {
        const invite = inviteSnap.data() ?? {};
        if (String(invite.inviterUid ?? '') && String(invite.inviterUid) !== treeOwnerUid) {
            // Allow remove when invitation is missing/mismatched but member doc lives on this tree.
            if (!memberSnap.exists) {
                throw new https_1.HttpsError('permission-denied', 'This connection does not belong to the selected tree.');
            }
        }
        const joinedUid = invite.joinedUid != null ? String(invite.joinedUid).trim() : '';
        if (joinedUid && joinedUid === treeOwnerUid) {
            throw new https_1.HttpsError('failed-precondition', 'You cannot remove the tree owner.');
        }
    }
    const batch = db.batch();
    if (inviteSnap.exists)
        batch.delete(inviteRef);
    if (memberSnap.exists)
        batch.delete(memberRef);
    batch.delete(mergeRef);
    if (ownerSnap.exists) {
        const owner = ownerSnap.data() ?? {};
        const ownerPatch = {};
        if (owner.treeFatherMemberId === token)
            ownerPatch.treeFatherMemberId = firestore_1.FieldValue.delete();
        if (owner.treeMotherMemberId === token)
            ownerPatch.treeMotherMemberId = firestore_1.FieldValue.delete();
        if (Object.keys(ownerPatch).length) {
            batch.set(db.collection('users').doc(treeOwnerUid), ownerPatch, { merge: true });
        }
    }
    await batch.commit();
    // Best-effort cleanup of any admin-built sub-tree under this member.
    try {
        const subtreeMembers = await subtreeRoot.collection('familyMembers').get();
        if (!subtreeMembers.empty) {
            const chunk = db.batch();
            subtreeMembers.docs.forEach((d) => chunk.delete(d.ref));
            chunk.delete(subtreeRoot);
            await chunk.commit();
        }
        else {
            const subtreeSnap = await subtreeRoot.get();
            if (subtreeSnap.exists)
                await subtreeRoot.delete();
        }
    }
    catch {
        // Non-fatal: member link already removed from the active tree.
    }
    return { ok: true, token, treeOwnerUid, builtForMemberId };
});
//# sourceMappingURL=adminTreeBuild.js.map