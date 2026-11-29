import { generateWAMessageFromContent, proto, prepareWAMessageMedia } from '@whiskeysockets/baileys';
import fs from 'fs';
import config from '../../config.cjs';

/**
 * Envoie un message avec boutons interactifs cliquables et/ou liste déroulante (NativeFlow)
 */
export async function sendInteractiveButtons(sock, jid, { text, footer, title, buttons = [], quoted = null, image = null }) {
    const cleanJid = jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;

    // Normalisation des boutons pour le format Baileys NativeFlow
    const formattedButtons = buttons.map(btn => {
        // Bouton déjà préparé avec name et buttonParamsJson
        if (btn.name && btn.buttonParamsJson) {
            return btn;
        }

        // Bouton URL (lien web)
        if (btn.url) {
            return {
                name: "cta_url",
                buttonParamsJson: JSON.stringify({
                    display_text: btn.text || "Visiter le lien",
                    url: btn.url,
                    merchant_url: btn.url
                })
            };
        }

        // Bouton Copier (code promo ou texte)
        if (btn.copy) {
            return {
                name: "cta_copy",
                buttonParamsJson: JSON.stringify({
                    display_text: btn.text || "Copier",
                    id: btn.copy,
                    copy_code: btn.copy
                })
            };
        }

        // Bouton Réponse Rapide standard
        return {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: btn.text || btn.display_text || "Option",
                id: btn.id || btn.text || "action"
            })
        };
    });

    // Préparation de l'en-tête (avec image si disponible pour un rendu style carte professionnelle)
    let header = null;
    const imgPath = image || null;

    if (imgPath && fs.existsSync(imgPath) && typeof sock.waUploadToServer === 'function') {
        try {
            const media = await prepareWAMessageMedia({ image: fs.readFileSync(imgPath) }, { upload: sock.waUploadToServer });
            header = proto.Message.InteractiveMessage.Header.create({
                ...media,
                title: title || "",
                hasMediaAttachment: true
            });
        } catch (_) {}
    }

    if (!header) {
        header = proto.Message.InteractiveMessage.Header.create({
            title: title || "",
            hasMediaAttachment: false
        });
    }

    const interactiveMessage = proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({
            text: text || ""
        }),
        footer: proto.Message.InteractiveMessage.Footer.create({
            text: footer || `© ${config.botname || "ALG-MD"} Assistant`
        }),
        header,
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
            buttons: formattedButtons,
            messageParamsJson: "",
            messageVersion: 1
        }),
        contextInfo: {
            mentionedJid: [cleanJid],
            forwardingScore: 999,
            isForwarded: true
        }
    });

    const msg = generateWAMessageFromContent(cleanJid, {
        interactiveMessage
    }, { userJid: sock.user?.id });
    const firstButtonName = formattedButtons[0]?.name;
    const nativeFlowName = ['form_message', 'payment_info', 'review_and_pay'].includes(firstButtonName)
        ? firstButtonName
        : 'mixed';

    // Enregistrement dans le cache de messages pour répondre aux requêtes de retry E2EE de WhatsApp
    if (typeof sock.cacheMessage === 'function' && msg.key?.id) {
        sock.cacheMessage(msg.key.id, msg.message);
    }

    await sock.relayMessage(cleanJid, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [{
            tag: 'biz',
            attrs: {},
            content: [{
                tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [{
                    tag: 'native_flow',
                    attrs: nativeFlowName === 'mixed'
                        ? { v: '9', name: 'mixed' }
                        : { name: nativeFlowName }
                }]
            }]
        }]
    });
    console.log(`🔘 [Boutons envoyés] vers ${cleanJid} (${formattedButtons.length} boutons actifs)`);
    return msg;
}

/**
 * Envoie un menu déroulant / liste de choix interactive
 */
export async function sendInteractiveList(sock, jid, { text, footer, title, buttonText = "Sélectionner une option", sections = [], quoted = null }) {
    const cleanJid = jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;
    const listMessage = proto.Message.ListMessage.create({
        title: title || "",
        description: text || "",
        buttonText,
        footerText: footer || `© ${config.botname || "ALG-MD"} Assistant`,
        listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
        sections: sections.map(section => ({
            title: section.title,
            rows: section.rows.map(row => ({
                rowId: row.id,
                title: row.title,
                description: row.description || ""
            }))
        }))
    });
    const msg = generateWAMessageFromContent(cleanJid, {
        listMessage
    }, { userJid: sock.user?.id });

    if (typeof sock.cacheMessage === 'function' && msg.key?.id) {
        sock.cacheMessage(msg.key.id, msg.message);
    }

    await sock.relayMessage(cleanJid, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [{
            tag: 'biz',
            attrs: {},
            content: [{
                tag: 'list',
                attrs: { type: 'product_list', v: '2' }
            }]
        }]
    });
    console.log(`📋 [Liste interactive envoyée] vers ${cleanJid}`);
    return msg;
}

/**
 * Accueil compact et menu adapté au chat et aux permissions.
 */
