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
        let currentCommands = [];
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
            if (restartButton && restartButton.dataset.busy !== 'true') restartButton.disabled = false;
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
                feedback.textContent = data.persisted
                    ? 'Les réglages sont synchronisés avec Supabase.'
                    : 'État par défaut affiché; configurez Supabase pour enregistrer les changements.';
            } catch (error) {
                feedback.textContent = 'Impossible de charger les réglages : ' + error.message;
                console.error('Erreur de chargement des outils propriétaires:', error);
            }
        }

        async function updateOwnerTool(tool, toggle) {
            const requestedValue = toggle.checked;
            const feedback = byId('owner-tools-feedback');
            toggle.disabled = true;
            feedback.textContent = 'Enregistrement de « ' + tool.name + ' »…';
            try {
                const data = await apiRequest('/api/owner-tools/' + encodeURIComponent(tool.id), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: requestedValue })
                });
                toggle.checked = data.tool.enabled;
                feedback.textContent = data.persisted === false
                    ? 'Réglage mis à jour en mémoire.'
                    : 'Réglage « ' + tool.name + ' » enregistré dans Supabase.';
            } catch (error) {
                toggle.checked = !requestedValue;
                feedback.textContent = 'Échec de l’enregistrement de « ' + tool.name + ' » : ' + error.message;
                showToast(error.message, true);
                console.error('Erreur de mise à jour de l’outil propriétaire ' + tool.id + ':', error);
            } finally {
                toggle.disabled = false;
            }
        }

        function renderCommands(commands) {
            currentCommands = commands;
            const categoryList = byId('whatsapp-menu-categories');
            const commandList = byId('command-list');
            if (!categoryList || !commandList) return;
            categoryList.replaceChildren();
            (commands._categories || []).forEach(category => {
                const card = document.createElement('article');
                card.className = 'menu-category-card';
                const title = document.createElement('h3');
                title.textContent = category.title;
                const description = document.createElement('p');
                description.textContent = category.description;
                const command = document.createElement('p');
                command.className = 'menu-category-command';
                command.textContent = category.command;
                card.append(title, description, command);
                categoryList.appendChild(card);
            });

            const query = (byId('command-search')?.value || '').trim().toLowerCase();
            const visible = commands.filter(command =>
                !query || [command.name, command.description, command.group, command.pluginFile]
                    .some(value => String(value || '').toLowerCase().includes(query))
            );
            commandList.replaceChildren();
            const groups = new Map();
            visible.forEach(command => {
                if (!groups.has(command.group)) groups.set(command.group, []);
                groups.get(command.group).push(command);
            });
            groups.forEach((groupCommands, groupName) => {
                const group = document.createElement('div');
                group.className = 'owner-tool-group';
                const heading = document.createElement('h3');
                heading.textContent = groupName;
                group.appendChild(heading);
                groupCommands.forEach(command => {
                    const card = document.createElement('article');
                    card.className = 'owner-tool-card';
                    const copy = document.createElement('div');
                    const title = document.createElement('h4');
                    title.textContent = command.name;
                    const description = document.createElement('p');
                    description.textContent = command.description + ' · ' + command.pluginFile;
                    copy.append(title, description);
                    const label = document.createElement('label');
                    label.className = 'owner-tool-toggle';
                    const toggle = document.createElement('input');
                    toggle.type = 'checkbox';
                    toggle.checked = Boolean(command.enabled);
                    toggle.setAttribute('role', 'switch');
                    toggle.setAttribute('aria-label', command.name);
                    const track = document.createElement('span');
                    track.className = 'owner-tool-switch';
                    label.append(toggle, track);
                    toggle.addEventListener('change', () => updateCommand(command, toggle));
                    card.append(copy, label);
                    group.appendChild(card);
                });
                commandList.appendChild(group);
            });
            setText('command-count', visible.length + ' plugin(s) affiché(s) sur ' + commands.length);
        }

        async function loadCommands() {
            const feedback = byId('command-feedback');
            if (!feedback || !byId('command-list')) return;
            feedback.textContent = 'Chargement de l’inventaire des commandes…';
            try {
                const data = await apiRequest('/api/commands');
                const commands = data.commands;
                commands._categories = data.categories;
                renderCommands(commands);
                feedback.textContent = 'Inventaire chargé. Désactivez un plugin pour retirer ses commandes du traitement.';
            } catch (error) {
                feedback.textContent = 'Impossible de charger les commandes : ' + error.message;
                console.error('Erreur de chargement des commandes:', error);
            }
        }

        async function updateCommand(command, toggle) {
            const requestedValue = toggle.checked;
            const feedback = byId('command-feedback');
            toggle.disabled = true;
            feedback.textContent = 'Enregistrement de « ' + command.name + ' »…';
            try {
                const data = await apiRequest('/api/owner-tools/' + encodeURIComponent(command.id), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: requestedValue })
                });
                command.enabled = data.tool.enabled;
                toggle.checked = data.tool.enabled;
                feedback.textContent = 'État de « ' + command.name + ' » mis à jour.';
            } catch (error) {
                toggle.checked = !requestedValue;
                feedback.textContent = 'Échec de l’enregistrement : ' + error.message;
                showToast(error.message, true);
                console.error('Erreur de mise à jour du plugin ' + command.pluginFile + ':', error);
            } finally {
                toggle.disabled = false;
            }
        }

        function renderSettings(data) {
            const list = byId('settings-list');
            const secrets = byId('secret-status-list');
            if (!list || !secrets) return;
            list.replaceChildren();
            secrets.replaceChildren();
            const groups = new Map();
            data.settings.forEach(setting => {
                if (!groups.has(setting.category)) groups.set(setting.category, []);
                groups.get(setting.category).push(setting);
            });
            groups.forEach((groupSettings, category) => {
                const group = document.createElement('div');
                group.className = 'setting-group';
                const heading = document.createElement('h3');
                heading.textContent = category;
                group.appendChild(heading);
                groupSettings.forEach(setting => {
                    const card = document.createElement('article');
                    card.className = 'setting-card';
                    const head = document.createElement('div');
                    head.className = 'setting-card-head';
                    const copy = document.createElement('div');
                    const title = document.createElement('h3');
                    title.textContent = setting.label;
                    const description = document.createElement('p');
                    description.textContent = setting.description;
                    copy.append(title, description);
                    head.appendChild(copy);
                    if (setting.restartRequired) {
                        const note = document.createElement('p');
                        note.className = 'restart-note';
                        note.textContent = 'Redémarrage requis';
                        head.appendChild(note);
                    }
                    if (setting.readOnly) {
                        const value = document.createElement('p');
                        value.textContent = setting.key === 'OWNER_NUMBER'
                            ? 'Numéro masqué : ' + setting.value
                            : 'Valeur actuelle : ' + (setting.value === 'true' ? 'activé' : setting.value === 'false' ? 'désactivé' : setting.value || 'vide');
                        card.append(head, value);
                        group.appendChild(card);
                        return;
                    }
                    const controls = document.createElement('div');
                    controls.className = 'setting-control';
                    let input;
                    if (setting.type === 'select') {
                        input = document.createElement('select');
                        setting.options.forEach(value => {
                            const option = document.createElement('option');
                            option.value = value;
                            option.textContent = value;
                            input.appendChild(option);
                        });
                    } else {
                        input = document.createElement('input');
                        input.type = setting.type === 'phone' ? 'tel' : 'text';
                        input.maxLength = setting.maxLength || 200;
                    }
                    input.value = setting.value;
                    input.setAttribute('aria-label', setting.label);
                    const save = document.createElement('button');
                    save.type = 'button';
                    save.className = 'button';
                    save.textContent = 'Enregistrer';
                    save.addEventListener('click', () => updateSetting(setting, input, save));
                    controls.append(input, save);
                    card.append(head, controls);
                    group.appendChild(card);
                });
                list.appendChild(group);
            });
            data.secrets.forEach(secret => {
                const row = document.createElement('div');
                row.className = 'secret-status-row';
                const label = document.createElement('span');
                label.textContent = secret.label;
                const status = document.createElement('strong');
                status.className = secret.configured ? 'secret-configured' : 'secret-missing';
                status.textContent = secret.configured ? 'Configuré' : 'Manquant';
                row.append(label, status);
                secrets.appendChild(row);
            });
        }

        async function loadSettings() {
            const feedback = byId('settings-feedback');
            if (!feedback || !byId('settings-list')) return;
            feedback.textContent = 'Chargement de la configuration…';
            try {
                renderSettings(await apiRequest('/api/settings'));
                feedback.textContent = 'Configuration chargée. Les valeurs sont sauvegardées dans .env lorsqu’il existe.';
            } catch (error) {
                feedback.textContent = 'Impossible de charger la configuration : ' + error.message;
                console.error('Erreur de chargement de la configuration:', error);
            }
        }

        async function updateSetting(setting, input, button) {
            const feedback = byId('settings-feedback');
            button.disabled = true;
            try {
                const data = await apiRequest('/api/settings/' + encodeURIComponent(setting.key), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ value: input.value })
                });
                setting.value = data.setting.value;
                feedback.textContent = '« ' + setting.label + ' » enregistré'
                    + (data.persisted ? ' dans .env.' : ' pour ce processus; aucun fichier .env local à sauvegarder.')
                    + (data.setting.restartRequired ? ' Redémarrez le bot pour appliquer ce changement.' : '');
                showToast('Configuration mise à jour.');
            } catch (error) {
                feedback.textContent = 'Échec de l’enregistrement : ' + error.message;
                showToast(error.message, true);
            } finally {
                button.disabled = false;
            }
        }

        function renderStatusSchedules(data) {
            const enabled = byId('status-scheduler-enabled');
            if (!enabled) return;
            enabled.checked = Boolean(data.enabled);
            setText('status-scheduler-state', data.enabled ? 'Actives' : 'En pause');
            setText('status-scheduler-count', String(data.posts.length));
            setText('status-scheduler-contacts', String(data.contacts));
            setText('status-scheduler-timezone', data.timezone || '—');

            const list = byId('status-schedule-list');
            const empty = byId('status-schedule-empty');
            list.replaceChildren();
            empty.hidden = data.posts.length > 0;
            data.posts.forEach(post => {
                const card = document.createElement('article');
                card.className = 'status-schedule-card';
                const details = document.createElement('div');
                const title = document.createElement('h3');
                title.textContent = post.time + ' · ' + post.type.toUpperCase() + ' · #' + post.id;
                const content = document.createElement('p');
                content.textContent = post.content || (post.mediaFile ? 'Média joint' : 'Sans légende');
                details.append(title, content);
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'button danger';
                remove.textContent = 'Supprimer';
                remove.addEventListener('click', () => removeStatusSchedule(post, remove));
                card.append(details, remove);
                list.appendChild(card);
            });
        }

        async function loadStatusSchedules() {
            const feedback = byId('status-scheduler-feedback');
            if (!feedback || !byId('status-schedule-list')) return;
            feedback.textContent = 'Chargement des statuts programmés…';
            try {
                renderStatusSchedules(await apiRequest('/api/status-schedules'));
                feedback.textContent = 'Les publications suivent le fuseau America/Port-au-Prince.';
            } catch (error) {
                feedback.textContent = 'Impossible de charger la programmation : ' + error.message;
                console.error('Erreur de chargement des statuts programmés:', error);
            }
        }

        async function setStatusSchedulesEnabled(toggle) {
            const requestedValue = toggle.checked;
            const feedback = byId('status-scheduler-feedback');
            toggle.disabled = true;
            feedback.textContent = requestedValue ? 'Activation des publications…' : 'Mise en pause des publications…';
            try {
                await apiRequest('/api/status-schedules/state', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: requestedValue })
                });
                await loadStatusSchedules();
                showToast(requestedValue ? 'Publications programmées activées.' : 'Publications programmées mises en pause.');
            } catch (error) {
                toggle.checked = !requestedValue;
                feedback.textContent = 'Échec de la mise à jour : ' + error.message;
                showToast(error.message, true);
                console.error('Erreur de mise à jour des statuts programmés:', error);
            } finally {
                toggle.disabled = false;
            }
        }

        async function createStatusSchedule(event) {
            event.preventDefault();
            const form = byId('status-schedule-form');
            const time = byId('status-schedule-time').value;
            const type = byId('status-schedule-type').value;
            const content = byId('status-schedule-content').value.trim();
            const fileInput = byId('status-schedule-file');
            const file = type === 'text' ? null : fileInput.files[0];
            const feedback = byId('status-scheduler-feedback');
            if (!time) {
                feedback.textContent = 'Choisissez une heure de publication.';
                return;
            }
            if (type === 'text' && !content) {
                feedback.textContent = 'Le texte du statut ne peut pas être vide.';
                return;
            }
            if (type !== 'text' && !file) {
                feedback.textContent = 'Choisissez une image ou une vidéo à programmer.';
                return;
            }
            if (file && file.size > 15 * 1024 * 1024) {
                feedback.textContent = 'Le média ne peut pas dépasser 15 Mo.';
                return;
            }
            const supportedMimeTypes = type === 'image'
                ? ['image/jpeg', 'image/png', 'image/webp']
                : type === 'video'
                    ? ['video/mp4', 'video/3gpp']
                    : [];
            if (file && !supportedMimeTypes.includes(file.type.toLowerCase())) {
                feedback.textContent = 'Format de fichier non pris en charge pour ce type de statut.';
                return;
            }

            const payload = new FormData();
            payload.append('time', time);
            payload.append('type', type);
            payload.append('content', content);
            if (file) payload.append('file', file);
            const button = byId('status-schedule-submit');
            button.disabled = true;
            feedback.textContent = 'Enregistrement du statut programmé…';
            try {
                const data = await apiRequest('/api/status-schedules', { method: 'POST', body: payload });
                form.reset();
                updateStatusScheduleType();
                await loadStatusSchedules();
                showToast('Statut #' + data.post.id + ' programmé à ' + data.post.time + '.');
            } catch (error) {
                feedback.textContent = 'Impossible de programmer ce statut : ' + error.message;
                showToast(error.message, true);
                console.error('Erreur de création d’un statut programmé:', error);
            } finally {
                button.disabled = false;
            }
        }

        async function removeStatusSchedule(post, button) {
            if (!confirm('Supprimer le statut #' + post.id + ' programmé à ' + post.time + ' ?')) return;
            button.disabled = true;
            try {
                await apiRequest('/api/status-schedules/' + encodeURIComponent(post.id), { method: 'DELETE' });
                await loadStatusSchedules();
                showToast('Statut #' + post.id + ' supprimé.');
            } catch (error) {
                button.disabled = false;
                showToast(error.message, true);
                console.error('Erreur de suppression du statut programmé #' + post.id + ':', error);
            }
        }

        function updateStatusScheduleType() {
            const type = byId('status-schedule-type')?.value;
            const fileField = byId('status-schedule-file-field');
            const fileInput = byId('status-schedule-file');
            const content = byId('status-schedule-content');
            const contentLabel = byId('status-schedule-content-label');
            if (!fileField || !fileInput || !content || !contentLabel) return;
            const needsFile = type === 'image' || type === 'video';
            fileField.hidden = !needsFile;
            fileInput.required = needsFile;
            if (!needsFile) fileInput.value = '';
            fileInput.accept = type === 'image' ? 'image/jpeg,image/png,image/webp' : 'video/mp4,video/3gpp';
            content.required = type === 'text';
            content.placeholder = type === 'text' ? 'Écris le texte à publier…' : 'Légende facultative…';
            contentLabel.textContent = type === 'text' ? 'Texte du statut' : 'Légende (facultative)';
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
            if (!confirm('Supprimer les identifiants et sauvegardes locales/Supabase liées à la session WhatsApp actuelle ? Le bot sera prêt à jumeler un autre compte. L’historique WhatsApp et les copies externes ne seront pas supprimés.')) return;
            const button = byId('restart-button');
            button.dataset.busy = 'true';
            button.disabled = true;
            button.textContent = 'Suppression…';
            try {
                const data = await apiRequest('/api/session', { method: 'DELETE' });
                currentPairingCode = null;
                const pairCodeDisplay = byId('pair-code-display');
                if (pairCodeDisplay) pairCodeDisplay.hidden = true;
                showToast(data.message || 'Session supprimée. Vous pouvez jumeler un autre compte.', Boolean(data.warnings?.length));
                setTimeout(fetchStatus, 1800);
            } catch (error) {
                showToast(error.message, true);
            } finally {
                delete button.dataset.busy;
                button.disabled = false;
                button.textContent = 'Supprimer la session';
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
        listen('refresh-commands', 'click', loadCommands);
        listen('refresh-settings', 'click', loadSettings);
        listen('refresh-status-schedules', 'click', loadStatusSchedules);
        listen('command-search', 'input', () => renderCommands(currentCommands));
        listen('status-schedule-form', 'submit', createStatusSchedule);
        listen('status-schedule-type', 'change', updateStatusScheduleType);
        listen('status-scheduler-enabled', 'change', event => setStatusSchedulesEnabled(event.currentTarget));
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
                activeLink.scrollIntoView({ inline: 'center', block: 'nearest' });
            }
        }

        fetchStatus();
        loadOwnerTools();
        loadCommands();
        loadSettings();
        loadStatusSchedules();
        loadAiDashboard();
        setInterval(fetchStatus, 5000);
        if (byId('ai-feature-list')) setInterval(loadAiDashboard, 15000);
