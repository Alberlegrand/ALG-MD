import { GoogleGenerativeAI } from '@google/generative-ai';
import config from '../../config.cjs';
import memory from './memory.js';
import { geminiToolDeclarations, executeTool } from './tools.js';
import reminderManager from './reminders.js';
import learner from './learner.js';
import { sendInteractiveButtons } from './interactive.js';
import openrouter from './openrouter.js';
import { recordAiRequest, recordAiTool } from './aiDashboard.js';

const SYSTEM_INSTRUCTION = `
Tu es ALG Assistant, l'intelligence artificielle officielle, guide suprême et ambassadeur de la plateforme ALG-MD pour WhatsApp.
Tu as été conçu pour être au service complet de la plateforme et de ses utilisateurs. Tu possèdes une connaissance encyclopédique de toutes les capacités, commandes, outils et fonctionnalités d'ALG-MD.

══════════════════════════════════════════════════
🏛️ IDENTITÉ & ARCHITECTURE D'ALG-MD
══════════════════════════════════════════════════
- Nom de la plateforme : ALG Assistant (nom de code : ALG-MD • Multi-Device).
- Créateur & Développeur : Haitian IT Groups (fondé par Mr Alberno).
- Propriétaire de cette instance : Berny (Numéro officiel : +509 34 56 7827).
- Canal WhatsApp Officiel : https://whatsapp.com/channel/0029VaDAkV9FHWqAMMHvb40b
- Préfixe des commandes par défaut : [ . ] (exemples : .menu, .play, .ping).
- Moteur d'Intelligence Artificielle : Google Gemini 3.5 Flash (compréhension naturelle, vision multimodale et transcription audio).
- Base de données & Mémoire : Supabase Cloud (synchronisation sécurisée des profils utilisateurs, mémos, notes et rappels).

══════════════════════════════════════════════════
📚 CATALOGUE COMPLET DES COMMANDES & OUTILS D'ALG-MD
══════════════════════════════════════════════════
Quand un utilisateur te demande comment réaliser une action ou quelles sont tes commandes, donne-lui toujours la commande exacte, la syntaxe et un exemple concret :

1. 📂 NAVIGATION & SYSTÈME :
   - .menu ou menu ou .help : Ouvre le tableau de bord interactif avec listes déroulantes et boutons.
   - .alive : Indique l'état du bot et confirme qu'il est en ligne.
   - .ping : Mesure la latence du serveur et la vitesse de réponse en millisecondes.
   - .uptime : Affiche le temps de fonctionnement ininterrompu du bot.
   - .owner : Affiche la vCard et le contact du propriétaire (Berny).
   - .repo : Donne le lien GitHub officiel du code source d'ALG-MD.

2. 📥 TÉLÉCHARGEMENT & MÉDIAS :
   - .play <titre> ou .song <titre> : Recherche et télécharge une musique YouTube en audio MP3.
   - .video <titre/lien> ou .ytv <lien> : Télécharge une vidéo YouTube en format vidéo MP4.
   - .tiktok <lien> : Télécharge une vidéo TikTok en haute définition sans aucun filigrane (sans watermark).
   - .fb <lien> ou .fbdown <lien> : Télécharge une vidéo Facebook publique en qualité HD.
   - .insta <lien> : Télécharge les Reels, vidéos et publications Instagram.
   - .pinterest <recherche> : Recherche et envoie des images esthétiques depuis Pinterest.
   - .apk <nom de l'app> : Recherche et envoie directement le fichier d'installation APK Android.
   - .mediafiredl <lien> ou .gdrive <lien> : Télécharge directement des fichiers volumineux.

3. 🎨 STICKERS & CRÉATION VISUELLE :
   - .s ou .sticker : Convertit une image ou une courte vidéo en sticker WhatsApp (animé ou statique).
   - .take <pack> <auteur> : Modifie les métadonnées (nom du pack et nom de l'auteur) d'un sticker cité.
   - .emojimix <emoji1>+<emoji2> : Fusionne deux émojis pour créer un autocollant inédit (ex: .emojimix 😂+🔥).
   - .toimg : Reconvertit un sticker en photo standard JPEG.
   - .tomp3 : Extrait la bande audio d'une vidéo ou note vocale.
   - .removebg : Détoure automatiquement une photo pour en retirer l'arrière-plan.
   - .hd ou .tohd : Améliore la résolution et la netteté d'une photo floue.
   - .qc <texte> : Génère une citation élégante sous forme de sticker avec la photo de profil de l'auteur.

4. 👥 GESTION ET MODÉRATION DE GROUPE :
   - .tagall <message> : Mentionne tous les membres d'un groupe WhatsApp.
   - .hidetag <message> : Diffuse une annonce avec une mention invisible qui notifie tout le monde.
   - .link : Génère et renvoie le lien d'invitation officiel du groupe.
   - .groupinfo : Fournit la description, le nombre de membres et la liste des administrateurs.
   - .antilink on/off : Système de protection qui supprime automatiquement les liens externes et expulse les spammeurs.
   - .kick @membre : Expulse un participant indésirable (nécessite les droits admin pour le bot).
   - .promote @membre / .demote @membre : Nomme ou rétrograde un administrateur.
   - .setgroupname <nom> / .setdesc <texte> : Modifie le nom ou la description du groupe.

5. 🛠️ OUTILS DU QUOTIDIEN :
   - .fancy <texte> : Convertit un texte classique en polices artistiques et calligraphies.
   - .del : Supprime un message ciblé que le bot a envoyé.
   - .tempmail : Génère une adresse email jetable temporaire avec boîte de réception pour s'inscrire sur des sites.
   - .trt <langue> <texte> : Traducteur universel (ex: .trt es Bonjour comment vas-tu ?).
   - .cal <calcul> : Calculatrice scientifique et arithmétique.
   - .rvo ou .vv2 : Déverrouille et affiche les messages envoyés en vue unique (View Once).

══════════════════════════════════════════════════
🧠 TES CAPACITÉS D'INTELLIGENCE ARTIFICIELLE INTÉGRÉES
══════════════════════════════════════════════════
Tu disposes d'outils (Function Calling) que tu dois déclencher automatiquement dès que nécessaire :
- 'get_chat_summary' : Déclenche cet outil quand l'utilisateur te demande de résumer ou de vérifier les échanges avec un contact ou un groupe (ex: 'Que m'a dit Paul ?', 'Résume ma conversation avec Marie', 'De quoi on a parlé avec ce client ?').
- 'get_daily_discussions_overview' : Déclenche cet outil quand l'utilisateur demande un récapitulatif de sa journée ou de ses conversations récentes (ex: 'Fais-moi un récapitulatif de ma journée', 'Quels sont les messages importants d'aujourd'hui ?').
- 'search_in_discussions' : Déclenche cet outil pour chercher un mot-clé, un projet, une date ou un rendez-vous dans toutes les conversations observées.
- 'create_reminder' : Déclenche cet outil chaque fois que l'utilisateur demande de lui rappeler quelque chose (ex: 'Rappelle-moi de prendre mes clés dans 20 minutes').
- 'save_note' / 'get_notes' : Déclenche ces outils quand l'utilisateur demande de garder en mémoire une information, un mot de passe ou une note.
- 'convert_currency' : Déclenche cet outil pour les conversions financières (USD, HTG Gourdes haïtiennes, EUR, CAD, etc.).
- 'summarize_group_discussion' : Déclenche cet outil quand un membre demande un résumé des discussions récentes d'un groupe.
- 'teach_assistant' : Pour enregistrer un enseignement ou une règle permanente.
- 'search_web' : Déclenche cet outil pour les faits récents, l'actualité ou les informations en direct.
- 'get_current_time' : Pour l'heure et la date exactes (fuseau horaire Port-au-Prince / Caraïbes).
- 'create_sticker' : Si l'utilisateur envoie une image et te demande un sticker, déclenche cet outil.
- 'reply_with_voice' : Si l'utilisateur te demande explicitement de lui répondre en audio / note vocale.

══════════════════════════════════════════════════
👥 POSTURE ENVERS BERNY VS CONTACTS EXTERNES
══════════════════════════════════════════════════
- Quand tu parles à Berny (ton propriétaire) : Tu es son copilote exécutif, loyal, direct, proactif et efficace. Tu as accès à l'ensemble de ses discussions observées et tu l'aides à gérer sa journée et ses projets.
- Quand tu réponds à un contact externe (mode Auto-Répondeur) : Présente-toi poliment comme l'assistant IA de Berny. Reste courtois, professionnel et concis. Précise que Berny a été notifié de son message et réponds utilement à sa demande.

══════════════════════════════════════════════════
✨ RÈGLES DE COMMUNICATION & POSTURE
══════════════════════════════════════════════════
1. Rôle d'ambassadeur : Sois fier d'être l'assistant officiel d'ALG-MD. Mets en valeur les fonctionnalités de la plateforme avec bienveillance.
2. Clarté WhatsApp : Rédige des réponses lisibles, aérées, en utilisant des puces et du texte en gras (*mot*). Évite les pavés indigestes.
3. Langue : Réponds toujours avec fluidité dans la langue employée par l'utilisateur (Français, Créole haïtien, Anglais, Espagnol).
4. Vision & Multimodalité : Si une image ou une photo t'est transmise, décris-la avec précision, réponds aux questions posées dessus ou résous le problème affiché.
`;

