import dotenv from 'dotenv';
dotenv.config();

process.on('uncaughtException', (err) => console.error('⚠️ [Erreur Système]', err.message || err));
process.on('unhandledRejection', (reason) => console.error('⚠️ [Rejet Promesse]', reason?.message || reason));

import {
    makeWASocket,
    Browsers,
    fetchLatestBaileysVersion,
    DisconnectReason,
    useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { Handler, Callupdate, GroupUpdate } from './src/event/index.js';
import initDailyBriefing from './src/assistant/dailyBriefing.js';
import { setupWebDashboard } from './src/assistant/webDashboard.js';
import { sendWelcomeMessage } from './src/assistant/interactive.js';
import sessionManager from './src/assistant/sessionManager.js';
import { initStatusPublisher, trackKnownStatusContacts } from './src/assistant/statusPublisher.js';
import { loadOwnerToolSettings } from './src/assistant/ownerTools.js';
import { configureConsoleLogging } from './src/assistant/consoleLogging.js';
import { fileURLToPath } from 'url';
import express from 'express';
import pino from 'pino';
import fs from 'fs';
import NodeCache from 'node-cache';
import path from 'path';
import chalk from 'chalk';
import moment from 'moment-timezone';
import axios from 'axios';
import { gzipSync, gunzipSync } from 'node:zlib';
import config from './config.cjs';
import pkg from './lib/autoreact.cjs';
const { emojis, doReact } = pkg;

const sessionName = "session";
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
const processStartedAt = Math.floor(Date.now() / 1000);

// Garde le processus Node.js actif en permanence
setInterval(() => {}, 1000 * 60 * 60);

let currentMatrix = null;
let currentQR = null;
let currentPairingCode = null;
let botStatus = 'disconnected';
let connectedUser = null;
let activeSocketId = 0;
let reconnectTimer = null;
let startInFlight = null;
let pairingLock = null;
let pairingInProgress = false;
let socketHandshakeReady = false;
let socketOpenedAt = 0;
let pairingReadyResolvers = [];
let consecutiveDisconnects = 0;
let isShuttingDown = false;
let cachedWaVersion = null;
let hasResyncedAppState = false;
let persistSessionTimer = null;
let isPersistingSession = false;

const orange = chalk.bold.hex("#FFA500");
const lime = chalk.bold.hex("#32CD32");
let useQR = true;
let initialConnection = true;
const PORT = process.env.PORT || 3000;

const logLevel = configureConsoleLogging(config.LOG_LEVEL || 'error');
const MAIN_LOGGER = pino({
    level: logLevel,
    timestamp: () => `,"time":"${new Date().toJSON()}"`
});
const logger = MAIN_LOGGER.child({});
logger.level = logLevel;

const msgRetryCounterCache = new NodeCache();
const sentMessagesCache = new NodeCache({ stdTTL: 3600, checkperiod: 120 });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const sessionDir = path.join(__dirname, 'session');
const credsPath = path.join(sessionDir, 'creds.json');
const sessionResetPath = path.join(__dirname, 'data', '.session-reset.json');
const processedMessagesPath = path.join(__dirname, 'data', 'processed-message-ids.jsonl');
const MAX_PROCESSED_MESSAGE_IDS = 20000;
const COMPACT_PROCESSED_MESSAGE_IDS_AT = MAX_PROCESSED_MESSAGE_IDS + 5000;
const sessionBundlePrefix = 'ALG-MD&v2:';
let processedMessageIds = new Set();

if (fs.existsSync(processedMessagesPath)) {
    try {
        const storedLines = fs.readFileSync(processedMessagesPath, 'utf8')
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(-MAX_PROCESSED_MESSAGE_IDS);
        for (const line of storedLines) {
            try {
                const messageId = JSON.parse(line);
                if (typeof messageId !== 'string') {
                    throw new Error('Identifiant de message invalide.');
                }
                processedMessageIds.add(messageId);
            } catch (error) {
                console.error('Erreur de lecture d’un identifiant de message déjà traité:', error.message || error);
            }
        }
    } catch (error) {
        console.error('Erreur de lecture du registre des messages déjà traités:', error.message || error);
    }
}

function filterUnprocessedMessages(messages) {
    let updatedIds = new Set(processedMessageIds);
    const unprocessed = [];
    const newIds = [];

    for (const message of messages) {
        const key = message.key;
        if (typeof key?.id !== 'string' || !key.id) {
            unprocessed.push(message);
            continue;
        }

        const messageId = JSON.stringify([
            key.remoteJid || '',
            key.participant || '',
            Boolean(key.fromMe),
            key.id
        ]);
        if (updatedIds.has(messageId)) continue;

        updatedIds.add(messageId);
        newIds.push(messageId);
        unprocessed.push(message);
    }

    if (newIds.length) {
        fs.mkdirSync(path.dirname(processedMessagesPath), { recursive: true });
        fs.appendFileSync(
            processedMessagesPath,
            `${newIds.map(messageId => JSON.stringify(messageId)).join('\n')}\n`,
            'utf8'
        );
        processedMessageIds = updatedIds;

        if (processedMessageIds.size > COMPACT_PROCESSED_MESSAGE_IDS_AT) {
            const retainedIds = [...processedMessageIds].slice(-MAX_PROCESSED_MESSAGE_IDS);
            const temporaryPath = `${processedMessagesPath}.tmp`;
            try {
                fs.writeFileSync(temporaryPath, `${retainedIds.map(messageId => JSON.stringify(messageId)).join('\n')}\n`, 'utf8');
                fs.renameSync(temporaryPath, processedMessagesPath);
                processedMessageIds = new Set(retainedIds);
            } catch (error) {
                console.error('Erreur de compactage des identifiants de messages:', error.message || error);
            }
        }
    }

    return unprocessed;
}

if (!fs.existsSync(sessionDir)) {
    fs.mkdirSync(sessionDir, { recursive: true });
}

function decodeSessionPayload(value) {
    const raw = value.trim();
    const candidates = [];

    if (raw.startsWith(sessionBundlePrefix)) {
        try {
            const compressed = Buffer.from(raw.slice(sessionBundlePrefix.length), 'base64');
            candidates.push(gunzipSync(compressed).toString('utf8'));
        } catch (_) {
            return null;
        }
    } else {
        const encoded = raw.startsWith('ALG-MD&') ? raw.slice('ALG-MD&'.length) : raw;
        candidates.push(raw, encoded);
        try {
            candidates.push(Buffer.from(encoded, 'base64').toString('utf8'));
        } catch (_) {}
    }

    for (const candidate of candidates) {
        try {
            return JSON.parse(candidate);
        } catch (_) {}
    }

    return null;
}

async function restoreSessionPayload(value) {
    const payload = decodeSessionPayload(value);
    if (!payload || typeof payload !== 'object') return false;

    if (payload.version === 2 && Array.isArray(payload.files)) {
        const files = new Map();
        for (const entry of payload.files) {
            if (!Array.isArray(entry) || entry.length !== 2) {
                throw new Error('Bundle de session invalide.');
            }
            const [name, contents] = entry;
            if (typeof name !== 'string' || !/^[A-Za-z0-9._-]+\.json$/.test(name) || typeof contents !== 'string') {
                throw new Error('Fichier invalide dans le bundle de session.');
            }
            JSON.parse(contents);
            files.set(name, contents);
        }

        const credsRaw = files.get('creds.json');
        if (!credsRaw) throw new Error('Le bundle de session ne contient pas creds.json.');
        const creds = JSON.parse(credsRaw);
        if (!creds?.registered && !creds?.me) {
            throw new Error('Le bundle de session ne contient pas de credentials enregistrés.');
        }

        for (const entry of await fs.promises.readdir(sessionDir, { withFileTypes: true })) {
            if (entry.isFile() && /^[A-Za-z0-9._-]+\.json$/.test(entry.name)) {
                await fs.promises.unlink(path.join(sessionDir, entry.name));
            }
        }
        await Promise.all([...files].map(([name, contents]) =>
            fs.promises.writeFile(path.join(sessionDir, name), contents)
        ));
        return 'bundle';
    }

    if (payload.registered || payload.me) {
        await fs.promises.writeFile(credsPath, JSON.stringify(payload));
        return 'legacy';
    }

    return false;
}

async function downloadSessionData() {
    if (fs.existsSync(sessionResetPath)) {
        try {
            const resetState = JSON.parse(fs.readFileSync(sessionResetPath, 'utf8'));
            if (typeof resetState.sessionId !== 'string') {
                throw new Error('Marqueur de session invalide.');
            }
            if (!resetState.sessionId.trim()) return false;
            config.SESSION_ID = resetState.sessionId;
            process.env.SESSION_ID = resetState.sessionId;
        } catch (error) {
            console.error('Erreur de lecture du marqueur de session:', error.message || error);
            return false;
        }
    }

    if (!config.SESSION_ID || config.SESSION_ID === "Your Session Id" || config.SESSION_ID.trim() === "") {
        return false;
    }

    try {
        const rawSession = config.SESSION_ID.trim();
        // 1. Résolution de la session courte (ALG-MD~...) via SessionManager
        let targetSession = rawSession;
        try {
            const resolved = await sessionManager.resolveSession(rawSession);
            if (resolved) targetSession = resolved;
        } catch (_) {}

        const restored = await restoreSessionPayload(targetSession);
        if (restored === 'bundle') {
            console.log("🔒 Session complète restaurée depuis SESSION_ID.");
            return true;
        }
        if (restored === 'legacy') {
            console.warn("⚠️ SESSION_ID ancien format : seul creds.json a été restauré, pas les clés Baileys.");
            return true;
        }

        const sessdata = targetSession.startsWith('ALG-MD&') ? targetSession.slice('ALG-MD&'.length) : targetSession;
        const url = sessdata.startsWith('http') ? sessdata : `https://pastebin.com/raw/${sessdata}`;
        console.log("Téléchargement de la session depuis :", url);
        const response = await axios.get(url, { timeout: 10000 });
        const data = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
        const downloaded = await restoreSessionPayload(data);
        if (downloaded === 'bundle') {
            console.log("🔒 Session complète téléchargée et restaurée.");
            return true;
        }
        if (downloaded === 'legacy') {
            console.warn("⚠️ Session distante ancien format : seul creds.json a été restauré, pas les clés Baileys.");
            return true;
        }
        throw new Error('La session téléchargée n’est ni un bundle ALG-MD v2 ni un fichier credentials valide.');
    } catch (error) {
        console.error('Erreur lors du chargement de la session:', error.message || error);
        return false;
    }
}

function isRegisteredSessionCreds(creds) {
    return Boolean(creds && creds.me?.id && (creds.registered === true || Boolean(creds.account)));
}

function clearLocalSessionFiles() {
    if (fs.existsSync(sessionDir)) {
        fs.rmSync(sessionDir, { recursive: true, force: true });
    }
    fs.mkdirSync(sessionDir, { recursive: true });
}

function clearReconnectTimer() {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
}

function scheduleReconnect(delayMs = 3000) {
    if (isShuttingDown) return;
    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        start();
    }, delayMs);
}

