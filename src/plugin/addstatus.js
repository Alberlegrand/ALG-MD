import config from '../../config.cjs';
import { publishStatusNow } from '../assistant/statusPublisher.js';

export async function isBotOwner(m, sock) {
    if (m.key?.fromMe || m.isSelf) return true;

    const botJid = sock?.decodeJid?.(sock?.user?.id || '');
    if (botJid && m.sender === botJid) return true;

    const cleanNumbers = [
        config.OWNER_NUMBER,
        config.ADMIN_NUMBER,
        '50944727644',
        '509444727644',
        '50934567827'
    ].map(n => (n || '').toString().replace(/\D/g, '')).filter(Boolean);

    const senderPn = (m.sender || '').replace(/\D/g, '');
    for (const num of cleanNumbers) {
        if (senderPn && (senderPn.includes(num) || num.includes(senderPn))) {
            return true;
        }
        if (m.sender === `${num}@s.whatsapp.net`) {
            return true;
        }
    }

    if (m.sender?.endsWith?.('@lid')) {
        try {
            const mappedPn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(m.sender);
            if (mappedPn) {
                const cleanMapped = mappedPn.replace(/\D/g, '');
                for (const num of cleanNumbers) {
                    if (cleanMapped && (cleanMapped.includes(num) || num.includes(cleanMapped))) {
                        return true;
                    }
                }
            }
        } catch (_) {}
    }

    return false;
}

function getMedia(m) {
    const currentType = m.type === 'imageMessage'
        ? 'image'
        : m.type === 'videoMessage'
            ? 'video'
            : null;
    if (currentType) {
        return { type: currentType, message: m.message[m.type] };
    }

    const quotedType = m.quoted?.mtype === 'imageMessage'
        ? 'image'
        : m.quoted?.mtype === 'videoMessage'
            ? 'video'
            : null;
    if (quotedType) {
        return { type: quotedType, message: m.quoted.message[m.quoted.mtype] };
    }
    return null;
}

async function addStatusCommand(m, sock) {
    const prefix = config.PREFIX || '.';
    const body = (m.body || '').trim();
    if (!body.toLowerCase().startsWith(`${prefix}addstatus`)) return;

    const command = body.slice(prefix.length).split(/\s+/, 1)[0].toLowerCase();
    if (command !== 'addstatus') return;

    const isOwner = await isBotOwner(m, sock);
    if (!isOwner) {
        await m.reply('❌ Cette commande est réservée au propriétaire du bot.');
        return;
    }

    let text = body.slice(prefix.length + command.length).trim();
    let recipientJid;
    const recipientOption = /\s+--to(?:=|\s+)(owner|\+?\d{6,15})$/i.exec(text);
    if (recipientOption) {
        text = text.slice(0, recipientOption.index).trim();
        const recipient = recipientOption[1].toLowerCase() === 'owner'
            ? (config.OWNER_NUMBER || config.ADMIN_NUMBER || '').replace(/\D/g, '')
            : recipientOption[1].replace(/\D/g, '');
        if (!/^\d{6,15}$/.test(recipient)) {
            await m.reply('Le numéro du propriétaire n’est pas configuré correctement.');
            return;
        }
        recipientJid = `${recipient}@s.whatsapp.net`;
    }

    if (
        text.length >= 2 &&
        ((text.startsWith('"') && text.endsWith('"')) ||
            (text.startsWith("'") && text.endsWith("'")))
    ) {
        text = text.slice(1, -1).trim();
    }

    const media = getMedia(m);
    const type = media ? media.type : 'text';

    if (type === 'text' && !text) {
        await m.reply(`*Utilisation de .addstatus :*\n• ${prefix}addstatus Votre texte\n• ${prefix}addstatus "Votre texte"\n• ${prefix}addstatus Votre texte --to <numéro>\n• Répondez à une image/vidéo avec ${prefix}addstatus [légende]`);
        return;
    }

    try {
        const { count } = await publishStatusNow({
            type,
            content: text,
            mediaMessage: media?.message,
            mediaType: media?.type,
            recipientJid
        });

        await m.reply(recipientJid
            ? `✅ Statut ${type} publié avec succès (ciblé vers ${recipientJid.split('@')[0]}).`
            : `✅ Statut ${type} publié avec succès sur WhatsApp (${count} contact(s) ciblé(s)).`);
        console.log(`✅ Statut ${type} publié via .addstatus (${count} contact(s)).`);
    } catch (error) {
        console.error('❌ Erreur de publication du statut via .addstatus:', error);
        await m.reply(`❌ Échec de publication du statut : ${error.message || 'consultez les logs du bot.'}`);
    }
}

export default addStatusCommand;
