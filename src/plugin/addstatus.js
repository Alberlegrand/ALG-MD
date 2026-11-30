import config from '../../config.cjs';
import { publishStatusNow } from '../assistant/statusPublisher.js';

async function addStatusCommand(m, sock) {
    const prefix = config.PREFIX || '.';
    const body = (m.body || '').trim();
    const command = body.slice(prefix.length).split(/\s+/, 1)[0].toLowerCase();
    if (command !== 'addstatus') return;

    const botJid = sock.decodeJid(sock.user?.id || '');
    const ownerJid = `${(config.OWNER_NUMBER || '').replace(/\D/g, '')}@s.whatsapp.net`;
    const isOwner = Boolean(
        m.key?.fromMe ||
        m.isSelf ||
        m.sender === botJid ||
        (config.OWNER_NUMBER && m.sender === ownerJid)
    );
    if (!isOwner) {
        await m.reply('❌ Cette commande est réservée au propriétaire du bot.');
        return;
    }

    let text = body.slice(prefix.length + command.length).trim();
    if (
        text.length >= 2 &&
        ((text.startsWith('"') && text.endsWith('"')) ||
            (text.startsWith("'") && text.endsWith("'")))
    ) {
        text = text.slice(1, -1).trim();
    }

    if (!text) {
        await m.reply(`Utilisation : ${prefix}addstatus "Votre texte de statut"`);
        return;
    }

    try {
        await publishStatusNow({ type: 'text', content: text });
        await m.reply('✅ Demande de publication du statut transmise à WhatsApp pour les contacts connus.');
        console.log('✅ Demande de statut texte transmise via .addstatus.');
    } catch (error) {
        console.error('❌ Erreur de publication du statut texte:', error);
        await m.reply(`❌ Échec de publication du statut : ${error.message || 'consultez les logs du bot.'}`);
    }
}

export default addStatusCommand;
