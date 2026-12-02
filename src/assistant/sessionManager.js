import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { gzipSync, gunzipSync } from 'zlib';
import axios from 'axios';
import { fileURLToPath } from 'url';
import config from '../../config.cjs';
import supabaseManager from './supabaseClient.js';
import { sendInteractiveButtons, sendInteractiveList } from './interactive.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../../');
const sessionDir = path.join(projectRoot, 'session');
const localSessionsFile = path.join(projectRoot, 'sessions.json');
const sessionBundlePrefix = 'ALG-MD&v2:';

class SessionManager {
    constructor() {
        this.cache = new Map();
        this.loadLocalSessions();
    }

    loadLocalSessions() {
        try {
            if (fs.existsSync(localSessionsFile)) {
                const data = JSON.parse(fs.readFileSync(localSessionsFile, 'utf8'));
                for (const [k, v] of Object.entries(data)) {
                    this.cache.set(k, v);
                }
            }
        } catch (e) {
            console.error('Erreur chargement sessions locales:', e.message);
        }
    }

    saveLocalSessions() {
        try {
            const obj = Object.fromEntries(this.cache);
            fs.writeFileSync(localSessionsFile, JSON.stringify(obj, null, 2), 'utf8');
        } catch (e) {
            console.error('Erreur sauvegarde sessions locales:', e.message);
        }
    }

    /**
     * Crée le bundle complet compressé des credentials de session
     */
    buildSessionBundle() {
        try {
            const credsPath = path.join(sessionDir, 'creds.json');
            if (!fs.existsSync(credsPath)) return null;

            const files = fs.readdirSync(sessionDir, { withFileTypes: true })
                .filter(entry =>
                    entry.isFile() &&
                    /^[A-Za-z0-9._-]+\.json$/.test(entry.name) &&
                    !entry.name.startsWith('app-state-sync-version-')
                )
                .map(entry => [entry.name, fs.readFileSync(path.join(sessionDir, entry.name), 'utf8')]);

            const credsRaw = files.find(([name]) => name === 'creds.json')?.[1];
            if (!credsRaw) return null;
            const creds = JSON.parse(credsRaw);
            if (!creds?.registered && !creds?.me) return null;

            const bundle = gzipSync(Buffer.from(JSON.stringify({ version: 2, files }), 'utf8')).toString('base64');
            return `${sessionBundlePrefix}${bundle}`;
        } catch (err) {
            console.error("Erreur création bundle session:", err.message);
            return null;
        }
    }

    /**
     * Génère un identifiant court aléatoire (8 caractères alphanumériques)
     */
    generateShortCode() {
        return crypto.randomBytes(4).toString('hex').toLowerCase();
    }

    /**
     * Enregistre la session et génère un Session ID court (ex: ALG-MD~a1b2c3d4)
     */
    async createShortSession(phone = "") {
        const bundle = this.buildSessionBundle();
        if (!bundle) {
            throw new Error("Impossible de créer le bundle de session (creds.json manquant ou non enregistré).");
        }

        const shortCode = this.generateShortCode();
        const shortSessionId = `ALG-MD~${shortCode}`;
        const timestamp = Date.now();

        // 1. Sauvegarde locale dans sessions.json
        this.cache.set(shortCode, {
            data: bundle,
            phone,
            createdAt: timestamp
        });
        this.saveLocalSessions();

        // 2. Sauvegarde dans Supabase Cloud (si configuré)
        try {
            if (supabaseManager.isConfigured()) {
                // Essai table dédiée bot_sessions
                try {
                    await supabaseManager.restRequest('bot_sessions', 'POST', {
                        id: shortCode,
                        session_id: shortSessionId,
                        data: bundle,
                        phone: phone || null,
                        created_at: new Date().toISOString()
                    }, { 'Prefer': 'resolution=merge-duplicates' });
                    console.log(`☁️ [Supabase] Session courte sauvegardée dans 'bot_sessions' : ${shortSessionId}`);
                } catch (_) {
                    // Fallback garanti sur user_notes
                    await supabaseManager.addNote(`SESSION:${shortCode}`, bundle);
                    console.log(`☁️ [Supabase] Session courte sauvegardée dans 'user_notes' : ${shortSessionId}`);
                }
            }
        } catch (sbErr) {
            console.warn("⚠️ [Supabase] Sauvegarde distante session échouée (sauvegarde locale conservée):", sbErr.message);
        }

        // 3. Sauvegarde sur service cloud paste (Bytebin / dpaste) pour portabilité globale
        try {
            const pasteRes = await axios.post('https://bytebin.lucko.me/post', bundle, {
                headers: { 'Content-Type': 'text/plain' },
                timeout: 7000
            });
            if (pasteRes.data?.key) {
                const pasteKey = pasteRes.data.key;
                // Enregistrement également sous la clé pastebin
                this.cache.set(pasteKey, {
                    data: bundle,
                    phone,
                    createdAt: timestamp
                });
                this.saveLocalSessions();
                console.log(`🌐 [Cloud Paste] Session sauvegardée sur Bytebin (key: ${pasteKey})`);
            }
        } catch (_) {
            // Service externe optionnel
        }

        return {
            shortSessionId,
            shortCode,
            bundle
        };
    }

