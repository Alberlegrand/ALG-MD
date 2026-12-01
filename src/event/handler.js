import { serialize, decodeJid } from '../../lib/Serializer.js';
import path from 'path';
import fs from 'fs/promises';
import config from '../../config.cjs';
import { smsg } from '../../lib/myfunc.cjs';
import { handleAntilink } from './antilink.js';
import { fileURLToPath } from 'url';
import { handleAssistantMessage } from '../assistant/aiAssistant.js';
import reminderManager from '../assistant/reminders.js';
import groupBuffer from '../assistant/groupBuffer.js';
import conversationObserver from '../assistant/conversationObserver.js';
import learner from '../assistant/learner.js';
import { sendMainMenu } from '../assistant/interactive.js';
import { isOwnerPluginEnabled } from '../assistant/ownerTools.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Cache mémoire des plugins pour éviter les lectures disques à chaque message
let cachedPlugins = null;

async function loadPlugins() {
    if (cachedPlugins) return cachedPlugins;
    const pluginDir = path.join(__dirname, '..', 'plugin');
    try {
        const pluginFiles = await fs.readdir(pluginDir);
        const loaded = [];

        for (const file of pluginFiles) {
            if (file.endsWith('.js')) {
                const pluginPath = path.join(pluginDir, file);
                try {
                    const pluginModule = await import(`file://${pluginPath}`);
                    if (typeof pluginModule.default === 'function') {
                        loaded.push({ file, execute: pluginModule.default });
                    }
                } catch (err) {
                    console.error(`Failed to preload plugin: ${file}`, err);
                }
            }
        }
        cachedPlugins = loaded;
        console.log(`🤖 [ALG-MD] ${cachedPlugins.length} plugins chargés en mémoire.`);
        return cachedPlugins;
    } catch (err) {
        console.error('Error reading plugin directory:', err);
        return [];
    }
}

// Préchargement immédiat
loadPlugins();

// Function to get group admins
export const getGroupAdmins = (participants) => {
    let admins = [];
    for (let i of participants) {
        if (i.admin === "superadmin" || i.admin === "admin") {
            admins.push(i.id);
        }
    }
    return admins || [];
};

