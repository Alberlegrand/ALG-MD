import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';
import config from '../../config.cjs';
import supabaseManager from './supabaseClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../../data');
const KNOWLEDGE_FILE = path.join(DATA_DIR, 'user_knowledge.json');

class ConversationLearner {
    constructor() {
        this.knowledge = {};
        this.init();
    }

    init() {
        try {
            if (!fs.existsSync(DATA_DIR)) {
                fs.mkdirpSync(DATA_DIR);
            }
            if (fs.existsSync(KNOWLEDGE_FILE)) {
                this.knowledge = fs.readJsonSync(KNOWLEDGE_FILE);
            } else {
                this.knowledge = {};
                fs.writeJsonSync(KNOWLEDGE_FILE, this.knowledge, { spaces: 2 });
            }
        } catch (err) {
            console.error('Erreur chargement user_knowledge:', err);
            this.knowledge = {};
        }
    }

    save() {
        try {
            fs.writeJsonSync(KNOWLEDGE_FILE, this.knowledge, { spaces: 2 });
        } catch (err) {
            console.error('Erreur sauvegarde user_knowledge:', err);
        }
    }

    getProfile(jid) {
        if (!this.knowledge[jid]) {
            this.knowledge[jid] = {
                name: null,
                role: null,
                language: "Français",
                preferences: [],
                projects: [],
                facts: [],
                topics: [],
                summary: "",
                turnCount: 0,
                lastUpdated: Date.now()
            };
        }
        // Assurer que tous les tableaux existent
        const p = this.knowledge[jid];
        if (!p.preferences) p.preferences = [];
        if (!p.projects) p.projects = [];
        if (!p.facts) p.facts = [];
        if (!p.topics) p.topics = [];
        return p;
    }

    /**
     * Enregistre un enseignement direct transmis par l'utilisateur
     */
    teachExplicit(jid, { category = "fact", detail }) {
        if (!detail) return false;
        const profile = this.getProfile(jid);
        const cleanDetail = detail.trim();

        if (category === 'identity' || category === 'name') {
            profile.name = cleanDetail;
        } else if (category === 'role' || category === 'profession') {
            profile.role = cleanDetail;
        } else if (category === 'preference' || category === 'rule') {
            if (!profile.preferences.includes(cleanDetail)) {
                profile.preferences.push(cleanDetail);
            }
        } else if (category === 'project' || category === 'goal') {
            if (!profile.projects.includes(cleanDetail)) {
                profile.projects.push(cleanDetail);
            }
        } else {
            if (!profile.facts.includes(cleanDetail)) {
                profile.facts.push(cleanDetail);
            }
        }

        profile.lastUpdated = Date.now();
        this.save();

        if (supabaseManager.isConfigured()) {
            supabaseManager.upsertProfile(jid, profile);
        }

        console.log(`🎓 [Enseignement Direct] Mémorisé pour ${jid} [${category}] : "${cleanDetail}"`);
        return true;
    }

    /**
     * Génère la directive système enrichie de TOUS les détails mémorisés sur l'utilisateur
     */
    buildSystemInstruction(jid, baseInstruction) {
        const profile = this.getProfile(jid);
        const hasFacts = profile.facts && profile.facts.length > 0;
        const hasPrefs = profile.preferences && profile.preferences.length > 0;
        const hasProjects = profile.projects && profile.projects.length > 0;
        const hasSummary = Boolean(profile.summary);

        if (!hasFacts && !hasPrefs && !hasProjects && !hasSummary && !profile.name && !profile.role) {
            return baseInstruction;
        }

        let contextBlock = `\n\n══════════════════════════════════════════════════\n`;
        contextBlock += `🧠 MÉMOIRE COGNITIVE ET APPRENTISSAGE SUR CET UTILISATEUR :\n`;
        contextBlock += `Tu connais parfaitement cet interlocuteur grâce aux conversations passées. Tiens compte de TOUS ces détails dans chacune de tes réponses :\n`;

        if (profile.name) {
            contextBlock += `👤 Identité / Prénom : ${profile.name}\n`;
        }
        if (profile.role) {
            contextBlock += `💼 Métier / Rôle : ${profile.role}\n`;
        }
        if (profile.language) {
            contextBlock += `🌐 Langue préférée : ${profile.language}\n`;
        }

        if (hasPrefs) {
            contextBlock += `⚡ Préférences et consignes données par l'utilisateur :\n`;
            for (const pref of profile.preferences) {
                contextBlock += `   • ${pref}\n`;
            }
        }

        if (hasProjects) {
            contextBlock += `🚀 Projets, objectifs et entreprises actuels :\n`;
            for (const proj of profile.projects) {
                contextBlock += `   • ${proj}\n`;
            }
        }

        if (hasFacts) {
            contextBlock += `📌 Faits personnels et habitudes retenus :\n`;
            for (const fact of profile.facts.slice(-20)) {
                contextBlock += `   • ${fact}\n`;
            }
        }

        if (profile.topics && profile.topics.length > 0) {
            contextBlock += `💬 Sujets d'intérêt récurrents : ${profile.topics.join(', ')}\n`;
        }

        if (hasSummary) {
            contextBlock += `📝 Contexte et évolution des échanges passés : ${profile.summary}\n`;
        }

        contextBlock += `\nCONSIGNE STRICTE D'ADAPTATION :
- Utilise spontanément ces connaissances pour comprendre les sous-entendus, personnaliser tes explications et ne jamais lui redemander ce qu'il t'a déjà dit.
- Respecte scrupuleusement ses préférences de style, son métier et le contexte de ses projets.
══════════════════════════════════════════════════\n`;

        return `${baseInstruction}\n${contextBlock}`;
    }