    /**
     * Résout un Session ID (court ou long) pour obtenir le bundle complet
     */
    async resolveSession(input) {
        if (!input || typeof input !== 'string') return null;
        const trimmed = input.trim();

        // 1. Si c'est déjà un bundle complet ou du JSON encodé
        if (trimmed.startsWith(sessionBundlePrefix) || (trimmed.startsWith('ALG-MD&') && trimmed.length > 100)) {
            return trimmed;
        }

        // 2. Extraction du code court (gère ALG-MD~XXXX, ALG-MD&XXXX, ou XXXX)
        let code = trimmed;
        if (code.startsWith('ALG-MD~')) {
            code = code.slice('ALG-MD~'.length);
        } else if (code.startsWith('ALG-MD&')) {
            code = code.slice('ALG-MD&'.length);
        }

        // Vérification dans le cache local / sessions.json
        if (this.cache.has(code)) {
            console.log(`📦 [Session Manager] Session ${trimmed} résolue depuis sessions.json.`);
            return this.cache.get(code).data;
        }

        // 3. Recherche dans Supabase
        if (supabaseManager.isConfigured()) {
            try {
                // Table bot_sessions
                const res = await supabaseManager.restRequest(`bot_sessions?id=eq.${encodeURIComponent(code)}&select=data`);
                if (res.data?.[0]?.data) {
                    console.log(`☁️ [Supabase] Session ${trimmed} résolue depuis bot_sessions.`);
                    return res.data[0].data;
                }
            } catch (_) {}

            try {
                // Fallback table user_notes
                const notes = await supabaseManager.getNotes(`SESSION:${code}`);
                if (notes?.[0]?.text) {
                    console.log(`☁️ [Supabase] Session ${trimmed} résolue depuis user_notes.`);
                    return notes[0].text;
                }
            } catch (_) {}
        }

        // 4. Recherche sur Bytebin
        try {
            const byteRes = await axios.get(`https://bytebin.lucko.me/${code}`, { timeout: 8000 });
            if (byteRes.data && typeof byteRes.data === 'string' && byteRes.data.includes('ALG-MD')) {
                console.log(`🌐 [Cloud Paste] Session ${trimmed} résolue depuis Bytebin.`);
                return byteRes.data;
            }
        } catch (_) {}

        // 5. Recherche sur Pastebin standard
        try {
            const pasteUrl = code.startsWith('http') ? code : `https://pastebin.com/raw/${code}`;
            const pasteRes = await axios.get(pasteUrl, { timeout: 8000 });
            if (pasteRes.data) {
                const data = typeof pasteRes.data === 'string' ? pasteRes.data : JSON.stringify(pasteRes.data);
                console.log(`🌐 [Pastebin] Session ${trimmed} résolue depuis Pastebin.`);
                return data;
            }
        } catch (_) {}

        return trimmed;
    }