const Handler = async (chatUpdate, sock, logger) => {
    try {
        if (!chatUpdate.messages || !chatUpdate.messages[0]) return;

        const m = serialize(JSON.parse(JSON.stringify(chatUpdate.messages[0])), sock, logger);
        if (!m.message) return;

        console.log(`📩 [Message reçu] de ${m.sender || m.from} : "${m.body}"`);

        // Liaison de la socket avec le gestionnaire de rappels
        reminderManager.setSocket(sock);

        const botNumber = await sock.decodeJid(sock.user.id);
        const ownerNumber = (config.OWNER_NUMBER || "").replace(/[^0-9]/g, '') + '@s.whatsapp.net';
        const isCreator = m.sender === ownerNumber || m.sender === botNumber || m.isSelf || Boolean(m.key && m.key.fromMe);

        const senderName = m.pushName || (m.key?.fromMe ? "Berny (Moi)" : (m.sender ? m.sender.split('@')[0] : "Contact"));

        // 1. APPROCHE A : OBSERVATEUR UNIVERSEL DE TOUTES LES DISCUSSIONS (DMs et Groupes)
        if (config.AI_COPILOT_ENABLED !== false && m.body) {
            conversationObserver.recordMessage({
                chatJid: m.from,
                senderJid: m.sender || m.from,
                senderName,
                text: m.body,
                fromMe: Boolean(m.key?.fromMe),
                isGroup: Boolean(m.isGroup)
            });
        }

        // 2. APPROCHE B : AUTO-APPRENTISSAGE PASSIF GLOBAL
        if (config.AI_PASSIVE_LEARNING !== false && m.body && m.body.length >= 15) {
            const apiKey = config.GEMINI_KEY || process.env.GEMINI_KEY || process.env.GEMINI_API_KEY;
            if (apiKey) {
                learner.learnFromPassiveMessage(
                    m.sender || m.from,
                    senderName,
                    m.body,
                    isCreator,
                    apiKey
                ).catch(() => {});
            }
        }

        // Filtrage mode privé/public pour l'exécution des commandes
        if (!sock.public && !isCreator) {
            return;
        }

        const participants = m.isGroup ? await sock.groupMetadata(m.from).then(metadata => metadata.participants).catch(err => {
            console.error(`Erreur de lecture des membres du groupe ${m.from}:`, err.message || err);
            return [];
        }) : [];
        const groupAdmins = m.isGroup ? getGroupAdmins(participants) : [];
        const isBotAdmins = m.isGroup ? groupAdmins.some(jid => sock.decodeJid(jid) === botNumber) : false;
        const isAdmins = m.isGroup ? groupAdmins.some(jid => sock.decodeJid(jid) === sock.decodeJid(m.sender)) : false;
        m.isGroupAdmin = isAdmins;

        const cleanBody = (m.body || "").trim().toLowerCase();
        const prefix = config.PREFIX || '.';
        const menuCommands = new Set([
            'menu', 'help', 'list',
            `${prefix}menu`, `${prefix}help`, `${prefix}list`,
            '.menu', '.help', '!menu', '!help', '/menu', '/help', '#menu', '#help'
        ]);
        const command = cleanBody.split(/\s+/, 1)[0];
        if (menuCommands.has(command)) {
            console.log(`📋 [Menu demandé] par ${m.sender || m.from} (envoi vers ${m.from})`);
            await sendMainMenu(sock, m.from, m, {
                isGroup: m.isGroup,
                isGroupAdmin: isAdmins,
                isCreator
            });
            return;
        }

        const PREFIX = /^[\\/!#.]/;
        const isCOMMAND = (body) => PREFIX.test(body);
        const hasPrefix = m.body && isCOMMAND(m.body);

        // Gestion de l'anti-lien dans les groupes
        await handleAntilink(m, sock, logger, isBotAdmins, isAdmins, isCreator);

        if (m.body === 'action_help_menu') {
            await m.reply(`📚 *Aide ${config.botname || "ALG-MD"}*

Vous pouvez écrire une demande directement à l'assistant, ou utiliser une commande :
• ${prefix}menu — ouvrir les catégories
• ${prefix}play <titre> — rechercher une musique
• ${prefix}video <lien ou recherche> — télécharger une vidéo
• ${prefix}tiktok <lien> — télécharger une vidéo TikTok
• ${prefix}sticker — créer un sticker à partir d’un média
• ${prefix}ping — tester le bot

Dans un groupe, mentionnez le bot pour lui parler. Les commandes de gestion sont réservées aux administrateurs.`);
            return;
        }

        // 2. Traitement des sélections de la liste interactive
        if (m.body && m.body.startsWith('action_')) {
            const actionMap = {
                'action_ask_ai': "Bonjour ! Présente-toi et dis-moi comment tu peux m'aider aujourd'hui.",
                'action_inspect_profile': "Que sais-tu sur moi ?",
                'action_summarize_group': "Fais un résumé des récents messages de ce groupe.",
                'action_get_notes': "Quelles sont les notes et mémos que tu as enregistrés pour moi ?",
                'action_currency': "Combien font 100 USD en gourdes haïtiennes HTG ?",
                'action_make_sticker': "Explique-moi comment je peux créer un sticker avec toi.",
                'action_create_reminder': "Comment puis-je te demander de me poser un rappel ?",
                'action_group_link': "Donne-moi le lien d'invitation de ce groupe WhatsApp.",
                'action_group_info': "Affiche les informations complètes de ce groupe WhatsApp.",
                'action_web_search': "Fais une recherche sur les dernières actualités importantes."
            };
            m.body = actionMap[m.body] || m.body;
            await handleAssistantMessage(m, sock, logger);
            return;
        }

        // 3. CAS D'UNE COMMANDE CLASSIQUE (Commence par un préfixe: ., !, #, /)
        if (hasPrefix) {
            const plugins = await loadPlugins();
            for (const { execute, file } of plugins) {
                if (!isOwnerPluginEnabled(file)) continue;
                try {
                    await execute(m, sock);
                } catch (err) {
                    console.error(`Error in plugin ${file}:`, err);
                }
            }
            return;
        }

        // 4. ROUTAGE VERS L'ASSISTANT IA INTELLIGENT (Approche C: Copilote Personnel + Auto-Répondeur Universel)
        if (config.AI_ASSISTANT_ENABLED !== false && !m.key.fromMe) {
            let shouldTriggerAssistant = false;

            if (!m.isGroup) {
                // En discussion privée :
                if (isCreator) {
                    // Berny écrit au bot : déclenchement immédiat (Copilote Personnel)
                    shouldTriggerAssistant = true;
                } else if (config.AI_AUTO_REPLY_DM !== false) {
                    // Un contact externe écrit : Auto-Répondeur IA Universel
                    const senderNumber = (m.sender || m.from).split('@')[0];
                    const blacklist = (config.AI_AUTO_REPLY_BLACKLIST || "").split(',').map(s => s.trim()).filter(Boolean);
                    const whitelist = (config.AI_AUTO_REPLY_WHITELIST || "").split(',').map(s => s.trim()).filter(Boolean);
                    const isBlacklisted = blacklist.some(b => senderNumber.includes(b));
                    const isWhitelisted = !whitelist.length || whitelist.some(number => senderNumber.includes(number));
                    if (!isBlacklisted && isWhitelisted) {
                        shouldTriggerAssistant = true;
                    }
                }
            } else {
                // Dans un groupe : déclenché si le bot est mentionné ou si on répond à l'un de ses messages
                const botJidRaw = sock.user.id.split(':')[0];
                const mentions = m.message?.[m.type]?.contextInfo?.mentionedJid || [];
                const isMentioned = mentions.some(jid => jid.includes(botJidRaw)) || (m.body && m.body.includes(`@${botJidRaw}`));
                const isReplyingToBot = m.quoted && m.quoted.isSelf;

                if (isMentioned || isReplyingToBot) {
                    shouldTriggerAssistant = true;
                }
            }

            if (shouldTriggerAssistant) {
                await handleAssistantMessage(m, sock, logger);
            }
        }

    } catch (e) {
        console.error('Error in Handler:', e);
    }
};

export default Handler;