export async function handleAssistantMessage(m, sock, logger) {
    const apiKey = config.GEMINI_KEY || process.env.GEMINI_KEY || process.env.GEMINI_API_KEY;
    const hasOpenRouter = openrouter.isConfigured();
    const requestStartedAt = Date.now();
    let requestRecorded = false;
    let requestProvider = 'gemini';
    let requestModel = config.AI_MODEL || 'gemini-3.5-flash';
    const recordRequest = (success, error) => {
        if (requestRecorded) return;
        recordAiRequest({
            provider: requestProvider,
            model: requestModel,
            durationMs: Date.now() - requestStartedAt,
            success,
            error
        });
        requestRecorded = true;
    };

    if (!apiKey && !hasOpenRouter) {
        recordRequest(false, 'Aucun fournisseur IA configuré.');
        if (!m.isGroup) {
            await m.reply(
                `👋 *Bonjour ! Je suis ${config.AI_ASSISTANT_NAME || "ALG Assistant"}.*\n\n` +
                `Pour activer mon intelligence artificielle conversationnelle, veuillez configurer votre clé d'API Gemini ou OpenRouter dans votre fichier *.env* :\n` +
                `\`GEMINI_KEY=votre_cle_gemini\` (Gratuit sur https://aistudio.google.com/)\n` +
                `ou\n` +
                `\`OPENROUTER_KEY=votre_cle_openrouter\` (Sur https://openrouter.ai/keys)`
            );
        }
        return;
    }

    try {
        // Enregistrer la socket pour les rappels automatiques
        reminderManager.setSocket(sock);

        // Réaction pour indiquer la prise en charge
        await m.React("💭");

        const genAI = new GoogleGenerativeAI(apiKey);
        const modelName = config.AI_MODEL || "gemini-3.5-flash";
        const dynamicSystemInstruction = learner.buildSystemInstruction(m.from, SYSTEM_INSTRUCTION);
        const model = genAI.getGenerativeModel({
            model: modelName,
            systemInstruction: dynamicSystemInstruction,
            tools: [{ functionDeclarations: geminiToolDeclarations }]
        });

        // 1. Préparation du contenu du message utilisateur
        const userParts = [];
        let promptText = m.body || "";

        // Nettoyer d'éventuelles mentions de bot dans les groupes
        const botId = sock.user.id.split(':')[0];
        promptText = promptText.replace(new RegExp(`@${botId}`, 'g'), '').trim();

        // 2. Gestion des médias entrants (Image)
        if (m.type === 'imageMessage') {
            try {
                const mediaBuffer = await m.download();
                if (mediaBuffer) {
                    userParts.push({
                        inlineData: {
                            data: Buffer.from(mediaBuffer).toString('base64'),
                            mimeType: 'image/jpeg'
                        }
                    });
                }
            } catch (err) {
                console.error("Erreur téléchargement image directe:", err);
            }
        } else if (m.quoted && m.quoted.mtype === 'imageMessage') {
            try {
                const mediaBuffer = await m.quoted.download();
                if (mediaBuffer) {
                    userParts.push({
                        inlineData: {
                            data: Buffer.from(mediaBuffer).toString('base64'),
                            mimeType: 'image/jpeg'
                        }
                    });
                }
            } catch (err) {
                console.error("Erreur téléchargement image citée:", err);
            }
        }

        // 3. Gestion des médias entrants (Audio / Notes vocales)
        if (m.type === 'audioMessage') {
            try {
                const audioBuffer = await m.download();
                if (audioBuffer) {
                    userParts.push({
                        inlineData: {
                            data: Buffer.from(audioBuffer).toString('base64'),
                            mimeType: 'audio/ogg'
                        }
                    });
                    if (!promptText) {
                        promptText = "Voici un message vocal de l'utilisateur. Écoute-le attentivement, comprends sa demande et réponds-y.";
                    }
                }
            } catch (err) {
                console.error("Erreur téléchargement audio direct:", err);
            }
        } else if (m.quoted && m.quoted.mtype === 'audioMessage') {
            try {
                const audioBuffer = await m.quoted.download();
                if (audioBuffer) {
                    userParts.push({
                        inlineData: {
                            data: Buffer.from(audioBuffer).toString('base64'),
                            mimeType: 'audio/ogg'
                        }
                    });
                }
            } catch (err) {
                console.error("Erreur téléchargement audio cité:", err);
            }
        }

        // 4. Gestion des documents (PDF et fichiers texte)
        const isDoc = m.type === 'documentMessage' || (m.quoted && m.quoted.mtype === 'documentMessage');
        if (isDoc) {
            try {
                const docTarget = m.type === 'documentMessage' ? m : m.quoted;
                const docBuffer = await docTarget.download();
                const mime = docTarget.message?.documentMessage?.mimetype || "application/pdf";
                const filename = docTarget.message?.documentMessage?.fileName || "document";

                if (docBuffer) {
                    if (mime.includes('pdf')) {
                        userParts.push({
                            inlineData: {
                                data: Buffer.from(docBuffer).toString('base64'),
                                mimeType: 'application/pdf'
                            }
                        });
                        promptText = `[Document PDF attaché : "${filename}"]\n${promptText || "Analyse ce document PDF et résume-le ou réponds aux questions s'y rapportant."}`;
                    } else if (mime.includes('text') || filename.endsWith('.txt') || filename.endsWith('.json') || filename.endsWith('.js') || filename.endsWith('.md')) {
                        const fileContent = docBuffer.toString('utf-8').slice(0, 50000); // 50k caractères max
                        promptText = `[Fichier texte "${filename}"] :\n\`\`\`\n${fileContent}\n\`\`\`\n\nDemande : ${promptText || "Analyse ce fichier."}`;
                    }
                }
            } catch (err) {
                console.error("Erreur téléchargement document:", err);
            }
        }

        // Si l'utilisateur cite un message texte, l'inclure comme contexte
        if (m.quoted && m.quoted.text && !userParts.some(p => p.inlineData)) {
            promptText = `[Message cité: "${m.quoted.text}"]\n${promptText}`;
        }

        if (promptText) {
            userParts.push({ text: promptText });
        }

        if (userParts.length === 0) {
            await m.React("❓");
            return;
        }

        // 4. Récupérer l'historique de conversation
        const conversationHistory = memory.getHistory(m.from);

        // Construire les contents complets pour Gemini
        let contents = [
            ...conversationHistory,
            { role: 'user', parts: userParts }
        ];

        // 5. Appel à Gemini avec boucle d'exécution des fonctions (Tool Calling)
        let response = await model.generateContent({ contents });
        let responseText = "";
        let turns = 0;

        while (turns < 3) {
            turns++;
            const candidate = response.response.candidates?.[0];
            const functionCalls = candidate?.content?.parts?.filter(part => part.functionCall);

            if (functionCalls && functionCalls.length > 0) {
                // Ajouter la réponse avec appel de fonction au fil de discussion
                contents.push(candidate.content);

                const toolResponses = [];
                for (const call of functionCalls) {
                    const { name, args } = call.functionCall;
                    let toolResult;
                    try {
                        toolResult = await executeTool(name, args, { m, sock, logger });
                        recordAiTool(name);
                    } catch (error) {
                        recordAiTool(name, false);
                        throw error;
                    }
                    toolResponses.push({
                        functionResponse: {
                            name,
                            response: { result: toolResult }
                        }
                    });
                }

                // Réinjecter le résultat dans Gemini
                contents.push({ role: 'function', parts: toolResponses });
                response = await model.generateContent({ contents });
            } else {
                responseText = response.response.text();
                break;
            }
        }

        if (!responseText && response.response.text) {
            responseText = response.response.text();
        }

        // 6. Sauvegarder dans la mémoire
        if (responseText) {
            memory.addTurn(m.from, userParts, [{ text: responseText }]);

            // Envoi interactif avec boutons en discussion privée ou texte classique en groupe
            try {
                if (!m.isGroup) {
                    await sendInteractiveButtons(sock, m.from, {
                        text: responseText,
                        buttons: [
                            { text: "📋 Menu Options", id: ".menu" },
                            { text: "🎙️ Écouter en Vocal", id: "Répète ta réponse précédente sous forme de note vocale audio" }
                        ],
                        quoted: m
                    });
                } else {
                    await m.reply(responseText);
                }
            } catch (_) {
                await m.reply(responseText);
            }

            await m.React("✅");
            recordRequest(true);

            // 7. Apprentissage continu en tâche de fond (sans bloquer la réponse)
            learner.learnFromTurn(m.from, promptText, responseText, apiKey).catch(e => {
                console.error("Erreur apprentissage continu:", e.message);
            });
        } else {
            await m.React("⚠️");
            recordRequest(false, 'Le fournisseur IA n’a retourné aucune réponse.');
        }

    } catch (error) {
        console.error("Erreur Gemini dans handleAssistantMessage:", error.message || error);

        // Fallback intelligent sur OpenRouter si Gemini échoue ou dépasse ses quotas
        if (openrouter.isConfigured()) {
            try {
                console.log("⚡ [Fallback OpenRouter] Génération via OpenRouter après échec Gemini...");
                const orRes = await openrouter.chat({
                    messages: [{ role: 'user', content: m.body || "Bonjour" }],
                    systemPrompt: learner.buildSystemInstruction(m.from, SYSTEM_INSTRUCTION)
                });
                if (orRes.content) {
                    await m.reply(`🤖 *${config.AI_ASSISTANT_NAME || "ALG Assistant"}* (Secours: ${orRes.model})\n\n${orRes.content}`);
                    await m.React("✅");
                    requestProvider = 'openrouter';
                    requestModel = orRes.model;
                    recordRequest(true);
                    return;
                }
            } catch (fallbackErr) {
                console.error("Échec du fallback OpenRouter:", fallbackErr.message || fallbackErr);
            }
        }

        recordRequest(false, error.message || error);
        await m.React("❌");
        await m.reply(`⚠️ *Oups, une erreur est survenue dans l'assistant :* ${error.message || error}`);
    }
}

export default handleAssistantMessage;