    /**
     * Apprend en tâche de fond (asynchrone) sans ralentir la discussion
     */
    async learnFromTurn(jid, userText, botReply, apiKey) {
        if (!userText || userText.length < 4 || !apiKey) return;

        // Éviter l'apprentissage sur les simples commandes
        if (userText.startsWith('.') || userText.startsWith('!') || userText.startsWith('/')) return;

        const profile = this.getProfile(jid);
        profile.turnCount = (profile.turnCount || 0) + 1;

        try {
            const genAI = new GoogleGenerativeAI(apiKey);
            const modelName = config.AI_MODEL || "gemini-3.5-flash";
            const model = genAI.getGenerativeModel({
                model: modelName,
                generationConfig: { responseMimeType: "application/json" }
            });

            const prompt = `Tu es le module cognitif d'apprentissage de l'assistant IA ALG Assistant.
Ton rôle est d'extraire CHAQUE NOUVEAU DÉTAIL pertinent, personnel, technique ou factuel partagé par l'utilisateur afin d'entraîner et d'adapter l'assistant.

Conversation récente :
Utilisateur : "${userText}"
Assistant : "${botReply.slice(0, 300)}"

Données déjà enregistrées sur cet utilisateur :
${JSON.stringify({
    name: profile.name,
    role: profile.role,
    preferences: profile.preferences || [],
    projects: profile.projects || [],
    facts: profile.facts || []
})}

Extrais chaque nouveau détail sous ce format JSON strict :
{
  "detectedName": "string ou null",
  "detectedRole": "profession, statut ou titre de l'utilisateur ou null",
  "detectedPreferences": ["règle de conversation, préférence de style ou consigne de l'utilisateur"],
  "detectedProjects": ["projet en cours, application, objectif mentionné"],
  "newFacts": ["détail factuel ou personnel sur sa vie, ses proches, ses goûts, ses contraintes"],
  "mainTopic": "string ou null",
  "updatedContextSummary": "Court résumé mis à jour de la situation et du sujet en cours (1 à 2 phrases max)"
}`;

            const res = await model.generateContent(prompt);
            const data = JSON.parse(res.response.text());

            let updated = false;

            if (data.detectedName && !profile.name) {
                profile.name = data.detectedName;
                updated = true;
            }

            if (data.detectedRole && (!profile.role || profile.role !== data.detectedRole)) {
                profile.role = data.detectedRole;
                updated = true;
            }

            if (Array.isArray(data.detectedPreferences)) {
                for (const pref of data.detectedPreferences) {
                    if (!profile.preferences.includes(pref)) {
                        profile.preferences.push(pref);
                        updated = true;
                    }
                }
            }

            if (Array.isArray(data.detectedProjects)) {
                for (const proj of data.detectedProjects) {
                    if (!profile.projects.includes(proj)) {
                        profile.projects.push(proj);
                        updated = true;
                    }
                }
            }

            if (Array.isArray(data.newFacts)) {
                for (const fact of data.newFacts) {
                    if (!profile.facts.includes(fact)) {
                        profile.facts.push(fact);
                        updated = true;
                    }
                }
                if (profile.facts.length > 30) {
                    profile.facts = profile.facts.slice(-30);
                }
            }

            if (data.mainTopic && !profile.topics.includes(data.mainTopic)) {
                profile.topics.push(data.mainTopic);
                if (profile.topics.length > 10) profile.topics.shift();
                updated = true;
            }

            if (data.updatedContextSummary) {
                profile.summary = data.updatedContextSummary;
                updated = true;
            }

            if (updated) {
                profile.lastUpdated = Date.now();
                this.save();
                if (supabaseManager.isConfigured()) {
                    supabaseManager.upsertProfile(jid, profile);
                }
                console.log(`🧠 [Apprentissage Continu] Nouveaux détails mémorisés pour ${jid}`);
            }
        } catch (err) {
            console.error("Erreur durant l'apprentissage de discussion:", err.message);
        }
    }

