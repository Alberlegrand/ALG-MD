import QRCode from 'qrcode';
import os from 'os';
import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import config from '../../config.cjs';
import supabaseManager from './supabaseClient.js';
import { sendMainMenu, sendWelcomeMessage } from './interactive.js';
import { getOwnerToolList, getOwnerToolSettings, setOwnerToolEnabled } from './ownerTools.js';
import { getAiDashboardState, setAiFeatureEnabled, testAiProvider } from './aiDashboard.js';
import { getDashboardSettings, updateDashboardSetting } from './dashboardSettings.js';
import {
    addScheduledStatus,
    getDailyStatusTimezone,
    getStatusPublisherState,
    publishStatusNow,
    removeScheduledStatus
} from './statusPublisher.js';

const dashboardLayout = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');
const dashboardClient = readFileSync(new URL('./dashboardClient.js', import.meta.url), 'utf8');
const dashboardPages = {
    '/': { title: 'Vue d’ensemble', file: './pages/overview.html', nav: 'OVERVIEW' },
    '/whatsapp': { title: 'WhatsApp', file: './pages/whatsapp.html', nav: 'WHATSAPP' },
    '/actions': { title: 'Actions rapides', file: './pages/actions.html', nav: 'ACTIONS' },
    '/ai': { title: 'AI Assistant', file: './pages/ai.html', nav: 'AI' },
    '/owner-tools': { title: 'Outils propriétaire', file: './pages/owner-tools.html', nav: 'OWNER_TOOLS' },
    '/commands': { title: 'Menus et commandes', file: './pages/commands.html', nav: 'COMMANDS' },
    '/settings': { title: 'Configuration', file: './pages/settings.html', nav: 'SETTINGS' },
    '/statuses': { title: 'Statuts programmés', file: './pages/statuses.html', nav: 'STATUSES' }
};

function statusScheduleError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