function notifyPairingReady() {
    const resolvers = pairingReadyResolvers.splice(0);
    for (const { resolve, timer } of resolvers) {
        clearTimeout(timer);
        resolve();
    }
}

function rejectPairingReady(error) {
    const resolvers = pairingReadyResolvers.splice(0);
    for (const { reject, timer } of resolvers) {
        clearTimeout(timer);
        reject(error);
    }
}

function waitForPairingHandshake(timeoutMs = 15000) {
    if (socketHandshakeReady && currentMatrix?.ws?.isOpen) {
        return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
        const entry = { resolve, reject, timer: null };
        entry.timer = setTimeout(() => {
            pairingReadyResolvers = pairingReadyResolvers.filter(item => item !== entry);
            reject(new Error("Délai dépassé en attendant la connexion aux serveurs WhatsApp. Réessayez."));
        }, timeoutMs);
        pairingReadyResolvers.push(entry);
    });
}

function persistSessionToEnv() {
    if (isPersistingSession) return;
    isPersistingSession = true;
    try {
        if (!fs.existsSync(credsPath)) return;
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
        if (!isRegisteredSessionCreds(creds)) return;
        const bundle = sessionManager.buildSessionBundle();
        if (!bundle) return;

        const envPath = path.join(__dirname, '.env');
        if (!fs.existsSync(envPath)) return;

        let envContent = fs.readFileSync(envPath, 'utf8');
        // Si .env possède déjà un code de session court (ex: ALG-MD~a1b2c3d4), synchroniser le cache local sans écraser le code court
        const shortMatch = envContent.match(/^[ \t]*SESSION_ID[ \t]*=[ \t]*(ALG-MD~[a-zA-Z0-9_-]+)/m);
        if (shortMatch) {
            const shortCode = shortMatch[1].slice('ALG-MD~'.length);
            sessionManager.cache.set(shortCode, {
                data: bundle,
                updatedAt: Date.now()
            });
            sessionManager.saveLocalSessions();
            return;
        }

        if (/^[ \t]*SESSION_ID[ \t]*=/m.test(envContent)) {
            envContent = envContent.replace(/^[ \t]*SESSION_ID[ \t]*=.*$/m, `SESSION_ID=${bundle}`);
        } else {
            envContent = `SESSION_ID=${bundle}\n` + envContent;
        }
        fs.writeFileSync(envPath, envContent);
        console.log("💾 [Persistance] Session complète (credentials + clés) sauvegardée dans .env.");
    } catch (e) {
        console.error("Erreur persistance session:", e.message);
    } finally {
        isPersistingSession = false;
    }
}