    /**
     * Apprentissage passif automatique depuis n'importe quel message d'une discussion WhatsApp
     */
    async learnFromPassiveMessage(jid, senderName, text, isOwner, apiKey) {
        if (!text || text.length < 15 || !apiKey) return;
        if (text.startsWith('.') || text.startsWith('!') || text.startsWith('/')) return;

        // Cible : soit le profil du propriétaire (si c'est Berny qui parle), soit le profil du contact
        const ownerJid = config.OWNER_NUMBER ? config.OWNER_NUMBER.replace(/[^0-9]/g, '') + '@s.whatsapp.net' : jid;
        const targetJid = isOwner ? ownerJid : jid;
        const profile = this.getProfile(targetJid);
        if (senderName && !profile.name) {
            profile.name = senderName;
        }

        try {
            const genAI = new GoogleGenerativeAI(apiKey);
            const modelName = config.AI_MODEL || "gemini-3.5-flash";
            const model = genAI.getGenerativeModel({
                model: modelName,
                generationConfig: { responseMimeType: "application/json" }
            });

            const prompt = `Tu es l'observateur cognitif d'ALG Assistant.
Analyse ce message de ${isOwner ? 'Berny (le propriétaire)' : (senderName || 'un contact')} et détermine s'il contient des faits durables, des préférences, des projets ou des informations professionnelles importantes à retenir.
S'il s'agit d'une simple salutation ("salut", "ok", "ça va ?", "merci"), renvoie des listes vides.

Message : "${text.slice(0, 500)}"

Données déjà enregistrées : ${JSON.stringify({ role: profile.role, preferences: profile.preferences, projects: profile.projects, facts: profile.facts })}

Format JSON strict :
{
  "detectedRole": "métier ou null",
  "detectedPreferences": ["préférence ou habitude"],
  "detectedProjects": ["nom de projet ou mission"],
  "newFacts": ["détail factuel clé"]
}`;

            const res = await model.generateContent(prompt);
            const data = JSON.parse(res.response.text());

            let updated = false;
            if (data.detectedRole && !profile.role) {
                profile.role = data.detectedRole;
                updated = true;
            }
            if (Array.isArray(data.detectedPreferences)) {
                for (const p of data.detectedPreferences) {
                    if (p && !profile.preferences.includes(p)) {
                        profile.preferences.push(p);
                        updated = true;
                    }
                }
            }
            if (Array.isArray(data.detectedProjects)) {
                for (const proj of data.detectedProjects) {
                    if (proj && !profile.projects.includes(proj)) {
                        profile.projects.push(proj);
                        updated = true;
                    }
                }
            }
            if (Array.isArray(data.newFacts)) {
                for (const f of data.newFacts) {
                    if (f && !profile.facts.includes(f)) {
                        profile.facts.push(f);
                        updated = true;
                    }
                }
            }

            if (updated) {
                profile.lastUpdated = Date.now();
                this.save();
                if (supabaseManager.isConfigured()) {
                    supabaseManager.upsertProfile(targetJid, profile);
                }
                console.log(`🧠 [Apprentissage Passif] Profil enrichi pour ${profile.name || targetJid}`);
            }
        } catch (_) {
            // Silencieux pour ne pas encombrer les logs en écoute passive
        }
    }

    /**
     * Réinitialise la mémoire d'un utilisateur
     */
    resetProfile(jid) {
        if (this.knowledge[jid]) {
            this.knowledge[jid] = {
                name: null,
                role: null,
                language: "Français",
                preferences: [],
                projects: [],
                facts: [],
                topics: [],
                summary: "",
                turnCount: 0,
                lastUpdated: Date.now()
            };
            this.save();
            return true;
        }
        return false;
    }
}

export const learner = new ConversationLearner();
export default learner;
