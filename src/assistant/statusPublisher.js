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
const BATCH_SIZE = 15;
const DEFAULT_COUNTRY_CODE = '509';

let state;
let activeSocket;
const jobs = new Map();
const runningPosts = new Set();

function statusPublisherError(message, statusCode) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

export function formatAnyNumberToJid(input) {
    if (!input) return null;
    const raw = typeof input === 'string' ? input.trim() : (input.id || input.jid || '').trim();
    if (!raw) return null;

    if (raw.endsWith('@g.us') || raw.endsWith('@broadcast') || raw.endsWith('@newsletter') || raw.endsWith('@lid')) {
        return null;
    }

    if (raw.endsWith('@s.whatsapp.net')) {
        const normalized = jidNormalizedUser(raw);
        return /^\d{7,15}@s\.whatsapp\.net$/.test(normalized) ? normalized : null;
    }

    let digits = raw.replace(/\D/g, '');
    if (!digits) return null;

    if (digits.startsWith('00')) {
        digits = digits.slice(2);
    }

    if (digits.length === 8 && DEFAULT_COUNTRY_CODE) {
        digits = `${DEFAULT_COUNTRY_CODE}${digits}`;
    }

    if (digits.length < 7 || digits.length > 15) {
        return null;
    }

    return `${digits}@s.whatsapp.net`;
}

async function resolveToDirectJid(sock, input) {
    if (!input) return null;
    const raw = typeof input === 'string' ? input.trim() : (input.id || input.jid || '').trim();
    if (!raw) return null;

    // Résolution des identifiants @lid en vrais numéros @s.whatsapp.net
    if (raw.endsWith('@lid')) {
        try {
            const mappedPn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(raw);
            if (mappedPn) {
                return formatAnyNumberToJid(mappedPn);
            }
        } catch {
            return null;
        }
        return null;
    }

    return formatAnyNumberToJid(raw);
}

function persistState() {
    fs.mkdirSync(dataDirectory, { recursive: true });
    const temporaryFile = `${stateFile}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(temporaryFile, stateFile);
}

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

    // On conserve temporairement les @lid pour pouvoir les convertir dès que sock est connecté
    const normalizedContacts = Array.from(
        new Set(
            stored.contacts
                .map(contact => {
                    if (typeof contact !== 'string') return null;
                    if (contact.endsWith('@lid')) return contact;
                    return formatAnyNumberToJid(contact);
                })
                .filter(Boolean)
        )
    );

    const changed = normalizedContacts.length !== stored.contacts.length;

    state = {
        enabled: stored.enabled,
        nextId: stored.nextId,
        contacts: normalizedContacts,
        posts: stored.posts.filter(post =>
            post &&
            Number.isInteger(post.id) &&
            /^([01]\d|2[0-3]):([0-5]\d)$/.test(post.time) &&
            ['text', 'image', 'video'].includes(post.type) &&
            typeof post.content === 'string' &&
            (post.type === 'text' || (typeof post.mediaFile === 'string' && path.basename(post.mediaFile) === post.mediaFile))
        )
    };

    if (changed) persistState();
    return state;
}

/**
 * Convertit tous les contacts en attente (y compris les @lid) en JIDs @s.whatsapp.net valides
 */
export async function syncAndNormalizeAllContacts(sock = activeSocket) {
    const current = ensureState();
    if (!sock) return current.contacts;

    const ownJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : '';
    const resolvedSet = new Set();
    let changed = false;

    for (const rawContact of current.contacts) {
        const directJid = await resolveToDirectJid(sock, rawContact);
        if (directJid && directJid !== ownJid) {
            resolvedSet.add(directJid);
            if (directJid !== rawContact) changed = true;
        } else {
            changed = true;
        }
    }

    const updatedList = Array.from(resolvedSet);
    if (changed || updatedList.length !== current.contacts.length) {
        current.contacts = updatedList;
        persistState();
    }

    return current.contacts;
}

export async function trackKnownStatusContacts(values, sock) {
    const current = ensureState();
    const activeSock = sock || activeSocket;
    const ownJid = activeSock?.user?.id ? jidNormalizedUser(activeSock.user.id) : '';
    let changed = false;

    for (const value of values) {
        const contact = activeSock
            ? await resolveToDirectJid(activeSock, value)
            : formatAnyNumberToJid(value);

        if (contact && contact !== ownJid && !current.contacts.includes(contact)) {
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

const MAX_STATUS_RECIPIENTS = 250;

function chunkArray(items, size = BATCH_SIZE) {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
}

async function sendStatusInBatches(sock, message, recipients, isText = false) {
    const ownJid = (await resolveToDirectJid(sock, sock.user?.id)) || sock.decodeJid?.(sock.user?.id);
    if (!ownJid) {
        throw new Error('Impossible de valider le numéro WhatsApp du bot pour l’inclure dans le statut.');
    }

    // Le statut WhatsApp doit être publié en UN SEUL message avec la liste des destinataires autorisés (statusJidList).
    // Une boucle de multi-messages créerait autant de statuts dupliqués et provoquerait un bannissement / timeout du socket.
    const allUnique = Array.from(new Set([ownJid, ...recipients])).filter(Boolean);
    const targetRecipients = allUnique.slice(0, MAX_STATUS_RECIPIENTS);

    const options = {
        broadcast: true,
        statusJidList: targetRecipients,
        ...(isText ? { backgroundColor: '#1E293B', font: 1 } : {})
    };

    const result = await sock.sendMessage(ownStatusJid, message, options);
    return { result, deliveredCount: targetRecipients.length };
}

async function publishPost(post) {
    if (!activeSocket || !state?.enabled || runningPosts.has(post.id)) return;
    runningPosts.add(post.id);

    try {
        const recipients = await syncAndNormalizeAllContacts(activeSocket);
        if (!recipients.length) {
            throw new Error('Aucun contact connu pour recevoir le statut.');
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

        const { deliveredCount } = await sendStatusInBatches(
            activeSocket,
            content,
            recipients,
            post.type === 'text'
        );
        console.log(`✅ Statut ${post.type} #${post.id} publié à ${post.time} (${timezone}) pour ${deliveredCount} contact(s).`);
    } catch (error) {
        console.error(`❌ Échec de publication du statut #${post.id}:`, error);
    } finally {
        runningPosts.delete(post.id);
    }
}

