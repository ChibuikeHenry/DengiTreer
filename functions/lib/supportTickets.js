"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendSupportAdminMessage = exports.updateSupportTicketStatus = exports.createSupportTicket = exports.SUPPORT_CATEGORIES = void 0;
exports.supportChatId = supportChatId;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const adminAccounts_1 = require("./adminAccounts");
const db = (0, firestore_1.getFirestore)();
exports.SUPPORT_CATEGORIES = ['billing', 'account', 'tree', 'other'];
const MAX_SUBJECT = 120;
const MAX_MESSAGE = 2000;
function supportChatId(ticketId) {
    return `support_${ticketId}`;
}
function parseCategory(raw) {
    const value = String(raw ?? '').trim();
    if (exports.SUPPORT_CATEGORIES.includes(value)) {
        return value;
    }
    throw new https_1.HttpsError('invalid-argument', 'Choose a valid support category.');
}
function parseStatus(raw) {
    const value = String(raw ?? '').trim();
    if (value === 'open' || value === 'in_progress' || value === 'closed')
        return value;
    throw new https_1.HttpsError('invalid-argument', 'Choose a valid ticket status.');
}
function displayNameForAdmin(user) {
    const name = String(user.displayName ?? '').trim();
    if (name)
        return name;
    const email = String(user.email ?? '').trim();
    if (email)
        return email.split('@')[0] || 'DengiTree Support';
    return 'DengiTree Support';
}
/** User creates a support ticket and linked support chat thread. */
exports.createSupportTicket = (0, https_1.onCall)(async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Sign in to request support.');
    }
    const uid = request.auth.uid;
    const data = (request.data ?? {});
    const subject = String(data.subject ?? '').trim();
    const message = String(data.message ?? '').trim();
    const category = parseCategory(data.category);
    if (!subject)
        throw new https_1.HttpsError('invalid-argument', 'Add a short subject for your request.');
    if (subject.length > MAX_SUBJECT) {
        throw new https_1.HttpsError('invalid-argument', `Subject can be up to ${MAX_SUBJECT} characters.`);
    }
    if (!message)
        throw new https_1.HttpsError('invalid-argument', 'Describe how we can help.');
    if (message.length > MAX_MESSAGE) {
        throw new https_1.HttpsError('invalid-argument', `Messages can be up to ${MAX_MESSAGE.toLocaleString()} characters.`);
    }
    const email = (typeof request.auth.token.email === 'string' && request.auth.token.email.trim().toLowerCase()) ||
        '';
    const displayName = (typeof request.auth.token.name === 'string' && request.auth.token.name.trim()) ||
        email.split('@')[0] ||
        'Member';
    const ticketRef = db.collection('supportTickets').doc();
    const chatId = supportChatId(ticketRef.id);
    const chatRef = db.collection('chats').doc(chatId);
    const preview = message.slice(0, 240);
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    const shortId = ticketRef.id.slice(0, 6).toUpperCase();
    const refNumber = `DT-${y}${m}${d}-${shortId}`;
    const batch = db.batch();
    batch.set(ticketRef, {
        uid,
        email: email || null,
        displayName,
        subject,
        category,
        refNumber,
        status: 'open',
        chatId,
        assignedAdminUid: null,
        assignedAdminName: null,
        lastMessage: preview,
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        closedAt: null,
    });
    batch.set(chatRef, {
        type: 'support',
        ticketId: ticketRef.id,
        refNumber,
        title: subject,
        requesterUid: uid,
        participantIds: [uid],
        participantNames: { [uid]: displayName },
        lastMessage: preview,
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        createdBy: uid,
    });
    batch.set(chatRef.collection('messages').doc(), {
        text: message,
        senderId: uid,
        kind: 'user',
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, ticketId: ticketRef.id, chatId, refNumber };
});
/** Admin opens (in progress) or closes a support ticket. */
exports.updateSupportTicketStatus = (0, https_1.onCall)(async (request) => {
    const admin = await (0, adminAccounts_1.requireAdminCaller)(request.auth?.uid);
    const data = (request.data ?? {});
    const ticketId = String(data.ticketId ?? '').trim();
    const status = parseStatus(data.status);
    if (!ticketId)
        throw new https_1.HttpsError('invalid-argument', 'Missing support ticket.');
    const ticketRef = db.collection('supportTickets').doc(ticketId);
    const ticketSnap = await ticketRef.get();
    if (!ticketSnap.exists)
        throw new https_1.HttpsError('not-found', 'Support ticket not found.');
    const ticket = ticketSnap.data();
    const chatId = String(ticket.chatId ?? supportChatId(ticketId));
    const adminName = displayNameForAdmin(admin);
    const systemText = status === 'closed'
        ? 'This support ticket was closed by DengiTree Support.'
        : status === 'in_progress'
            ? `${adminName} opened this ticket and is assisting you.`
            : 'This support ticket was reopened.';
    const updates = {
        status,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        lastMessage: systemText.slice(0, 240),
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
    };
    if (status === 'in_progress') {
        updates.assignedAdminUid = admin.uid;
        updates.assignedAdminName = adminName;
        updates.closedAt = null;
    }
    else if (status === 'open') {
        updates.closedAt = null;
    }
    else if (status === 'closed') {
        updates.closedAt = firestore_1.FieldValue.serverTimestamp();
        updates.assignedAdminUid = admin.uid;
        updates.assignedAdminName = adminName;
    }
    const batch = db.batch();
    batch.update(ticketRef, updates);
    batch.set(db.collection('chats').doc(chatId), {
        lastMessage: systemText.slice(0, 240),
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
    batch.set(db.collection('chats').doc(chatId).collection('messages').doc(), {
        text: systemText,
        senderId: admin.uid,
        senderLabel: 'DengiTree Support',
        kind: 'system',
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { ok: true, ticketId, status };
});
/** Admin reply in a support ticket chat. */
exports.sendSupportAdminMessage = (0, https_1.onCall)(async (request) => {
    const admin = await (0, adminAccounts_1.requireAdminCaller)(request.auth?.uid);
    const data = (request.data ?? {});
    const ticketId = String(data.ticketId ?? '').trim();
    const text = String(data.text ?? '').trim();
    if (!ticketId)
        throw new https_1.HttpsError('invalid-argument', 'Missing support ticket.');
    if (!text)
        throw new https_1.HttpsError('invalid-argument', 'Type a reply first.');
    if (text.length > MAX_MESSAGE) {
        throw new https_1.HttpsError('invalid-argument', `Messages can be up to ${MAX_MESSAGE.toLocaleString()} characters.`);
    }
    const ticketRef = db.collection('supportTickets').doc(ticketId);
    const ticketSnap = await ticketRef.get();
    if (!ticketSnap.exists)
        throw new https_1.HttpsError('not-found', 'Support ticket not found.');
    const ticket = ticketSnap.data();
    if (ticket.status === 'closed') {
        throw new https_1.HttpsError('failed-precondition', 'This ticket is closed. Reopen it to reply.');
    }
    const chatId = String(ticket.chatId ?? supportChatId(ticketId));
    const adminName = displayNameForAdmin(admin);
    const preview = text.slice(0, 240);
    const batch = db.batch();
    batch.set(db.collection('chats').doc(chatId).collection('messages').doc(), {
        text,
        senderId: admin.uid,
        senderLabel: 'DengiTree Support',
        kind: 'support',
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    batch.set(db.collection('chats').doc(chatId), {
        lastMessage: preview,
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
    batch.update(ticketRef, {
        status: ticket.status === 'open' ? 'in_progress' : ticket.status,
        assignedAdminUid: admin.uid,
        assignedAdminName: adminName,
        lastMessage: preview,
        lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        closedAt: null,
    });
    await batch.commit();
    return { ok: true, ticketId, chatId };
});
//# sourceMappingURL=supportTickets.js.map