export async function sendMainMenu(sock, jid, quoted = null, { isGroup = false, isGroupAdmin = false, isCreator = false } = {}) {
    const cleanJid = jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;
    const prefix = config.PREFIX || '.';
    const botName = config.botname || "ALG-MD";
    const assistantEnabled = config.AI_ASSISTANT_ENABLED !== false;
    const requestHint = isGroup
        ? "Dans un groupe, mentionnez le bot pour lui parler."
        : assistantEnabled
            ? "Vous pouvez aussi écrire directement votre demande à l'assistant."
            : "Choisissez une catégorie pour parcourir les commandes.";
    const menuText = `🤖 *${botName}*

Que souhaitez-vous faire ?
Choisissez un raccourci ou une catégorie ci-dessous.
${requestHint}`;

    const quickActions = [
        ...(assistantEnabled ? [{
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: "🤖 Parler à l'IA",
                id: "action_ask_ai"
            })
        }] : []),
        {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: "📥 Téléchargements",
                id: `${prefix}help_download`
            })
        },
        {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: "📚 Aide",
                id: "action_help_menu"
            })
        }
    ];

    const rows = [
        { title: "📥 Téléchargements", id: `${prefix}help_download`, description: "Musique, vidéos et médias" },
        { title: "🛠️ Outils", id: `${prefix}help_tools`, description: "Utilitaires et convertisseurs" },
        { title: "⚡ État et commandes", id: `${prefix}help_main`, description: "Ping et informations du bot" }
    ];
    if (assistantEnabled) {
        rows.unshift({ title: "🤖 Assistant IA", id: "action_ask_ai", description: "Questions, rappels et aide" });
    }

    if (isGroup) {
        rows.push({
            title: "💬 Aide pour ce groupe",
            id: "action_summarize_group",
            description: "Résumé des échanges récents"
        });
        if (isGroupAdmin) {
            rows.push({
                title: "🛡️ Gestion du groupe",
                id: `${prefix}help_group`,
                description: "Outils réservés aux administrateurs"
            });
        }
    }

    if (isCreator) {
        rows.push({
            title: "🔐 Outils propriétaire",
            id: `${prefix}help_owner`,
            description: "Configuration et administration du bot"
        });
    }

    try {
        await sock.sendMessage(cleanJid, { text: menuText }, quoted ? { quoted } : {});
    } catch (err) {
        console.error("❌ Erreur envoi du texte d'accueil:", err.message || err);
    }

    try {
        await sendInteractiveButtons(sock, cleanJid, {
            text: "Accès rapide",
            footer: `© ${botName}`,
            buttons: quickActions,
            quoted
        });
    } catch (err) {
        console.error("❌ Erreur envoi des raccourcis:", err.message || err);
    }

    try {
        await sendInteractiveList(sock, cleanJid, {
            title: "Menu ALG-MD",
            text: "Choisissez une catégorie.",
            footer: `© ${botName}`,
            buttonText: "Parcourir les catégories",
            sections: [{ title: "Catégories", rows }]
        });
    } catch (err) {
        console.error("❌ Erreur envoi des catégories:", err.message || err);
    }
}

/**
 * Message de Bienvenue Interactif avec Boutons de Lancement
 */
export async function sendWelcomeMessage(sock, jid) {
    const cleanJid = jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;
    const prefix = config.PREFIX || '.';

    const text = `🌟 *BIENVENUE SUR ${config.AI_ASSISTANT_NAME || "ALG-MD ASSISTANT"}* 🌟

Votre assistant intelligent est désormais connecté et prêt à l'emploi !

✨ *Capacités actives :*
🧠 *Intelligence Artificielle :* Gemini 3.5 Flash
💾 *Mémoire Cognitive :* Supabase Cloud active
⚡ *Outils Disponibles :* 90+ commandes intégrées
📱 *Mode :* ${config.MODE || "public"}

Appuyez sur un bouton ci-dessous pour démarrer immédiatement :`;

    const buttons = [
        {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: "⚡ Ping",
                id: `${prefix}ping`
            })
        },
        {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: "🤖 Parler à l'IA",
                id: "Bonjour ! Comment peux-tu m'aider aujourd'hui ?"
            })
        },
        {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
                display_text: "📢 Canal Officiel",
                url: "https://whatsapp.com/channel/0029VaDAkV9FHWqAMMHvb40b",
                merchant_url: "https://whatsapp.com/channel/0029VaDAkV9FHWqAMMHvb40b"
            })
        }
    ];

    try {
        await sendInteractiveList(sock, cleanJid, {
            title: "🚀 Démarrage Rapide",
            text,
            footer: `© ${config.botname || "ALG-MD"}`,
            buttonText: "Ouvrir le menu",
            sections: [{
                title: "Actions disponibles",
                rows: [
                    { title: "📋 Menu Complet", id: `${prefix}menu`, description: "Toutes les commandes du bot" },
                    { title: "🤖 Poser une question à l'IA", id: "action_ask_ai", description: "Discuter avec Gemini" },
                    { title: "⚡ Test Ping", id: `${prefix}ping`, description: "Vérifier la latence" },
                    { title: "⏰ Poser un rappel", id: "action_create_reminder", description: "Rappels programmés" }
                ]
            }]
        });
        await sendInteractiveButtons(sock, cleanJid, {
            title: "🚀 ASSISTANT PRÊT",
            text: "Utilisez une action rapide ou ouvrez le menu.",
            footer: `© ${config.botname || "ALG-MD"}`,
            buttons
        });
        console.log(`🎉 [Welcome Message avec Boutons Envoyé] vers ${cleanJid}`);
    } catch (err) {
        console.error("❌ Erreur envoi welcome message avec boutons:", err.message || err);
        try {
            const fallback = await sock.sendMessage(cleanJid, { text });
            console.log(`✉️ [Welcome texte envoyé] vers ${cleanJid}`);
            return fallback;
        } catch (fallbackError) {
            console.error("❌ Échec de l'envoi du message de bienvenue en texte:", fallbackError.message || fallbackError);
            throw fallbackError;
        }
    }
}