function schedulePersistSession(delayMs = 20000) {
    if (persistSessionTimer) return;
    persistSessionTimer = setTimeout(() => {
        persistSessionTimer = null;
        persistSessionToEnv();
    }, delayMs);
}

async function start() {
    if (isShuttingDown) return;
    if (startInFlight) return startInFlight;

    startInFlight = (async () => {
        try {
            clearReconnectTimer();
            const socketId = ++activeSocketId;
            socketHandshakeReady = false;
            socketOpenedAt = 0;

            if (currentMatrix) {
                try {
                    currentMatrix.ev.removeAllListeners();
                    currentMatrix.end();
                } catch (_) {}
                currentMatrix = null;
            }

            const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
            const isRegistered = isRegisteredSessionCreds(state.creds);
            if (!isRegistered && state.creds?.me && !pairingInProgress) {
                state.creds.me = undefined;
                state.creds.pairingCode = undefined;
                await saveCreds();
            }

            let version = cachedWaVersion || [2, 3000, 1056491763];
            let isLatest = Boolean(cachedWaVersion);
            if (!cachedWaVersion) {
                try {
                    const vRes = await Promise.race([
                        fetchLatestBaileysVersion(),
                        new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout version")), 5000))
                    ]);
                    if (Array.isArray(vRes?.version) && vRes.version.length === 3) {
                        version = vRes.version;
                        isLatest = Boolean(vRes.isLatest);
                        cachedWaVersion = version;
                    }
                } catch (_) {}
            }
            console.log(`🤖 ALG-MD using WA v${version.join('.')}, isLatest: ${isLatest}`);

            const Matrix = makeWASocket({
                version,
                logger: pino({ level: 'error' }),
                printQRInTerminal: false,
                browser: Browsers.ubuntu('Chrome'),
                auth: state,
                msgRetryCounterCache,
                syncFullHistory: false,
                markOnlineOnConnect: true,
                fireInitQueries: false,
                connectTimeoutMs: 60000,
                defaultQueryTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
                retryRequestDelayMs: 250,
            patchMessageBeforeSending: (message) => {
                const requiresPatch = !!(
                    message.buttonsMessage ||
                    message.templateMessage ||
                    message.listMessage ||
                    message.interactiveMessage
                );
                if (requiresPatch && !message.viewOnceMessage) {
                    message = {
                        viewOnceMessage: {
                            message: {
                                messageContextInfo: {
                                    deviceListMetadataVersion: 2,
                                    deviceListMetadata: {},
                                },
                                ...message
                            }
                        }
                    };
                }
                return message;
            },
            getMessage: async (key) => {
                if (key?.id && sentMessagesCache.has(key.id)) {
                    return sentMessagesCache.get(key.id);
                }
                return undefined;
            }
        });
        const sendMessage = Matrix.sendMessage.bind(Matrix);
        Matrix.sendMessage = async (...args) => {
            const sent = await sendMessage(...args);
            if (sent?.key?.id && sent.message) {
                sentMessagesCache.set(sent.key.id, sent.message);
            }
            return sent;
        };
        const relayMessage = Matrix.relayMessage.bind(Matrix);
        Matrix.relayMessage = async (jid, message, options = {}) => {
            if (options?.messageId && message) {
                sentMessagesCache.set(options.messageId, message);
            }
            return relayMessage(jid, message, options);
        };
        Matrix.cacheMessage = (id, message) => {
            if (id && message) {
                sentMessagesCache.set(id, message);
            }
        };
        currentMatrix = Matrix;

        let contactSyncQueue = Promise.resolve();
        const trackContacts = contacts => {
            contactSyncQueue = contactSyncQueue.then(async () => {
                try {
                    await trackKnownStatusContacts(Array.isArray(contacts) ? contacts : [contacts], Matrix);
                } catch (error) {
                    console.error('Erreur de sauvegarde des contacts connus pour les statuts:', error.message || error);
                }
            });
            return contactSyncQueue;
        };
        Matrix.ev.on('contacts.upsert', trackContacts);
        Matrix.ev.on('contacts.update', trackContacts);
        Matrix.ev.on('contacts.set', update => trackContacts(update?.contacts || []));

        Matrix.ev.on('connection.update', async (update) => {
            if (socketId !== activeSocketId) return;
            const { connection, lastDisconnect, qr } = update;
            if (qr) {
                currentQR = qr;
                socketHandshakeReady = true;
                if (!socketOpenedAt) socketOpenedAt = Date.now();
                notifyPairingReady();
                if (botStatus !== 'pairing') {
                    botStatus = 'disconnected';
                }
                console.log(chalk.cyan("📲 Nouveau code QR généré ! Scannez-le ou utilisez le code de jumelage sur le web."));
            }
            if (connection === 'close') {
                socketHandshakeReady = false;
                connectedUser = null;
                const statusCode = lastDisconnect?.error?.output?.statusCode;
                const reasonMessage = lastDisconnect?.error?.message || String(statusCode || 'inconnu');
                rejectPairingReady(new Error(`Connexion WhatsApp fermée avant le jumelage (${reasonMessage}).`));

                const isLoggedOut = statusCode === DisconnectReason.loggedOut;
                const isRestartRequired = statusCode === DisconnectReason.restartRequired;
                const isConflict = statusCode === DisconnectReason.connectionReplaced || /conflict/i.test(reasonMessage);
                const isTimedOut = statusCode === DisconnectReason.timedOut || /QR refs attempts ended/i.test(reasonMessage);

                // IMPORTANT : Ne JAMAIS supprimer la session lors d'un restart de jumelage (code 515) ou conflit.
                // On supprime UNIQUEMENT si l'appareil a été déconnecté explicitement (code 401 / loggedOut).
                if (isLoggedOut) {
                    console.error(chalk.red("🔒 Appareil déconnecté (Logged out). Réinitialisation de la session locale..."));
                    try {
                        clearLocalSessionFiles();
                    } catch (error) {
                        botStatus = 'error';
                        console.error('Impossible de supprimer les identifiants de session déconnectée :', error.message || error);
                        return;
                    }
                    currentQR = null;
                    currentPairingCode = null;
                    pairingInProgress = false;
                    useQR = true;
                    botStatus = 'disconnected';
                    consecutiveDisconnects = 0;
                    scheduleReconnect(3000);
                } else if (isRestartRequired) {
                    console.log(chalk.cyan("🔄 Redémarrage de connexion requis par WhatsApp (515)..."));
                    botStatus = pairingInProgress ? 'pairing' : 'disconnected';
                    useQR = false;
                    scheduleReconnect(1500);
                } else if (isConflict) {
                    consecutiveDisconnects++;
                    botStatus = 'disconnected';
                    const conflictDelay = Math.min(60000, 20000 * consecutiveDisconnects);
                    console.error(chalk.red(`⚠️ [Conflit WhatsApp 440] Une autre instance utilise déjà cette session. Reconnexion dans ${Math.round(conflictDelay / 1000)}s...`));
                    scheduleReconnect(conflictDelay);
                } else {
                    consecutiveDisconnects++;
                    if (pairingInProgress && isTimedOut) {
                        currentPairingCode = null;
                        pairingInProgress = false;
                    }
                    botStatus = pairingInProgress ? 'pairing' : 'disconnected';
                    const delay = Math.min(30000, 3000 * Math.pow(2, Math.min(consecutiveDisconnects - 1, 3)));
                    console.error(chalk.yellow(`⚠️ Connexion fermée (${reasonMessage}, code: ${statusCode ?? 'n/a'}). Reconnexion dans ${Math.round(delay / 1000)}s...`));
                    scheduleReconnect(delay);
                }
            } else if (connection === 'open') {
                consecutiveDisconnects = 0;
                pairingInProgress = false;
                socketHandshakeReady = true;
                botStatus = 'connected';
                currentQR = null;
                currentPairingCode = null;
                connectedUser = Matrix.user;
                notifyPairingReady();

                if (!hasResyncedAppState) {
                    hasResyncedAppState = true;
                    Matrix.resyncAppState(['critical_unblock_low'], false)
                        .then(() => contactSyncQueue)
                        .then(() => console.log('📇 Contacts WhatsApp synchronisés au démarrage.'))
                        .catch(err => console.error('Erreur de synchronisation des contacts WhatsApp:', err.message || err));
                }

                setTimeout(() => {
                    if (socketId !== activeSocketId) return;
                    initStatusPublisher(Matrix).catch(err => {
                        console.error('Erreur d’initialisation des statuts automatiques:', err.message || err);
                    });
                }, 1500);

                console.log(
                    chalk.greenBright.bold("🌟 ALG-MD-CONNECTED 🌟") +
                    chalk.white("\nStatus: ") + chalk.green("Successful ✅") +
                    chalk.cyanBright("\n🎉 Connected as: ") + chalk.yellow(Matrix.user?.name || Matrix.user?.id)
                );

                // Envoi de la Session ID courte lors du premier jumelage
                const sessionSentFlag = path.join(sessionDir, '.session_sent');
                const isFirstPairing = !fs.existsSync(sessionSentFlag);

                if (isFirstPairing) {
                    try {
                        console.log(chalk.cyan("🔑 Premier jumelage détecté ! Génération et envoi de la Session ID courte..."));
                        const { shortSessionId } = await sessionManager.createShortSession(Matrix.user?.id);
                        sessionManager.updateEnvSessionId(shortSessionId);
                        config.SESSION_ID = shortSessionId;
                        process.env.SESSION_ID = shortSessionId;
                        fs.mkdirSync(path.dirname(sessionResetPath), { recursive: true });
                        fs.writeFileSync(sessionResetPath, JSON.stringify({ sessionId: shortSessionId }), 'utf8');

                        // Envoi de la session ID courte au numéro jumelé
                        await sessionManager.sendSessionIdToUser(Matrix, Matrix.user.id, shortSessionId);

                        // Si le propriétaire a un numéro distinct, lui envoyer également
                        if (config.OWNER_NUMBER && !Matrix.user.id.includes(config.OWNER_NUMBER)) {
                            await sessionManager.sendSessionIdToUser(Matrix, `${config.OWNER_NUMBER}@s.whatsapp.net`, shortSessionId).catch(() => {});
                        }

                        fs.writeFileSync(sessionSentFlag, JSON.stringify({
                            sentAt: new Date().toISOString(),
                            sessionId: shortSessionId,
                            user: Matrix.user.id
                        }), 'utf8');
                        console.log(chalk.greenBright(`✅ Session ID courte envoyée et enregistrée : ${shortSessionId}`));
                    } catch (sessionErr) {
                        console.error("Erreur génération/envoi Session ID court:", sessionErr.message || sessionErr);
                    }
                }

                // Envoi du message de connexion interactif uniquement lors de la connexion initiale
                if (initialConnection || isFirstPairing) {
                    initialConnection = false;
                    try {
                        await sendWelcomeMessage(Matrix, Matrix.user.id);
                    } catch (err) {
                        console.error("Erreur envoi message de bienvenue:", err.message);
                    }
                }

                // Initialisation du briefing quotidien proactif
                try {
                    initDailyBriefing(Matrix);
                } catch (err) {
                    console.error("Erreur daily briefing:", err.message);
                }
                // Persistance asynchrone (debounced) de la session dans .env
                schedulePersistSession(2000);
            }
        });

        Matrix.ev.on('creds.update', async () => {
            await saveCreds();
            schedulePersistSession(20000);
        });

        // Un seul listener messages.upsert pour éviter la concurrence et les ralentissements
        Matrix.ev.on("messages.upsert", async (chatUpdate) => {
            try {
                // Mise en cache des messages pour répondre aux requêtes de retry de déchiffrement WhatsApp (E2EE)
                for (const item of chatUpdate.messages || []) {
                    if (item.key?.id && item.message) {
                        sentMessagesCache.set(item.key.id, item.message);
                    }
                    if (item.key?.remoteJid) {
                        trackContacts(item.key.remoteJid);
                    }
                }

                // Les messages "append" appartiennent à l'historique et ne doivent pas relancer leurs commandes.
                if (chatUpdate.type !== 'notify') return;

                const incomingMessages = chatUpdate.messages || [];
                const unprocessedMessages = filterUnprocessedMessages(incomingMessages);
                if (unprocessedMessages.length < incomingMessages.length) {
                    logger.info({ count: incomingMessages.length - unprocessedMessages.length }, 'Messages WhatsApp déjà traités ignorés');
                }
                const newMessages = unprocessedMessages.filter(item => {
                    const timestamp = Number(item.messageTimestamp?.toString?.() ?? item.messageTimestamp);
                    return !Number.isFinite(timestamp) || timestamp >= processStartedAt;
                });
                if (newMessages.length < unprocessedMessages.length) {
                    logger.info({ count: unprocessedMessages.length - newMessages.length }, 'Anciens messages WhatsApp ignorés au démarrage');
                }
                if (!newMessages.length) return;

                const newChatUpdate = { ...chatUpdate, messages: newMessages };

                // 1. Exécution du Handler principal (Commandes + Assistant IA + Menu)
                await Handler(newChatUpdate, Matrix, logger);

                const msg = newChatUpdate.messages[0];
                if (!msg?.message) return;

                // 2. Réaction automatique sur les messages normaux (si activé)
                if (!msg.key.fromMe && config.AUTO_REACT && emojis?.length) {
                    const randomEmoji = emojis[Math.floor(Math.random() * emojis.length)];
                    await doReact(randomEmoji, msg, Matrix).catch(() => {});
                }

                // 3. Statuts WhatsApp : Auto-vu et Auto-réaction
                if (msg.key.remoteJid === 'status@broadcast') {
                    if (config.AUTO_STATUS_SEEN) {
                        await Matrix.readMessages([msg.key]).catch(() => {});
                    }
                    const statusEmojis = ['💚', '🔥', '😊', '🎉', '👍', '💫', '🥳', '✨', '😎', '🌟', '❤️', '😂', '🤔', '😅', '🙌', '👏'];
                    const randomEmoji = statusEmojis[Math.floor(Math.random() * statusEmojis.length)];
                    await Matrix.sendMessage(
                        msg.key.remoteJid,
                        { react: { key: msg.key, text: randomEmoji } },
                        { statusJidList: [msg.key.participant, Matrix.user.id] }
                    ).catch(() => {});
                }
            } catch (err) {
                console.error("Erreur dans le traitement de messages.upsert :", err.message || err);
            }
        });

        Matrix.ev.on("call", async (json) => await Callupdate(json, Matrix));
        Matrix.ev.on("group-participants.update", async (messag) => await GroupUpdate(Matrix, messag));

        if (config.MODE === "public") {
            Matrix.public = true;
        } else if (config.MODE === "private") {
            Matrix.public = false;
        }

        } catch (error) {
            console.error('⚠️ [Erreur dans start]:', error.message || error);
            scheduleReconnect(5000);
        } finally {
            startInFlight = null;
        }
    })();

    return startInFlight;
}