export function parseStatusScheduleMultipart(contentType, body, { requireTime = true } = {}) {
    const contentTypeMatch = /^multipart\/form-data\s*;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
    const boundary = contentTypeMatch?.[1] || contentTypeMatch?.[2];
    if (!boundary || boundary.length > 70 || !/^[A-Za-z0-9'()+_,\-./:=?]+$/.test(boundary)) {
        throw statusScheduleError('Formulaire multipart invalide.');
    }
    if (!Buffer.isBuffer(body)) throw statusScheduleError('Le formulaire de programmation est vide ou invalide.');

    const delimiter = Buffer.from(`--${boundary}`);
    const separator = Buffer.from('\r\n\r\n');
    let cursor = 0;
    let partCount = 0;
    const fields = Object.create(null);
    let file = null;
    if (!body.subarray(0, delimiter.length).equals(delimiter)) {
        throw statusScheduleError('Le formulaire multipart est mal formé.');
    }
    cursor = delimiter.length;

    while (true) {
        if (body.subarray(cursor, cursor + 2).toString() === '--') break;
        if (body.subarray(cursor, cursor + 2).toString() !== '\r\n') {
            throw statusScheduleError('Le formulaire multipart est mal formé.');
        }
        cursor += 2;
        const headersEnd = body.indexOf(separator, cursor);
        if (headersEnd < 0 || headersEnd - cursor > 2048) {
            throw statusScheduleError('En-têtes multipart invalides.');
        }
        const headers = body.subarray(cursor, headersEnd).toString('latin1');
        const disposition = /^content-disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/im.exec(headers);
        if (!disposition) throw statusScheduleError('Champ multipart invalide.');
        const [, name, filename] = disposition;
        const partStart = headersEnd + separator.length;
        const nextBoundary = body.indexOf(Buffer.from(`\r\n--${boundary}`), partStart);
        if (nextBoundary < 0) throw statusScheduleError('Le formulaire multipart est mal terminé.');
        const value = body.subarray(partStart, nextBoundary);
        partCount += 1;
        if (partCount > 5) throw statusScheduleError('Trop de champs dans le formulaire.');

        if (filename !== undefined) {
            if (name !== 'file' || file) throw statusScheduleError('Un seul fichier média est accepté.');
            if (value.length > 15 * 1024 * 1024) throw statusScheduleError('Le média ne peut pas dépasser 15 Mo.');
            const mimeMatch = /^content-type:\s*([^\r\n]+)/im.exec(headers);
            file = { buffer: value, mime: (mimeMatch?.[1] || '').trim().toLowerCase() };
        } else {
            if (!['time', 'type', 'content'].includes(name) || Object.hasOwn(fields, name)) {
                throw statusScheduleError('Champ du formulaire inconnu ou répété.');
            }
            if (value.length > 2048) throw statusScheduleError('Champ de formulaire trop volumineux.');
            fields[name] = value.toString('utf8');
        }

        cursor = nextBoundary + 2 + delimiter.length;
        if (body.subarray(cursor, cursor + 2).toString() === '--') break;
    }

    if ((requireTime && typeof fields.time !== 'string') || typeof fields.type !== 'string') {
        throw statusScheduleError(requireTime
            ? 'L’heure et le type de statut sont obligatoires.'
            : 'Le type de statut est obligatoire.');
    }
    if (typeof fields.content !== 'string') fields.content = '';
    if (fields.content.length > 500) throw statusScheduleError('Le texte ou la légende ne peut pas dépasser 500 caractères.');
    return { ...fields, file };
}

const whatsappMenuCategories = [
    { id: 'help_view_all', title: 'Menu complet', description: 'Toutes les catégories et commandes.' },
    { id: 'help_download', title: 'Téléchargements', description: 'Télécharger des vidéos, fichiers et contenus.' },
    { id: 'help_group', title: 'Groupes', description: 'Gestion des groupes; certaines commandes nécessitent les droits administrateur.' },
    { id: 'help_tools', title: 'Outils', description: 'Utilitaires, conversions et outils pratiques.' },
    { id: 'help_main', title: 'Menu principal', description: 'État du bot et commandes principales.' },
    { id: 'help_owner', title: 'Propriétaire', description: 'Commandes de gestion réservées au propriétaire.' },
    { id: 'help_ai', title: 'Intelligence artificielle', description: 'Commandes et fonctions d’assistance IA.' },
    { id: 'help_search', title: 'Recherche', description: 'Recherche de musique, paroles et contenus.' },
    { id: 'help_stalk', title: 'Profils', description: 'Consultation de profils et informations publiques.' },
    { id: 'help_converter', title: 'Convertisseur', description: 'Conversion et traitement des médias.' }
];

function requireDashboardAuth(req, res, next) {
    res.set('Cache-Control', 'no-store');
    res.vary('Authorization');
    const expectedPassword = config.DASHBOARD_PASSWORD;
    if (!expectedPassword) {
        return res.status(503).type('text').send('Dashboard indisponible : configurez DASHBOARD_PASSWORD.');
    }

    const authorization = req.headers.authorization || '';
    const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization);
    if (match) {
        const credentials = Buffer.from(match[1], 'base64').toString('utf8');
        const separator = credentials.indexOf(':');
        const username = separator < 0 ? '' : credentials.slice(0, separator);
        const password = separator < 0 ? '' : credentials.slice(separator + 1);
        const passwordBuffer = Buffer.from(password);
        const expectedBuffer = Buffer.from(expectedPassword);
        const passwordMatches = passwordBuffer.length === expectedBuffer.length
            && timingSafeEqual(passwordBuffer, expectedBuffer);
        if (username === 'owner' && passwordMatches) return next();
    }

    res.set('WWW-Authenticate', 'Basic realm="ALG-MD Dashboard", charset="UTF-8"');
    return res.status(401).type('text').send('Authentification requise.');
}

function getDashboardTarget(req, botContext) {
    const requestedTarget = req.body?.to;
    if (typeof requestedTarget === 'string' && requestedTarget.trim()) {
        const value = requestedTarget.trim();
        if (value.includes('@')) return value;
        const number = value.replace(/\D/g, '');
        return number.length >= 8 ? `${number}@s.whatsapp.net` : null;
    }

    const userId = botContext.getState().user?.id;
    return userId
        ? `${userId.split('@')[0].split(':')[0]}@s.whatsapp.net`
        : '50934567827@s.whatsapp.net';
}

