const byId = id => document.getElementById(id);
        const setText = (id, value) => {
            const element = byId(id);
            if (element) element.textContent = value;
        };
        const listen = (id, event, handler) => {
            const element = byId(id);
            if (element) element.addEventListener(event, handler);
        };
        let currentPairingCode = null;
        let isRefreshing = false;
        let toastTimer;

        function showToast(message, isError = false) {
            const toast = byId('toast');
            toast.textContent = message;
            toast.classList.toggle('error', isError);
            toast.hidden = false;
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => { toast.hidden = true; }, 4200);
        }

        function setConnectionBadge(status, label) {
            const badgeStatus = ['connected', 'disconnected', 'pairing', 'error'].includes(status) ? status : 'loading';
            const connected = status === 'connected';
            const appShell = byId('app-shell');
            if (appShell) appShell.dataset.connected = connected ? 'true' : 'false';
            ['connection-status', 'status-badge', 'connection-badge'].forEach(id => {
                const badge = byId(id);
                if (!badge) return;
                badge.className = 'status-pill ' + badgeStatus;
                const text = badge.querySelector('span:last-child');
                if (text) text.textContent = label;
            });
            setText('stat-connection', status === 'connected' ? 'En ligne' : status === 'pairing' ? 'Jumelage' : 'Hors ligne');
            setText('stat-connection-note', status === 'connected' ? 'Session WhatsApp active' : 'Aucune session active');
            setText('connection-state', status === 'connected' ? 'La session peut envoyer et recevoir des messages.' : 'La session WhatsApp n’est pas encore connectée.');
            const restartButton = byId('restart-button');
            if (restartButton) restartButton.disabled = status !== 'connected';
            document.querySelectorAll('.action-button').forEach(button => { button.disabled = status !== 'connected'; });
        }

        function displayPairCode(code) {
            currentPairingCode = code;
            setText('code-text', code.length === 8 ? code.slice(0, 4) + ' - ' + code.slice(4) : code);
            const pairCodeDisplay = byId('pair-code-display');
            if (pairCodeDisplay) pairCodeDisplay.hidden = false;
        }

        async function apiRequest(url, options = {}) {
            const response = await fetch(url, options);
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || 'La requête a échoué (' + response.status + ').');
            return data;
        }

        function renderOwnerTools(tools) {
            if (!Array.isArray(tools)) throw new Error('Réponse invalide pour les réglages propriétaires.');
            const list = byId('owner-tools-list');
            list.replaceChildren();

            const groups = new Map();
            tools.forEach(tool => {
                if (!groups.has(tool.group)) groups.set(tool.group, []);
                groups.get(tool.group).push(tool);
            });

            groups.forEach((groupTools, groupName) => {
                const group = document.createElement('div');
                group.className = 'owner-tool-group';
                const heading = document.createElement('h3');
                heading.textContent = groupName;
                group.appendChild(heading);

                groupTools.forEach(tool => {
                    const card = document.createElement('article');
                    card.className = 'owner-tool-card';
                    const copy = document.createElement('div');
                    const title = document.createElement('h4');
                    title.textContent = tool.name;
                    const description = document.createElement('p');
                    description.textContent = tool.description;
                    copy.append(title, description);

                    const label = document.createElement('label');
                    label.className = 'owner-tool-toggle';
                    const toggle = document.createElement('input');
                    toggle.type = 'checkbox';
                    toggle.checked = Boolean(tool.enabled);
                    toggle.setAttribute('role', 'switch');
                    toggle.setAttribute('aria-label', tool.name);
                    const switchTrack = document.createElement('span');
                    switchTrack.className = 'owner-tool-switch';
                    label.append(toggle, switchTrack);
                    toggle.addEventListener('change', () => updateOwnerTool(tool, toggle));
                    card.append(copy, label);
                    group.appendChild(card);
                });

                list.appendChild(group);
            });
        }

        async function loadOwnerTools() {
            const feedback = byId('owner-tools-feedback');
            if (!feedback || !byId('owner-tools-list')) return;
            feedback.textContent = 'Chargement des réglages propriétaires…';
            try {
                const data = await apiRequest('/api/owner-tools');
                renderOwnerTools(data.tools);
                feedback.textContent = 'Les réglages sont synchronisés avec Supabase.';
            } catch (error) {
                feedback.textContent = 'Impossible de charger les réglages : ' + error.message;
                console.error('Erreur de chargement des outils propriétaires:', error);
            }
        }

        async function updateOwnerTool(tool, toggle) {
            const requestedValue = toggle.checked;
            const feedback = byId('owner-tools-feedback');
            toggle.disabled = true;
            feedback.textContent = 'Enregistrement de « ' + tool.name + ' » dans Supabase…';
            try {
                const data = await apiRequest('/api/owner-tools/' + encodeURIComponent(tool.id), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: requestedValue })
                });
                toggle.checked = data.tool.enabled;
                feedback.textContent = 'Réglage « ' + tool.name + ' » enregistré dans Supabase.';
            } catch (error) {
                toggle.checked = !requestedValue;
                feedback.textContent = 'Échec de l’enregistrement de « ' + tool.name + ' » : ' + error.message;
                showToast(error.message, true);
                console.error('Erreur de mise à jour de l’outil propriétaire ' + tool.id + ':', error);
            } finally {
                toggle.disabled = false;
            }
        }

        function renderAiDashboard(data) {
            const badge = byId('ai-status-badge');
            badge.className = 'status-pill ' + (data.enabled ? 'connected' : 'disconnected');
            badge.querySelector('span:last-child').textContent = data.enabled ? 'Actif' : 'Désactivé';
            byId('ai-stat-state').textContent = data.enabled ? 'Actif' : 'Désactivé';
            byId('ai-stat-model').textContent = data.model || '—';
            byId('ai-stat-requests').textContent = String(data.totals.requests);
            byId('ai-stat-success').textContent = data.totals.requests
                ? Math.round(data.totals.succeeded / data.totals.requests * 100) + '%'
                : 'Aucune requête';

            const featureList = byId('ai-feature-list');
            featureList.replaceChildren();
            data.features.forEach(feature => {
                const card = document.createElement('article');
                card.className = 'ai-feature-card';
                const copy = document.createElement('div');
                const title = document.createElement('h4');
                title.textContent = feature.label;
                const description = document.createElement('p');
                description.textContent = feature.description;
                copy.append(title, description);
                const label = document.createElement('label');
                label.className = 'owner-tool-toggle';
                const toggle = document.createElement('input');
                toggle.type = 'checkbox';
                toggle.checked = feature.enabled;
                toggle.setAttribute('role', 'switch');
                toggle.setAttribute('aria-label', feature.label);
                const switchTrack = document.createElement('span');
                switchTrack.className = 'owner-tool-switch';
                label.append(toggle, switchTrack);
                toggle.addEventListener('change', () => updateAiFeature(feature, toggle));
                card.append(copy, label);
                featureList.appendChild(card);
            });

            const providerSelect = byId('ai-provider');
            const selectedProvider = providerSelect.value;
            providerSelect.replaceChildren();
            data.providers.forEach(provider => {
                const option = document.createElement('option');
                option.value = provider.id;
                option.textContent = provider.label + (provider.configured ? ' · configuré' : ' · clé absente');
                option.disabled = !provider.configured;
                providerSelect.appendChild(option);
            });
            const selected = data.providers.find(provider => provider.id === selectedProvider && provider.configured)
                || data.providers.find(provider => provider.configured);
            if (selected) providerSelect.value = selected.id;
            byId('ai-test-button').disabled = !selected;

            const toolList = byId('ai-tool-list');
            toolList.replaceChildren();
            if (!data.tools.length) {
                const empty = document.createElement('p');
                empty.className = 'ai-empty';
                empty.textContent = 'Aucun outil IA déclaré.';
                toolList.appendChild(empty);
            } else {
                data.tools.forEach(tool => {
                    const row = document.createElement('article');
                    row.className = 'ai-tool-row';
                    const details = document.createElement('div');
                    const name = document.createElement('strong');
                    name.textContent = tool.name;
                    const description = document.createElement('span');
                    description.textContent = tool.description;
                    details.append(name, description);
                    const count = document.createElement('span');
                    count.className = 'ai-tool-count';
                    count.textContent = String(tool.calls) + (tool.failed ? ' · ' + tool.failed + ' échec(s)' : '');
                    count.setAttribute('aria-label', tool.calls + ' appels, ' + tool.failed + ' échecs');
                    row.append(details, count);
                    toolList.appendChild(row);
                });
            }

            const activityList = byId('ai-activity-list');
            activityList.replaceChildren();
            if (!data.activity.length) {
                const empty = document.createElement('p');
                empty.className = 'ai-empty';
                empty.textContent = 'Aucune activité IA pour le moment.';
                activityList.appendChild(empty);
            } else {
                data.activity.forEach(activity => {
                    const row = document.createElement('article');
                    row.className = 'ai-activity-row';
                    const label = document.createElement('strong');
                    label.textContent = activity.label;
                    const time = document.createElement('span');
                    time.textContent = new Date(activity.at).toLocaleTimeString('fr-FR');
                    const outcome = document.createElement('span');
                    outcome.textContent = activity.success ? 'Réussi' : 'Échec';
                    row.append(label, document.createElement('div'));
                    row.lastChild.append(time, outcome);
                    activityList.appendChild(row);
                });
            }
        }

        async function loadAiDashboard() {
            if (!byId('ai-feature-list')) return;
            try {
                const data = await apiRequest('/api/ai/status');
                renderAiDashboard(data);
            } catch (error) {
                byId('ai-feature-feedback').textContent = 'Impossible de charger l’état IA : ' + error.message;
                byId('ai-status-badge').className = 'status-pill error';
                byId('ai-status-badge').querySelector('span:last-child').textContent = 'Indisponible';
            }
        }

        async function updateAiFeature(feature, toggle) {
            const requestedValue = toggle.checked;
            const feedback = byId('ai-feature-feedback');
            toggle.disabled = true;
            feedback.textContent = 'Mise à jour de « ' + feature.label + ' »…';
            try {
                const data = await apiRequest('/api/ai/features/' + encodeURIComponent(feature.id), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: requestedValue })
                });
                toggle.checked = data.feature.enabled;
                feedback.textContent = '« ' + feature.label + ' » est ' + (data.feature.enabled ? 'activé' : 'désactivé')
                    + (data.persisted ? ' et enregistré dans .env.' : ' pour ce processus; aucun fichier .env local à sauvegarder.');
            } catch (error) {
                toggle.checked = !requestedValue;
                feedback.textContent = 'Échec de la mise à jour : ' + error.message;
                showToast(error.message, true);
                console.error('Erreur de mise à jour de la fonctionnalité IA ' + feature.id + ':', error);
            } finally {
                toggle.disabled = false;
            }
        }

        async function testAiProvider() {
            const button = byId('ai-test-button');
            const result = byId('ai-test-result');
            const originalText = button.textContent;
            button.disabled = true;
            button.textContent = 'Test en cours…';
            result.textContent = 'Appel au fournisseur IA…';
            try {
                const data = await apiRequest('/api/ai/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        provider: byId('ai-provider').value,
                        prompt: byId('ai-test-prompt').value.trim()
                    })
                });
                result.textContent = 'Réussi · ' + data.provider + ' · ' + data.model + ' · ' + data.durationMs + ' ms\n\n' + data.response;
                showToast('Test du fournisseur IA réussi.');
                await loadAiDashboard();
            } catch (error) {
                result.textContent = 'Échec du test : ' + error.message;
                showToast(error.message, true);
                await loadAiDashboard();
            } finally {
                button.textContent = originalText;
                button.disabled = !byId('ai-provider').value;
            }
        }

        async function fetchStatus() {
            if (isRefreshing) return;
            isRefreshing = true;
            const startedAt = performance.now();
            try {
                const data = await apiRequest('/api/status');
                const status = data.status || 'disconnected';
                const statusLabel = status === 'connected' ? 'Connecté' : status === 'pairing' ? 'Jumelage' : 'Déconnecté';
                setConnectionBadge(status, statusLabel);
                setText('hero-title', status === 'connected' ? 'Tout fonctionne, ' + (data.user?.name || 'votre bot') + '.' : 'Connectez votre compte WhatsApp.');
                setText('hero-description', status === 'connected'
                    ? 'Votre session est active. Gérez la connexion, les ressources et les actions du bot depuis cette page.'
                    : 'Liez WhatsApp pour activer les commandes, les réponses et les outils du bot.');
                const rawId = data.user?.id || '';
                const displayName = data.user?.name || data.botName || 'Compte WhatsApp';
                setText('connected-name', displayName);
                setText('connected-phone', rawId ? rawId.split('@')[0].split(':')[0] : (data.phoneNumber || 'Numéro non disponible'));
                setText('connection-avatar', displayName.trim().slice(0, 1).toUpperCase());
                setText('stat-uptime', data.uptime || '—');
                setText('stat-memory', data.memory || '—');
                setText('memory-detail', data.memory || '—');
                const memoryPercent = data.memoryTotal ? Math.min(100, Math.round(data.memoryUsed / data.memoryTotal * 100)) : 0;
                setText('memory-percent', memoryPercent + '% utilisé');
                const memoryBar = byId('memory-bar');
                if (memoryBar) memoryBar.style.width = memoryPercent + '%';
                const progress = document.querySelector('.progress');
                if (progress) progress.setAttribute('aria-valuenow', String(memoryPercent));
                setText('stat-supabase', data.supabase ? 'Prête' : 'Non configurée');
                setText('stat-model', data.aiModel || 'Non configuré');
                setText('node-version', data.nodeVersion || '—');
                setText('server-platform', data.platform || '—');
                setText('last-updated', 'Mis à jour à ' + new Date().toLocaleTimeString('fr-FR') + ' · ' + Math.round(performance.now() - startedAt) + ' ms');
                setText('footer-version', data.nodeVersion ? '· Node ' + data.nodeVersion : '');

                const phoneInput = byId('phone-input');
                if (phoneInput && !phoneInput.value && data.phoneNumber) phoneInput.value = data.phoneNumber;
                if (data.pairingCode && byId('pair-code-display')) displayPairCode(data.pairingCode);
                const qrImage = byId('qr-image');
                const qrPlaceholder = byId('qr-placeholder');
                if (qrImage && qrPlaceholder && data.qrImage) {
                    if (qrImage.src !== data.qrImage) qrImage.src = data.qrImage;
                    qrImage.hidden = false;
                    qrPlaceholder.hidden = true;
                } else if (qrImage && qrPlaceholder) {
                    qrImage.removeAttribute('src');
                    qrImage.hidden = true;
                    qrPlaceholder.hidden = false;
                    qrPlaceholder.textContent = status === 'connected' ? 'Compte déjà connecté.' : 'En attente du QR code…';
                }
            } catch (error) {
                setConnectionBadge('error', 'API indisponible');
                setText('hero-description', 'Impossible de récupérer l’état du bot. Vérifiez le serveur puis actualisez.');
                showToast('Erreur de connexion au serveur : ' + error.message, true);
                console.error('Erreur de récupération du statut:', error);
            } finally {
                isRefreshing = false;
            }
        }

        async function generatePairCode() {
            const phone = byId('phone-input').value.trim();
            if (!phone) {
                showToast('Saisis le numéro avec son indicatif pays.', true);
                return;
            }
            const button = byId('pair-button');
            button.disabled = true;
            button.textContent = 'Génération…';
            try {
                const data = await apiRequest('/api/pair', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ phoneNumber: phone })
                });
                if (!data.pairingCode) throw new Error('Aucun code de jumelage reçu.');
                displayPairCode(data.pairingCode);
                showToast('Code de jumelage généré.');
            } catch (error) {
                showToast(error.message, true);
            } finally {
                button.disabled = false;
                button.textContent = 'Générer le code';
            }
        }

        async function restartConnection() {
            if (!confirm('Redémarrer la connexion WhatsApp ?')) return;
            const button = byId('restart-button');
            button.disabled = true;
            try {
                await apiRequest('/api/restart', { method: 'POST' });
                showToast('Redémarrage de la connexion demandé.');
                setTimeout(fetchStatus, 1800);
            } catch (error) {
                showToast(error.message, true);
            } finally {
                button.disabled = false;
            }
        }

        async function runAction(action, button) {
            const endpoints = { 'send-test': '/api/send-test', 'send-menu': '/api/send-menu', 'send-welcome': '/api/send-welcome' };
            const endpoint = endpoints[action];
            if (!endpoint) return;
            const originalText = button.textContent;
            button.disabled = true;
            button.textContent = 'Envoi…';
            byId('action-feedback').textContent = 'Action en cours…';
            try {
                const payload = { to: byId('target-number').value.trim() };
                if (action === 'send-test') payload.text = byId('test-message').value.trim();
                const data = await apiRequest(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const target = data.target ? data.target.split('@')[0].split(':')[0] : 'compte connecté';
                byId('action-feedback').textContent = 'Action envoyée à ' + target + '.';
                showToast('Action envoyée avec succès.');
            } catch (error) {
                byId('action-feedback').textContent = 'Échec : ' + error.message;
                showToast(error.message, true);
            } finally {
                button.textContent = originalText;
                button.disabled = byId('connection-status').textContent.trim() !== 'Connecté';
            }
        }

        listen('refresh-button', 'click', fetchStatus);
        listen('refresh-owner-tools', 'click', loadOwnerTools);
        listen('ai-test-button', 'click', testAiProvider);
        listen('ai-provider', 'change', () => {
            byId('ai-test-button').disabled = !byId('ai-provider').value;
        });
        listen('pair-button', 'click', generatePairCode);
        listen('restart-button', 'click', restartConnection);
        listen('copy-button', 'click', async () => {
            if (!currentPairingCode) return;
            try {
                await navigator.clipboard.writeText(currentPairingCode);
                showToast('Code copié.');
            } catch (error) {
                showToast('Copie impossible : ' + error.message, true);
            }
        });
        document.querySelectorAll('.action-button').forEach(button => {
            button.addEventListener('click', () => runAction(button.dataset.action, button));
        });
        if (window.location.pathname === '/' && window.location.hash === '#pairing') {
            window.location.replace('/whatsapp#pairing');
        } else {
            const activeLink = [...document.querySelectorAll('.nav a')].find(link =>
                link.pathname === window.location.pathname
                && (window.location.hash ? link.hash === window.location.hash : !link.hash)
            );
            if (activeLink) {
                document.querySelectorAll('.nav a').forEach(link => link.classList.remove('active'));
                activeLink.classList.add('active');
            }
        }

        fetchStatus();
        loadOwnerTools();
        loadAiDashboard();
        setInterval(fetchStatus, 5000);
        if (byId('ai-feature-list')) setInterval(loadAiDashboard, 15000);