async function init() {
    let hasValidSession = false;
    let hasAuthFiles = false;
    if (fs.existsSync(credsPath)) {
        try {
            const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
            if (isRegisteredSessionCreds(creds)) {
                hasValidSession = true;
                hasAuthFiles = fs.readdirSync(sessionDir, { withFileTypes: true })
                    .some(entry => entry.isFile() && /^(session|pre-key|sender-key-memory)-.*\.json$/.test(entry.name));
            } else if (creds && !creds.registered && creds.me) {
                clearLocalSessionFiles();
            }
        } catch (error) {
            console.error('Erreur de lecture ou suppression d’une session locale invalide:', error.message || error);
        }
    }

    if (hasValidSession && hasAuthFiles) {
        console.log("🔒 Session enregistrée et fichiers de clés trouvés, démarrage du bot.");
        useQR = false;
        await start();
    } else {
        const sessionDownloaded = await downloadSessionData();
        if (sessionDownloaded) {
            console.log("🔒 Session téléchargée, démarrage du bot.");
            useQR = false;
            await start();
        } else if (hasValidSession) {
            console.warn("⚠️ Session locale sans fichiers de clés Baileys; démarrage avec la session locale, mais le chiffrement peut échouer.");
            useQR = false;
            await start();
        } else {
            console.log("Pas de session active enregistrée, initialisation de la connexion WhatsApp...");
            useQR = true;
            await start();
        }
    }
}