/**
 * Gestionnaire du tableau de bord Web et des endpoints de connexion
 */
export function setupWebDashboard(app, botContext) {
    app.use('/api', requireDashboardAuth);

    app.get('/dashboard.js', requireDashboardAuth, (req, res) => {
        res.type('application/javascript').send(dashboardClient);
    });

    app.get('/api/owner-tools', async (req, res) => {
        try {
            const tools = await getOwnerToolSettings();
            res.json({
                tools: tools.filter(tool => !tool.group.startsWith('Commandes · ')),
                persisted: supabaseManager.isConfigured()
            });
        } catch (error) {
            console.error('Erreur api/owner-tools:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.put('/api/owner-tools/:toolId', async (req, res) => {
        const { enabled } = req.body || {};
        if (typeof enabled !== 'boolean') {
            return res.status(400).json({ error: 'Le champ enabled doit être un booléen.' });
        }
        try {
            if (!getOwnerToolList().some(tool => tool.id === req.params.toolId)) {
                return res.status(404).json({ error: 'Outil propriétaire inconnu.' });
            }
            const tool = await setOwnerToolEnabled(req.params.toolId, enabled);
            res.json({ success: true, tool });
        } catch (error) {
            console.error(`Erreur api/owner-tools/${req.params.toolId}:`, error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.get('/api/status-schedules', (req, res) => {
        try {
            res.json({ ...getStatusPublisherState(), timezone: getDailyStatusTimezone() });
        } catch (error) {
            console.error('Erreur api/status-schedules:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.put('/api/status-schedules/state', async (req, res) => {
        if (typeof req.body?.enabled !== 'boolean') {
            return res.status(400).json({ error: 'Le champ enabled doit être un booléen.' });
        }
        try {
            await setOwnerToolEnabled('scheduled_statuses', req.body.enabled);
            res.json({ success: true, ...getStatusPublisherState() });
        } catch (error) {
            console.error('Erreur de mise à jour des statuts programmés:', error);
            res.status(error.statusCode || 500).json({ error: error.message || String(error) });
        }
    });

    const parseStatusUpload = express.raw({ type: 'multipart/form-data', limit: '16mb' });
    const receiveStatusUpload = (req, res, next) => {
        parseStatusUpload(req, res, error => {
            if (error) {
                const status = error.statusCode === 413 ? 413 : 400;
                return res.status(status).json({
                    error: status === 413 ? 'Le formulaire dépasse la limite de 16 Mo.' : error.message
                });
            }
            next();
        });
    };

    app.post('/api/status-schedules', receiveStatusUpload, async (req, res) => {
        try {
            const { time, type, content, file } = parseStatusScheduleMultipart(req.headers['content-type'], req.body);
            const post = await addScheduledStatus({
                time,
                type,
                content,
                mediaBuffer: file?.buffer,
                mediaMime: file?.mime
            });
            res.status(201).json({ success: true, post });
        } catch (error) {
            if (!error.statusCode || error.statusCode >= 500) {
                console.error('Erreur de création d’un statut programmé:', error);
            }
            res.status(error.statusCode || 500).json({ error: error.message || String(error) });
        }
    });

    app.post('/api/status-publish-now', receiveStatusUpload, async (req, res) => {
        try {
            const { type, content, file } = parseStatusScheduleMultipart(
                req.headers['content-type'],
                req.body,
                { requireTime: false }
            );
            if (!botContext.getMatrix()) {
                return res.status(409).json({ error: 'Connecte WhatsApp avant de publier un statut.' });
            }
            const result = await publishStatusNow({
                type,
                content,
                mediaBuffer: file?.buffer,
                mediaMime: file?.mime
            });
            res.json({ success: true, count: result.count });
        } catch (error) {
            if (!error.statusCode || error.statusCode >= 500) {
                console.error('Erreur de publication immédiate d’un statut:', error);
            }
            res.status(error.statusCode || 500).json({ error: error.message || String(error) });
        }
    });

    app.delete('/api/status-schedules/:id', (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({ error: 'Identifiant de statut invalide.' });
        }
        try {
            const post = removeScheduledStatus(id);
            if (!post) return res.status(404).json({ error: 'Statut programmé introuvable.' });
            res.json({ success: true, post });
        } catch (error) {
            console.error(`Erreur de suppression du statut programmé #${id}:`, error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.get('/api/commands', async (req, res) => {
        try {
            const tools = await getOwnerToolSettings();
            res.json({
                categories: whatsappMenuCategories.map(category => ({
                    ...category,
                    command: `${config.PREFIX || '.'}${category.id}`
                })),
                commands: tools.filter(tool => tool.pluginFile)
            });
        } catch (error) {
            console.error('Erreur api/commands:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.get('/api/settings', (req, res) => {
        res.json(getDashboardSettings());
    });

    app.put('/api/settings/:key', (req, res) => {
        try {
            const result = updateDashboardSetting(req.params.key, req.body?.value);
            res.json({ success: true, ...result });
        } catch (error) {
            if (!error.statusCode || error.statusCode >= 500) {
                console.error(`Erreur api/settings/${req.params.key}:`, error);
            }
            res.status(error.statusCode || 500).json({ error: error.message || String(error) });
        }
    });

    app.get('/api/ai/status', (req, res) => {
        res.json(getAiDashboardState());
    });

    app.put('/api/ai/features/:featureId', (req, res) => {
        try {
            const result = setAiFeatureEnabled(req.params.featureId, req.body?.enabled);
            res.json({ success: true, ...result });
        } catch (error) {
            res.status(400).json({ error: error.message || String(error) });
        }
    });

    app.post('/api/ai/test', async (req, res) => {
        const { provider, prompt } = req.body || {};
        if (typeof prompt !== 'string' || !prompt.trim()) {
            return res.status(400).json({ error: 'Saisissez un message de test.' });
        }
        if (prompt.length > 500) {
            return res.status(400).json({ error: 'Le message de test ne peut pas dépasser 500 caractères.' });
        }
        if (!['gemini', 'openrouter'].includes(provider)) {
            return res.status(400).json({ error: 'Fournisseur IA inconnu.' });
        }
        try {
            const result = await testAiProvider({ prompt, provider });
            res.json(result);
        } catch (error) {
            console.error('Erreur de test du fournisseur IA:', error);
            res.status(502).json({ error: error.message || 'Échec du test du fournisseur IA.' });
        }
    });

    app.post('/api/send-test', async (req, res) => {
        try {
            const matrix = botContext.getMatrix();
            if (!matrix) return res.status(500).json({ error: 'Socket WhatsApp non connectée.' });
            const target = getDashboardTarget(req, botContext);
            if (!target) return res.status(400).json({ error: 'Numéro destinataire invalide.' });
            const text = req.body?.text || '🔔 Bonjour ! Test de message depuis ALG-MD WhatsApp Bot.';
            const result = await matrix.sendMessage(target, { text });
            res.json({ success: true, target, key: result?.key });
        } catch (error) {
            console.error('Erreur api/send-test:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.post('/api/send-menu', async (req, res) => {
        try {
            const matrix = botContext.getMatrix();
            if (!matrix) return res.status(500).json({ error: 'Socket WhatsApp non connectée.' });
            const target = getDashboardTarget(req, botContext);
            if (!target) return res.status(400).json({ error: 'Numéro destinataire invalide.' });
            await sendMainMenu(matrix, target);
            res.json({ success: true, target });
        } catch (error) {
            console.error('Erreur api/send-menu:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.post('/api/send-welcome', async (req, res) => {
        try {
            const matrix = botContext.getMatrix();
            if (!matrix) return res.status(500).json({ error: 'Socket WhatsApp non connectée.' });
            const target = getDashboardTarget(req, botContext);
            if (!target) return res.status(400).json({ error: 'Numéro destinataire invalide.' });
            await sendWelcomeMessage(matrix, target);
            res.json({ success: true, target });
        } catch (error) {
            console.error('Erreur api/send-welcome:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.get('/api/status', async (req, res) => {
        const state = botContext.getState();
        const uptime = process.uptime();
        const hours = Math.floor(uptime / 3600);
        const minutes = Math.floor((uptime % 3600) / 60);
        const seconds = Math.floor(uptime % 60);
        const memory = process.memoryUsage();

        let qrDataUrl = null;
        if (state.rawQR) {
            try {
                qrDataUrl = await QRCode.toDataURL(state.rawQR, { margin: 2, scale: 7 });
            } catch (error) {
                console.error('Erreur de génération du QR code:', error.message || error);
            }
        }

        res.json({
            status: state.status,
            phoneNumber: state.phoneNumber || config.PAIRING_NUMBER || '',
            pairingCode: state.pairingCode || null,
            qrImage: qrDataUrl,
            user: state.user || null,
            uptime: `${hours}h ${minutes}m ${seconds}s`,
            memory: `${(memory.heapUsed / 1024 / 1024).toFixed(1)} MB`,
            memoryUsed: memory.heapUsed,
            memoryTotal: memory.heapTotal,
            supabase: supabaseManager.isConfigured(),
            aiModel: config.AI_MODEL || 'gemini-1.5-flash',
            botName: config.AI_ASSISTANT_NAME || 'ALG Assistant',
            aiEnabled: config.AI_ASSISTANT_ENABLED !== false,
            nodeVersion: process.version,
            platform: `${os.platform()} ${os.arch()}`
        });
    });

    app.post('/api/pair', async (req, res) => {
        try {
            const { phoneNumber } = req.body || {};
            if (typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
                return res.status(400).json({ error: 'Numéro de téléphone requis.' });
            }

            const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
            if (cleanNumber.length < 8) {
                return res.status(400).json({ error: "Numéro de téléphone invalide (inclure l'indicatif pays)." });
            }

            const code = await botContext.requestPairingCode(cleanNumber);
            res.json({ success: true, pairingCode: code });
        } catch (error) {
            console.error('Erreur API /api/pair:', error);
            res.status(500).json({ error: error.message || 'Échec de la génération du code.' });
        }
    });

    app.post('/api/restart', async (req, res) => {
        try {
            await botContext.restartConnection();
            res.json({ success: true, message: 'Redémarrage de la connexion en cours...' });
        } catch (error) {
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.delete('/api/session', async (req, res) => {
        try {
            const result = await botContext.destroySession();
            if (result.remoteErrors.length) {
                console.error('Suppression partielle des sauvegardes distantes de session:', result.remoteErrors);
            }
            res.json({
                success: true,
                message: result.remoteErrors.length
                    ? 'Session locale supprimée, mais certaines sauvegardes distantes n’ont pas pu être vérifiées ou supprimées.'
                    : 'Session supprimée. Vous pouvez jumeler un autre compte.',
                warnings: result.remoteErrors
            });
        } catch (error) {
            console.error('Erreur de suppression de session WhatsApp:', error);
            res.status(500).json({ error: error.message || String(error) });
        }
    });

    app.get(Object.keys(dashboardPages), requireDashboardAuth, (req, res) => {
        const page = dashboardPages[req.path.replace(/\/+$/, '') || '/'];
        const pageContent = readFileSync(new URL(page.file, import.meta.url), 'utf8');
        const connected = botContext.getState().status === 'connected';
        let html = dashboardLayout
            .replace('__INITIAL_CONNECTED__', String(connected))
            .replace('__PAGE_TITLE__', page.title)
            .replace('__PAGE_CONTENT__', pageContent);
        for (const nav of ['OVERVIEW', 'WHATSAPP', 'PAIRING', 'ACTIONS', 'AI', 'OWNER_TOOLS', 'COMMANDS', 'SETTINGS', 'STATUSES']) {
            html = html.replace(`__NAV_${nav}__`, page.nav === nav ? 'active' : '');
        }
        res.type('html').send(html);
    });

    app.get('/pairing', requireDashboardAuth, (req, res) => {
        res.redirect(302, '/whatsapp');
    });
}

export default setupWebDashboard;
