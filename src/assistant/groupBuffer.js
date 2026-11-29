import conversationObserver from './conversationObserver.js';

class GroupMessageBuffer {
    record(groupJid, senderName, text) {
        conversationObserver.recordMessage({
            chatJid: groupJid,
            senderJid: groupJid,
            senderName,
            text,
            fromMe: false,
            isGroup: true
        });
    }

    getFormattedRecent(groupJid, limit = 50) {
        return conversationObserver.getFormattedChat(groupJid, limit);
    }

    clear(groupJid) {
        const chat = conversationObserver.chats.get(groupJid);
        if (chat) chat.messages = [];
    }
}

export const groupBuffer = new GroupMessageBuffer();
export default groupBuffer;