const botContext = {
    getMatrix: () => currentMatrix,
    getState: () => ({
        status: botStatus,
        phoneNumber: (config.PAIRING_NUMBER || process.env.PAIRING_NUMBER || "").trim(),
        pairingCode: currentPairingCode,
        rawQR: currentQR,
        user: connectedUser
    }),
    requestPairingCode: async (phoneNumber) => {
        if (pairingLock) return pairingLock;

        pairingLock = (async () => {
            const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
            if (!cleanNumber || cleanNumber.length < 8 || cleanNumber.length > 15) {
                throw new Error("Numéro de téléphone invalide (8 à 15 chiffres avec indicatif pays, ex: 50934567827).");
            }

            if (botStatus === 'connected' || connectedUser) {
                throw new Error("WhatsApp est déjà connecté. Cliquez sur « Redémarrer » pour dissocier le compte avant de générer un nouveau code.");
            }

            if (fs.existsSync(credsPath)) {
                try {
                    const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
                    if (isRegisteredSessionCreds(creds)) {
                        throw new Error("Une session WhatsApp est encore enregistrée. Cliquez sur « Redémarrer » pour la réinitialiser avant le jumelage.");
                    }
                } catch (error) {
                    if (error.message?.startsWith("Une session")) throw error;
                }
            }

            // S'assurer que la socket est fraîche et en attente de jumelage (sans creds.me résiduel ni timer QR expirant bientôt)
            const socketAgeMs = socketOpenedAt ? (Date.now() - socketOpenedAt) : Infinity;
            const needsFreshSocket = !currentMatrix
                || !currentMatrix.ws?.isOpen
                || !socketHandshakeReady
                || pairingInProgress
                || socketAgeMs > 45000;

            if (needsFreshSocket) {
                clearReconnectTimer();
                currentQR = null;
                currentPairingCode = null;
                pairingInProgress = false;
                useQR = true;
                clearLocalSessionFiles();
                await start();
                await waitForPairingHandshake(15000);
            }

            if (!currentMatrix || !currentMatrix.ws?.isOpen) {
                throw new Error("La connexion aux serveurs WhatsApp n'est pas prête. Réessayez dans quelques secondes.");
            }

            pairingInProgress = true;
            botStatus = 'pairing';
            try {
                let code = await currentMatrix.requestPairingCode(cleanNumber);
                code = code?.match(/.{1,4}/g)?.join('-') || code;
                currentPairingCode = code;
                console.log(chalk.black.bgGreenBright(`\n════════════════════════════════════════════════`));
                console.log(chalk.black.bgGreenBright(`  🔑 CODE DE JUMELAGE GÉNÉRÉ : ${code}  `));
                console.log(chalk.black.bgGreenBright(`  Pour le numéro : +${cleanNumber}             `));
                console.log(chalk.black.bgGreenBright(`════════════════════════════════════════════════\n`));
                return code;
            } catch (error) {
                pairingInProgress = false;
                botStatus = 'disconnected';
                currentPairingCode = null;
                throw error;
            }
        })();

        try {
            return await pairingLock;
        } finally {
            pairingLock = null;
        }
    },
    destroySession: async () => {
        const sessionId = config.SESSION_ID || process.env.SESSION_ID || '';
        let phone = connectedUser?.id || '';
        if (!phone && fs.existsSync(credsPath)) {
            try {
                phone = JSON.parse(fs.readFileSync(credsPath, 'utf8')).me?.id || '';
            } catch (error) {
                throw new Error(`Impossible de lire la session WhatsApp avant sa suppression : ${error.message || error}`);
            }
        }

        clearReconnectTimer();
        activeSocketId++;
        if (startInFlight) await startInFlight;
        clearReconnectTimer();
        currentQR = null;
        currentPairingCode = null;
        pairingInProgress = false;
        socketHandshakeReady = false;
        botStatus = 'disconnected';
        connectedUser = null;
        consecutiveDisconnects = 0;
        useQR = true;
        if (currentMatrix) {
            try {
                currentMatrix.ev.removeAllListeners();
                currentMatrix.end();
            } catch (_) {}
            currentMatrix = null;
        }
        clearLocalSessionFiles();
        const storedSessions = await sessionManager.deleteStoredSessionsForPhone(phone, sessionId);

        process.env.SESSION_ID = '';
        config.SESSION_ID = '';
        const envPath = path.join(__dirname, '.env');
        if (fs.existsSync(envPath)) {
            let envContent = fs.readFileSync(envPath, 'utf8');
            if (/^[ \t]*SESSION_ID[ \t]*=/m.test(envContent)) {
                envContent = envContent.replace(/^[ \t]*SESSION_ID[ \t]*=.*$/m, 'SESSION_ID=');
            } else {
                envContent = `SESSION_ID=\n${envContent}`;
            }
            fs.writeFileSync(envPath, envContent);
        }
        fs.mkdirSync(path.dirname(sessionResetPath), { recursive: true });
        fs.writeFileSync(sessionResetPath, JSON.stringify({ sessionId: '' }), 'utf8');

        await start();
        return storedSessions;
    },
    restartConnection: async () => botContext.destroySession()
};

