"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureMyFamilyGroupChat = void 0;
exports.familyGroupChatId = familyGroupChatId;
exports.ensureFamilyGroupChatMember = ensureFamilyGroupChatMember;
exports.ensureFamilyGroupChatForJoinedUser = ensureFamilyGroupChatForJoinedUser;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
function db() {
    return (0, firestore_1.getFirestore)();
}
function familyGroupChatId(treeOwnerUid) {
    return `family_${treeOwnerUid.trim()}`;
}
function displayNameFromUser(data, fallback) {
    const fromParts = [data?.firstName, data?.middleName, data?.lastName]
        .map((part) => String(part ?? '').trim())
        .filter(Boolean)
        .join(' ');
    return (fromParts ||
        String(data?.displayName ?? '').trim() ||
        String(data?.email ?? '').trim() ||
        fallback);
}
/** Create or update the default family group chat and ensure the member is a participant. */
async function ensureFamilyGroupChatMember(options) {
    const treeOwnerUid = options.treeOwnerUid.trim();
    const memberUid = options.memberUid.trim();
    if (!treeOwnerUid || !memberUid)
        return null;
    const chatId = familyGroupChatId(treeOwnerUid);
    const chatRef = db().collection('chats').doc(chatId);
    const [ownerSnap, memberSnap] = await Promise.all([
        db().collection('users').doc(treeOwnerUid).get(),
        memberUid === treeOwnerUid
            ? Promise.resolve(null)
            : db().collection('users').doc(memberUid).get(),
    ]);
    const ownerName = displayNameFromUser(ownerSnap.data(), 'Family');
    const memberName = memberUid === treeOwnerUid
        ? ownerName
        : displayNameFromUser(memberSnap?.data(), 'Family member');
    await db().runTransaction(async (tx) => {
        const snap = await tx.get(chatRef);
        const participantNames = {
            [treeOwnerUid]: ownerName,
        };
        if (memberUid !== treeOwnerUid) {
            participantNames[memberUid] = memberName;
        }
        if (!snap.exists) {
            tx.set(chatRef, {
                type: 'family',
                treeOwnerUid,
                title: 'Family group',
                participantIds: Array.from(new Set([treeOwnerUid, memberUid])),
                participantNames,
                lastMessage: '',
                lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
                createdBy: treeOwnerUid,
            });
            return;
        }
        const existing = snap.data() ?? {};
        const mergedNames = {
            ...(typeof existing.participantNames === 'object' && existing.participantNames
                ? existing.participantNames
                : {}),
            ...participantNames,
        };
        tx.update(chatRef, {
            type: 'family',
            treeOwnerUid,
            title: String(existing.title ?? '').trim() || 'Family group',
            participantIds: firestore_1.FieldValue.arrayUnion(treeOwnerUid, memberUid),
            participantNames: mergedNames,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    });
    return chatId;
}
/** After a user joins, add them to their anchored family's default group chat. */
async function ensureFamilyGroupChatForJoinedUser(joinedUid) {
    const uid = joinedUid.trim();
    if (!uid)
        return null;
    const userSnap = await db().collection('users').doc(uid).get();
    const treeOwnerUid = String(userSnap.data()?.invitedByUid ?? '').trim();
    if (!treeOwnerUid)
        return null;
    return ensureFamilyGroupChatMember({ treeOwnerUid, memberUid: uid });
}
/**
 * Ensures the caller's family group chat exists.
 * Tree owners also sync every member who is anchored to their tree.
 */
exports.ensureMyFamilyGroupChat = (0, https_1.onCall)(async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to open family chat.');
    }
    const uid = request.auth.uid;
    const userSnap = await db().collection('users').doc(uid).get();
    const invitedByUid = String(userSnap.data()?.invitedByUid ?? '').trim();
    const treeOwnerUid = invitedByUid || uid;
    const chatId = await ensureFamilyGroupChatMember({
        treeOwnerUid,
        memberUid: uid,
    });
    if (treeOwnerUid === uid) {
        const members = await db().collection('users').where('invitedByUid', '==', uid).get();
        for (const memberDoc of members.docs) {
            await ensureFamilyGroupChatMember({
                treeOwnerUid: uid,
                memberUid: memberDoc.id,
            });
        }
    }
    return { ok: true, chatId, treeOwnerUid };
});
//# sourceMappingURL=familyGroupChat.js.map