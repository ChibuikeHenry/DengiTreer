"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendAdminBroadcast = exports.PLATFORM_BROADCAST_CHAT_ID = void 0;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const adminAccounts_1 = require("./adminAccounts");
const db = (0, firestore_1.getFirestore)();
exports.PLATFORM_BROADCAST_CHAT_ID = 'platform_broadcast';
const MAX_MESSAGE_LENGTH = 2000;
function displayNameForAdmin(user) {
    const name = String(user.displayName ?? '').trim();
    if (name)
        return name;
    const email = String(user.email ?? '').trim();
    if (email)
        return email.split('@')[0] || 'DengiTree Admin';
    return 'DengiTree Admin';
}
/**
 * Sends a platform announcement to every signed-in user via a shared broadcast chat.
 * Users read `chats/platform_broadcast`; only admins can post (via this callable).
 */
exports.sendAdminBroadcast = (0, https_1.onCall)(async (request) => {
    const admin = await (0, adminAccounts_1.requireAdminCaller)(request.auth?.uid);
    const text = String(request.data?.text ?? '').trim();
    if (!text) {
        throw new https_1.HttpsError('invalid-argument', 'Type a message to send to all users.');
    }
    if (text.length > MAX_MESSAGE_LENGTH) {
        throw new https_1.HttpsError('invalid-argument', `Messages can be up to ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`);
    }
    const chatRef = db.collection('chats').doc(exports.PLATFORM_BROADCAST_CHAT_ID);
    const senderLabel = displayNameForAdmin(admin);
    const preview = text.slice(0, 240);
    const chatSnap = await chatRef.get();
    const chatPayload = {
        type: 'broadcast',
        title: 'DengiTree Announcements',
        participantIds: [],
        participantNames: {},
        lastMessage: preview,
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        createdBy: admin.uid,
    };
    if (!chatSnap.exists) {
        chatPayload.createdAt = firestore_1.FieldValue.serverTimestamp();
    }
    await chatRef.set(chatPayload, { merge: true });
    const messageRef = await chatRef.collection('messages').add({
        text,
        senderId: admin.uid,
        senderLabel,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    return {
        ok: true,
        chatId: exports.PLATFORM_BROADCAST_CHAT_ID,
        messageId: messageRef.id,
    };
});
//# sourceMappingURL=adminBroadcast.js.map