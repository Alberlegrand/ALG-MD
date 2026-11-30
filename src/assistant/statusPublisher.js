import cron from 'node-cron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { downloadContentFromMessage, jidNormalizedUser } from '@whiskeysockets/baileys';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = path.resolve(__dirname, '../../data');
const mediaDirectory = path.join(dataDirectory, 'status-media');
const stateFile = path.join(dataDirectory, 'status-publisher.json');
const timezone = 'America/Port-au-Prince';
const ownStatusJid = 'status@broadcast';

let state;
let activeSocket;
const jobs = new Map();
const runningPosts = new Set();

function ensureState() {
    if (state) return state;

    fs.mkdirSync(mediaDirectory, { recursive: true });
    if (!fs.existsSync(stateFile)) {
        state = { enabled: true, nextId: 1, contacts: [], posts: [] };
        persistState();
        return state;
    }

    const stored = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (
        !stored ||
        typeof stored.enabled !== 'boolean' ||
        !Number.isInteger(stored.nextId) ||
        !Array.isArray(stored.contacts) ||
        !Array.isArray(stored.posts)
    ) {
        throw new Error('Le fichier de programmation des statuts est invalide.');
    }

    state = {
        enabled: stored.enabled,
        nextId: stored.nextId,
        contacts: stored.contacts.filter(contact => typeof contact === 'string'),
        posts: stored.posts.filter(post =>
            post &&
            Number.isInteger(post.id) &&
            /^([01]\d|2[0-3]):([0-5]\d)$/.test(post.time) &&
            ['text', 'image', 'video'].includes(post.type) &&
            typeof post.content === 'string' &&
            (post.type === 'text' || (typeof post.mediaFile === 'string' && path.basename(post.mediaFile) === post.mediaFile))
        )
    };
    return state;
}

function persistState() {
    fs.mkdirSync(dataDirectory, { recursive: true });
    const temporaryFile = `${stateFile}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(temporaryFile, stateFile);
}

function normalizeContact(value, ownJid) {
    const jid = typeof value === 'string' ? value : value?.id || value?.jid;
    if (typeof jid !== 'string' || !jid.includes('@')) return null;

    const normalized = jidNormalizedUser(jid);
    if (
        !normalized ||
        normalized === ownJid ||
        normalized.endsWith('@g.us') ||
        normalized.endsWith('@broadcast') ||
        normalized.endsWith('@newsletter') ||
        normalized === ownStatusJid
    ) {
        return null;
    }

    if (!normalized.endsWith('@s.whatsapp.net') && !normalized.endsWith('@lid')) return null;
    return normalized;
}

export function trackKnownStatusContacts(values, sock) {
    const current = ensureState();
    const ownJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : '';
    let changed = false;

    for (const value of values) {
        const contact = normalizeContact(value, ownJid);
        if (contact && !current.contacts.includes(contact)) {
            current.contacts.push(contact);
            changed = true;
        }
    }

    if (changed) persistState();
}

function formatTime(hour, minute) {
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function scheduleExpression(time) {
    const [hour, minute] = time.split(':').map(Number);
    return `${minute} ${hour} * * *`;
}

async function publishPost(post) {
    if (!activeSocket || !state?.enabled || runningPosts.has(post.id)) return;
    runningPosts.add(post.id);

    try {
        const ownJid = activeSocket.user?.id ? jidNormalizedUser(activeSocket.user.id) : '';
        const recipients = state.contacts.filter(contact => normalizeContact(contact, ownJid));
        if (!recipients.length) {
            throw new Error('Aucun contact connu pour recevoir le statut. Le bot doit d’abord avoir des conversations ou synchroniser ses contacts.');
        }

        let content;
        if (post.type === 'text') {
            content = { text: post.content };
        } else {
            const mediaPath = path.join(mediaDirectory, post.mediaFile);
            if (!fs.existsSync(mediaPath)) {
                throw new Error(`Le média programmé (${post.mediaFile}) est introuvable.`);
            }
            const media = fs.readFileSync(mediaPath);
            content = post.type === 'image'
                ? { image: media, caption: post.content || undefined }
                : { video: media, caption: post.content || undefined };
        }

        await activeSocket.sendMessage(ownStatusJid, content, {
            broadcast: true,
            statusJidList: recipients
        });
        console.log(`✅ Statut ${post.type} #${post.id} publié à ${post.time} (${timezone}).`);
    } catch (error) {
        console.error(`❌ Échec de publication du statut #${post.id}:`, error);
    } finally {
        runningPosts.delete(post.id);
    }
}

