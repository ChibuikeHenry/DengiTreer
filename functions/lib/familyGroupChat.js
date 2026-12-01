"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureMyFamilyGroupChat = void 0;
exports.familyGroupChatId = familyGroupChatId;
exports.ensureFamilyGroupChatMember = ensureFamilyGroupChatMember;
exports.syncFamilyGroupChatMembers = syncFamilyGroupChatMembers;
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
/**
 * Collect every claimed account UID that belongs on this owner's tree.
 * Walks outward from the owner through invite anchors so relatives invited by
 * other family members (children inviting spouses, etc.) are included too.
 */
async function collectTreeMemberUids(treeOwnerUid) {
    const ownerUid = treeOwnerUid.trim();
    if (!ownerUid)
        return [];
    const uids = new Set([ownerUid]);
    const scannedInviters = new Set();
    let frontier = [ownerUid];
    // Family trees stay small; cap hops so a bad graph cannot spin forever.
    const maxHops = 8;
    for (let hop = 0; hop < maxHops && frontier.length > 0; hop += 1) {
        const batch = frontier;
        frontier = [];
        await Promise.all(batch.map(async (inviterUid) => {
            if (scannedInviters.has(inviterUid))
                return;
            scannedInviters.add(inviterUid);
            const [anchoredUsers, familyMembers, invitations] = await Promise.all([
                db().collection('users').where('invitedByUid', '==', inviterUid).get(),
                db().collection('users').doc(inviterUid).collection('familyMembers').get(),
                db().collection('invitations').where('inviterUid', '==', inviterUid).get(),
            ]);
            const addUid = (raw) => {
                const id = String(raw ?? '').trim();
                if (!id || uids.has(id))
                    return;
                uids.add(id);
                frontier.push(id);
            };
            for (const docSnap of anchoredUsers.docs) {
                addUid(docSnap.id);
            }
            for (const docSnap of familyMembers.docs) {
                const data = docSnap.data();
                addUid(data.claimedByUid);
                addUid(data.joinedUid);
            }
            for (const docSnap of invitations.docs) {
                const data = docSnap.data();
                const joinedUid = String(data.joinedUid ?? '').trim();
                const claimed = data.profileClaimed === true ||
                    data.status === 'joined' ||
                    Boolean(joinedUid);
                if (claimed && joinedUid)
                    addUid(joinedUid);
            }
        }));
    }
    return Array.from(uids);
}
/** Sync every claimed tree member into the owner's default family group chat. */
async function syncFamilyGroupChatMembers(treeOwnerUid) {
    const ownerUid = treeOwnerUid.trim();
    if (!ownerUid)
        return null;
    const memberUids = await collectTreeMemberUids(ownerUid);
    let chatId = null;
    for (const memberUid of memberUids) {
        chatId = await ensureFamilyGroupChatMember({
            treeOwnerUid: ownerUid,
            memberUid,
        });
    }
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
    await ensureFamilyGroupChatMember({ treeOwnerUid, memberUid: uid });
    // Keep the whole claimed tree in sync whenever someone joins.
    return syncFamilyGroupChatMembers(treeOwnerUid);
}
/**
 * Ensures the caller's family group chat exists and includes every claimed
 * family member on that tree (not only users with invitedByUid set).
 */
exports.ensureMyFamilyGroupChat = (0, https_1.onCall)(async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to open family chat.');
    }
    const uid = request.auth.uid;
    const userSnap = await db().collection('users').doc(uid).get();
    const invitedByUid = String(userSnap.data()?.invitedByUid ?? '').trim();
    const treeOwnerUid = invitedByUid || uid;
    // Caller must belong to this tree: owner, or anchored to the owner.
    if (treeOwnerUid !== uid && invitedByUid !== treeOwnerUid) {
        throw new https_1.HttpsError('permission-denied', 'You are not part of this family tree chat.');
    }
    await ensureFamilyGroupChatMember({
        treeOwnerUid,
        memberUid: uid,
    });
    const chatId = await syncFamilyGroupChatMembers(treeOwnerUid);
    return { ok: true, chatId, treeOwnerUid, memberCount: (await collectTreeMemberUids(treeOwnerUid)).length };
});
//# sourceMappingURL=familyGroupChat.js.map