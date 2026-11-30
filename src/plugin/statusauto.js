import config from '../../config.cjs';
import { isBotOwner } from './addstatus.js';
import {
    addScheduledStatus,
    getDailyStatusTimezone,
    getStatusPublisherState,
    publishStatusNow,
    removeScheduledStatus
} from '../assistant/statusPublisher.js';
import { setOwnerToolFromCommand } from '../assistant/ownerTools.js';

const helpText = prefix => [
    `📲 *Statuts automatiques*`,
    `• ${prefix}statusauto now text <texte> (publier immédiatement, une fois)`,
    `• Répondez à une image/vidéo avec ${prefix}statusauto now image|video [légende]`,
    `• Ajoutez --to <numéro connu> pour tester avec un seul contact`,
    `• ${prefix}statusauto add HH:MM text <texte>`,
    `• Répondez à une image/vidéo avec ${prefix}statusauto add HH:MM image|video [légende]`,
    `• ${prefix}statusauto list`,
    `• ${prefix}statusauto remove <ID>`,
    `• ${prefix}statusauto on|off`,
    '',
    `Publication quotidienne en ${getDailyStatusTimezone()}. L’audience comprend les contacts directs connus du bot.`
].join('\n');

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

async function statusAutoCommand(m, sock) {
    const prefix = config.PREFIX || '.';
    const body = (m.body || '').trim();
    const command = body.slice(prefix.length).split(/\s+/, 1)[0].toLowerCase();
    if (command !== 'statusauto') return;

    const isOwner = await isBotOwner(m, sock);
    if (!isOwner) {
        await m.reply('❌ Cette commande est réservée au propriétaire du bot.');
        return;
    }

    const args = body.slice(prefix.length + command.length).trim();
    const [subcommand = 'help', ...subArgs] = args.split(/\s+/);
    const action = subcommand.toLowerCase();

    try {
        if (action === 'help') {
            await m.reply(helpText(prefix));
            return;
        }

        if (action === 'on' || action === 'off') {
            const enabled = action === 'on';
            const response = await setOwnerToolFromCommand(
                'scheduled_statuses',
                enabled,
                enabled
                    ? '✅ La publication quotidienne des statuts est activée.'
                    : '⏸️ La publication quotidienne des statuts est désactivée.'
            );
            await m.reply(response);
            return;
        }

        if (action === 'list') {
            const state = getStatusPublisherState();
            const scheduled = state.posts.length
                ? state.posts.map(post => `• *#${post.id}* — ${post.time} — ${post.type}${post.content ? ` — ${post.content}` : ''}`).join('\n')
                : 'Aucun statut programmé.';
            await m.reply(`📲 *Statuts automatiques : ${state.enabled ? 'actifs' : 'inactifs'}*\nFuseau : ${getDailyStatusTimezone()}\nContacts connus : ${state.contacts}\n${scheduled}`);
            return;
        }

        if (action === 'remove') {
            const id = Number(subArgs[0]);
            if (!Number.isInteger(id) || id < 1) {
                await m.reply(`Utilisation : ${prefix}statusauto remove <ID>`);
                return;
            }
            const removed = removeScheduledStatus(id);
            await m.reply(removed
                ? `✅ Le statut programmé #${id} a été supprimé.`
                : `Aucun statut programmé avec l’ID #${id}.`);
            return;
        }

        if (action === 'now') {
            let nowArgs = args.slice(subcommand.length).trim();
            let recipientJid;
            const recipientOption = /\s+--to(?:=|\s+)(owner|\+?\d{6,15})$/i.exec(nowArgs);
            if (recipientOption) {
                nowArgs = nowArgs.slice(0, recipientOption.index).trim();
                const recipient = recipientOption[1].toLowerCase() === 'owner'
                    ? (config.OWNER_NUMBER || '').replace(/\D/g, '')
                    : recipientOption[1].replace(/\D/g, '');
                if (!/^\d{6,15}$/.test(recipient)) {
                    await m.reply('Le numéro du propriétaire n’est pas configuré correctement.');
                    return;
                }
                recipientJid = `${recipient}@s.whatsapp.net`;
            }
            const match = /^(text|image|video)\b(?:\s+([\s\S]*))?$/i.exec(nowArgs);
            if (!match) {
                await m.reply(`Utilisation :\n${prefix}statusauto now text Bonjour !\n${prefix}statusauto now text Bonjour ! --to <numéro connu>\nRépondez à une image/vidéo avec ${prefix}statusauto now image|video [légende]`);
                return;
            }

            const [, requestedType, content = ''] = match;
            const type = requestedType.toLowerCase();
            const media = type === 'text' ? null : getMedia(m);
            const { count } = await publishStatusNow({
                type,
                content,
                mediaMessage: media?.message,
                mediaType: media?.type,
                recipientJid
            });
            await m.reply(recipientJid
                ? `✅ Statut ${type} publié maintenant vers ${recipientJid.split('@')[0]}.`
                : `✅ Statut ${type} publié maintenant sur WhatsApp (${count} contact(s) ciblé(s)).`);
            return;
        }

        if (action === 'add') {
            const addArgs = args.slice(subcommand.length).trim();
            const match = /^(\d{1,2}:\d{2})\s+(text|image|video)\b(?:\s+([\s\S]*))?$/i.exec(addArgs);
            if (!match) {
                await m.reply(`Utilisation :\n${prefix}statusauto add 08:30 text Bonjour !\n${prefix}statusauto add 1:15 text Bonjour !\nRépondez à une image/vidéo avec ${prefix}statusauto add 08:30 image|video [légende]`);
                return;
            }

            const [, time, requestedType, content = ''] = match;
            const type = requestedType.toLowerCase();
            const media = type === 'text' ? null : getMedia(m);
            const post = await addScheduledStatus({
                time,
                type,
                content,
                mediaMessage: media?.message,
                mediaType: media?.type
            });
            await m.reply(`✅ Statut ${post.type} programmé chaque jour à *${post.time}* (${getDailyStatusTimezone()}). ID : *#${post.id}*.`);
            return;
        }

        await m.reply(helpText(prefix));
    } catch (error) {
        console.error('❌ Erreur de la commande .statusauto:', error);
        await m.reply(`❌ ${error.message || 'Impossible de traiter la commande. Consultez les logs du bot.'}`);
    }
}

export default statusAutoCommand;