export async function publishStatusNow({
    type,
    content = '',
    mediaMessage,
    mediaType,
    mediaBuffer,
    mediaMime,
    recipientJid
}) {
    ensureState();
    if (!activeSocket) {
        throw statusPublisherError('Le bot WhatsApp n’est pas connecté.', 409);
    }
    if (!['text', 'image', 'video'].includes(type)) {
        throw statusPublisherError('Type de statut invalide. Choisissez text, image ou video.', 400);
    }
    if (type === 'text' && !content.trim()) {
        throw statusPublisherError('Le texte du statut ne peut pas être vide.', 400);
    }

    let recipients = [];

    if (recipientJid) {
        const resolved = await resolveToDirectJid(activeSocket, recipientJid);
        if (!resolved) {
            throw statusPublisherError(`Le numéro "${recipientJid}" n’est pas un numéro WhatsApp valide.`, 400);
        }
        recipients = [resolved];
    } else {
        // Convertit et nettoie automatiquement toute la liste des contacts avant l'envoi global
        recipients = await syncAndNormalizeAllContacts(activeSocket);
    }

    if (!recipients.length) {
        throw statusPublisherError('Aucun contact valide trouvé pour recevoir le statut. Envoyez ou recevez au moins un message privé d’abord.', 409);
    }

    let message;
    if (type === 'text') {
        message = { text: content.trim() };
    } else {
        let mime;
        if (Buffer.isBuffer(mediaBuffer)) {
            mime = (mediaMime || '').toLowerCase();
            if (!mediaBuffer.length) throw statusPublisherError('Le fichier média est vide.', 400);
            if (mediaBuffer.length > 15 * 1024 * 1024) throw statusPublisherError('Le média ne peut pas dépasser 15 Mo.', 400);
        } else {
            if (!mediaMessage || mediaType !== type) {
                throw statusPublisherError(`Joignez ou citez un média ${type === 'image' ? 'image' : 'vidéo'} pour le publier.`, 400);
            }
            mime = (mediaMessage.mimetype || '').toLowerCase();
        }
        const supportedMimes = type === 'image'
            ? ['image/jpeg', 'image/png', 'image/webp']
            : ['video/mp4', 'video/3gpp'];
        if (!supportedMimes.includes(mime)) {
            throw statusPublisherError(`Format non pris en charge pour un statut ${type}: ${mime || 'inconnu'}.`, 400);
        }

        let media;
        if (Buffer.isBuffer(mediaBuffer)) {
            media = mediaBuffer;
        } else {
            const stream = await downloadContentFromMessage(mediaMessage, type);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            media = Buffer.concat(chunks);
        }
        if (!media.length) throw statusPublisherError('Le téléchargement du média a retourné un fichier vide.', 400);

        message = type === 'image'
            ? { image: media, caption: content.trim() || undefined, mimetype: mime }
            : { video: media, caption: content.trim() || undefined, mimetype: mime };
    }

    let result;
    let deliveredCount = 0;
    try {
        const sent = await sendStatusInBatches(
            activeSocket,
            message,
            recipients,
            type === 'text'
        );
        result = sent.result;
        deliveredCount = sent.deliveredCount;
    } catch (error) {
        if (error?.message === 'Timed Out' || /timed out/i.test(error?.message || '')) {
            throw statusPublisherError(`WhatsApp n’a pas répondu pendant l’envoi aux ${recipients.length} destinataire(s).`, 502);
        }
        throw error;
    }

    console.log(`✅ Statut ${type} publié immédiatement (${deliveredCount} contact(s) ciblé(s)).`);
    return { result, count: deliveredCount };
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

function invalidScheduledStatus(message) {
    return statusPublisherError(message, 400);
}

export async function initStatusPublisher(sock) {
    ensureState();
    activeSocket = sock;
    await syncAndNormalizeAllContacts(sock);
    refreshJobs();
    console.log(`📲 Programmation des statuts chargée (${state.posts.length} statut(s), ${state.contacts.length} contact(s) valides).`);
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

export async function addScheduledStatus({ time, type, content = '', mediaMessage, mediaType, mediaBuffer, mediaMime }) {
    const current = ensureState();
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((time || '').trim());
    if (!match) {
        throw invalidScheduledStatus('Heure invalide. Utilisez le format 24 h HH:MM (ex: 08:30 ou 1:15).');
    }
    const normalizedTime = formatTime(Number(match[1]), Number(match[2]));
    if (!cron.validate(scheduleExpression(normalizedTime))) {
        throw invalidScheduledStatus('Heure invalide. Utilisez le format 24 h HH:MM (ex: 08:30 ou 1:15).');
    }
    if (!['text', 'image', 'video'].includes(type)) {
        throw invalidScheduledStatus('Type de statut invalide. Choisissez text, image ou video.');
    }
    const normalizedContent = typeof content === 'string' ? content.trim() : '';
    if (type === 'text' && !normalizedContent) {
        throw invalidScheduledStatus('Le texte du statut ne peut pas être vide.');
    }

    let mediaFile;
    if (type !== 'text') {
        let buffer;
        let mime;
        if (Buffer.isBuffer(mediaBuffer)) {
            buffer = mediaBuffer;
            mime = (mediaMime || '').toLowerCase();
        } else {
            if (!mediaMessage || mediaType !== type) {
                throw invalidScheduledStatus(`Joignez ou citez un média ${type === 'image' ? 'image' : 'vidéo'} pour le programmer.`);
            }
            const stream = await downloadContentFromMessage(mediaMessage, type);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            buffer = Buffer.concat(chunks);
            mime = (mediaMessage.mimetype || '').toLowerCase();
        }
        if (!buffer.length) throw invalidScheduledStatus('Le téléchargement du média a retourné un fichier vide.');
        if (buffer.length > 15 * 1024 * 1024) throw invalidScheduledStatus('Le média ne peut pas dépasser 15 Mo.');

        const extension = type === 'image'
            ? ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[mime]
            : ({ 'video/mp4': 'mp4', 'video/3gpp': '3gp' })[mime];
        if (!extension) {
            throw invalidScheduledStatus(`Format non pris en charge pour un statut ${type}: ${mime || 'inconnu'}.`);
        }

        mediaFile = `status-${Date.now()}-${current.nextId}.${extension}`;
        fs.writeFileSync(path.join(mediaDirectory, mediaFile), buffer, { flag: 'wx' });
    }

    const post = {
        id: current.nextId++,
        time: normalizedTime,
        type,
        content: normalizedContent,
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