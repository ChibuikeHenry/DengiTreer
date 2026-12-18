"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteAdminBroadcast = exports.updateAdminBroadcast = exports.sendAdminBroadcast = exports.PLATFORM_BROADCAST_CHAT_ID = void 0;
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
function parseMessageId(data) {
    const messageId = String(data?.messageId ?? '').trim();
    // Doc ids can't contain '/'; reject so callers can't address other paths.
    if (!messageId || messageId.includes('/')) {
        throw new https_1.HttpsError('invalid-argument', 'Missing broadcast message id.');
    }
    return messageId;
}
/** Points the chat's lastMessage/lastMessageAt at the newest remaining message (or clears them). */
async function syncBroadcastLastMessage(chatRef) {
    const latest = await chatRef.collection('messages').orderBy('createdAt', 'desc').limit(1).get();
    if (latest.empty) {
        await chatRef.set({
            lastMessage: '',
            lastMessageAt: firestore_1.FieldValue.delete(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        return;
    }
    const data = latest.docs[0].data();
    await chatRef.set({
        lastMessage: String(data.text ?? '').slice(0, 240),
        lastMessageAt: data.createdAt ?? firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
}
/** Admin edits the text of an existing broadcast message. */
exports.updateAdminBroadcast = (0, https_1.onCall)(async (request) => {
    const admin = await (0, adminAccounts_1.requireAdminCaller)(request.auth?.uid);
    const messageId = parseMessageId(request.data);
    const text = String(request.data?.text ?? '').trim();
    if (!text) {
        throw new https_1.HttpsError('invalid-argument', 'Message text cannot be empty.');
    }
    if (text.length > MAX_MESSAGE_LENGTH) {
        throw new https_1.HttpsError('invalid-argument', `Messages can be up to ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`);
    }
    const chatRef = db.collection('chats').doc(exports.PLATFORM_BROADCAST_CHAT_ID);
    const messageRef = chatRef.collection('messages').doc(messageId);
    const messageSnap = await messageRef.get();
    if (!messageSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Broadcast message was not found.');
    }
    await messageRef.update({
        text,
        editedAt: firestore_1.FieldValue.serverTimestamp(),
        editedBy: admin.uid,
    });
    await syncBroadcastLastMessage(chatRef);
    return { ok: true, chatId: exports.PLATFORM_BROADCAST_CHAT_ID, messageId };
});
/** Admin deletes a broadcast message and refreshes the chat's last-message preview. */
exports.deleteAdminBroadcast = (0, https_1.onCall)(async (request) => {
    await (0, adminAccounts_1.requireAdminCaller)(request.auth?.uid);
    const messageId = parseMessageId(request.data);
    const chatRef = db.collection('chats').doc(exports.PLATFORM_BROADCAST_CHAT_ID);
    const messageRef = chatRef.collection('messages').doc(messageId);
    const messageSnap = await messageRef.get();
    if (!messageSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Broadcast message was not found.');
    }
    await messageRef.delete();
    await syncBroadcastLastMessage(chatRef);
    return { ok: true, chatId: exports.PLATFORM_BROADCAST_CHAT_ID, messageId };
});
//# sourceMappingURL=adminBroadcast.js.map