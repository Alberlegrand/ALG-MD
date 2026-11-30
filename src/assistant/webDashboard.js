import QRCode from 'qrcode';
import os from 'os';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import config from '../../config.cjs';
import supabaseManager from './supabaseClient.js';
import { sendMainMenu, sendWelcomeMessage } from './interactive.js';
import { getOwnerToolList, getOwnerToolSettings, setOwnerToolEnabled } from './ownerTools.js';

const dashboardHtml = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');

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

    app.get('/api/owner-tools', async (req, res) => {
        try {
            const tools = await getOwnerToolSettings();
            res.json({ tools });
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

    app.get('/', requireDashboardAuth, (req, res) => {
        const connected = botContext.getState().status === 'connected';
        const html = dashboardHtml.replace('__INITIAL_CONNECTED__', String(connected));
        res.type('html').send(html);
    });
}

export default setupWebDashboard;
