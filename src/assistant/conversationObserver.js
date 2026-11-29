import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const bufferFilePath = path.join(__dirname, '../../conversations_buffer.json');

class ConversationObserver {
    constructor(maxMessagesPerChat = 100) {
        this.maxMessages = maxMessagesPerChat;
        this.chats = new Map(); // chatJid -> { name, isGroup, lastActive, messages: [] }
        this.loadFromDisk();
    }

    loadFromDisk() {
        try {
            if (fs.existsSync(bufferFilePath)) {
                const raw = fs.readFileSync(bufferFilePath, 'utf8');
                const data = JSON.parse(raw);
                for (const [jid, chat] of Object.entries(data)) {
                    this.chats.set(jid, chat);
                }
            }
        } catch (e) {
            console.error("Erreur chargement conversationObserver:", e.message);
        }
    }

    saveToDisk() {
        try {
            const serializable = Object.fromEntries(this.chats);
            fs.writeFileSync(bufferFilePath, JSON.stringify(serializable, null, 2), 'utf8');
        } catch (e) {
            console.error("Erreur sauvegarde conversationObserver:", e.message);
        }
    }

    /**
     * Enregistre un message dans le journal d'observation
     */
    recordMessage({ chatJid, senderJid, senderName, text, fromMe = false, isGroup = false }) {
        if (!chatJid || !text || typeof text !== 'string') return;
        const cleanText = text.trim();
        if (!cleanText) return;

        // Ignorer les commandes techniques simples (.ping, .menu) mais garder les conversations réelles
        if (cleanText.startsWith('.') || cleanText.startsWith('!') || cleanText.startsWith('/')) {
            // Sauf si c'est une question ou message naturel
            if (cleanText.length < 10) return;
        }

        const now = new Date();
        const timeFormatted = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const dateFormatted = now.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });

        if (!this.chats.has(chatJid)) {
            this.chats.set(chatJid, {
                jid: chatJid,
                name: senderName || (isGroup ? "Groupe WhatsApp" : chatJid.split('@')[0]),
                isGroup,
                lastActive: now.getTime(),
                messages: []
            });
        }

        const chat = this.chats.get(chatJid);
        chat.lastActive = now.getTime();
        if (senderName && senderName !== "Membre" && !chat.name) {
            chat.name = senderName;
        }

        chat.messages.push({
            sender: senderJid || chatJid,
            name: fromMe ? "Berny (Moi)" : (senderName || "Contact"),
            text: cleanText.slice(0, 1000),
            fromMe: Boolean(fromMe),
            time: `${dateFormatted} ${timeFormatted}`,
            timestamp: now.getTime()
        });

        if (chat.messages.length > this.maxMessages) {
            chat.messages.shift();
        }

        // Sauvegarde périodique légère
        if (Math.random() < 0.15) {
            this.saveToDisk();
        }
    }

    /**
     * Recherche une discussion par JID ou par Nom de contact / groupe
     */
    findChat(query) {
        if (!query) return null;
        const q = query.toLowerCase().trim();

        // 1. Recherche par JID exact
        if (this.chats.has(query)) return this.chats.get(query);

        // 2. Recherche par numéro de téléphone
        const cleanNumber = q.replace(/[^0-9]/g, '');
        for (const [jid, chat] of this.chats.entries()) {
            if (cleanNumber && jid.includes(cleanNumber)) {
                return chat;
            }
        }

        // 3. Recherche par nom
        for (const chat of this.chats.values()) {
            if (chat.name && chat.name.toLowerCase().includes(q)) {
                return chat;
            }
        }

        return null;
    }

    /**
     * Récupère l'historique formaté d'une conversation
     */
    getFormattedChat(query, limit = 50) {
        const chat = this.findChat(query);
        if (!chat || !chat.messages || chat.messages.length === 0) {
            return null;
        }

        const slice = chat.messages.slice(-limit);
        const header = `=== DISCUSSION AVEC : ${chat.name} (${chat.isGroup ? 'Groupe' : 'Privé'}) ===\n`;
        const body = slice.map(m => `[${m.time}] ${m.name}: ${m.text}`).join('\n');
        return header + body;
    }

    /**
     * Récupère les messages de toutes les discussions récentes pour un récapitulatif global
     */
    getGlobalRecentMessages(hours = 24, limitPerChat = 20) {
        const since = Date.now() - (hours * 3600 * 1000);
        const results = [];

        for (const [jid, chat] of this.chats.entries()) {
            if (chat.lastActive < since) continue;

            const recentMsgs = chat.messages.filter(m => m.timestamp >= since).slice(-limitPerChat);
            if (recentMsgs.length === 0) continue;

            results.push({
                chatName: chat.name || jid.split('@')[0],
                isGroup: chat.isGroup,
                jid,
                messages: recentMsgs.map(m => `[${m.time}] ${m.name}: ${m.text}`).join('\n')
            });
        }

        return results;
    }

    /**
     * Recherche par mots-clés dans l'ensemble des discussions
     */
    searchAcrossAllChats(keyword, limit = 30) {
        if (!keyword) return [];
        const q = keyword.toLowerCase().trim();
        const matches = [];

        for (const chat of this.chats.values()) {
            for (const msg of chat.messages) {
                if (msg.text.toLowerCase().includes(q)) {
                    matches.push({
                        chatName: chat.name,
                        isGroup: chat.isGroup,
                        name: msg.name,
                        time: msg.time,
                        text: msg.text
                    });
                    if (matches.length >= limit) break;
                }
            }
            if (matches.length >= limit) break;
        }

        return matches;
    }

    /**
     * Liste des conversations actives
     */
    listActiveChats() {
        return Array.from(this.chats.values()).map(c => ({
            name: c.name,
            jid: c.jid,
            isGroup: c.isGroup,
            messageCount: c.messages.length,
            lastActive: new Date(c.lastActive).toLocaleString('fr-FR')
        }));
    }
}

export const conversationObserver = new ConversationObserver();
export default conversationObserver;