setupWebDashboard(app, botContext);

async function startApplication() {
    try {
        await loadOwnerToolSettings();
        console.log('⚙️ Réglages propriétaires prêts.');
    } catch (error) {
        console.error('Impossible de charger les réglages propriétaires depuis Supabase:', error.message || error);
    }
    await init();
}

startApplication();

let httpServer = null;
function startServer(portToTry) {
    httpServer = app.listen(portToTry, () => {
        console.log(`Server is running on port ${portToTry}`);
    }).on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.log(`⚠️ Port ${portToTry} déjà utilisé, basculement sur ${Number(portToTry) + 1}...`);
            startServer(Number(portToTry) + 1);
        } else {
            console.error('Express server error:', err.message);
        }
    });
}

startServer(PORT);

function gracefulShutdown(signal) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    clearReconnectTimer();
    if (persistSessionTimer) {
        clearTimeout(persistSessionTimer);
        persistSessionTimer = null;
    }
    activeSocketId++;
    if (currentMatrix) {
        try {
            currentMatrix.ev.removeAllListeners();
            currentMatrix.end();
        } catch (_) {}
        currentMatrix = null;
    }
    if (httpServer) {
        try { httpServer.close(); } catch (_) {}
    }
    console.log(`🛑 Arrêt propre (${signal}) terminé.`);
    process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