    async deleteStoredSessionsForPhone(phone, sessionId = '') {
        const phoneNumber = String(phone || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        const matchingEntries = [...this.cache.entries()].filter(([, value]) => {
            const storedPhone = String(value?.phone || '').split('@')[0].split(':')[0].replace(/\D/g, '');
            return phoneNumber && storedPhone === phoneNumber;
        });
        const sessionCode = String(sessionId || '').trim().match(/^ALG-MD~([a-zA-Z0-9_-]+)$/)?.[1];
        const keys = new Set(matchingEntries.map(([key]) => key));
        if (sessionCode) keys.add(sessionCode);

        const remoteErrors = [];
        if (supabaseManager.isConfigured()) {
            for (const key of keys) {
                if (!/^[a-zA-Z0-9_-]+$/.test(key)) continue;
                let missingTables = 0;
                for (const endpoint of [
                    `bot_sessions?id=eq.${encodeURIComponent(key)}`,
                    `user_notes?jid=eq.${encodeURIComponent(`SESSION:${key}`)}`
                ]) {
                    try {
                        await supabaseManager.restRequest(endpoint, 'DELETE');
                    } catch (error) {
                        if (error.status === 404) {
                            missingTables += 1;
                        } else {
                            remoteErrors.push(error.message || String(error));
                        }
                    }
                }
                if (missingTables === 2) {
                    remoteErrors.push(`Impossible de vérifier la sauvegarde distante ${key} : les tables de session Supabase sont introuvables.`);
                }
            }
        }

        const keysToRemove = new Set(matchingEntries.map(([key]) => key));
        if (sessionCode) keysToRemove.add(sessionCode);
        const remainingEntries = [...this.cache.entries()].filter(([key]) => !keysToRemove.has(key));

        try {
            fs.writeFileSync(localSessionsFile, JSON.stringify(Object.fromEntries(remainingEntries), null, 2), 'utf8');
        } catch (error) {
            throw new Error(`Impossible de supprimer les sauvegardes locales de session : ${error.message || error}`);
        }

        this.cache.clear();
        for (const [key, value] of remainingEntries) {
            this.cache.set(key, value);
        }

        return { removed: matchingEntries.length > 0 || Boolean(sessionCode), remoteErrors };
    }

    /**
     * Met à jour la variable SESSION_ID dans le fichier .env
     */
    updateEnvSessionId(shortSessionId) {
        try {
            const envPath = path.join(projectRoot, '.env');
            if (!fs.existsSync(envPath)) return false;

            let envContent = fs.readFileSync(envPath, 'utf8');
            if (/^[ \t]*SESSION_ID[ \t]*=/m.test(envContent)) {
                envContent = envContent.replace(/^[ \t]*SESSION_ID[ \t]*=.*$/m, `SESSION_ID=${shortSessionId}`);
            } else {
                envContent = `SESSION_ID=${shortSessionId}\n` + envContent;
            }
            fs.writeFileSync(envPath, envContent, 'utf8');
            console.log(`💾 [.env] SESSION_ID mis à jour avec le code court : ${shortSessionId}`);
            return true;
        } catch (e) {
            console.error("Erreur mise à jour .env:", e.message);
            return false;
        }
    }

    /**
     * Envoie le message WhatsApp contenant la Session ID courte lors du premier jumelage
     */
    async sendSessionIdToUser(sock, jid, shortSessionId) {
        const cleanJid = jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;
        const prefix = config.PREFIX || '.';

        const messageText = `🌟 *VOTRE SESSION ID EST PRÊTE !* 🌟

Félicitations, votre jumelage avec *${config.botname || "ALG-MD"}* est réussi ! ✅

🔑 *Votre Session ID courte :*
\`\`\`${shortSessionId}\`\`\`

📋 *Comment l'utiliser ?*
Copiez ce code dans votre fichier *.env* :
\`SESSION_ID=${shortSessionId}\`

💡 *Avantages :*
• Code court et propre (fini les longs textes illisibles).
• Permet de déployer ou restaurer votre bot sur n'importe quel serveur (Heroku, Koyeb, VPS, Railway, Render) sans rescanner de QR code.

⚠️ *Important :* Gardez ce code confidentiel !`;

        const buttons = [
            {
                name: "quick_reply",
                buttonParamsJson: JSON.stringify({
                    display_text: "📋 Menu",
                    id: `${prefix}menu`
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
                title: "🚀 Actions Rapides",
                text: "Choisissez une action de démarrage.",
                footer: `© ${config.botname || "ALG-MD"} • Connexion Sécurisée`,
                buttonText: "Choisir une action",
                sections: [{
                    title: "Démarrage",
                    rows: [
                        { title: "📋 Menu Principal", id: `${prefix}menu`, description: "Toutes les commandes du bot" },
                        { title: "🤖 Discuter avec l'IA", id: "action_ask_ai", description: "Poser une question à Gemini" },
                        { title: "⚡ Test Ping", id: `${prefix}ping`, description: "Tester la vitesse" }
                    ]
                }]
            });
            await sendInteractiveButtons(sock, cleanJid, {
                title: "🌟 ALG-MD • SESSION INITIALISÉE 🌟",
                text: "Utilisez une action rapide ci-dessous.",
                footer: `© ${config.botname || "ALG-MD"} • Connexion Sécurisée`,
                buttons
            });
            console.log(`✉️ [Session ID envoyée avec boutons] vers ${cleanJid} : ${shortSessionId}`);
        } catch (err) {
            console.warn("Envoi interactif échoué, envoi texte simple:", err.message);
            await sock.sendMessage(cleanJid, { text: messageText });
            console.log(`✉️ [Session ID envoyée en texte] vers ${cleanJid} : ${shortSessionId}`);
        }
    }
}

export const sessionManager = new SessionManager();
export default sessionManager;