export async function publishStatusNow({ type, content = '', mediaMessage, mediaType, recipientJid }) {
    const current = ensureState();
    if (!activeSocket) {
        throw new Error('Le bot WhatsApp n’est pas connecté.');
    }
    if (!['text', 'image', 'video'].includes(type)) {
        throw new Error('Type de statut invalide. Choisissez text, image ou video.');
    }
    if (type === 'text' && !content.trim()) {
        throw new Error('Le texte du statut ne peut pas être vide.');
    }

    const ownJid = activeSocket.user?.id ? jidNormalizedUser(activeSocket.user.id) : '';
    const recipients = recipientJid
        ? [normalizeContact(recipientJid, ownJid)].filter(Boolean)
        : current.contacts.filter(contact => normalizeContact(contact, ownJid));
    if (!recipients.length) {
        if (recipientJid) {
            throw new Error('Le numéro fourni n’est pas un JID WhatsApp direct valide, ou correspond au compte du bot.');
        }
        throw new Error('Aucun contact connu pour recevoir le statut. Le bot doit d’abord avoir des conversations ou synchroniser ses contacts.');
    }

    let message;
    if (type === 'text') {
        message = { text: content.trim() };
    } else {
        if (!mediaMessage || mediaType !== type) {
            throw new Error(`Joignez ou citez un média ${type === 'image' ? 'image' : 'vidéo'} pour le publier.`);
        }

        const mime = (mediaMessage.mimetype || '').toLowerCase();
        const supportedMimes = type === 'image'
            ? ['image/jpeg', 'image/png', 'image/webp']
            : ['video/mp4', 'video/3gpp'];
        if (!supportedMimes.includes(mime)) {
            throw new Error(`Format non pris en charge pour un statut ${type}: ${mime || 'inconnu'}.`);
        }

        const stream = await downloadContentFromMessage(mediaMessage, type);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const media = Buffer.concat(chunks);
        if (!media.length) throw new Error('Le téléchargement du média a retourné un fichier vide.');

        message = type === 'image'
            ? { image: media, caption: content.trim() || undefined, mimetype: mime }
            : { video: media, caption: content.trim() || undefined, mimetype: mime };
    }

    let result;
    try {
        result = await activeSocket.sendMessage(ownStatusJid, message, {
            broadcast: true,
            statusJidList: recipients
        });
    } catch (error) {
        if (error?.message === 'Timed Out' || /timed out/i.test(error?.message || '')) {
            throw new Error(`WhatsApp n’a pas répondu pendant la résolution/envoi aux ${recipients.length} destinataire(s). Aucun succès de publication n’a été confirmé. ${recipientJid ? 'Vérifiez la connexion Baileys et les clés de session.' : 'Pour isoler l’audience, réessayez avec --to <numéro> sur un seul contact connu.'}`);
        }
        throw error;
    }
    console.log(`✅ Statut ${type} publié immédiatement (${recipients.length} contact(s) ciblé(s)).`);
    return result;
}

function refreshJobs() {
    for (const job of jobs.values()) job.stop();
    jobs.clear();
    const current = ensureState();
    if (!current.enabled || !activeSocket) return;

    for (const post of current.posts) {
        const job = cron.schedule(scheduleExpression(post.time), () => publishPost(post), { timezone });
        jobs.set(post.id, job);
    }
}

export function initStatusPublisher(sock) {
    ensureState();
    activeSocket = sock;
    refreshJobs();
    console.log(`📲 Programmation des statuts chargée (${state.posts.length} statut(s), ${state.contacts.length} contact(s) connus).`);
}

export function getStatusPublisherState() {
    const current = ensureState();
    return {
        enabled: current.enabled,
        contacts: current.contacts.length,
        posts: current.posts.map(post => ({ ...post }))
    };
}

export function setStatusPublishingEnabled(enabled) {
    const current = ensureState();
    current.enabled = enabled;
    persistState();
    refreshJobs();
}

export async function addScheduledStatus({ time, type, content, mediaMessage, mediaType }) {
    const current = ensureState();
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    if (!match || !cron.validate(scheduleExpression(time))) {
        throw new Error('Heure invalide. Utilisez le format 24 h HH:MM, par exemple 08:30.');
    }
    if (!['text', 'image', 'video'].includes(type)) {
        throw new Error('Type de statut invalide. Choisissez text, image ou video.');
    }
    if (type === 'text' && !content.trim()) {
        throw new Error('Le texte du statut ne peut pas être vide.');
    }

    let mediaFile;
    if (type !== 'text') {
        if (!mediaMessage || mediaType !== type) {
            throw new Error(`Joignez ou citez un média ${type === 'image' ? 'image' : 'vidéo'} pour le programmer.`);
        }

        const stream = await downloadContentFromMessage(mediaMessage, type);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        if (!buffer.length) throw new Error('Le téléchargement du média a retourné un fichier vide.');

        const mime = (mediaMessage.mimetype || '').toLowerCase();
        const extension = type === 'image'
            ? ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[mime]
            : ({ 'video/mp4': 'mp4', 'video/3gpp': '3gp' })[mime];
        if (!extension) {
            throw new Error(`Format non pris en charge pour un statut ${type}: ${mime || 'inconnu'}.`);
        }

        mediaFile = `status-${Date.now()}-${current.nextId}.${extension}`;
        fs.writeFileSync(path.join(mediaDirectory, mediaFile), buffer);
    }

    const post = {
        id: current.nextId++,
        time: formatTime(Number(match[1]), Number(match[2])),
        type,
        content: content.trim(),
        ...(mediaFile ? { mediaFile } : {})
    };
    current.posts.push(post);

    try {
        persistState();
        refreshJobs();
    } catch (error) {
        current.posts = current.posts.filter(item => item.id !== post.id);
        current.nextId = post.id;
        if (mediaFile) fs.rmSync(path.join(mediaDirectory, mediaFile), { force: true });
        throw error;
    }
    return post;
}

export function removeScheduledStatus(id) {
    const current = ensureState();
    const index = current.posts.findIndex(post => post.id === id);
    if (index < 0) return null;

    const [removed] = current.posts.splice(index, 1);
    try {
        persistState();
        refreshJobs();
    } catch (error) {
        current.posts.splice(index, 0, removed);
        throw error;
    }

    if (removed.mediaFile) {
        const mediaPath = path.join(mediaDirectory, removed.mediaFile);
        if (fs.existsSync(mediaPath)) fs.rmSync(mediaPath);
    }
    return removed;
}

export function getDailyStatusTimezone() {
    return timezone;
}
