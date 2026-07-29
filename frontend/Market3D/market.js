// Programmer: TONG Wai Kit

// ==================== ES Modules Import ====================
        import * as THREE from 'three';
        import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
        import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
        import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
        import { CSS3DRenderer, CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js';
        import MetaverseAPI from '../core/MetaverseApi.js';
        import { I18N } from './market3d-i18n.js';
        import { createLeagues } from './market3d-ui.js';
        import { CONFIG, createStalls as createStallDefinitions } from './market3d-scene.js';
        import { QUESTION_BANK, PRIZE_LADDER, getMillionaireQuestionBankUrls } from './market3d-millionaire.js';

        const glbLoader = new GLTFLoader();
        const dracoLoader = new DRACOLoader();
        dracoLoader.setDecoderPath('../../lib/three.js-master/examples/jsm/libs/draco/gltf/');
        glbLoader.setDRACOLoader(dracoLoader);
        const GLB_BASE = 'src/assets/Market/';
        const WALL_TILE_TEXTURE_PATH = new URL('./src/assets/Market/Wall Texture/wall_tile_pattern.png', import.meta.url).href;
        const glbCache = {};
        const textureLoader = new THREE.TextureLoader();

        function loadGLB(name) {
            if (glbCache[name]) return Promise.resolve(glbCache[name].clone());
            return new Promise((resolve, reject) => {
                glbLoader.load(GLB_BASE + name + '.glb', (gltf) => {
                    glbCache[name] = gltf.scene;
                    resolve(gltf.scene.clone());
                }, undefined, reject);
            });
        }

        // ==================== Internationalization (i18n) ====================
        let currentLang = localStorage.getItem('cantonese_lang') || 'zh-CN';
        const LEAGUES = createLeagues(t);
        const STALLS = createStallDefinitions(t);

        function t(key) {
            return (I18N[currentLang] && I18N[currentLang][key]) || (I18N['zh-CN'][key]) || key;
        }

        function applyI18n() {
            // Update all data-i18n elements.
            document.querySelectorAll('[data-i18n]').forEach(el => {
                const key = el.getAttribute('data-i18n');
                const text = t(key);
                if (text) el.innerHTML = text;
            });
            // Update placeholders.
            document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
                const key = el.getAttribute('data-i18n-placeholder');
                const text = t(key);
                if (text) el.placeholder = text;
            });
        }

        // Apply the selected language immediately on page load.
        applyI18n();

        // ==================== Configuration ====================
        const API_BASE = (
            window.MARKET3D_API_BASE ||
            `${window.location.protocol}//${window.location.hostname}:5001/api`
        ).replace(/\/+$/, '');
        const PROGRESS_API_URL = `${window.location.origin}/metaverse/api/market3d_progress.php`;
        const XP_STORAGE_KEY = 'market3d_xp_store_v1';
        const VOCABULARY_COMPLETION_XP = 20;

        // ==================== User system ====================
        let currentUser = null;
        let leaderboardData = [];
        let serverProgressAvailable = null;
        function getUserLeague(totalXP) {
            for (let i = LEAGUES.length - 1; i >= 0; i--) {
                if (totalXP >= LEAGUES[i].min_xp) {
                    return LEAGUES[i];
                }
            }
            return LEAGUES[0];
        }

        function normalizeUsername(name) {
            const trimmed = (name || '').toString().trim();
            return trimmed.length ? trimmed : 'Guest';
        }

        function loadXpStore() {
            const raw = localStorage.getItem(XP_STORAGE_KEY);
            if (!raw) return {};
            try {
                const data = JSON.parse(raw);
                return data && typeof data === 'object' ? data : {};
            } catch (e) {
                return {};
            }
        }

        function saveXpStore(store) {
            localStorage.setItem(XP_STORAGE_KEY, JSON.stringify(store));
        }

        async function requestServerProgress(action, payload = {}) {
            const response = await fetch(PROGRESS_API_URL, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, ...payload })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.success) {
                throw new Error(data.error || `Progress API returned HTTP ${response.status}`);
            }
            serverProgressAvailable = true;
            return data;
        }

        function applyServerProgress(username, data) {
            if (!username || !data) return;

            const store = loadXpStore();
            store[username] = {
                total_xp: Number(data.total_xp) || 0,
                week_xp: Number(data.week_xp) || 0,
                updated_at: data.updated_at || Date.now(),
                completed_items: data.completed_items && typeof data.completed_items === 'object'
                    ? data.completed_items
                    : {}
            };
            saveXpStore(store);

            if (currentUser && currentUser.username === username) {
                currentUser.user_id = data.user_id ?? currentUser.user_id;
                currentUser.total_xp = store[username].total_xp;
                currentUser.week_xp = store[username].week_xp;
                currentUser.league_key = getUserLeague(currentUser.total_xp).name_key;
            }
        }

        function buildLocalCompletionMigration(username) {
            const completedItems = getCompletedItemsForUser(username);
            const migrationItems = [];

            Object.entries(STALLS).forEach(([stallKey, stall]) => {
                (stall.words || []).forEach((word) => {
                    const completionKey = buildCompletionKey(stallKey, word);
                    const completion = completionKey ? completedItems[completionKey] : null;
                    if (!completion) return;

                    migrationItems.push({
                        completion_key: completionKey,
                        stall_key: stallKey,
                        text: word.text || '',
                        jyutping: word.jyutping || '',
                        meaning: word.meaning || '',
                        completed_at: Number(completion.completed_at) || Date.now()
                    });
                });
            });

            return migrationItems;
        }

        async function syncUserProgress(username) {
            if (!username || username === 'Guest') return false;

            const localRecord = ensureUserRecord(username);
            try {
                let data = await requestServerProgress('get_progress');
                const localHasProgress = (localRecord.total_xp || 0) > 0
                    || Object.keys(localRecord.completed_items || {}).length > 0;
                const serverIsEmpty = (data.total_xp || 0) === 0 && (data.words_learned || 0) === 0;
                if (!data.has_server_progress || (serverIsEmpty && localHasProgress)) {
                    data = await requestServerProgress('migrate_local', {
                        total_xp: localRecord.total_xp || 0,
                        week_xp: localRecord.week_xp || 0,
                        completed_items: buildLocalCompletionMigration(username)
                    });
                }
                applyServerProgress(username, data);
                return true;
            } catch (error) {
                serverProgressAvailable = false;
                console.warn('Server progress unavailable; using local progress fallback.', error);
                return false;
            }
        }

        function ensureUserRecord(username) {
            const store = loadXpStore();
            let updated = false;
            if (!store[username] || typeof store[username] !== 'object') {
                store[username] = { total_xp: 0, week_xp: 0, updated_at: Date.now(), completed_items: {} };
                updated = true;
            }
            if (typeof store[username].total_xp !== 'number') {
                store[username].total_xp = Number(store[username].total_xp) || 0;
                updated = true;
            }
            if (typeof store[username].week_xp !== 'number') {
                store[username].week_xp = Number(store[username].week_xp) || 0;
                updated = true;
            }
            if (!store[username].completed_items || typeof store[username].completed_items !== 'object') {
                store[username].completed_items = {};
                updated = true;
            }
            if (!store[username].updated_at) {
                store[username].updated_at = Date.now();
                updated = true;
            }
            if (updated) {
                saveXpStore(store);
            }
            return store[username];
        }

        function buildCompletionKey(stallKey, word) {
            if (!stallKey || !word) return null;
            return [
                stallKey,
                (word.text || '').trim(),
                (word.jyutping || '').trim()
            ].join('::');
        }

        function getCompletedItemCount(username) {
            const record = ensureUserRecord(username);
            return Object.keys(record.completed_items || {}).length;
        }

        function hasCompletedItem(username, completionKey) {
            if (!username || !completionKey) return false;
            const record = ensureUserRecord(username);
            return Boolean(record.completed_items && record.completed_items[completionKey]);
        }

        function markItemCompleted(username, completionKey) {
            if (!username || !completionKey) return false;

            const store = loadXpStore();
            const record = store[username] || ensureUserRecord(username);
            record.completed_items = record.completed_items && typeof record.completed_items === 'object'
                ? record.completed_items
                : {};

            if (record.completed_items[completionKey]) {
                return false;
            }

            record.completed_items[completionKey] = {
                completed_at: Date.now()
            };
            record.updated_at = Date.now();
            store[username] = record;
            saveXpStore(store);
            return true;
        }

        function syncWordsLearnedFromStore(username) {
            wordsLearned = username ? getCompletedItemCount(username) : 0;
            const wordsLearnedEl = document.getElementById('wordsLearned');
            if (wordsLearnedEl) {
                wordsLearnedEl.textContent = wordsLearned;
            }
        }

        function getCompletedItemsForUser(username) {
            if (!username) return {};
            const record = ensureUserRecord(username);
            return record.completed_items && typeof record.completed_items === 'object'
                ? record.completed_items
                : {};
        }

        function escapeHtml(value) {
            return String(value ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function buildLearnedWordsGroups(username) {
            const completedItems = getCompletedItemsForUser(username);
            const groups = [];
            const seenKeys = new Set();

            Object.entries(STALLS).forEach(([stallKey, stall]) => {
                const items = [];
                (stall.words || []).forEach((word) => {
                    const completionKey = buildCompletionKey(stallKey, word);
                    if (!completionKey || seenKeys.has(completionKey) || !completedItems[completionKey]) {
                        return;
                    }

                    seenKeys.add(completionKey);
                    items.push({
                        text: word.text || '',
                        jyutping: word.jyutping || '',
                        meaning: word.meaning || ''
                    });
                });

                if (items.length) {
                    groups.push({
                        stallKey,
                        stallName: stall.name || stallKey,
                        items
                    });
                }
            });

            return groups;
        }

        function renderLearnedWordsModal() {
            const listEl = document.getElementById('learnedWordsList');
            const summaryEl = document.getElementById('learnedWordsSummary');
            if (!listEl || !summaryEl) return;

            if (!currentUser || !currentUser.username) {
                summaryEl.textContent = 'Sign in to view learned words.';
                listEl.innerHTML = '<div class="learned-words-empty">No learned vocabulary available.</div>';
                return;
            }

            const groups = buildLearnedWordsGroups(currentUser.username);
            const total = groups.reduce((sum, group) => sum + group.items.length, 0);
            summaryEl.textContent = `${total} item${total === 1 ? '' : 's'} completed`;

            if (!groups.length) {
                listEl.innerHTML = '<div class="learned-words-empty">No learned vocabulary yet.</div>';
                return;
            }

            listEl.innerHTML = groups.map((group) => `
                <section class="learned-words-group">
                    <div class="learned-words-group-title">
                        <span>${escapeHtml(group.stallName)}</span>
                        <span class="learned-words-group-count">${group.items.length}</span>
                    </div>
                    <div class="learned-words-group-items">
                        ${group.items.map((item) => `
                            <div class="learned-word-item">
                                <div class="learned-word-text">${escapeHtml(item.text)}</div>
                                <div class="learned-word-meta">${escapeHtml(item.jyutping)}${item.meaning ? ` - ${escapeHtml(item.meaning)}` : ''}</div>
                            </div>
                        `).join('')}
                    </div>
                </section>
            `).join('');
        }

        function isLearnedWordsModalOpen() {
            const modal = document.getElementById('learnedWordsModal');
            return Boolean(modal && modal.classList.contains('show'));
        }

        function openLearnedWordsModal() {
            const modal = document.getElementById('learnedWordsModal');
            if (!modal) return;
            renderLearnedWordsModal();
            modal.classList.add('show');
        }

        function closeLearnedWordsModal() {
            const modal = document.getElementById('learnedWordsModal');
            if (!modal) return;
            modal.classList.remove('show');
        }

        function hashToColor(name) {
            let hash = 0;
            for (let i = 0; i < name.length; i++) {
                hash = name.charCodeAt(i) + ((hash << 5) - hash);
            }
            const hue = Math.abs(hash) % 360;
            return `hsl(${hue}, 70%, 55%)`;
        }

        function buildCurrentUser(username) {
            const record = ensureUserRecord(username);
            return {
                user_id: username,
                username,
                total_xp: record.total_xp || 0,
                week_xp: record.week_xp || 0,
                avatar_color: hashToColor(username),
                league_key: getUserLeague(record.total_xp || 0).name_key
            };
        }

        // Local user login
        async function loginUser(username) {
            const normalized = normalizeUsername(username);
            currentUser = buildCurrentUser(normalized);
            localStorage.setItem('cantonese_user_id', normalized);
            localStorage.setItem('cantonese_username', normalized);
            await syncUserProgress(normalized);
            updateUserUI();
            return { success: true, user_id: currentUser.user_id, user: currentUser };
        }

        async function registerUser(username) {
            return await loginUser(username);
        }

        async function loadUserInfo() {
            const username = localStorage.getItem('cantonese_username');
            if (username) {
                currentUser = buildCurrentUser(username);
                await syncUserProgress(username);
                updateUserUI();
                return true;
            }
            const userId = localStorage.getItem('cantonese_user_id');
            if (!userId) return false;
            
            try {
                const response = await fetch(`${API_BASE}/user/${userId}`);
                const data = await response.json();
                if (data.success) {
                    currentUser = data.user;
                    updateUserUI();
                    return true;
                }
            } catch (error) {
                console.error('Unable to load the saved Market3D user record.', error);
            }
            return false;
        }

        function updateUserUI() {
            if (!currentUser) return;
            
            document.getElementById('userName').textContent = currentUser.username;
            document.getElementById('userXP').textContent = currentUser.total_xp || 0;
            
            const avatar = document.getElementById('userAvatar');
            avatar.textContent = currentUser.username.charAt(0).toUpperCase();
            const avatarColor = currentUser.avatar_color || hashToColor(currentUser.username);
            avatar.style.background = avatarColor;
            currentUser.avatar_color = avatarColor;
            syncWordsLearnedFromStore(currentUser.username);
        }

        async function addXP(xpEarned, score = 0) {
            if (!currentUser || !currentUser.username) return;

            const username = currentUser.username;
            const prevLeagueKey = currentUser.league_key;

            if (serverProgressAvailable !== false && username !== 'Guest') {
                try {
                    const data = await requestServerProgress('add_xp', {
                        xp: xpEarned,
                        score,
                        reason: 'millionaire_quiz'
                    });
                    applyServerProgress(username, data);
                    updateUserUI();
                    if (data.awarded_xp > 0) {
                        showXPPopup(data.awarded_xp);
                    }
                    if (prevLeagueKey && prevLeagueKey !== currentUser.league_key) {
                        showLeagueUp(getUserLeague(currentUser.total_xp));
                    }
                    return data;
                } catch (error) {
                    serverProgressAvailable = false;
                    console.warn('Server XP update failed; using local fallback.', error);
                }
            }

            const store = loadXpStore();
            const record = store[username] || { total_xp: 0, week_xp: 0 };
            record.total_xp = Math.max(0, (record.total_xp || 0) + xpEarned);
            record.week_xp = Math.max(0, (record.week_xp || 0) + xpEarned);
            record.updated_at = Date.now();
            store[username] = record;
            saveXpStore(store);

            currentUser.total_xp = record.total_xp;
            currentUser.week_xp = record.week_xp;
            currentUser.league_key = getUserLeague(record.total_xp).name_key;
            updateUserUI();
            showXPPopup(xpEarned);

            if (prevLeagueKey && prevLeagueKey !== currentUser.league_key) {
                showLeagueUp(getUserLeague(record.total_xp));
            }
            return;
        }

        async function completeVocabularyProgress(stallKey, word, completionKey, score) {
            if (!currentUser || !currentUser.username || !stallKey || !word || !completionKey) return;

            const username = currentUser.username;
            const prevLeagueKey = currentUser.league_key;

            if (serverProgressAvailable !== false && username !== 'Guest') {
                try {
                    const data = await requestServerProgress('complete_item', {
                        completion_key: completionKey,
                        stall_key: stallKey,
                        text: word.text || '',
                        jyutping: word.jyutping || '',
                        meaning: word.meaning || ''
                    });
                    applyServerProgress(username, data);
                    updateUserUI();
                    if (isLearnedWordsModalOpen()) {
                        renderLearnedWordsModal();
                    }

                    if (data.already_completed) {
                        const message = 'Already completed - no extra XP awarded';
                        console.log(message, { user: username, completionKey });
                        showStatus(message, 'info');
                    } else if (data.awarded_xp > 0) {
                        showXPPopup(data.awarded_xp);
                        if (prevLeagueKey && prevLeagueKey !== currentUser.league_key) {
                            showLeagueUp(getUserLeague(currentUser.total_xp));
                        }
                    }
                    return;
                } catch (error) {
                    serverProgressAvailable = false;
                    console.warn('Server completion update failed; using local fallback.', error);
                }
            }

            if (hasCompletedItem(username, completionKey)) {
                const message = 'Already completed - no extra XP awarded';
                console.log(message, { user: username, completionKey });
                showStatus(message, 'info');
                syncWordsLearnedFromStore(username);
                if (isLearnedWordsModalOpen()) {
                    renderLearnedWordsModal();
                }
                return;
            }

            if (markItemCompleted(username, completionKey)) {
                syncWordsLearnedFromStore(username);
                if (isLearnedWordsModalOpen()) {
                    renderLearnedWordsModal();
                }

                const store = loadXpStore();
                const record = store[username] || ensureUserRecord(username);
                record.total_xp = Math.max(0, (record.total_xp || 0) + VOCABULARY_COMPLETION_XP);
                record.week_xp = Math.max(0, (record.week_xp || 0) + VOCABULARY_COMPLETION_XP);
                record.updated_at = Date.now();
                store[username] = record;
                saveXpStore(store);

                currentUser.total_xp = record.total_xp;
                currentUser.week_xp = record.week_xp;
                currentUser.league_key = getUserLeague(record.total_xp).name_key;
                updateUserUI();
                showXPPopup(VOCABULARY_COMPLETION_XP);
                if (prevLeagueKey && prevLeagueKey !== currentUser.league_key) {
                    showLeagueUp(getUserLeague(record.total_xp));
                }
            }
        }

        function showXPPopup(xp) {
            const popup = document.createElement('div');
            popup.className = 'xp-popup';
            popup.textContent = `+${xp} XP`;
            document.body.appendChild(popup);
            setTimeout(() => popup.remove(), 1500);
        }

        function showLeagueUp(league) {
            document.getElementById('leagueUpIcon').textContent = league.icon;
            document.getElementById('leagueUpName').textContent = league.name;
            document.getElementById('leagueUpModal').classList.add('show');
        }


        async function loadLeaderboard() {
            if (serverProgressAvailable !== false) {
                try {
                    const data = await requestServerProgress('leaderboard');
                    leaderboardData = (data.leaderboard || []).map((player) => ({
                        ...player,
                        avatar_color: hashToColor(player.username)
                    }));
                    renderLeaderboard();
                    return;
                } catch (error) {
                    serverProgressAvailable = false;
                    console.warn('Server leaderboard unavailable; using local fallback.', error);
                }
            }

            const store = loadXpStore();
            if (currentUser && currentUser.username) {
                ensureUserRecord(currentUser.username);
            }

            leaderboardData = Object.keys(store).map((username) => {
                const record = store[username] || {};
                return {
                    user_id: username,
                    username,
                    total_xp: record.total_xp || 0,
                    avatar_color: hashToColor(username)
                };
            });

            leaderboardData.sort((a, b) => {
                if (b.total_xp !== a.total_xp) return b.total_xp - a.total_xp;
                return a.username.localeCompare(b.username);
            });

            renderLeaderboard();
        }

        function renderLeaderboard() {
            const list = document.getElementById('leaderboardList');
            list.innerHTML = '';

            leaderboardData.forEach((player, index) => {
                const isCurrentUser = currentUser && player.user_id === currentUser.user_id;
                const rankClass = index === 0 ? 'gold' : index === 1 ? 'silver' : index === 2 ? 'bronze' : 'normal';
                
                list.innerHTML += `
                    <div class="leaderboard-item ${isCurrentUser ? 'current-user' : ''}">
                        <div class="rank-badge ${rankClass}">${index + 1}</div>
                        <div class="player-avatar" style="background: ${player.avatar_color}">${player.username.charAt(0).toUpperCase()}</div>
                        <div class="player-info">
                            <div class="player-name">${player.username}</div>
                        </div>
                        <div class="player-xp">${player.total_xp} XP</div>
                    </div>
                `;
            });

            if (leaderboardData.length === 0) {
                list.innerHTML = `<div style="text-align: center; color: rgba(255,255,255,0.5); padding: 40px;">${t('no_ranking')}</div>`;
            }
        }

        // Global helpers used by inline HTML onclick handlers
        window.openLeaderboard = async function() {
            await loadLeaderboard();
            document.getElementById('leaderboardModal').classList.add('show');
        };

        window.closeLeaderboard = function() {
            document.getElementById('leaderboardModal').classList.remove('show');
        };

        window.closeLeagueUp = function() {
            document.getElementById('leagueUpModal').classList.remove('show');
        };

        window.openLearnedWordsModal = function() {
            openLearnedWordsModal();
        };

        window.closeLearnedWordsModal = function() {
            closeLearnedWordsModal();
        };

        // Login screen event handlers
        function setupLoginEvents() {
            const loginScreen = document.getElementById('loginScreen');
            const usernameInput = document.getElementById('usernameInput');
            const loginBtn = document.getElementById('loginBtn');
            const registerBtn = document.getElementById('registerBtn');
            const loginError = document.getElementById('loginError');

            loginBtn.addEventListener('click', async () => {
                const username = usernameInput.value.trim();
                if (!username) {
                    loginError.textContent = t('enter_username');
                    return;
                }
                loginError.textContent = '';
                const result = await loginUser(username);
                if (result.success) {
                    loginScreen.classList.add('hidden');
                    document.getElementById('loadingScreen').classList.remove('hidden');
                    startLoading();
                } else {
                    loginError.textContent = result.error || t('login_fail');
                }
            });

            registerBtn.addEventListener('click', async () => {
                const username = usernameInput.value.trim();
                if (!username) {
                    loginError.textContent = t('enter_username');
                    return;
                }
                if (username.length < 2) {
                    loginError.textContent = t('username_min');
                    return;
                }
                loginError.textContent = '';
                const result = await registerUser(username);
                if (result.success) {
                    loginScreen.classList.add('hidden');
                    document.getElementById('loadingScreen').classList.remove('hidden');
                    startLoading();
                } else {
                    loginError.textContent = result.error || t('register_fail');
                }
            });

            usernameInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    loginBtn.click();
                }
            });
        }

        // Language selection
        window.chooseLang = function(lang) {
            currentLang = lang;
            localStorage.setItem('cantonese_lang', lang);
            applyI18n();
            // Hide the language selection screen.
            document.getElementById('langSelectScreen').classList.add('hidden');
            // Start loading the experience.
            initUserSystem();
        };

        // Initialize after the user picks a language.
        async function initUserSystem() {
            const startMarket3D = async () => {
                let username = '';
                try {
                    // Prefer the authenticated platform account when users switch logins.
                    username = await MetaverseAPI.user.getUsername();
                } catch (e) {
                    console.error('Unable to load the authenticated Metaverse username.', e);
                    document.getElementById('langSelectScreen').classList.remove('hidden');
                    document.querySelector('.lang-select-subtitle').textContent = currentLang === 'zh-CN'
                        ? '无法读取登入用户，请重新登入。'
                        : 'Unable to load the signed-in user. Please sign in again.';
                    return;
                }

                if (!username || !username.toString().trim()) {
                    console.error('The authenticated Metaverse session did not return a username.');
                    document.getElementById('langSelectScreen').classList.remove('hidden');
                    return;
                }

                username = normalizeUsername(username);
                localStorage.setItem('metaverse_username', username);
                localStorage.setItem('cantonese_username', username);
                localStorage.setItem('username', username);

                let result = { success: false };
                try {
                    result = await loginUser(username);
                    if (!result.success) {
                        result = await registerUser(username);
                    }
                } catch (e) {
                    console.warn('Market3D user sync failed, continuing as guest.', e);
                }

                if (result && result.success && result.user) {
                    currentUser = result.user;
                } else {
                    currentUser = buildCurrentUser(username);
                }
                updateUserUI();

                document.getElementById('loginScreen').classList.add('hidden');
                document.getElementById('loadingScreen').classList.remove('hidden');
                startLoading();
            };

            try {
                await MetaverseAPI.initializeApp(startMarket3D, 'main');
            } catch (e) {
                console.error('Metaverse session initialization failed.', e);
                document.getElementById('langSelectScreen').classList.remove('hidden');
            }
        }


        // Scene state must be explicitly declared in ES modules.
        let scene, camera, renderer, cssRenderer, controls;
        let player = { velocity: new THREE.Vector3() };
        let moveForward = false, moveBackward = false, moveLeft = false, moveRight = false;
        let stallMeshes = [];
        let nearbyStall = null;
        let currentStall = null;
        let currentWordIndex = 0;
        let wordsLearned = 0;
        let isPointerLocked = false;


        let pedestrians = [];
        let stallOwners = [];


        let mediaRecorder = null;
        let audioChunks = [];
        let recordedBlob = null;
        let isRecording = false;

        // TTS
        let isSpeaking = false;
        let availableVoices = [];
        let worldObstacles = [];
        let millionaireRoomSet = {
            group: null,
            stageRingOuter: null,
            stageRingInner: null,
            haloRing: null,
            haloRingInner: null,
            centerLogoTower: null,
            kioskGlowFront: null,
            kioskGlowBack: null,
            leftArch: null,
            rightArch: null,
            logoGlow: null,
            hostNPC: null,
            hostBaseY: 0.24,
            hostBaseRotation: 0,
            cameraPosition: new THREE.Vector3(25.05, 3.25, 11.8),
            cameraTarget: new THREE.Vector3(25.0, 1.9, -1.4),
        };


        // ==================== Scene setup ====================
        function init() {

            scene = new THREE.Scene();
            scene.background = new THREE.Color(0x1a1a2e);
            scene.fog = new THREE.Fog(0x1a1a2e, 10, 50);


            camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
            camera.position.set(-10, CONFIG.PLAYER_HEIGHT, 11);


            renderer = new THREE.WebGLRenderer({ 
                canvas: document.getElementById('threeCanvas'),
                antialias: true 
            });
            renderer.setSize(window.innerWidth, window.innerHeight);
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
            renderer.shadowMap.enabled = false;


            cssRenderer = new CSS3DRenderer();
            cssRenderer.setSize(window.innerWidth, window.innerHeight);
            cssRenderer.domElement.style.position = 'absolute';
            cssRenderer.domElement.style.top = '0';
            cssRenderer.domElement.style.left = '0';
            cssRenderer.domElement.style.pointerEvents = 'none';
            document.getElementById('css3dContainer').appendChild(cssRenderer.domElement);


            controls = new PointerLockControls(camera, document.body);
            controls.pointerSpeed = 0.05;
            // Lock vertical camera movement for a smoother demo experience.
            controls.minPolarAngle = Math.PI * 0.5;
            controls.maxPolarAngle = Math.PI * 0.5;
            
            controls.addEventListener('lock', () => {
                isPointerLocked = true;
                document.querySelector('.controls-hint').style.opacity = '0.5';
                document.getElementById('crosshair').classList.add('show');
            });
            
            controls.addEventListener('unlock', () => {
                isPointerLocked = false;
                document.querySelector('.controls-hint').style.opacity = '1';
                document.getElementById('crosshair').classList.remove('show');
            });


            document.getElementById('gameContainer').addEventListener('click', (e) => {
                if (document.getElementById('practiceModal').classList.contains('show')) return;
                if (mState.active) return;
                if (!isPointerLocked) {
                    controls.lock();
                }
            });


            const raycaster = new THREE.Raycaster();
            const screenCenter = new THREE.Vector2(0, 0);
            document.addEventListener('click', (e) => {
                if (!isPointerLocked || !videoScreenMesh) return;
                if (document.getElementById('practiceModal').classList.contains('show')) return;
                if (mState.active) return;

                raycaster.setFromCamera(screenCenter, camera);

                const targets = isVideoPlaying
                    ? scene.children.filter(c => c.isGroup && c.position.x === VIDEO_WALL_POS.x)
                    : [videoScreenMesh];
                const hits = raycaster.intersectObjects(targets, true);
                if (hits.length > 0 && hits[0].distance < 80) {
                    toggleVideoInScene();
                }
            });


            createLights();
            createWalls();
            createMarketStructure();
            createDecorations();
            createVideoWall();
            createChallengeZoneEntrance();
            createMillionaireRoomSet();


            loadGLBModels().then(() => {

            }).catch(err => {
                console.warn('GLB loading failed, using fallback geometry.', err);

                createGroundFallback();
                createStallsFallback();
                createNPCsFallback();
            });


            window.addEventListener('resize', onWindowResize);
            window.addEventListener('resize', resizeMillionaireStage);
            document.addEventListener('keydown', onKeyDown);
            document.addEventListener('keyup', onKeyUp);


            loadVoices();
            if (speechSynthesis.onvoiceschanged !== undefined) {
                speechSynthesis.onvoiceschanged = loadVoices;
            }


            setTimeout(() => {
                document.getElementById('loadingScreen').classList.add('hidden');
            }, 1500);


            animate();
            updateMinimap();
        }


        // ==================== Lighting ====================
        function createLights() {

            const ambientLight = new THREE.AmbientLight(0xffffff, 0.68);
            scene.add(ambientLight);


            const mainLight = new THREE.DirectionalLight(0xfff2dd, 0.82);
            mainLight.position.set(12, 22, 10);
            scene.add(mainLight);


            const centerLight = new THREE.PointLight(0xff6633, 1.35, 32);
            centerLight.position.set(0, 4, 0);
            scene.add(centerLight);


            const challengeFill = new THREE.PointLight(0x7fd6ff, 1.0, 28);
            challengeFill.position.set(25, 5.8, 0);
            scene.add(challengeFill);
        }


        function makeStallAwningOpaque(stallGroup) {
            stallGroup.traverse((child) => {
                if (!child.isMesh || child.name.toLowerCase() !== 'awning') return;

                const makeOpaque = (material) => {
                    const opaqueMaterial = material.clone();
                    opaqueMaterial.transparent = false;
                    opaqueMaterial.opacity = 1;
                    opaqueMaterial.depthWrite = true;
                    opaqueMaterial.needsUpdate = true;
                    return opaqueMaterial;
                };

                child.material = Array.isArray(child.material)
                    ? child.material.map(makeOpaque)
                    : makeOpaque(child.material);
            });
        }

        const USE_OPTIONAL_FRUIT_MODEL = false;

        function createProceduralFruitModel() {
            const group = new THREE.Group();
            const colors = [0xe53935, 0xfb8c00, 0xfdd835, 0x43a047];
            const xPositions = [-1.2, -0.4, 0.4, 1.2];

            xPositions.forEach((x, index) => {
                const basket = new THREE.Mesh(
                    new THREE.BoxGeometry(0.62, 0.15, 0.52),
                    new THREE.MeshStandardMaterial({ color: 0x8b7355, roughness: 0.85 })
                );
                basket.position.set(x, 0.08, 0);
                group.add(basket);

                for (let itemIndex = 0; itemIndex < 5; itemIndex++) {
                    const fruit = new THREE.Mesh(
                        new THREE.SphereGeometry(0.1, 10, 10),
                        new THREE.MeshStandardMaterial({ color: colors[index], roughness: 0.7 })
                    );
                    fruit.position.set(
                        x + ((itemIndex % 3) - 1) * 0.13,
                        0.2 + Math.floor(itemIndex / 3) * 0.12,
                        (itemIndex % 2 ? 1 : -1) * 0.1
                    );
                    group.add(fruit);
                }
            });

            return group;
        }

        function loadFruitDisplayModel() {
            return USE_OPTIONAL_FRUIT_MODEL
                ? loadGLB('lowpoly_fruits__vegetables')
                : Promise.resolve(createProceduralFruitModel());
        }

        // ==================== GLB model loading ====================
        async function loadGLBModels() {
            let glbLoaded = 0;
            let glbFailed = 0;
            const stallDefs = {
                vegetable: { pos: STALLS.vegetable.position, color: STALLS.vegetable.color },
                meat:      { pos: STALLS.meat.position,      color: STALLS.meat.color },
                fish:      { pos: STALLS.fish.position,      color: STALLS.fish.color },
                fruit:     { pos: STALLS.fruit.position,     color: STALLS.fruit.color },
                bbq:       { pos: STALLS.bbq.position,       color: STALLS.bbq.color },
            };


            // Use the procedural floor consistently; ground.glb contains an unwanted strip mesh.
            createGroundFallback();


            try {
                const beam = await loadGLB('exit_beam');
                scene.add(beam);
                glbLoaded++;
            } catch (e) {
                console.warn('exit_beam.glb load failed.', e);
                glbFailed++;
            }


            for (const [key, def] of Object.entries(stallDefs)) {
                try {
                    const stall = await loadGLB('stall_' + key);
                    makeStallAwningOpaque(stall);
                    stall.position.set(def.pos.x, 0, def.pos.z);
                    if (STALLS[key].stallRotation !== undefined) stall.rotation.y = STALLS[key].stallRotation;
                    stall.userData = { stallKey: key, ...STALLS[key] };
                    scene.add(stall);
                    stallMeshes.push(stall);


                    addStallDynamicElements(stall, STALLS[key], key);
                    glbLoaded++;
                } catch (e) {
                    console.warn('stall_' + key + '.glb load failed, using fallback stall.', e);
                    glbFailed++;
                    const fallback = createStallMesh(STALLS[key], key);
                    fallback.position.set(def.pos.x, 0, def.pos.z);
                    if (STALLS[key].stallRotation !== undefined) fallback.rotation.y = STALLS[key].stallRotation;
                    fallback.userData = { stallKey: key, ...STALLS[key] };
                    scene.add(fallback);
                    stallMeshes.push(fallback);
                }
            }


            for (const [key, stall] of Object.entries(STALLS)) {
                const ox = stall.position.x + (stall.ownerOffset ? stall.ownerOffset.x : 0);
                const oz = stall.position.z + (stall.ownerOffset ? stall.ownerOffset.z : -1.5);
                const oRot = stall.ownerRotation !== undefined ? stall.ownerRotation : 0;
                try {
                    const npc = await loadGLB('waiter');
                    npc.scale.set(1.3, 1.3, 1.3);
                    npc.position.set(ox, 0, oz);
                    npc.rotation.y = oRot;
                    npc.userData = {
                        stallKey: key,
                        bobTimer: Math.random() * Math.PI * 2,
                        baseRotation: oRot
                    };
                    scene.add(npc);
                    stallOwners.push(npc);
                    glbLoaded++;
                } catch (e) {
                    console.warn('Howard_ShopOwner.glb load failed, using fallback NPC.', e);
                    glbFailed++;
                    const owner = createStallOwnerMesh(stall.color);
                    owner.position.set(ox, 0, oz);
                    owner.rotation.y = oRot;
                    owner.userData = {
                        stallKey: key,
                        bobTimer: Math.random() * Math.PI * 2,
                        baseRotation: oRot
                    };
                    scene.add(owner);
                    stallOwners.push(owner);
                }
            }

            console.log(`GLB loading finished: ${glbLoaded} loaded, ${glbFailed} failed.`);
            if (glbFailed > 0 && glbLoaded === 0) {
                console.warn('All GLB assets failed to load, using procedural fallback only.');
            }
        }


        function addStallDynamicElements(stallGroup, stall, key) {

            const signBoard = createStallSign(stall.name, stall.icon, stall.color);
            signBoard.position.set(0, 3.2, 0);
            stallGroup.add(signBoard);


            const glowLight = new THREE.PointLight(0xffcc00, 0.5, 5);
            glowLight.position.set(0, 2.3, 0);
            stallGroup.add(glowLight);


            createPriceTags(stallGroup, key);


            if (key === 'fruit') {
                try {

                    stallGroup.updateMatrixWorld(true);


                    const toRemove = [];
                    stallGroup.traverse(child => {
                        if (!child.isMesh) return;
                        const localPos = new THREE.Vector3();
                        child.getWorldPosition(localPos);
                        stallGroup.worldToLocal(localPos);
                        if (localPos.y > 0.8 && localPos.y < 2.0) {
                            const box = new THREE.Box3().setFromObject(child);
                            const sz = box.getSize(new THREE.Vector3());
                            const isSupportPole = sz.y >= 1.2 && sz.x <= 0.3 && sz.z <= 0.3;
                            if (sz.x * sz.y * sz.z < 0.5 && !isSupportPole) {
                                toRemove.push(child);
                            }
                        }
                    });
                    toRemove.forEach(obj => { if (obj.parent) obj.parent.remove(obj); });


                    loadFruitDisplayModel().then(fruitModel => {
                        const box = new THREE.Box3().setFromObject(fruitModel);
                        const size = box.getSize(new THREE.Vector3());

                        const targetW = 3.6;
                        const targetD = 1.6;
                        const scale = Math.min(targetW / size.x, targetD / size.z);
                        fruitModel.scale.set(scale, scale, scale);

                        const scaledBox = new THREE.Box3().setFromObject(fruitModel);
                        const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

                        fruitModel.position.set(
                            -scaledCenter.x,
                            1.0 - scaledBox.min.y,
                            -scaledCenter.z
                        );

                        stallGroup.add(fruitModel);
                        console.log('Lowpoly fruit model attached to the fruit stall.');
                    }).catch(e => {
                        console.warn('lowpoly_fruits__vegetables.glb load failed.', e);
                    });
                } catch (fruitErr) {
                    console.warn('Fruit model processing failed, but stall loading continues.', fruitErr);
                }
            }
        }


        // ==================== Ground ====================
        function createGroundFallback() {

            const groundW = 48;  // x range
            const groundD = 28;  // z range
            const groundGeometry = new THREE.PlaneGeometry(groundW, groundD);
            const groundMaterial = new THREE.MeshStandardMaterial({ 
                color: 0x2a2a2a,
                roughness: 0.9,
                metalness: 0.1
            });
            const ground = new THREE.Mesh(groundGeometry, groundMaterial);
            ground.rotation.x = -Math.PI / 2;
            ground.position.set(10, 0, 0);
            scene.add(ground);


            const gridSize = 4;
            for (let x = -12; x < 14; x += gridSize) {
                for (let z = -12; z < 12; z += gridSize) {
                    if ((Math.floor(x / gridSize) + Math.floor(z / gridSize)) % 2 === 0) {
                        const tile = new THREE.Mesh(
                            new THREE.PlaneGeometry(gridSize - 0.2, gridSize - 0.2),
                            new THREE.MeshStandardMaterial({ color: 0x3a3a3a })
                        );
                        tile.rotation.x = -Math.PI / 2;
                        tile.position.set(x + gridSize/2, 0.01, z + gridSize/2);
                        scene.add(tile);
                    }
                }
            }


            for (let x = 17; x < 33; x += gridSize) {
                for (let z = -12; z < 12; z += gridSize) {
                    const tile = new THREE.Mesh(
                        new THREE.PlaneGeometry(gridSize - 0.2, gridSize - 0.2),
                        new THREE.MeshStandardMaterial({ color: 0x10264a, emissive: 0x0a1d38, emissiveIntensity: 0.25 })
                    );
                    tile.rotation.x = -Math.PI / 2;
                    tile.position.set(x + gridSize/2, 0.01, z + gridSize/2);
                    scene.add(tile);
                }
            }
        }


        // ==================== Market walls and textures ====================
        function createWalls() {
            const wallHeight = 8;
            const wallThickness = 0.8;
            const wallMaterialBindings = [];



            

            function createHKWallTexture(type) {
                const canvas = document.createElement('canvas');
                canvas.width = 512;
                canvas.height = 512;
                const ctx = canvas.getContext('2d');

                const palette = [
                    { base: '#c8b9a0', shadow: '#b39f83', trim: '#d9ccb9' },
                    { base: '#d7c7b0', shadow: '#c4af92', trim: '#e7dccb' },
                    { base: '#beb09b', shadow: '#ab987f', trim: '#d5cab9' },
                    { base: '#e4d8c8', shadow: '#d1c0ab', trim: '#f1e9dc' }
                ];
                const colors = palette[type % palette.length];

                const grad = ctx.createLinearGradient(0, 0, 0, 512);
                grad.addColorStop(0, colors.trim);
                grad.addColorStop(1, colors.base);
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, 512, 512);

                ctx.fillStyle = 'rgba(255,255,255,0.14)';
                ctx.fillRect(0, 0, 512, 42);

                ctx.fillStyle = colors.shadow;
                [0, 170, 341].forEach((x) => {
                    ctx.fillRect(x, 0, 16, 512);
                });

                ctx.strokeStyle = 'rgba(114, 96, 74, 0.38)';
                ctx.lineWidth = 2;
                [128, 256, 384].forEach((y) => {
                    ctx.beginPath();
                    ctx.moveTo(0, y);
                    ctx.lineTo(512, y);
                    ctx.stroke();
                });

                const windowRows = [52, 188, 324];
                const windowCols = [42, 202, 362];
                windowRows.forEach((y) => {
                    windowCols.forEach((x) => {
                        ctx.fillStyle = '#44586f';
                        ctx.fillRect(x, y, 108, 72);
                        ctx.fillStyle = '#2b3c4d';
                        ctx.fillRect(x + 8, y + 8, 92, 56);
                        ctx.fillStyle = 'rgba(189, 214, 237, 0.18)';
                        ctx.fillRect(x + 14, y + 14, 34, 18);
                        ctx.fillStyle = '#6b7f95';
                        ctx.fillRect(x + 50, y + 8, 4, 56);
                        ctx.fillRect(x + 8, y + 34, 92, 4);
                    });
                });

                if (type === 0 || type === 2) {
                    ctx.fillStyle = '#b05771';
                    ctx.fillRect(34, 460, 124, 18);
                    ctx.fillStyle = '#71b8b0';
                    ctx.fillRect(198, 458, 148, 22);
                    ctx.fillStyle = '#d7c36b';
                    ctx.fillRect(380, 462, 96, 16);
                }

                const texture = new THREE.CanvasTexture(canvas);
                texture.wrapS = THREE.RepeatWrapping;
                texture.wrapT = THREE.RepeatWrapping;
                return texture;
            }


            function createChallengeWallTexture() {
                const canvas = document.createElement('canvas');
                canvas.width = 512;
                canvas.height = 512;
                const ctx = canvas.getContext('2d');

                const grad = ctx.createLinearGradient(0, 0, 512, 512);
                grad.addColorStop(0, '#23334f');
                grad.addColorStop(1, '#151d2f');
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, 512, 512);

                ctx.fillStyle = 'rgba(255,255,255,0.06)';
                [0, 128, 256, 384].forEach((x) => {
                    ctx.fillRect(x, 0, 18, 512);
                });

                ctx.strokeStyle = 'rgba(123, 161, 214, 0.28)';
                ctx.lineWidth = 2;
                [96, 208, 320, 432].forEach((y) => {
                    ctx.beginPath();
                    ctx.moveTo(0, y);
                    ctx.lineTo(512, y);
                    ctx.stroke();
                });

                ctx.fillStyle = 'rgba(101, 143, 214, 0.12)';
                for (let row = 0; row < 4; row++) {
                    for (let col = 0; col < 3; col++) {
                        const x = 44 + col * 150;
                        const y = 32 + row * 116;
                        ctx.fillRect(x, y, 96, 58);
                    }
                }

                const texture = new THREE.CanvasTexture(canvas);
                texture.wrapS = THREE.RepeatWrapping;
                texture.wrapT = THREE.RepeatWrapping;
                return texture;
            }

            function createWallMaterial(fallbackTexture, repeatX, repeatY, tint = 0xf5f2ed) {
                fallbackTexture.wrapS = THREE.RepeatWrapping;
                fallbackTexture.wrapT = THREE.RepeatWrapping;
                fallbackTexture.repeat.set(repeatX, repeatY);
                fallbackTexture.colorSpace = THREE.SRGBColorSpace;

                const material = new THREE.MeshStandardMaterial({
                    map: fallbackTexture,
                    color: 0xffffff,
                    roughness: 0.92,
                    metalness: 0.05
                });

                wallMaterialBindings.push({ material, repeatX, repeatY, tint });
                return material;
            }

            function applyWallTileTexture() {
                textureLoader.load(
                    WALL_TILE_TEXTURE_PATH,
                    (texture) => {
                        texture.wrapS = THREE.RepeatWrapping;
                        texture.wrapT = THREE.RepeatWrapping;
                        texture.colorSpace = THREE.SRGBColorSpace;
                        if (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) {
                            texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
                        }

                        wallMaterialBindings.forEach(({ material, repeatX, repeatY, tint }) => {
                            const tiledTexture = texture.clone();
                            tiledTexture.wrapS = THREE.RepeatWrapping;
                            tiledTexture.wrapT = THREE.RepeatWrapping;
                            tiledTexture.repeat.set(repeatX, repeatY);
                            tiledTexture.colorSpace = THREE.SRGBColorSpace;
                            tiledTexture.anisotropy = texture.anisotropy || 1;
                            tiledTexture.needsUpdate = true;

                            material.map = tiledTexture;
                            material.color.setHex(tint);
                            material.needsUpdate = true;
                        });
                    },
                    undefined,
                    (error) => {
                        console.warn('wall_tile_pattern.png load failed, using fallback wall materials.', error);
                    }
                );
            }

            function createDoorwayWallMaterial(baseColor = 0xd4c5b0, edgeColor = 0xbca98f, repeatX = 4, repeatY = 3, tint = 0xf4efe7) {
                const faceMaterial = new THREE.MeshStandardMaterial({
                    color: baseColor,
                    roughness: 0.94,
                    metalness: 0.02
                });
                const edgeMaterial = new THREE.MeshStandardMaterial({
                    color: edgeColor,
                    roughness: 0.96,
                    metalness: 0.01
                });
                const topMaterial = new THREE.MeshStandardMaterial({
                    color: 0xe7dccd,
                    roughness: 0.92,
                    metalness: 0.01
                });

                wallMaterialBindings.push({ material: edgeMaterial, repeatX, repeatY, tint });
                wallMaterialBindings.push({ material: faceMaterial, repeatX, repeatY, tint });

                return [
                    edgeMaterial,
                    edgeMaterial,
                    topMaterial,
                    topMaterial,
                    faceMaterial,
                    faceMaterial
                ];
            }
            

            const backWall = new THREE.Mesh(
                new THREE.BoxGeometry(48, wallHeight, wallThickness),
                createWallMaterial(createHKWallTexture(0), 6, 3)
            );
            backWall.position.set(10, wallHeight/2, -14);
            scene.add(backWall);
            registerWorldObstacle(10, -14, 24, wallThickness / 2);


            const leftWall = new THREE.Mesh(
                new THREE.BoxGeometry(wallThickness, wallHeight, 28),
                createWallMaterial(createHKWallTexture(2), 4, 3)
            );
            leftWall.position.set(-14, wallHeight/2, 0);
            scene.add(leftWall);
            registerWorldObstacle(-14, 0, wallThickness / 2, 14);


            const rightWall = new THREE.Mesh(
                new THREE.BoxGeometry(wallThickness, wallHeight, 28),
                createWallMaterial(createChallengeWallTexture(), 4, 3)
            );
            rightWall.position.set(34, wallHeight/2, 0);
            scene.add(rightWall);
            registerWorldObstacle(34, 0, wallThickness / 2, 14);
            

            const exitWidth = 4;
            const exitCenterX = -11.5;

            const fwL = new THREE.Mesh(
                new THREE.BoxGeometry(0.5, wallHeight, wallThickness),
                createDoorwayWallMaterial(0xd8ccba, 0xbeab8f, 1, 3)
            );
            fwL.position.set(-13.75, wallHeight/2, 14);
            scene.add(fwL);
            registerWorldObstacle(-13.75, 14, 0.25, wallThickness / 2);


            const fwR = new THREE.Mesh(
                new THREE.BoxGeometry(43.5, wallHeight, wallThickness),
                createDoorwayWallMaterial(0xd8ccba, 0xbeab8f, 6, 3)
            );
            fwR.position.set(12.25, wallHeight/2, 14);
            scene.add(fwR);
            registerWorldObstacle(12.25, 14, 21.75, wallThickness / 2);
            

            const exitBeam = new THREE.Mesh(
                new THREE.BoxGeometry(exitWidth + 1.1, 0.65, 0.9),
                new THREE.MeshStandardMaterial({ color: 0x8b4513 })
            );
            exitBeam.position.set(exitCenterX, wallHeight - 0.25, 13.7);
            scene.add(exitBeam);


            const dividerDoorWidth = 4;

            const divUp = new THREE.Mesh(
                new THREE.BoxGeometry(wallThickness, wallHeight, 12),
                createDoorwayWallMaterial(0xc8d1dd, 0xaab6c7, 4, 3, 0xf1f4f6)
            );
            divUp.position.set(16, wallHeight/2, -8);
            scene.add(divUp);
            registerWorldObstacle(16, -8, wallThickness / 2, 6);


            const divDown = new THREE.Mesh(
                new THREE.BoxGeometry(wallThickness, wallHeight, 12),
                createDoorwayWallMaterial(0xc8d1dd, 0xaab6c7, 4, 3, 0xf1f4f6)
            );
            divDown.position.set(16, wallHeight/2, 8);
            scene.add(divDown);
            registerWorldObstacle(16, 8, wallThickness / 2, 6);


            const divBeam = new THREE.Mesh(
                new THREE.BoxGeometry(1.0, 0.65, dividerDoorWidth + 1.1),
                new THREE.MeshStandardMaterial({ color: 0x8b4513 })
            );
            divBeam.position.set(16, wallHeight - 0.25, 0);
            scene.add(divBeam);


            createExitSign();
            

            createNeonSigns();
            applyWallTileTexture();
        }
        
        function createNeonSigns() {
            const signs = [
                { text: t('neon_mongkok'), color: 0xff3366, pos: [-5, 5, -13.5] },
                { text: t('neon_market'), color: 0x00ffcc, pos: [5, 5.5, -13.5] },
                { text: t('neon_fresh'), color: 0xffcc00, pos: [-13.5, 4, 5], rotY: Math.PI/2 }
            ];
            
            signs.forEach(sign => {
                const canvas = document.createElement('canvas');
                canvas.width = 256;
                canvas.height = 64;
                const ctx = canvas.getContext('2d');
                
                ctx.fillStyle = '#111';
                ctx.fillRect(0, 0, 256, 64);
                ctx.font = 'bold 40px "Microsoft YaHei"';
                ctx.fillStyle = '#' + sign.color.toString(16);
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.shadowColor = '#' + sign.color.toString(16);
                ctx.shadowBlur = 20;
                ctx.fillText(sign.text, 128, 32);
                
                const texture = new THREE.CanvasTexture(canvas);
                const signMesh = new THREE.Mesh(
                    new THREE.PlaneGeometry(3, 0.8),
                    new THREE.MeshBasicMaterial({ map: texture, transparent: true })
                );
                signMesh.position.set(...sign.pos);
                if (sign.rotY) signMesh.rotation.y = sign.rotY;
                scene.add(signMesh);
                

                const light = new THREE.PointLight(sign.color, 0.5, 8);
                light.position.set(...sign.pos);
                scene.add(light);
            });
        }
        

        // ==================== Exit doorway ====================
        function createExitSign() {
            const canvas = document.createElement('canvas');
            canvas.width = 768;
            canvas.height = 192;
            const ctx = canvas.getContext('2d');
            
            const bgGrad = ctx.createLinearGradient(0, 0, 768, 0);
            bgGrad.addColorStop(0, '#8d0801');
            bgGrad.addColorStop(0.5, '#d1121b');
            bgGrad.addColorStop(1, '#960d06');
            ctx.fillStyle = bgGrad;
            ctx.fillRect(34, 28, 700, 136);

            ctx.strokeStyle = '#ffd700';
            ctx.lineWidth = 10;
            ctx.strokeRect(34, 28, 700, 136);

            ctx.strokeStyle = 'rgba(255, 242, 176, 0.8)';
            ctx.lineWidth = 3;
            ctx.strokeRect(50, 42, 668, 108);


            ctx.font = 'bold 54px "Microsoft YaHei", sans-serif';
            ctx.fillStyle = '#ffd700';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = '#000';
            ctx.shadowBlur = 8;
            ctx.fillText(t('exit_sign'), 384, 96);
            
            const texture = new THREE.CanvasTexture(canvas);
            const signGroup = new THREE.Group();

            const board = new THREE.Mesh(
                new THREE.BoxGeometry(6.2, 1.85, 0.24),
                new THREE.MeshStandardMaterial({ color: 0x4b1f08, roughness: 0.72 })
            );
            signGroup.add(board);

            const topCap = new THREE.Mesh(
                new THREE.BoxGeometry(6.8, 0.42, 0.62),
                new THREE.MeshStandardMaterial({ color: 0x5d2408, roughness: 0.58 })
            );
            topCap.position.set(0, 1.02, 0.02);
            signGroup.add(topCap);

            [-2.2, 2.2].forEach(x => {
                const hanger = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.04, 0.04, 0.52, 8),
                    new THREE.MeshStandardMaterial({ color: 0xa77a48, metalness: 0.45, roughness: 0.48 })
                );
                hanger.position.set(x, 1.36, 0);
                signGroup.add(hanger);
            });

            const signMesh = new THREE.Mesh(
                new THREE.PlaneGeometry(5.34, 1.22),
                new THREE.MeshBasicMaterial({ map: texture })
            );
            signMesh.position.set(0, 0.02, 0.14);
            signGroup.add(signMesh);
            signGroup.position.set(-11.5, 6.45, 13.48);
            signGroup.rotation.y = Math.PI;
            scene.add(signGroup);
            

            const exitLight = new THREE.PointLight(0xffcc00, 1.05, 12);
            exitLight.position.set(-11.5, 5.7, 12.7);
            scene.add(exitLight);
        }


        // ==================== Procedural fallback stalls ====================
        function createStallsFallback() {
            Object.entries(STALLS).forEach(([key, stall]) => {
                const stallGroup = createStallMesh(stall, key);
                stallGroup.position.set(stall.position.x, 0, stall.position.z);
                if (stall.stallRotation !== undefined) stallGroup.rotation.y = stall.stallRotation;
                stallGroup.userData = { stallKey: key, ...stall };
                scene.add(stallGroup);
                stallMeshes.push(stallGroup);
            });
        }


        // ==================== Procedural fallback NPCs ====================
        function createNPCsFallback() {
            Object.entries(STALLS).forEach(([key, stall]) => {
                const owner = createStallOwnerMesh(stall.color);
                const ox = stall.position.x + (stall.ownerOffset ? stall.ownerOffset.x : 0);
                const oz = stall.position.z + (stall.ownerOffset ? stall.ownerOffset.z : -1.5);
                const oRot = stall.ownerRotation !== undefined ? stall.ownerRotation : 0;
                owner.position.set(ox, 0, oz);
                owner.rotation.y = oRot;
                owner.userData = {
                    stallKey: key,
                    bobTimer: Math.random() * Math.PI * 2,
                    baseRotation: oRot
                };
                scene.add(owner);
                stallOwners.push(owner);
            });
        }

        // ==================== NPC system ====================
        function createNPCs() {
            // Create one stall owner per stall using ownerOffset/ownerRotation.
            Object.entries(STALLS).forEach(([key, stall]) => {
                const owner = createStallOwnerMesh(stall.color);
                const ox = stall.position.x + (stall.ownerOffset ? stall.ownerOffset.x : 0);
                const oz = stall.position.z + (stall.ownerOffset ? stall.ownerOffset.z : -1.5);
                const oRot = stall.ownerRotation !== undefined ? stall.ownerRotation : 0;
                owner.position.set(ox, 0, oz);
                owner.rotation.y = oRot;
                owner.userData = {
                    stallKey: key,
                    bobTimer: Math.random() * Math.PI * 2,
                    baseRotation: oRot
                };
                scene.add(owner);
                stallOwners.push(owner);
            });
        }
        
        function createPedestrianMesh() {
            const group = new THREE.Group();
            

            const shirtColors = [0x3498db, 0xe74c3c, 0x2ecc71, 0x9b59b6, 0xf39c12, 0x1abc9c];
            const pantsColors = [0x2c3e50, 0x34495e, 0x1a252f, 0x4a6fa5];
            const skinColors = [0xffe4c4, 0xd4a574, 0xc4956a, 0xe8beac];
            
            const shirtColor = shirtColors[Math.floor(Math.random() * shirtColors.length)];
            const pantsColor = pantsColors[Math.floor(Math.random() * pantsColors.length)];
            const skinColor = skinColors[Math.floor(Math.random() * skinColors.length)];
            

            const head = new THREE.Mesh(
                new THREE.SphereGeometry(0.2, 16, 16),
                new THREE.MeshStandardMaterial({ color: skinColor })
            );
            head.position.y = 1.6;
            group.add(head);
            

            const hair = new THREE.Mesh(
                new THREE.SphereGeometry(0.22, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
                new THREE.MeshStandardMaterial({ color: 0x1a1a1a })
            );
            hair.position.y = 1.7;
            group.add(hair);
            

            const body = new THREE.Mesh(
                new THREE.CylinderGeometry(0.2, 0.25, 0.7, 8),
                new THREE.MeshStandardMaterial({ color: shirtColor })
            );
            body.position.y = 1.1;
            group.add(body);
            

            const pants = new THREE.Mesh(
                new THREE.CylinderGeometry(0.25, 0.2, 0.5, 8),
                new THREE.MeshStandardMaterial({ color: pantsColor })
            );
            pants.position.y = 0.55;
            group.add(pants);
            

            const legGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.4, 8);
            const legMat = new THREE.MeshStandardMaterial({ color: pantsColor });
            const leftLeg = new THREE.Mesh(legGeo, legMat);
            leftLeg.position.set(-0.1, 0.2, 0);
            group.add(leftLeg);
            const rightLeg = new THREE.Mesh(legGeo, legMat);
            rightLeg.position.set(0.1, 0.2, 0);
            group.add(rightLeg);
            
            return group;
        }
        
        function createStallOwnerMesh(stallColor) {
            const group = createPedestrianMesh();
            

            const apron = new THREE.Mesh(
                new THREE.BoxGeometry(0.4, 0.5, 0.05),
                new THREE.MeshStandardMaterial({ color: 0xffffff })
            );
            apron.position.set(0, 0.9, 0.2);
            group.add(apron);
            
            return group;
        }
        

        // ==================== Stall collision ====================
        function checkStallCollision(x, z, radius = 0.5) {

            const stallWidth = 2.5;
            const stallDepth = 1.5;
            
            for (const stall of stallMeshes) {
                const stallX = stall.position.x;
                const stallZ = stall.position.z;
                

                if (Math.abs(x - stallX) < stallWidth + radius && 
                    Math.abs(z - stallZ) < stallDepth + radius) {
                    return true;
                }
            }

            for (const obstacle of worldObstacles) {
                if (Math.abs(x - obstacle.x) < obstacle.halfW + radius &&
                    Math.abs(z - obstacle.z) < obstacle.halfD + radius) {
                    return true;
                }
            }

            return false;
        }
        
        function updateNPCs() {

            pedestrians.forEach(ped => {
                const data = ped.userData;
                

                const newX = ped.position.x + data.direction.x * data.speed;
                const newZ = ped.position.z + data.direction.z * data.speed;
                

                const stallCollision = checkStallCollision(newX, newZ, 0.3);
                
                if (!stallCollision) {

                    ped.position.x = newX;
                    ped.position.z = newZ;
                } else {

                    data.direction.set(
                        (Math.random() - 0.5) * 2,
                        0,
                        (Math.random() - 0.5) * 2
                    ).normalize();
                    data.turnTimer = 50 + Math.random() * 100;
                }
                

                ped.rotation.y = Math.atan2(data.direction.x, data.direction.z);
                

                ped.position.y = Math.sin(frameCount * 0.2) * 0.02;
                

                data.turnTimer--;
                if (data.turnTimer <= 0 || 
                    Math.abs(ped.position.x) > 12 || 
                    Math.abs(ped.position.z) > 12) {
                    data.direction.set(
                        (Math.random() - 0.5) * 2,
                        0,
                        (Math.random() - 0.5) * 2
                    ).normalize();
                    data.turnTimer = 100 + Math.random() * 200;
                    

                    if (Math.abs(ped.position.x) > 12) data.direction.x = -Math.sign(ped.position.x);
                    if (Math.abs(ped.position.z) > 12) data.direction.z = -Math.sign(ped.position.z);
                }
            });
            

            stallOwners.forEach(owner => {
                owner.userData.bobTimer += 0.05;
                owner.position.y = Math.sin(owner.userData.bobTimer) * 0.02;
                owner.rotation.y = (owner.userData.baseRotation ?? 0) + Math.sin(owner.userData.bobTimer * 0.3) * 0.1;
            });
        }

        // ==================== Market structure ====================
        function createMarketStructure() {
            if (scene.getObjectByName('marketCeilingGroup')) return;

            const MARKET_CEILING_HEIGHT = 7.15;
            const CEILING_EDGE_OVERLAP = 0.35;
            const DIVIDER_OVERLAP = 0.2;
            const MARKET_BOUNDS = {
                xMin: -14 - CEILING_EDGE_OVERLAP,
                xMax: 16 + DIVIDER_OVERLAP,
                zMin: -14 - CEILING_EDGE_OVERLAP,
                zMax: 14 + CEILING_EDGE_OVERLAP
            };
            const MILLIONAIRE_BOUNDS = {
                xMin: 16 - DIVIDER_OVERLAP,
                xMax: 34 + CEILING_EDGE_OVERLAP,
                zMin: -14 - CEILING_EDGE_OVERLAP,
                zMax: 14 + CEILING_EDGE_OVERLAP
            };

            const ceilingGroup = new THREE.Group();
            ceilingGroup.name = 'marketCeilingGroup';

            const mainCeilingMaterial = new THREE.MeshStandardMaterial({
                color: 0xe8e2d5,
                roughness: 0.92,
                metalness: 0.04
            });
            const panelInsetMaterial = new THREE.MeshStandardMaterial({
                color: 0xd9d1c3,
                roughness: 0.94,
                metalness: 0.03
            });
            const beamMaterial = new THREE.MeshStandardMaterial({
                color: 0x7a858f,
                roughness: 0.76,
                metalness: 0.22
            });
            const pipeMaterial = new THREE.MeshStandardMaterial({
                color: 0xb7c1ca,
                roughness: 0.62,
                metalness: 0.34
            });
            const ductMaterial = new THREE.MeshStandardMaterial({
                color: 0x6f7881,
                roughness: 0.56,
                metalness: 0.32
            });
            const hangerMaterial = new THREE.MeshStandardMaterial({
                color: 0x40464f,
                roughness: 0.68,
                metalness: 0.24
            });
            const lampShadeMaterial = new THREE.MeshStandardMaterial({
                color: 0x555d66,
                roughness: 0.58,
                metalness: 0.3
            });
            const bulbMaterial = new THREE.MeshBasicMaterial({ color: 0xfff1c2 });
            const millionaireCeilingMaterial = new THREE.MeshStandardMaterial({
                color: 0x05070b,
                roughness: 0.95,
                metalness: 0.05
            });

            function getBoundsSize(bounds) {
                return {
                    width: bounds.xMax - bounds.xMin,
                    depth: bounds.zMax - bounds.zMin,
                    centerX: (bounds.xMin + bounds.xMax) / 2,
                    centerZ: (bounds.zMin + bounds.zMax) / 2
                };
            }

            function addCeilingPlate(bounds, thickness, material, yOffset = 0) {
                const { width, depth, centerX, centerZ } = getBoundsSize(bounds);
                const plate = new THREE.Mesh(
                    new THREE.BoxGeometry(width, thickness, depth),
                    material
                );
                plate.position.set(centerX, MARKET_CEILING_HEIGHT + thickness / 2 + yOffset, centerZ);
                ceilingGroup.add(plate);
                return plate;
            }

            function addBeam(width, height, depth, x, y, z, material) {
                const beam = new THREE.Mesh(
                    new THREE.BoxGeometry(width, height, depth),
                    material
                );
                beam.position.set(x, y, z);
                ceilingGroup.add(beam);
                return beam;
            }

            function addPipe(length, radius, x, y, z, axis = 'x') {
                const pipe = new THREE.Mesh(
                    new THREE.CylinderGeometry(radius, radius, length, 18),
                    pipeMaterial
                );
                if (axis === 'x') {
                    pipe.rotation.z = Math.PI / 2;
                } else if (axis === 'z') {
                    pipe.rotation.x = Math.PI / 2;
                }
                pipe.position.set(x, y, z);
                ceilingGroup.add(pipe);
                return pipe;
            }

            function addDuct(width, height, depth, x, y, z) {
                const duct = new THREE.Mesh(
                    new THREE.BoxGeometry(width, height, depth),
                    ductMaterial
                );
                duct.position.set(x, y, z);
                ceilingGroup.add(duct);
                return duct;
            }

            function addHangingLamp(x, z, drop = 0.92, intensity = 0.42, distance = 7.5) {
                const lampGroup = new THREE.Group();
                lampGroup.position.set(x, MARKET_CEILING_HEIGHT, z);

                const rod = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.025, 0.025, drop, 10),
                    hangerMaterial
                );
                rod.position.y = -drop / 2;
                lampGroup.add(rod);

                const shade = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.14, 0.28, 0.24, 18),
                    lampShadeMaterial
                );
                shade.position.y = -drop - 0.08;
                lampGroup.add(shade);

                const bulb = new THREE.Mesh(
                    new THREE.SphereGeometry(0.08, 12, 12),
                    bulbMaterial
                );
                bulb.position.y = -drop - 0.16;
                lampGroup.add(bulb);

                const glow = new THREE.PointLight(0xffd89a, intensity, distance, 1.8);
                glow.position.y = -drop - 0.14;
                lampGroup.add(glow);

                ceilingGroup.add(lampGroup);
                return lampGroup;
            }

            const marketSize = getBoundsSize(MARKET_BOUNDS);

            addCeilingPlate(MARKET_BOUNDS, 0.12, mainCeilingMaterial);

            [-10.8, -5.4, 0, 5.4, 10.8].forEach((z) => {
                addBeam(marketSize.width - 1.8, 0.06, 3.5, marketSize.centerX, MARKET_CEILING_HEIGHT - 0.05, z, panelInsetMaterial);
            });

            [-11.7, -5.8, 0.1, 6.0, 11.9].forEach((z) => {
                addBeam(marketSize.width + 0.4, 0.22, 0.3, marketSize.centerX, MARKET_CEILING_HEIGHT - 0.24, z, beamMaterial);
            });

            [-11.6, -5.3, 1.0, 7.3, 13.6].forEach((x) => {
                addBeam(0.24, 0.22, marketSize.depth + 0.2, x, MARKET_CEILING_HEIGHT - 0.24, marketSize.centerZ, beamMaterial);
            });

            addPipe(marketSize.width - 2.6, 0.075, marketSize.centerX, MARKET_CEILING_HEIGHT - 0.62, MARKET_BOUNDS.zMin + 1.55, 'x');
            addPipe(marketSize.width - 2.6, 0.075, marketSize.centerX, MARKET_CEILING_HEIGHT - 0.62, MARKET_BOUNDS.zMax - 1.55, 'x');
            addPipe(marketSize.depth - 2.4, 0.06, MARKET_BOUNDS.xMin + 1.65, MARKET_CEILING_HEIGHT - 0.52, marketSize.centerZ, 'z');
            addPipe(marketSize.depth - 2.4, 0.06, MARKET_BOUNDS.xMax - 1.65, MARKET_CEILING_HEIGHT - 0.52, marketSize.centerZ, 'z');

            addDuct(8.8, 0.34, 0.9, -3.5, MARKET_CEILING_HEIGHT - 0.55, -0.6);
            addDuct(6.6, 0.32, 0.78, 8.2, MARKET_CEILING_HEIGHT - 0.48, 4.4);

            [
                { x: -3, z: -8 },
                { x: 5, z: -8 },
                { x: 10, z: 0 },
                { x: -3, z: 8 },
                { x: 5, z: 8 },
                { x: 1.2, z: 0 }
            ].forEach((lamp) => {
                addHangingLamp(lamp.x, lamp.z);
            });

            addCeilingPlate(MILLIONAIRE_BOUNDS, 0.14, millionaireCeilingMaterial, 0.04);

            scene.add(ceilingGroup);
        }


        // ==================== Stall construction ====================
        function createStalls() {
            Object.entries(STALLS).forEach(([key, stall]) => {
                const stallGroup = createStallMesh(stall, key);
                stallGroup.position.set(stall.position.x, 0, stall.position.z);
                if (stall.stallRotation !== undefined) stallGroup.rotation.y = stall.stallRotation;
                stallGroup.userData = { stallKey: key, ...stall };
                scene.add(stallGroup);
                stallMeshes.push(stallGroup);
            });
        }

        function createStallMesh(stall, key) {
            const group = new THREE.Group();


            const tableGeometry = new THREE.BoxGeometry(4, 1, 2);
            const tableMaterial = new THREE.MeshStandardMaterial({ color: 0x8b4513 });
            const table = new THREE.Mesh(tableGeometry, tableMaterial);
            table.position.y = 0.5;
            group.add(table);


            const awningGeometry = new THREE.BoxGeometry(4.5, 0.1, 2.5);
            const awningMaterial = new THREE.MeshStandardMaterial({ 
                color: stall.color,
                transparent: false,
                opacity: 1
            });
            const awning = new THREE.Mesh(awningGeometry, awningMaterial);
            awning.position.y = 2.5;
            group.add(awning);


            const poleGeometry = new THREE.CylinderGeometry(0.05, 0.05, 2);
            const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x666666 });
            
            [[-1.8, -0.8], [1.8, -0.8], [-1.8, 0.8], [1.8, 0.8]].forEach(([x, z]) => {
                const pole = new THREE.Mesh(poleGeometry, poleMaterial);
                pole.position.set(x, 1.5, z);
                group.add(pole);
            });


            createProducts(group, key);


            const bulbGeometry = new THREE.SphereGeometry(0.1, 16, 16);
            const bulbMaterial = new THREE.MeshBasicMaterial({ color: 0xffffcc });
            const bulb = new THREE.Mesh(bulbGeometry, bulbMaterial);
            bulb.position.set(0, 2.3, 0);
            group.add(bulb);


            const glowLight = new THREE.PointLight(0xffcc00, 0.5, 5);
            glowLight.position.copy(bulb.position);
            group.add(glowLight);


            const signBoard = createStallSign(stall.name, stall.icon, stall.color);
            signBoard.position.set(0, 3.2, 0);
            group.add(signBoard);

            return group;
        }


        function createStallSign(name, icon, color) {
            const canvas = document.createElement('canvas');
            canvas.width = 512;
            canvas.height = 128;
            const ctx = canvas.getContext('2d');
            

            ctx.fillStyle = '#1a1a2e';
            ctx.fillRect(0, 0, 512, 128);
            

            const colorHex = '#' + color.toString(16).padStart(6, '0');
            ctx.strokeStyle = colorHex;
            ctx.lineWidth = 6;
            ctx.strokeRect(3, 3, 506, 122);
            

            ctx.shadowColor = colorHex;
            ctx.shadowBlur = 15;
            

            ctx.font = '60px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(icon, 80, 64);
            

            ctx.font = 'bold 50px "Microsoft YaHei", "PingFang SC", sans-serif';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(name, 300, 64);
            

            const texture = new THREE.CanvasTexture(canvas);
            texture.needsUpdate = true;
            

            texture.colorSpace = THREE.SRGBColorSpace;

            const signGroup = new THREE.Group();
            const signThickness = 0.14;

            const signBody = new THREE.Mesh(
                new THREE.BoxGeometry(2.64, 0.72, signThickness),
                new THREE.MeshStandardMaterial({
                    color: 0x141a28,
                    roughness: 0.58,
                    metalness: 0.12
                })
            );
            signGroup.add(signBody);

            const signMaterial = new THREE.MeshBasicMaterial({
                map: texture,
                transparent: true,
                side: THREE.DoubleSide
            });
            const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.6), signMaterial);
            frontFace.position.z = signThickness / 2 + 0.003;
            signGroup.add(frontFace);

            const backFace = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.6), signMaterial.clone());
            backFace.position.z = -(signThickness / 2 + 0.003);
            backFace.rotation.y = Math.PI;
            signGroup.add(backFace);

            return signGroup;
        }

        function createProducts(group, stallKey) {

            switch(stallKey) {
                case 'vegetable':
                    createVegetableProducts(group);
                    break;
                case 'meat':
                    createMeatProducts(group);
                    break;
                case 'fish':
                    createFishProducts(group);
                    break;
                case 'fruit':
                    createFruitProducts(group);
                    break;
                case 'bbq':
                    createBBQProducts(group);
                    break;
            }
            

            createPriceTags(group, stallKey);
        }
        
        function createVegetableProducts(group) {

            const basketPositions = [[-1.2, 1.05, 0], [-0.4, 1.05, 0], [0.4, 1.05, 0], [1.2, 1.05, 0]];
            const vegColors = [0x228b22, 0x32cd32, 0x90ee90, 0x006400];
            
            basketPositions.forEach((pos, i) => {

                const basket = new THREE.Mesh(
                    new THREE.BoxGeometry(0.6, 0.15, 0.5),
                    new THREE.MeshStandardMaterial({ color: 0x8b7355 })
                );
                basket.position.set(...pos);
                group.add(basket);
                

                for (let j = 0; j < 5; j++) {
                    const veg = new THREE.Mesh(
                        new THREE.SphereGeometry(0.08 + Math.random() * 0.05, 8, 8),
                        new THREE.MeshStandardMaterial({ color: vegColors[i] })
                    );
                    veg.position.set(
                        pos[0] + (Math.random() - 0.5) * 0.3,
                        pos[1] + 0.1 + j * 0.04,
                        pos[2] + (Math.random() - 0.5) * 0.2
                    );
                    veg.scale.y = 0.6;
                    group.add(veg);
                }
            });
            

            for (let i = 0; i < 3; i++) {
                const longVeg = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.04, 0.04, 0.3, 8),
                    new THREE.MeshStandardMaterial({ color: i === 0 ? 0x228b22 : (i === 1 ? 0x4b0082 : 0xff6347) })
                );
                longVeg.rotation.z = Math.PI / 2;
                longVeg.position.set(-0.8 + i * 0.8, 1.15, 0.6);
                group.add(longVeg);
            }
        }
        
        function createMeatProducts(group) {

            const hookMaterial = new THREE.MeshStandardMaterial({ color: 0x888888 });
            const meatMaterial = new THREE.MeshStandardMaterial({ color: 0xcd5c5c });
            
            for (let i = 0; i < 4; i++) {

                const hook = new THREE.Mesh(
                    new THREE.TorusGeometry(0.05, 0.01, 8, 16, Math.PI),
                    hookMaterial
                );
                hook.position.set(-1.2 + i * 0.8, 2.2, 0);
                hook.rotation.x = Math.PI;
                group.add(hook);
                

                const meat = new THREE.Mesh(
                    new THREE.BoxGeometry(0.25, 0.4, 0.15),
                    new THREE.MeshStandardMaterial({ color: 0xcd5c5c })
                );
                meat.position.set(-1.2 + i * 0.8, 1.9, 0);
                group.add(meat);
            }
            

            for (let i = 0; i < 6; i++) {
                const meatPiece = new THREE.Mesh(
                    new THREE.BoxGeometry(0.3, 0.1, 0.2),
                    new THREE.MeshStandardMaterial({ color: 0x8b0000 })
                );
                meatPiece.position.set(
                    (i % 3 - 1) * 0.5,
                    1.08,
                    0.4 + Math.floor(i / 3) * 0.3
                );
                group.add(meatPiece);
            }
        }
        
        function createFishProducts(group) {

            const trayMaterial = new THREE.MeshStandardMaterial({ 
                color: 0xc0c0c0, 
                metalness: 0.8, 
                roughness: 0.2 
            });
            
            const trayPositions = [[-1, 1.05, 0], [0, 1.05, 0], [1, 1.05, 0]];
            trayPositions.forEach((pos, i) => {

                const tray = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.35, 0.32, 0.05, 16),
                    trayMaterial
                );
                tray.position.set(...pos);
                group.add(tray);
                

                const fishColors = [0x4682b4, 0x708090, 0x5f9ea0];
                for (let j = 0; j < 3; j++) {
                    const fish = new THREE.Mesh(
                        new THREE.SphereGeometry(0.12, 8, 8),
                        new THREE.MeshStandardMaterial({ color: fishColors[i] })
                    );
                    fish.scale.set(1.5, 0.4, 0.8);
                    fish.position.set(
                        pos[0] + (j - 1) * 0.15,
                        pos[1] + 0.08,
                        pos[2] + (Math.random() - 0.5) * 0.1
                    );
                    fish.rotation.y = Math.random() * 0.5;
                    group.add(fish);
                    

                    const tail = new THREE.Mesh(
                        new THREE.ConeGeometry(0.05, 0.1, 4),
                        new THREE.MeshStandardMaterial({ color: fishColors[i] })
                    );
                    tail.rotation.z = Math.PI / 2;
                    tail.position.set(
                        pos[0] + (j - 1) * 0.15 - 0.15,
                        pos[1] + 0.08,
                        pos[2]
                    );
                    group.add(tail);
                }
            });
            

            for (let i = 0; i < 8; i++) {
                const shrimp = new THREE.Mesh(
                    new THREE.SphereGeometry(0.04, 8, 8),
                    new THREE.MeshStandardMaterial({ color: 0xffa07a })
                );
                shrimp.scale.set(2, 0.8, 0.8);
                shrimp.position.set(
                    -1 + i * 0.28,
                    1.08,
                    0.6
                );
                group.add(shrimp);
            }
        }
        
        function createFruitProducts(group) {

            loadFruitDisplayModel().then(fruitModel => {

                const box = new THREE.Box3().setFromObject(fruitModel);
                const size = box.getSize(new THREE.Vector3());
                const center = box.getCenter(new THREE.Vector3());


                const targetW = 3.6;
                const targetD = 1.6;
                const scaleX = targetW / size.x;
                const scaleZ = targetD / size.z;
                const scale = Math.min(scaleX, scaleZ);
                fruitModel.scale.set(scale, scale, scale);


                const scaledBox = new THREE.Box3().setFromObject(fruitModel);
                const scaledSize = scaledBox.getSize(new THREE.Vector3());
                const scaledCenter = scaledBox.getCenter(new THREE.Vector3());


                fruitModel.position.set(
                    -scaledCenter.x,
                    1.0 - scaledBox.min.y,
                    -scaledCenter.z
                );

                group.add(fruitModel);
            }).catch(e => {
                console.warn('lowpoly_fruits__vegetables.glb load failed, using procedural fruits.', e);

                const fruitColors = [0xff0000, 0xff8c00, 0xffd700, 0x32cd32];
                const positions = [[-1.2, 1.05, 0], [-0.4, 1.05, 0], [0.4, 1.05, 0], [1.2, 1.05, 0]];
                positions.forEach((pos, i) => {

                    const basket = new THREE.Mesh(
                        new THREE.BoxGeometry(0.6, 0.15, 0.5),
                        new THREE.MeshStandardMaterial({ color: 0x8b7355 })
                    );
                    basket.position.set(...pos);
                    group.add(basket);

                    for (let j = 0; j < 4; j++) {
                        const fruit = new THREE.Mesh(
                            new THREE.SphereGeometry(0.08 + Math.random() * 0.04, 8, 8),
                            new THREE.MeshStandardMaterial({ color: fruitColors[i] })
                        );
                        fruit.position.set(
                            pos[0] + (Math.random() - 0.5) * 0.3,
                            pos[1] + 0.1 + j * 0.04,
                            pos[2] + (Math.random() - 0.5) * 0.2
                        );
                        group.add(fruit);
                    }
                });
            });
        }

        function createBBQProducts(group) {

            const rackGeometry = new THREE.BoxGeometry(0.05, 1, 0.05);
            const rackMaterial = new THREE.MeshStandardMaterial({ color: 0x888888 });
            

            const leftRack = new THREE.Mesh(rackGeometry, rackMaterial);
            leftRack.position.set(-1.5, 1.5, 0);
            group.add(leftRack);
            const rightRack = new THREE.Mesh(rackGeometry, rackMaterial);
            rightRack.position.set(1.5, 1.5, 0);
            group.add(rightRack);
            

            const bar = new THREE.Mesh(
                new THREE.CylinderGeometry(0.02, 0.02, 3.2, 8),
                rackMaterial
            );
            bar.rotation.z = Math.PI / 2;
            bar.position.set(0, 2, 0);
            group.add(bar);
            

            const bbqItems = [
                { color: 0x8b4513, scaleY: 1.2 },
                { color: 0xa0522d, scaleY: 1.0 },
                { color: 0xcd853f, scaleY: 0.8 },
                { color: 0x8b4513, scaleY: 1.1 },
            ];
            
            bbqItems.forEach((item, i) => {

                const hook = new THREE.Mesh(
                    new THREE.TorusGeometry(0.04, 0.01, 8, 16, Math.PI),
                    new THREE.MeshStandardMaterial({ color: 0x888888 })
                );
                hook.position.set(-1.2 + i * 0.8, 1.95, 0);
                hook.rotation.x = Math.PI;
                group.add(hook);
                

                const meat = new THREE.Mesh(
                    new THREE.CapsuleGeometry(0.12, 0.3 * item.scaleY, 8, 8),
                    new THREE.MeshStandardMaterial({ color: item.color })
                );
                meat.position.set(-1.2 + i * 0.8, 1.6, 0);
                group.add(meat);
            });
            

            for (let i = 0; i < 4; i++) {
                const sliced = new THREE.Mesh(
                    new THREE.BoxGeometry(0.4, 0.08, 0.3),
                    new THREE.MeshStandardMaterial({ color: 0xd2691e })
                );
                sliced.position.set(-0.9 + i * 0.6, 1.06, 0.5);
                group.add(sliced);
            }
        }
        
        function createPriceTags(group, stallKey) {
            const prices = {
                vegetable: ['$12/catty', '$8/bunch', '$15/pack'],
                meat: ['$45/catty', '$68/portion'],
                fish: ['$35/catty', '$28/piece'],
                fruit: ['$10/catty', '$25/box'],
                bbq: ['$180/plate', '$45/skewer']
            };
            
            const stallPrices = prices[stallKey] || ['$10'];
            
            stallPrices.forEach((price, i) => {
                const canvas = document.createElement('canvas');
                canvas.width = 128;
                canvas.height = 64;
                const ctx = canvas.getContext('2d');
                
                ctx.fillStyle = '#ffff00';
                ctx.fillRect(0, 0, 128, 64);
                ctx.fillStyle = '#cc0000';
                ctx.font = 'bold 28px Arial';
                ctx.textAlign = 'center';
                ctx.fillText(price, 64, 42);
                
                const texture = new THREE.CanvasTexture(canvas);
                const tag = new THREE.Mesh(
                    new THREE.PlaneGeometry(0.3, 0.15),
                    new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide })
                );
                tag.position.set(-0.8 + i * 0.8, 1.4, 0.9);
                tag.rotation.x = -0.3;
                group.add(tag);
            });
        }


        // ==================== Learning video wall ====================
        let videoWallMesh = null;
        let nearVideoWall = false;
        let videoWallGlowMeshes = [];
        let isVideoPlaying = false;
        let videoScreenMesh = null;
        let videoPosterTexture = null;
        let videoPosterCanvas = null;
        let videoTitleTexture = null;
        let videoTitleCanvas = null;
        let videoCSS3DObj = null;
        let videoIframe = null;  // YouTube iframe
        let cssScene = null;

        const VIDEO_SCREEN_W = 7;
        const VIDEO_SCREEN_H = VIDEO_SCREEN_W * 9 / 16;
        const VIDEO_SCREEN_Y = 2.8;

        const VIDEO_WALL_POS = { x: -13.5, y: VIDEO_SCREEN_Y, z: -4 };

        function drawPosterCanvas(canvas) {
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, 1024, 576);


            const grad = ctx.createLinearGradient(0, 0, 1024, 576);
            grad.addColorStop(0, '#0d1b2a');
            grad.addColorStop(0.5, '#1b2d4f');
            grad.addColorStop(1, '#162040');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 1024, 576);


            ctx.strokeStyle = 'rgba(0, 200, 255, 0.15)';
            ctx.lineWidth = 1;
            for (let i = 0; i < 12; i++) {
                ctx.beginPath();
                ctx.moveTo(((i * 97 + 37) % 1024), 0);
                ctx.lineTo(((i * 83 + 127) % 1024), 576);
                ctx.stroke();
            }


            let titleFontSize = 52;
            ctx.font = `bold ${titleFontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
            const titleText = t('video_wall_title');
            while (ctx.measureText(titleText).width > 950 && titleFontSize > 24) {
                titleFontSize -= 2;
                ctx.font = `bold ${titleFontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
            }
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = 'rgba(0, 200, 255, 0.8)';
            ctx.shadowBlur = 20;
            ctx.fillText(titleText, 512, 200);


            let subFontSize = 28;
            ctx.font = `${subFontSize}px "Microsoft YaHei", sans-serif`;
            const subText = t('video_wall_poster_sub');
            while (ctx.measureText(subText).width > 950 && subFontSize > 16) {
                subFontSize -= 2;
                ctx.font = `${subFontSize}px "Microsoft YaHei", sans-serif`;
            }
            ctx.fillStyle = 'rgba(255,255,255,0.7)';
            ctx.shadowBlur = 10;
            ctx.fillText(subText, 512, 260);


            let descFontSize = 22;
            ctx.font = `${descFontSize}px "Microsoft YaHei", sans-serif`;
            const descText = t('video_wall_poster_desc');
            while (ctx.measureText(descText).width > 950 && descFontSize > 12) {
                descFontSize -= 2;
                ctx.font = `${descFontSize}px "Microsoft YaHei", sans-serif`;
            }
            ctx.fillStyle = 'rgba(255,255,255,0.5)';
            ctx.shadowBlur = 0;
            ctx.fillText(descText, 512, 420);


            ctx.beginPath();
            ctx.arc(512, 340, 45, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(0, 200, 255, 0.3)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0, 200, 255, 0.8)';
            ctx.lineWidth = 3;
            ctx.stroke();


            ctx.beginPath();
            ctx.moveTo(500, 318);
            ctx.lineTo(500, 362);
            ctx.lineTo(535, 340);
            ctx.closePath();
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.shadowColor = 'rgba(0, 200, 255, 1)';
            ctx.shadowBlur = 15;
            ctx.fill();


            ctx.shadowBlur = 0;
            let playFontSize = 20;
            ctx.font = `${playFontSize}px "Microsoft YaHei", sans-serif`;
            const playText = t('video_wall_poster_play');
            while (ctx.measureText(playText).width > 950 && playFontSize > 12) {
                playFontSize -= 2;
                ctx.font = `${playFontSize}px "Microsoft YaHei", sans-serif`;
            }
            ctx.fillStyle = 'rgba(0, 200, 255, 0.7)';
            ctx.fillText(playText, 512, 500);
        }

        function drawTitleCanvas(canvas) {
            const ctx = canvas.getContext('2d');
            const w = canvas.width, h = canvas.height;
            ctx.clearRect(0, 0, w, h);


            const text = t('video_wall_title');
            let fontSize = 42;
            ctx.font = `bold ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
            while (ctx.measureText(text).width > w - 40 && fontSize > 16) {
                fontSize -= 2;
                ctx.font = `bold ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
            }

            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = 'rgba(0, 200, 255, 1)';
            ctx.shadowBlur = 25;
            ctx.fillText(text, w / 2, h / 2);
            ctx.fillText(text, w / 2, h / 2);
        }


        function updateVideoWallLanguage() {
            if (videoPosterCanvas && videoPosterTexture) {
                drawPosterCanvas(videoPosterCanvas);
                videoPosterTexture.needsUpdate = true;
            }
            if (videoTitleCanvas && videoTitleTexture) {
                drawTitleCanvas(videoTitleCanvas);
                videoTitleTexture.needsUpdate = true;
            }
        }

        function createVideoWall() {
            const group = new THREE.Group();
            const screenW = VIDEO_SCREEN_W;
            const screenH = VIDEO_SCREEN_H;
            const screenY = VIDEO_SCREEN_Y;


            const backPanel = new THREE.Mesh(
                new THREE.PlaneGeometry(screenW + 0.6, screenH + 0.6),
                new THREE.MeshStandardMaterial({ color: 0x0a0a1a, roughness: 0.3, metalness: 0.8 })
            );
            backPanel.position.set(0, screenY, 0.01);
            group.add(backPanel);


            videoPosterCanvas = document.createElement('canvas');
            videoPosterCanvas.width = 1024;
            videoPosterCanvas.height = 576;
            drawPosterCanvas(videoPosterCanvas);

            videoPosterTexture = new THREE.CanvasTexture(videoPosterCanvas);
            videoScreenMesh = new THREE.Mesh(
                new THREE.PlaneGeometry(screenW, screenH),
                new THREE.MeshBasicMaterial({ map: videoPosterTexture })
            );
            videoScreenMesh.position.set(0, screenY, 0.02);
            group.add(videoScreenMesh);


            const glowColor = 0x00c8ff;
            const glowMat = new THREE.MeshBasicMaterial({ color: glowColor });
            const borderW = 0.08;

            const topBar = new THREE.Mesh(new THREE.PlaneGeometry(screenW + borderW * 2, borderW), glowMat);
            topBar.position.set(0, screenY + screenH / 2 + borderW / 2, 0.03);
            group.add(topBar);
            const bottomBar = new THREE.Mesh(new THREE.PlaneGeometry(screenW + borderW * 2, borderW), glowMat);
            bottomBar.position.set(0, screenY - screenH / 2 - borderW / 2, 0.03);
            group.add(bottomBar);
            const leftBar = new THREE.Mesh(new THREE.PlaneGeometry(borderW, screenH + borderW * 2), glowMat);
            leftBar.position.set(-screenW / 2 - borderW / 2, screenY, 0.03);
            group.add(leftBar);
            const rightBar = new THREE.Mesh(new THREE.PlaneGeometry(borderW, screenH + borderW * 2), glowMat);
            rightBar.position.set(screenW / 2 + borderW / 2, screenY, 0.03);
            group.add(rightBar);

            videoWallGlowMeshes = [topBar, bottomBar, leftBar, rightBar];



            const screenLight = new THREE.PointLight(glowColor, 0.8, 12);
            screenLight.position.set(0, screenY, 2);
            group.add(screenLight);


            videoTitleCanvas = document.createElement('canvas');
            videoTitleCanvas.width = 512;
            videoTitleCanvas.height = 64;
            drawTitleCanvas(videoTitleCanvas);

            videoTitleTexture = new THREE.CanvasTexture(videoTitleCanvas);
            const titleMesh = new THREE.Mesh(
                new THREE.PlaneGeometry(5, 0.6),
                new THREE.MeshBasicMaterial({ map: videoTitleTexture, transparent: true })
            );
            titleMesh.position.set(0, screenY + screenH / 2 + 0.8, 0.03);
            group.add(titleMesh);


            group.position.set(VIDEO_WALL_POS.x, 0, VIDEO_WALL_POS.z);
            group.rotation.y = Math.PI / 2;
            scene.add(group);
            registerWorldObstacle(VIDEO_WALL_POS.x, VIDEO_WALL_POS.z, 0.35, VIDEO_SCREEN_W / 2 + 0.5);


            videoWallMesh = new THREE.Object3D();
            videoWallMesh.position.set(VIDEO_WALL_POS.x, screenY, VIDEO_WALL_POS.z);
            scene.add(videoWallMesh);


            cssScene = new THREE.Scene();


            videoIframe = document.createElement('iframe');
            videoIframe.style.width = '800px';
            videoIframe.style.height = '450px';
            videoIframe.style.border = 'none';
            videoIframe.style.background = '#000';
            videoIframe.style.opacity = '0';
            videoIframe.style.pointerEvents = 'none';
            videoIframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
            videoIframe.allowFullscreen = true;

            videoCSS3DObj = new CSS3DObject(videoIframe);

            const cssScaleX = screenW / 800;
            const cssScaleY = screenH / 450;
            videoCSS3DObj.scale.set(cssScaleX, cssScaleY, 1);

            videoCSS3DObj.position.set(VIDEO_WALL_POS.x + 0.05, screenY, VIDEO_WALL_POS.z);
            videoCSS3DObj.rotation.y = Math.PI / 2;
            cssScene.add(videoCSS3DObj);
        }


        // ==================== Learning video playback ====================
        function startVideoInScene() {
            if (isVideoPlaying) return;
            isVideoPlaying = true;


            videoIframe.src = 'https://www.youtube.com/embed/MOsf0BcLzlc?autoplay=1&rel=0&enablejsapi=1&controls=0';





            videoIframe.style.opacity = '1';
            videoIframe.style.pointerEvents = 'none';


            if (videoScreenMesh) videoScreenMesh.visible = false;
        }

        function stopVideoInScene() {
            if (!isVideoPlaying) return;
            isVideoPlaying = false;


            videoIframe.src = '';
            videoIframe.style.opacity = '0';
            videoIframe.style.pointerEvents = 'none';


            if (videoScreenMesh) videoScreenMesh.visible = true;
        }

        function toggleVideoInScene() {
            if (isVideoPlaying) {
                stopVideoInScene();
            } else {
                startVideoInScene();
            }
        }

        function updateVideoWallVisibility() {
            if (!videoCSS3DObj || !videoIframe) return;
            if (!isVideoPlaying) {
                videoCSS3DObj.visible = false;
                return;
            }

            const dx = camera.position.x - VIDEO_WALL_POS.x;
            const dz = camera.position.z - VIDEO_WALL_POS.z;
            const dist = Math.sqrt(dx * dx + dz * dz);
            const inFront = dx > 0.15;
            const inRange = dist < 10.5;

            if (!inFront || !inRange) {
                stopVideoInScene();
                videoCSS3DObj.visible = false;
                return;
            }

            videoCSS3DObj.visible = true;
        }


        document.addEventListener('keydown', (e) => {
            if (e.code === 'Escape' && isVideoPlaying) {
                stopVideoInScene();
                e.stopPropagation();
            }
        });

        // ==================== Decorative props ====================
        function createDecorations() {
        }

        // ==================== Animation loop ====================
        let frameCount = 0;
        const direction = new THREE.Vector3();
        const frontVector = new THREE.Vector3();
        const sideVector = new THREE.Vector3();
        
        function animate() {
            requestAnimationFrame(animate);
            frameCount++;

            if (isPointerLocked) {

                frontVector.set(0, 0, Number(moveBackward) - Number(moveForward));
                sideVector.set(Number(moveLeft) - Number(moveRight), 0, 0);

                direction
                    .subVectors(frontVector, sideVector)
                    .normalize()
                    .multiplyScalar(CONFIG.PLAYER_SPEED)
                    .applyEuler(camera.rotation);


                direction.y = 0;


                const newX = camera.position.x + direction.x;
                const newZ = camera.position.z + direction.z;
                

                const xMin = -13, xMax = 33;
                const zMin = -13, zMax = 13;
                

                const stallCollision = checkStallCollision(newX, newZ, 0.5);


                const dividerCollision = (Math.abs(newX - 16) < 0.5 && (newZ < -2 || newZ > 2));
                

                const isNearExit = newX > -13.5 && newX < -9.5 && newZ > zMax;
                
                if (isNearExit && !stallCollision) {
                    if (newZ < 15) {
                        camera.position.x = newX;
                        camera.position.z = newZ;
                    }
                    if (newZ >= 14.5) {
                        checkExitConfirmation();
                    }
                } else if (newX > xMin && newX < xMax && newZ > zMin && newZ < zMax && !stallCollision && !dividerCollision) {
                    camera.position.x = newX;
                    camera.position.z = newZ;
                }


                camera.position.y = CONFIG.PLAYER_HEIGHT;
            }


            if (frameCount % 10 === 0) {
                checkNearbyStalls();
            }
            

            if (frameCount % 5 === 0) {
                updateMinimap();
            }
            

            if (frameCount % 2 === 0) {
                updateNPCs();
            }

            updateMillionaireRoomSet();
            updateVideoWallVisibility();


            renderer.render(scene, camera);


            if (cssRenderer && cssScene) {
                cssRenderer.render(cssScene, camera);
            }
        }


        let exitConfirmShown = false;
        
        // ==================== Exit trigger ====================
        function checkExitConfirmation() {
            if (exitConfirmShown) return;
            exitConfirmShown = true;
            

            if (document.pointerLockElement) {
                document.exitPointerLock();
            }
            
            const confirmed = confirm(t('exit_confirm'));
            
            if (confirmed) {

                const returnUrl = localStorage.getItem('market3d_return_url') || '../cantoneseLearningHub.html';
                window.location.replace(returnUrl);
            } else {

                camera.position.set(-11.5, CONFIG.PLAYER_HEIGHT, 11);
                exitConfirmShown = false;

                setTimeout(() => {
                    renderer.domElement.requestPointerLock();
                }, 100);
            }
        }


        let nearChallengeZone = false;

        // ==================== Stall interaction ====================
        function checkNearbyStalls() {
            nearbyStall = null;
            nearChallengeZone = false;
            const hint = document.getElementById('interactionHint');
            const millionaireHintHtml = currentLang === 'en'
                ? '🏆 Press <kbd>E</kbd> to start the Millionaire Challenge'
                : '🏆 按 <kbd>E</kbd> 開始百萬富翁挑戰';

            if (mState.active) {
                hint.classList.remove('show');
                return;
            }

            const insideMillionaireArea = camera.position.x > 17 && camera.position.x < 33 && camera.position.z > -12 && camera.position.z < 12;
            if (insideMillionaireArea) {
                nearChallengeZone = true;
                hint.innerHTML = millionaireHintHtml;
                hint.classList.add('show');
                return;
            }
            const dxC = camera.position.x - 16;
            const dzC = camera.position.z - 0;
            if (Math.sqrt(dxC * dxC + dzC * dzC) < 4) {
                nearChallengeZone = true;
                hint.innerHTML = millionaireHintHtml;
                hint.classList.add('show');
                return;
            }
            for (const stallMesh of stallMeshes) {
                const distance = camera.position.distanceTo(stallMesh.position);
                if (distance < CONFIG.INTERACTION_DISTANCE) {
                    nearbyStall = stallMesh.userData.stallKey;
                    const stallName = t(STALLS[nearbyStall].name_key);
                    hint.innerHTML = t('interact_hint').replace('{name}', stallName);
                    hint.classList.add('show');
                    return;
                }
            }

            hint.classList.remove('show');
        }


        // ==================== Minimap ====================
        function updateMinimap() {
            const canvas = document.getElementById('minimapCanvas');
            const ctx = canvas.getContext('2d');
            
            canvas.width = 200;
            canvas.height = 140;
            

            const scaleX = 200 / 50;
            const scaleZ = 140 / 30;  // ~4.67 px per unit
            const sc = Math.min(scaleX, scaleZ);
            const offsetX = 4;
            const offsetZ = 70;

            function mapX(wx) { return offsetX + (wx + 14) * sc; }
            function mapZ(wz) { return offsetZ + wz * sc; }


            ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.fillRect(0, 0, 200, 140);


            ctx.strokeStyle = '#555';
            ctx.lineWidth = 1;
            ctx.strokeRect(mapX(-14), mapZ(-14), 48 * sc, 28 * sc);


            ctx.strokeStyle = '#888';
            ctx.beginPath();
            ctx.moveTo(mapX(16), mapZ(-14));
            ctx.lineTo(mapX(16), mapZ(-2));
            ctx.moveTo(mapX(16), mapZ(2));
            ctx.lineTo(mapX(16), mapZ(14));
            ctx.stroke();


            Object.values(STALLS).forEach(stall => {
                const x = mapX(stall.position.x);
                const y = mapZ(stall.position.z);
                ctx.fillStyle = '#' + stall.color.toString(16).padStart(6, '0');
                ctx.fillRect(x - 6, y - 3, 12, 6);
            });


            ctx.fillStyle = 'rgba(255, 215, 0, 0.3)';
            const cx1 = mapX(16), cy1 = mapZ(-14);
            const cw = 18 * sc, ch = 28 * sc;
            ctx.fillRect(cx1, cy1, cw, ch);

            // Draw a vector trophy so the minimap marker does not depend on emoji/font support.
            const rewardX = cx1 + cw / 2;
            const rewardY = cy1 + ch / 2;
            ctx.save();
            ctx.translate(rewardX, rewardY);
            ctx.fillStyle = '#ffd54a';
            ctx.strokeStyle = '#fff2a8';
            ctx.lineWidth = 1;

            ctx.beginPath();
            ctx.moveTo(-5, -6);
            ctx.lineTo(5, -6);
            ctx.lineTo(3, 1);
            ctx.quadraticCurveTo(0, 4, -3, 1);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(-5, -3, 3, Math.PI / 2, Math.PI * 1.5);
            ctx.arc(5, -3, 3, -Math.PI / 2, Math.PI / 2);
            ctx.strokeStyle = '#ffd54a';
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillRect(-1, 3, 2, 4);
            ctx.fillRect(-4, 7, 8, 2);
            ctx.restore();
            

            stallOwners.forEach(owner => {
                const x = mapX(owner.position.x);
                const y = mapZ(owner.position.z);
                ctx.fillStyle = '#ffffff';
                ctx.beginPath();
                ctx.arc(x, y, 2, 0, Math.PI * 2);
                ctx.fill();
            });


            if (videoWallMesh) {
                const vx = mapX(videoWallMesh.position.x);
                const vy = mapZ(videoWallMesh.position.z);
                ctx.fillStyle = '#00c8ff';
                ctx.fillRect(vx - 1, vy - 5, 3, 10);
            }


            ctx.fillStyle = '#00ff00';
            ctx.fillRect(mapX(-13.5), mapZ(13.5), 4 * sc, 3);


            const playerX = mapX(camera.position.x);
            const playerY = mapZ(camera.position.z);
            
            ctx.fillStyle = '#f39c12';
            ctx.beginPath();
            ctx.arc(playerX, playerY, 4, 0, Math.PI * 2);
            ctx.fill();


            const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
            ctx.strokeStyle = '#f39c12';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(playerX, playerY);
            ctx.lineTo(playerX + dir.x * 12, playerY + dir.z * 12);
            ctx.stroke();
        }


        // ==================== Input controls ====================
        function onKeyDown(event) {
            if (document.getElementById('practiceModal').classList.contains('show')) return;
            if (mState.active) return;
            
            switch (event.code) {
                case 'KeyW': case 'ArrowUp': moveForward = true; break;
                case 'KeyS': case 'ArrowDown': moveBackward = true; break;
                case 'KeyA': case 'ArrowLeft': moveLeft = true; break;
                case 'KeyD': case 'ArrowRight': moveRight = true; break;
                case 'KeyE':
                    if (nearChallengeZone) {
                        if (isVideoPlaying) stopVideoInScene();
                        enterMillionaireChallenge();
                        controls.unlock();
                    } else if (nearbyStall) {
                        if (isVideoPlaying) stopVideoInScene();
                        openPracticeModal(nearbyStall);
                        controls.unlock();
                    }
                    break;

            }
        }

        function onKeyUp(event) {
            switch (event.code) {
                case 'KeyW': case 'ArrowUp': moveForward = false; break;
                case 'KeyS': case 'ArrowDown': moveBackward = false; break;
                case 'KeyA': case 'ArrowLeft': moveLeft = false; break;
                case 'KeyD': case 'ArrowRight': moveRight = false; break;
            }
        }

        function onWindowResize() {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
            if (cssRenderer) cssRenderer.setSize(window.innerWidth, window.innerHeight);
        }


        // ==================== Vocabulary practice ====================
        function openPracticeModal(stallKey) {
            currentStall = stallKey;
            currentWordIndex = 0;
            
            const stall = STALLS[stallKey];
            const modal = document.getElementById('practiceModal');
            const practiceBody = document.getElementById('practiceBody');
            

            document.getElementById('stallIcon').textContent = stall.icon;
            document.getElementById('stallName').textContent = stall.name;
            document.getElementById('stallDesc').textContent = stall.desc;
            document.getElementById('practiceHeader').style.background = 
                `linear-gradient(135deg, #${stall.color.toString(16)} 0%, #${Math.max(0, stall.color - 0x222222).toString(16).padStart(6, '0')} 100%)`;
            

            practiceBody.innerHTML = `
                <div class="greeting-dialog">
                    <div class="greeting-owner">
                        <div class="owner-avatar">${stall.icon}</div>
                        <div class="owner-label">${stall.name}${t('boss_label')}</div>
                    </div>
                    <div class="greeting-bubble">
                        <p class="greeting-text">${stall.greeting}</p>
                        <p class="greeting-hint">${t(stall.greeting_hint_key)}</p>
                    </div>
                    <button class="btn-start-practice" onclick="startPractice()">
                        <span class="material-symbols-rounded">record_voice_over</span>
                        ${t('start_practice')}
                    </button>
                </div>
            `;
            
            modal.classList.add('show');
            

            setTimeout(() => speakText(stall.greeting), 500);
        }

        function startPractice() {
            const stall = STALLS[currentStall];
            const practiceBody = document.getElementById('practiceBody');
            
            practiceBody.innerHTML = `
                <div class="word-card">
                    <div class="word-chinese" id="wordChinese">${stall.words[0].text}</div>
                    <div class="word-jyutping" id="wordJyutping">${stall.words[0].jyutping}</div>
                    <div class="word-meaning" id="wordMeaning">${stall.words[0].meaning}</div>
                </div>
                
                <div class="practice-controls">
                    <button class="practice-btn btn-demo" onclick="playDemo()">
                        <span class="material-symbols-rounded">volume_up</span>
                        ${t('demo_pronunciation')}
                    </button>
                    <button class="practice-btn btn-record" id="btnRecord">
                        <span class="material-symbols-rounded">mic</span>
                        <span id="recordText">${t('hold_record')}</span>
                    </button>
                    <button class="practice-btn btn-evaluate" id="btnEvaluate" disabled onclick="evaluateRecording()">
                        <span class="material-symbols-rounded">check</span>
                        ${t('evaluate')}
                    </button>
                    <button class="practice-btn btn-next" onclick="nextWord()">
                        <span class="material-symbols-rounded">arrow_forward</span>
                        ${t('next_word')}
                    </button>
                </div>
                
                <div class="audio-player" id="audioPlayer" style="display: none;">
                    <audio id="audioPlayback" controls style="width: 100%;"></audio>
                </div>
                
                <div class="progress-section" id="progressSection">
                    <div class="progress-bar-container">
                        <div class="progress-bar-fill" id="progressBar"></div>
                    </div>
                </div>
                
                <div class="jyutping-comparison" id="jyutpingComparison">
                    <div class="jyutping-row">
                        <div class="jyutping-label">${t('expected_jyutping')}</div>
                        <div class="jyutping-syllables" id="expectedJyutping"></div>
                    </div>
                    <div class="jyutping-row">
                        <div class="jyutping-label">${t('your_pronunciation')}</div>
                        <div class="jyutping-syllables" id="recognizedJyutping"></div>
                    </div>
                </div>
                
                <div class="result-section" id="resultSection">
                    <div class="score-display">
                        <div class="score-value" id="scoreValue">0%</div>
                        <div class="score-label">${t('accuracy')}</div>
                    </div>

                    <div id="feedbackBox" style="background: #fff3cd; padding: 15px; border-radius: 12px; border-left: 4px solid #f39c12;"></div>
                </div>
            `;
            

            setupRecordButton();
        }

        function setupRecordButton() {
            const btn = document.getElementById('btnRecord');
            if (!btn) return;
            

            btn.replaceWith(btn.cloneNode(true));
            const newBtn = document.getElementById('btnRecord');
            

            newBtn.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                startRecording();
            });
            newBtn.addEventListener('pointerup', (e) => {
                e.preventDefault();
                stopRecording();
            });
            newBtn.addEventListener('pointerleave', () => {
                if (isRecording) stopRecording();
            });

            newBtn.addEventListener('contextmenu', (e) => e.preventDefault());
            
            console.log('Recording button bindings are ready.');
        }

        function writeWavString(view, offset, value) {
            for (let index = 0; index < value.length; index++) {
                view.setUint8(offset + index, value.charCodeAt(index));
            }
        }

        function audioBufferToWavBlob(audioBuffer) {
            const sampleCount = audioBuffer.length;
            const monoSamples = new Float32Array(sampleCount);

            // Downmix all input channels so Whisper receives a standard mono WAV file.
            for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
                const channelData = audioBuffer.getChannelData(channel);
                for (let index = 0; index < sampleCount; index++) {
                    monoSamples[index] += channelData[index] / audioBuffer.numberOfChannels;
                }
            }

            const wavBuffer = new ArrayBuffer(44 + sampleCount * 2);
            const view = new DataView(wavBuffer);
            writeWavString(view, 0, 'RIFF');
            view.setUint32(4, 36 + sampleCount * 2, true);
            writeWavString(view, 8, 'WAVE');
            writeWavString(view, 12, 'fmt ');
            view.setUint32(16, 16, true);
            view.setUint16(20, 1, true);
            view.setUint16(22, 1, true);
            view.setUint32(24, audioBuffer.sampleRate, true);
            view.setUint32(28, audioBuffer.sampleRate * 2, true);
            view.setUint16(32, 2, true);
            view.setUint16(34, 16, true);
            writeWavString(view, 36, 'data');
            view.setUint32(40, sampleCount * 2, true);

            let offset = 44;
            for (let index = 0; index < sampleCount; index++, offset += 2) {
                const sample = Math.max(-1, Math.min(1, monoSamples[index]));
                view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
            }

            return new Blob([wavBuffer], { type: 'audio/wav' });
        }

        async function convertRecordingToWav(sourceBlob) {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextClass) {
                throw new Error('Web Audio API is unavailable.');
            }

            const audioContext = new AudioContextClass();
            try {
                const encodedAudio = await sourceBlob.arrayBuffer();
                const audioBuffer = await audioContext.decodeAudioData(encodedAudio.slice(0));
                return audioBufferToWavBlob(audioBuffer);
            } finally {
                await audioContext.close();
            }
        }

        async function startRecording() {
            if (isRecording) return;
            
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                mediaRecorder = new MediaRecorder(stream);
                audioChunks = [];
                
                mediaRecorder.ondataavailable = e => {
                    if (e.data.size > 0) audioChunks.push(e.data);
                };
                mediaRecorder.onstop = async () => {
                    if (audioChunks.length > 0) {
                        try {
                            const sourceType = mediaRecorder.mimeType || 'audio/webm';
                            const sourceBlob = new Blob(audioChunks, { type: sourceType });
                            recordedBlob = await convertRecordingToWav(sourceBlob);
                            document.getElementById('audioPlayback').src = URL.createObjectURL(recordedBlob);
                            document.getElementById('audioPlayer').style.display = 'block';
                            document.getElementById('btnEvaluate').disabled = false;
                            showStatus(t('recording_done'), 'ready');
                        } catch (error) {
                            recordedBlob = null;
                            document.getElementById('btnEvaluate').disabled = true;
                            console.error('Recording conversion to WAV failed.', error);
                            showStatus(t('evaluate_fail'), 'error');
                        }
                    }
                };
                
                mediaRecorder.start();
                isRecording = true;
                document.getElementById('recordText').textContent = t('recording');
                document.getElementById('btnRecord').style.animation = 'pulse-record 0.5s ease infinite';
                showStatus(t('recording_status'), 'recording');
            } catch (error) {
                console.error('Microphone access failed.', error);
                alert(t('mic_error'));
            }
        }

        function stopRecording() {
            if (!isRecording) return;
            
            if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                mediaRecorder.stop();
                mediaRecorder.stream.getTracks().forEach(track => track.stop());
            }
            
            isRecording = false;
            document.getElementById('recordText').textContent = t('hold_record');
            document.getElementById('btnRecord').style.animation = '';
        }

        async function evaluateRecording() {
            if (!recordedBlob || !currentStall) {
                console.error('Evaluation requires a recording and an active stall.', { recordedBlob: !!recordedBlob, currentStall });
                return;
            }
            
            const stall = STALLS[currentStall];
            if (!stall || !stall.words || !stall.words[currentWordIndex]) {
                console.error('The selected vocabulary item is unavailable.', { stall, currentWordIndex });
                return;
            }
            
            const word = stall.words[currentWordIndex];
            
            document.getElementById('progressSection').classList.add('show');
            
            try {
                const formData = new FormData();
                formData.append('audio', recordedBlob, 'recording.wav');
                formData.append('expected_text', word.text);
                formData.append('expected_jyutping', word.jyutping);
                

                let progress = 0;
                const progressBar = document.getElementById('progressBar');
                const progressInterval = setInterval(() => {
                    progress = Math.min(progress + 10, 90);
                    progressBar.style.width = progress + '%';
                }, 200);
                
                const response = await fetch(`${API_BASE}/evaluate`, {
                    method: 'POST',
                    body: formData
                });
                
                clearInterval(progressInterval);
                progressBar.style.width = '100%';
                
                if (!response.ok) {
                    const errorText = await response.text();
                    console.error('Evaluation request failed.', response.status, errorText);
                    throw new Error(`Evaluation request failed: ${response.status}`);
                }
                
                const result = await response.json();
                console.log('Evaluation response:', result);
                

                if (result.error) {
                    console.error('Evaluation API returned an error.', result.error);
                    showStatus(t('evaluate_error') + result.error, 'error');
                    document.getElementById('progressSection').classList.remove('show');
                    return;
                }
                
                setTimeout(() => {
                    document.getElementById('progressSection').classList.remove('show');
                    displayResult(result);
                }, 500);
                
            } catch (error) {
                console.error('Pronunciation evaluation failed.', error);
                document.getElementById('progressSection').classList.remove('show');
                alert(t('evaluate_fail'));
            }
        }

        function generateLocalizedFeedback(result) {
            const score = result.overall_score || 0;
            let level, comment;
            
            if (result.asr_error) {
                return `${t('fb_asr_error')}: ${result.asr_error}`;
            }
            
            if (score >= 0.95) {
                level = t('fb_excellent');
                comment = t('fb_excellent_comment');
            } else if (score >= 0.85) {
                level = t('fb_good');
                comment = t('fb_good_comment');
            } else if (score >= 0.7) {
                level = t('fb_pass');
                comment = t('fb_pass_comment');
            } else if (score >= 0.5) {
                level = t('fb_improve');
                comment = t('fb_improve_comment');
            } else {
                if (result.recognized_text) {
                    level = t('fb_fail');
                    comment = t('fb_fail_comment');
                } else {
                    level = t('fb_unrecognized');
                    comment = t('fb_unrecognized_comment');
                }
            }
            
            let html = `<strong>${t('fb_rating')}: ${level}</strong> ${comment}<br>`;
            
            if (result.recognized_jyutping || result.recognized_text) {
                html += `${t('fb_you_said')}: ${result.recognized_jyutping || result.recognized_text} `;
                html += `${t('fb_correct_answer')}: ${result.expected_jyutping || result.expected_text}<br>`;
            }
            
            if (result.cer !== null && result.cer !== undefined) {
                html += `${t('fb_cer')}: ${(result.cer * 100).toFixed(2)}% `;
            }
            if (result.jyutping_similarity !== null && result.jyutping_similarity !== undefined) {
                html += `${t('fb_jyutping_sim')}: ${(result.jyutping_similarity * 100).toFixed(2)}%<br>`;
            }
            
            html += `${t('fb_overall')}: ${(score * 100).toFixed(2)}%`;
            
            return html;
        }

        function displayResult(apiResponse) {

            const result = apiResponse.result || apiResponse;
            const score = result.overall_score || 0;
            
            console.log('Displaying result:', { score, result });
            
            document.getElementById('scoreValue').textContent = (score * 100).toFixed(1) + '%';
            document.getElementById('feedbackBox').innerHTML = generateLocalizedFeedback(result);
            

            if (result.jyutping_comparison && result.jyutping_comparison.expected_marked) {
                displayJyutpingComparison(result.jyutping_comparison);
                document.getElementById('jyutpingComparison').classList.add('show');
            } else if (result.expected_jyutping && result.recognized_jyutping) {
                displayJyutpingFromStrings(result.expected_jyutping, result.recognized_jyutping);
                document.getElementById('jyutpingComparison').classList.add('show');
            }
            
            document.getElementById('resultSection').classList.add('show');

            const isSuccessfulCompletion = typeof result.passed === 'boolean'
                ? result.passed
                : score >= 0.8;
            const word = currentStall && STALLS[currentStall]
                ? STALLS[currentStall].words[currentWordIndex]
                : null;
            const completionKey = buildCompletionKey(currentStall, word);

            if (isSuccessfulCompletion && currentUser && currentUser.username && completionKey) {
                void completeVocabularyProgress(currentStall, word, completionKey, score);
            }
        }

        function tokenizeJyutping(value) {
            const normalized = typeof value === 'string' ? value.trim() : '';
            if (!normalized) return [];

            if (/\s/.test(normalized)) {
                return normalized.split(/\s+/).filter(Boolean);
            }

            const matched = normalized.match(/[a-z]+[1-6]/gi);
            if (matched && matched.length) {
                return matched;
            }

            return [normalized];
        }

        function extractMarkedJyutpingTokens(markedItems) {
            if (!Array.isArray(markedItems)) return [];

            return markedItems.flatMap(item => tokenizeJyutping(item?.text || ''));
        }

        function renderJyutpingChips(container, tokens, compareTokens) {
            container.innerHTML = '';

            tokens.forEach((token, index) => {
                if (index > 0) container.appendChild(document.createTextNode(' '));

                const comparisonToken = compareTokens[index] || null;
                const isCorrect =
                    comparisonToken &&
                    token.toLowerCase() === comparisonToken.toLowerCase();

                const span = document.createElement('span');
                span.className = `syllable ${isCorrect ? 'correct' : 'incorrect'}`;
                span.textContent = token;
                container.appendChild(span);
            });
        }

        function displayJyutpingComparison(comparison) {
            const expectedEl = document.getElementById('expectedJyutping');
            const recognizedEl = document.getElementById('recognizedJyutping');
            
            const expectedTokens = extractMarkedJyutpingTokens(comparison.expected_marked);
            const recognizedTokens = extractMarkedJyutpingTokens(comparison.recognized_marked);

            renderJyutpingChips(expectedEl, expectedTokens, recognizedTokens);
            renderJyutpingChips(recognizedEl, recognizedTokens, expectedTokens);
        }

        function displayJyutpingFromStrings(expectedJp, recognizedJp) {
            const expectedEl = document.getElementById('expectedJyutping');
            const recognizedEl = document.getElementById('recognizedJyutping');
            
            const expectedTokens = tokenizeJyutping(expectedJp);
            const recognizedTokens = tokenizeJyutping(recognizedJp);

            renderJyutpingChips(expectedEl, expectedTokens, recognizedTokens);
            renderJyutpingChips(recognizedEl, recognizedTokens, expectedTokens);
        }

        function nextWord() {
            if (!currentStall) return;
            
            const stall = STALLS[currentStall];
            currentWordIndex = (currentWordIndex + 1) % stall.words.length;
            const word = stall.words[currentWordIndex];
            
            document.getElementById('wordChinese').textContent = word.text;
            document.getElementById('wordJyutping').textContent = word.jyutping;
            document.getElementById('wordMeaning').textContent = word.meaning;
            

            recordedBlob = null;
            document.getElementById('btnEvaluate').disabled = true;
            document.getElementById('audioPlayer').style.display = 'none';
            document.getElementById('resultSection').classList.remove('show');
            document.getElementById('jyutpingComparison').classList.remove('show');
            document.getElementById('statusBar').classList.remove('show');
        }

        // ==================== TTS ====================
        function loadVoices() {
            availableVoices = speechSynthesis.getVoices();
        }

        function findCantoneseVoice() {
            const priorityLangs = ['zh-HK', 'yue-HK', 'zh-TW', 'zh-CN', 'zh'];
            for (const lang of priorityLangs) {
                const voice = availableVoices.find(v => 
                    v.lang.toLowerCase().includes(lang.toLowerCase())
                );
                if (voice) return voice;
            }
            return availableVoices.find(v => v.lang.startsWith('zh')) || null;
        }

        function speakText(text) {
            if (!('speechSynthesis' in window)) return;
            
            speechSynthesis.cancel();
            
            const utterance = new SpeechSynthesisUtterance(text);
            const voice = findCantoneseVoice();
            if (voice) utterance.voice = voice;
            utterance.lang = 'zh-HK';
            utterance.rate = 0.8;
            
            speechSynthesis.speak(utterance);
        }

        function playDemo() {
            const text = document.getElementById('wordChinese').textContent;
            speakText(text);
        }

        function showStatus(message, type) {
            const statusBar = document.getElementById('statusBar');
            document.getElementById('statusText').textContent = message;
            statusBar.className = `status-bar show ${type}`;
        }


        // ==================== Practice modal controls ====================
        function closeModal() {
            document.getElementById('practiceModal').classList.remove('show');
            document.getElementById('statusBar').classList.remove('show');
            currentStall = null;

            if (isRecording) stopRecording();
        }
        
        document.getElementById('closeModal').addEventListener('click', closeModal);

        document.getElementById('practiceModal').addEventListener('click', (e) => {
            if (e.target.id === 'practiceModal') {
                closeModal();
            }
        });

        const wordsLearnedCard = document.getElementById('wordsLearnedCard');
        if (wordsLearnedCard) {
            wordsLearnedCard.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openLearnedWordsModal();
                }
            });
        }

        const learnedWordsModal = document.getElementById('learnedWordsModal');
        if (learnedWordsModal) {
            learnedWordsModal.addEventListener('click', (e) => {
                if (e.target.id === 'learnedWordsModal') {
                    closeLearnedWordsModal();
                }
            });
        }


        let loadProgress = 0;
        let loadInterval = null;

        // ==================== Loading screen ====================
        function startLoading() {
            loadProgress = 0;
            loadInterval = setInterval(() => {
                loadProgress += Math.random() * 15;
                if (loadProgress >= 100) {
                    loadProgress = 100;
                    clearInterval(loadInterval);

                    setTimeout(() => init(), 300);
                }
                document.getElementById('loadingProgress').style.width = loadProgress + '%';
                
                const texts = t('loading_texts');
                document.getElementById('loadingText').textContent = texts[Math.min(3, Math.floor(loadProgress / 25))];
            }, 100);
        }


        // ==================== Millionaire Challenge entrance ====================
        function createChallengeZoneEntrance() {

            const streetLight = new THREE.PointLight(0x6adfff, 0.95, 12);
            streetLight.position.set(16, 5, 0);
            scene.add(streetLight);



            const signCanvas = document.createElement('canvas');
            signCanvas.width = 512;
            signCanvas.height = 128;
            const sCtx = signCanvas.getContext('2d');
            sCtx.fillStyle = '#041127';
            sCtx.fillRect(0, 0, 512, 128);
            const signGrad = sCtx.createLinearGradient(0, 0, 512, 128);
            signGrad.addColorStop(0, '#0c49c7');
            signGrad.addColorStop(1, '#07265d');
            sCtx.fillStyle = signGrad;
            sCtx.fillRect(8, 8, 496, 112);
            sCtx.strokeStyle = '#7be8ff';
            sCtx.lineWidth = 4;
            sCtx.strokeRect(4, 4, 504, 120);
            sCtx.font = 'bold 40px "Orbitron", "Microsoft YaHei", sans-serif';
            sCtx.fillStyle = '#ffd700';
            sCtx.textAlign = 'center';
            sCtx.textBaseline = 'middle';
            sCtx.fillText('Millionaire Challenge', 256, 64);

            const signTex = new THREE.CanvasTexture(signCanvas);
            const signMesh = new THREE.Mesh(
                new THREE.PlaneGeometry(3.5, 0.9),
                new THREE.MeshBasicMaterial({ map: signTex, transparent: true })
            );
            signMesh.position.set(16, 6.5, 0);
            signMesh.rotation.y = -Math.PI / 2;
            scene.add(signMesh);


            const corridorLight1 = new THREE.PointLight(0x2e7cff, 0.65, 12);
            corridorLight1.position.set(19, 4, 0);
            scene.add(corridorLight1);
            const corridorLight2 = new THREE.PointLight(0x6ae7ff, 0.55, 12);
            corridorLight2.position.set(22, 4, 0);
            scene.add(corridorLight2);
        }

        function registerWorldObstacle(x, z, halfW, halfD) {
            worldObstacles.push({ x, z, halfW, halfD });
        }

        function createMillionaireRoomSet() {
            if (millionaireRoomSet.group) return;

            const room = new THREE.Group();
            room.position.set(25, 0, 0);
            scene.add(room);
            millionaireRoomSet.group = room;

            const floor = new THREE.Mesh(
                new THREE.PlaneGeometry(17.4, 25.6),
                new THREE.MeshStandardMaterial({
                    color: 0x07111f,
                    metalness: 0,
                    roughness: 1
                })
            );
            floor.rotation.x = -Math.PI / 2;
            floor.position.y = 0.03;
            floor.position.z = -0.4;
            room.add(floor);

            const floorGlowMat = new THREE.MeshBasicMaterial({ color: 0x4bcfff, transparent: true, opacity: 0.42 });
            [
                { x: -6.2, z: -0.4, w: 0.08, d: 20.6 },
                { x: 6.2, z: -0.4, w: 0.08, d: 20.6 },
                { x: 0, z: 8.6, w: 14.8, d: 0.08 },
                { x: 0, z: -10.4, w: 14.8, d: 0.08 }
            ].forEach(strip => {
                const mesh = new THREE.Mesh(
                    new THREE.BoxGeometry(strip.w, 0.02, strip.d),
                    floorGlowMat
                );
                mesh.position.set(strip.x, 0.05, strip.z);
                room.add(mesh);
            });

            const outerBase = new THREE.Mesh(
                new THREE.CylinderGeometry(4.8, 5.35, 0.28, 80),
                new THREE.MeshStandardMaterial({ color: 0x081c3b, metalness: 0.78, roughness: 0.3 })
            );
            outerBase.position.set(0, 0.14, -1.1);
            room.add(outerBase);

            const innerBase = new THREE.Mesh(
                new THREE.CylinderGeometry(3.95, 4.48, 0.2, 80),
                new THREE.MeshStandardMaterial({ color: 0x0d2452, metalness: 0.82, roughness: 0.24 })
            );
            innerBase.position.set(0, 0.26, -1.1);
            room.add(innerBase);

            millionaireRoomSet.stageRingOuter = new THREE.Mesh(
                new THREE.TorusGeometry(4.45, 0.05, 10, 80),
                new THREE.MeshBasicMaterial({ color: 0x72e9ff })
            );
            millionaireRoomSet.stageRingOuter.rotation.x = -Math.PI / 2;
            millionaireRoomSet.stageRingOuter.position.set(0, 0.3, -1.1);
            room.add(millionaireRoomSet.stageRingOuter);

            millionaireRoomSet.stageRingInner = new THREE.Mesh(
                new THREE.TorusGeometry(3.52, 0.04, 10, 80),
                new THREE.MeshBasicMaterial({ color: 0xffd66b })
            );
            millionaireRoomSet.stageRingInner.rotation.x = -Math.PI / 2;
            millionaireRoomSet.stageRingInner.position.set(0, 0.35, -1.1);
            room.add(millionaireRoomSet.stageRingInner);

            function buildPortalArch(x) {
                const arch = new THREE.Group();
                const archMat = new THREE.MeshStandardMaterial({
                    color: 0x0e2f66,
                    emissive: 0x0b3f8f,
                    emissiveIntensity: 0.45,
                    metalness: 0.55,
                    roughness: 0.26
                });
                const trimMat = new THREE.MeshBasicMaterial({ color: 0x77ecff, transparent: true, opacity: 0.88 });

                const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 6.5, 0.5), archMat);
                leftPillar.position.set(-0.95, 3.25, 0);
                arch.add(leftPillar);

                const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 6.5, 0.5), archMat);
                rightPillar.position.set(0.95, 3.25, 0);
                arch.add(rightPillar);

                const bridge = new THREE.Mesh(
                    new THREE.TorusGeometry(0.95, 0.18, 12, 48, Math.PI),
                    archMat
                );
                bridge.rotation.z = Math.PI;
                bridge.position.set(0, 6.0, 0);
                arch.add(bridge);

                const glowLeft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 5.9, 0.08), trimMat);
                glowLeft.position.set(-0.58, 3.1, 0.28);
                arch.add(glowLeft);

                const glowRight = new THREE.Mesh(new THREE.BoxGeometry(0.08, 5.9, 0.08), trimMat);
                glowRight.position.set(0.58, 3.1, 0.28);
                arch.add(glowRight);

                const glowBridge = new THREE.Mesh(
                    new THREE.TorusGeometry(0.62, 0.04, 8, 48, Math.PI),
                    trimMat
                );
                glowBridge.rotation.z = Math.PI;
                glowBridge.position.set(0, 5.74, 0.26);
                arch.add(glowBridge);

                arch.position.set(x, 0, -4.1);
                arch.rotation.y = x < 0 ? 0.14 : -0.14;
                return arch;
            }

            millionaireRoomSet.leftArch = buildPortalArch(-4.85);
            millionaireRoomSet.rightArch = buildPortalArch(4.85);
            room.add(millionaireRoomSet.leftArch);
            room.add(millionaireRoomSet.rightArch);

            const leftAudience = createMillionaireAudienceBank(-6.15, -5.8, -1);
            leftAudience.scale.set(0.78, 0.82, 0.82);
            room.add(leftAudience);

            const rightAudience = createMillionaireAudienceBank(6.15, -5.8, 1);
            rightAudience.scale.set(0.78, 0.82, 0.82);
            room.add(rightAudience);

            const rearAudience = createMillionaireAudienceBank(0, -10.7, 1);
            rearAudience.scale.set(1.2, 0.74, 0.64);
            rearAudience.rotation.y = Math.PI;
            room.add(rearAudience);

            const rearWall = new THREE.Mesh(
                new THREE.BoxGeometry(15.6, 8.6, 0.34),
                new THREE.MeshStandardMaterial({
                    color: 0x061225,
                    emissive: 0x081a34,
                    emissiveIntensity: 0.34
                })
            );
            rearWall.position.set(0, 4.3, -12.15);
            room.add(rearWall);

            for (let i = -2; i <= 2; i++) {
                const lightColumn = new THREE.Mesh(
                    new THREE.BoxGeometry(0.24, 8.0, 0.12),
                    new THREE.MeshBasicMaterial({ color: i === 0 ? 0x7be6ff : 0x2f6de6, transparent: true, opacity: 0.85 })
                );
                lightColumn.position.set(i * 2.4, 4.0, -10.3);
                room.add(lightColumn);
            }

            const centerLogoTower = new THREE.Group();
            const questionKiosk = createMillionaireQuestionKiosk();
            questionKiosk.position.set(0, 0.02, 0.08);
            centerLogoTower.add(questionKiosk);
            millionaireRoomSet.kioskGlowFront = questionKiosk.userData.glowFront || null;
            millionaireRoomSet.kioskGlowBack = questionKiosk.userData.glowBack || null;

            const logoCanvas = document.createElement('canvas');
            logoCanvas.width = 768;
            logoCanvas.height = 768;
            const lCtx = logoCanvas.getContext('2d');
            lCtx.clearRect(0, 0, 768, 768);
            lCtx.strokeStyle = '#77eaff';
            lCtx.lineWidth = 6;
            lCtx.beginPath();
            lCtx.arc(384, 384, 270, 0, Math.PI * 2);
            lCtx.stroke();
            lCtx.beginPath();
            lCtx.arc(384, 384, 244, 0, Math.PI * 2);
            lCtx.stroke();
            for (let i = 0; i < 12; i++) {
                const angle = (Math.PI * 2 / 12) * i;
                lCtx.beginPath();
                lCtx.moveTo(384, 384);
                lCtx.lineTo(384 + Math.cos(angle) * 212, 384 + Math.sin(angle) * 212);
                lCtx.strokeStyle = i % 2 === 0 ? 'rgba(255,214,107,0.48)' : 'rgba(119,234,255,0.34)';
                lCtx.lineWidth = 3;
                lCtx.stroke();
            }
            lCtx.font = '700 40px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#eff8ff';
            lCtx.textAlign = 'center';
            lCtx.fillText('WHO WANTS TO BE A', 384, 154);
            lCtx.font = '900 96px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#ffd66b';
            lCtx.shadowColor = '#6ae7ff';
            lCtx.shadowBlur = 26;
            lCtx.fillText('MILLIONAIRE', 384, 398);
            lCtx.shadowBlur = 0;
            lCtx.strokeStyle = 'rgba(255,214,107,0.55)';
            lCtx.lineWidth = 3;
            lCtx.beginPath();
            lCtx.moveTo(226, 456);
            lCtx.lineTo(542, 456);
            lCtx.stroke();
            lCtx.font = '800 54px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#9bc9ff';
            lCtx.fillText('CHALLENGE', 384, 546);

            const logoTexture = new THREE.CanvasTexture(logoCanvas);
            const logoPlane = new THREE.Mesh(
                new THREE.PlaneGeometry(3.3, 3.3),
                new THREE.MeshBasicMaterial({ map: logoTexture, transparent: true })
            );
            logoPlane.position.set(0, 3.9, -3.8);
            centerLogoTower.add(logoPlane);

            millionaireRoomSet.haloRing = new THREE.Mesh(
                new THREE.TorusGeometry(1.88, 0.05, 12, 96),
                new THREE.MeshBasicMaterial({ color: 0x71e7ff })
            );
            millionaireRoomSet.haloRing.position.set(0, 3.9, -3.94);
            centerLogoTower.add(millionaireRoomSet.haloRing);

            millionaireRoomSet.haloRingInner = new THREE.Mesh(
                new THREE.TorusGeometry(1.54, 0.04, 12, 96),
                new THREE.MeshBasicMaterial({ color: 0xffd66b })
            );
            millionaireRoomSet.haloRingInner.position.set(0, 3.9, -3.87);
            centerLogoTower.add(millionaireRoomSet.haloRingInner);

            centerLogoTower.position.set(0, 0, -1.05);
            room.add(centerLogoTower);
            millionaireRoomSet.centerLogoTower = centerLogoTower;

            const playerChair = createMillionaireChair(-2.1, 0.86, Math.PI * 0.44);
            playerChair.scale.set(0.88, 0.88, 0.88);
            room.add(playerChair);

            const hostChair = createMillionaireChair(2.1, 0.62, -Math.PI * 0.56);
            hostChair.scale.set(0.88, 0.88, 0.88);
            room.add(hostChair);

            const aisleLight = new THREE.Mesh(
                new THREE.BoxGeometry(0.14, 0.02, 3.6),
                new THREE.MeshBasicMaterial({ color: 0xffd66b, transparent: true, opacity: 0.7 })
            );
            aisleLight.position.set(0, 0.38, 1.05);
            room.add(aisleLight);

            const stageKeyLight = new THREE.SpotLight(0xf6fbff, 2.8, 30, Math.PI / 5.5, 0.45, 1);
            stageKeyLight.position.set(0, 10.8, 6.3);
            stageKeyLight.target.position.set(0, 1.9, -1.2);
            room.add(stageKeyLight);
            room.add(stageKeyLight.target);

            const stageFillLight = new THREE.PointLight(0x7ee6ff, 1.8, 18);
            stageFillLight.position.set(5.8, 5.3, -2.2);
            room.add(stageFillLight);

            const stageFillLightLeft = new THREE.PointLight(0x2f7fff, 1.45, 18);
            stageFillLightLeft.position.set(-5.8, 5.3, -2.2);
            room.add(stageFillLightLeft);

            const rearGlow = new THREE.PointLight(0x1946b8, 1.3, 18);
            rearGlow.position.set(0, 5.9, -10.7);
            room.add(rearGlow);

            millionaireRoomSet.logoGlow = new THREE.PointLight(0xffd66b, 1.08, 10);
            millionaireRoomSet.logoGlow.position.set(0, 4.2, -4.8);
            room.add(millionaireRoomSet.logoGlow);

            loadGLB('waiter').then(npc => {
                npc.scale.set(1.34, 1.34, 1.34);
                npc.position.set(2.22, 0.24, 0.08);
                npc.rotation.y = -Math.PI / 2 - 0.1;
                millionaireRoomSet.hostBaseY = 0.24;
                millionaireRoomSet.hostBaseRotation = npc.rotation.y;
                millionaireRoomSet.hostNPC = npc;
                room.add(npc);
            }).catch(e => {
                console.warn('Host NPC load failed.', e);
                const fallback = createStallOwnerMesh(0x214b7a);
                fallback.position.set(2.22, 0.24, 0.08);
                fallback.rotation.y = -Math.PI / 2 - 0.1;
                millionaireRoomSet.hostBaseY = 0.24;
                millionaireRoomSet.hostBaseRotation = fallback.rotation.y;
                millionaireRoomSet.hostNPC = fallback;
                room.add(fallback);
            });

            registerWorldObstacle(25, -1.1, 5.6, 5.6);
            registerWorldObstacle(18.8, -5.8, 1.9, 3.3);
            registerWorldObstacle(31.2, -5.8, 1.9, 3.3);
            registerWorldObstacle(25, -10.7, 4.4, 2.0);
        }

        function positionCameraForMillionaire() {
            if (!millionaireRoomSet.group) return;

            if (!mState.savedCameraPosition) {
                mState.savedCameraPosition = camera.position.clone();
                mState.savedCameraQuaternion = camera.quaternion.clone();
            }

            moveForward = false;
            moveBackward = false;
            moveLeft = false;
            moveRight = false;
            camera.position.copy(millionaireRoomSet.cameraPosition);
            camera.lookAt(millionaireRoomSet.cameraTarget);
        }

        function restoreCameraFromMillionaire() {
            if (mState.savedCameraPosition) {
                camera.position.copy(mState.savedCameraPosition);
            } else {
                camera.position.set(14, CONFIG.PLAYER_HEIGHT, 0);
            }

            if (mState.savedCameraQuaternion) {
                camera.quaternion.copy(mState.savedCameraQuaternion);
            }

            camera.position.y = CONFIG.PLAYER_HEIGHT;
            mState.savedCameraPosition = null;
            mState.savedCameraQuaternion = null;
        }

        function updateMillionaireRoomSet() {
            if (!millionaireRoomSet.group) return;

            const targetStageOffsetX = 0;
            if (millionaireRoomSet.stageRingOuter) millionaireRoomSet.stageRingOuter.rotation.z += 0.0022;
            if (millionaireRoomSet.stageRingInner) millionaireRoomSet.stageRingInner.rotation.z -= 0.0017;
            if (millionaireRoomSet.haloRing) millionaireRoomSet.haloRing.rotation.z += 0.0032;
            if (millionaireRoomSet.haloRingInner) millionaireRoomSet.haloRingInner.rotation.z -= 0.0024;
            if (millionaireRoomSet.centerLogoTower) {
                millionaireRoomSet.centerLogoTower.position.x += (targetStageOffsetX - millionaireRoomSet.centerLogoTower.position.x) * 0.12;
                millionaireRoomSet.centerLogoTower.position.y = Math.sin(frameCount * 0.018) * 0.055;
            }
            millionaireRoomSet.leftArch.rotation.y = 0.14 + Math.sin(frameCount * 0.012) * 0.02;
            millionaireRoomSet.rightArch.rotation.y = -0.14 - Math.sin(frameCount * 0.012) * 0.02;
            millionaireRoomSet.logoGlow.intensity = 1.0 + Math.sin(frameCount * 0.022) * 0.16;
            if (millionaireRoomSet.kioskGlowFront) millionaireRoomSet.kioskGlowFront.material.opacity = 0.2 + Math.sin(frameCount * 0.035) * 0.05;
            if (millionaireRoomSet.kioskGlowBack) millionaireRoomSet.kioskGlowBack.material.opacity = 0.2 + Math.cos(frameCount * 0.035) * 0.05;

            if (millionaireRoomSet.hostNPC) {
                millionaireRoomSet.hostNPC.position.y = millionaireRoomSet.hostBaseY + Math.sin(frameCount * 0.025) * 0.035;
                millionaireRoomSet.hostNPC.rotation.y = millionaireRoomSet.hostBaseRotation + Math.sin(frameCount * 0.014) * 0.04;
            }

            if (mState.active) {
                camera.position.copy(millionaireRoomSet.cameraPosition);
                camera.lookAt(millionaireRoomSet.cameraTarget);
            }
        }

        // ==================== Millionaire game engine ====================
        const MILLIONAIRE_QUESTION_BANK_URLS = getMillionaireQuestionBankUrls(window);
        // The demo package includes the supplied Millionaire background and countdown audio.
        const ENABLE_MILLIONAIRE_AUDIO = true;
        let millionaireQuestionPool = null;
        let millionaireQuestionPoolPromise = null;

        function shuffleMillionaireQuestions(arr) {
            const a = [...arr];
            for (let i = a.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [a[i], a[j]] = [a[j], a[i]];
            }
            return a;
        }

        function getMillionairePoolKey(lang = currentLang) {
            return lang === 'en' ? 'english_pool' : 'mandarin_pool';
        }

        function normalizeMillionairePoolQuestion(question, difficulty) {
            return {
                id: question.id,
                type: 'knowledge',
                q: question.q,
                options: Array.isArray(question.opt) ? question.opt : [],
                answer: question.ans,
                difficulty
            };
        }

        async function ensureMillionaireQuestionPoolLoaded() {
            if (millionaireQuestionPool) {
                return millionaireQuestionPool;
            }

            if (!millionaireQuestionPoolPromise) {
                millionaireQuestionPoolPromise = (async () => {
                    let lastError = null;

                    for (const url of MILLIONAIRE_QUESTION_BANK_URLS) {
                        try {
                            const response = await fetch(url, {
                                credentials: 'same-origin',
                                cache: 'no-store'
                            });

                            if (!response.ok) {
                                throw new Error(`Failed to load question bank: ${response.status}`);
                            }

                            const data = await response.json();
                            console.info('Millionaire question bank loaded from:', url);
                            return data;
                        } catch (error) {
                            lastError = error;
                            console.warn('Question bank load attempt failed:', url, error);
                        }
                    }

                    throw lastError || new Error('No millionaire question bank source available.');
                })()
                    .then(data => {
                        millionaireQuestionPool = data;
                        return data;
                    })
                    .catch(error => {
                        console.warn('Failed to load millionaire question bank, using fallback questions.', error);
                        millionaireQuestionPoolPromise = null;
                        return null;
                    });
            }

            return millionaireQuestionPoolPromise;
        }

        function getExternalMillionaireQuestions(lang = currentLang) {
            if (!millionaireQuestionPool) {
                return [];
            }

            const pool = millionaireQuestionPool[getMillionairePoolKey(lang)];
            if (!pool) {
                return [];
            }

            return [
                ...(pool.easy || []).map(question => normalizeMillionairePoolQuestion(question, 1)),
                ...(pool.medium || []).map(question => normalizeMillionairePoolQuestion(question, 2)),
                ...(pool.hard || []).map(question => normalizeMillionairePoolQuestion(question, 3))
            ];
        }

        function buildMillionaireQuestionSet(questionSource) {
            const easy = questionSource.filter(q => q.difficulty === 1);
            const medium = questionSource.filter(q => q.difficulty === 2);
            const hard = questionSource.filter(q => q.difficulty === 3);

            if (easy.length < 5 || medium.length < 5 || hard.length < 5) {
                return null;
            }

            return [
                ...shuffleMillionaireQuestions(easy).slice(0, 5),
                ...shuffleMillionaireQuestions(medium).slice(0, 5),
                ...shuffleMillionaireQuestions(hard).slice(0, 5),
            ];
        }

        let mState = {
            active: false,
            currentLevel: 0,      // 0-indexed (0 = Q1)
            questions: [],         // 15 selected questions
            timer: 30,
            timerInterval: null,
            answered: false,
            isMuted: false,
            bgm: null,
            countdownWarningSfx: null,
            countdownWarningDelayMs: 0,
            countdownWarningTimeoutId: null,
            countdownWarningPlaybackRate: 1,
            savedCameraPosition: null,
            savedCameraQuaternion: null,
        };

        function disposeMillionaireStage() {
            if (mState.timerInterval) {
                clearInterval(mState.timerInterval);
                mState.timerInterval = null;
            }
            if (mState.countdownWarningTimeoutId) {
                clearTimeout(mState.countdownWarningTimeoutId);
                mState.countdownWarningTimeoutId = null;
            }
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
        }

        function resizeMillionaireStage() {
            if (mState.active) {
                positionCameraForMillionaire();
            }
        }

        function createMillionaireQuestionKiosk() {
            const kiosk = new THREE.Group();
            const metalMat = new THREE.MeshStandardMaterial({ color: 0xdce4f0, metalness: 0.9, roughness: 0.2 });
            const sideMat = new THREE.MeshStandardMaterial({ color: 0x8f9eb4, metalness: 0.82, roughness: 0.26 });
            const frameMat = new THREE.MeshStandardMaterial({ color: 0x101a2d, metalness: 0.68, roughness: 0.24 });
            const cableMat = new THREE.MeshStandardMaterial({ color: 0x0d0f16, metalness: 0.5, roughness: 0.58 });

            const basePlate = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.08, 1.12), metalMat);
            basePlate.position.y = 0.04;
            kiosk.add(basePlate);

            const stemLower = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.06, 0.42), sideMat);
            stemLower.position.set(0, 0.56, 0.02);
            stemLower.rotation.z = -0.2;
            kiosk.add(stemLower);

            const stemUpper = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.76, 0.4), sideMat);
            stemUpper.position.set(0.04, 1.3, 0.05);
            stemUpper.rotation.z = 0.25;
            kiosk.add(stemUpper);

            const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.28, 20), metalMat);
            neck.position.set(0.2, 1.64, 0.06);
            kiosk.add(neck);

            const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.22, 10), cableMat);
            cable.position.set(-0.19, 0.88, 0.24);
            cable.rotation.x = Math.PI / 18;
            kiosk.add(cable);

            const monitorCanvas = document.createElement('canvas');
            monitorCanvas.width = 512;
            monitorCanvas.height = 320;
            const mCtx = monitorCanvas.getContext('2d');
            mCtx.fillStyle = '#3a3d72';
            mCtx.fillRect(0, 0, 512, 320);

            mCtx.fillStyle = '#f2f4ff';
            mCtx.fillRect(0, 0, 5, 320);
            mCtx.fillRect(507, 0, 5, 320);

            mCtx.strokeStyle = '#2f74ff';
            mCtx.lineWidth = 2;
            for (let i = 0; i < 3; i++) {
                mCtx.beginPath();
                mCtx.arc(62 + i * 52, 28, 18, 0, Math.PI * 2);
                mCtx.stroke();
            }

            mCtx.font = '700 18px "Orbitron", "Noto Sans HK", sans-serif';
            mCtx.fillStyle = '#ffbc4d';
            mCtx.fillText('15,000', 220, 28);
            mCtx.fillStyle = '#ffd166';
            mCtx.fillText('14,000', 220, 46);
            mCtx.fillStyle = '#f8fbff';
            mCtx.fillText('10,000', 220, 64);

            mCtx.fillStyle = '#2f8dff';
            mCtx.fillRect(215, 152, 90, 12);
            mCtx.fillStyle = '#fbd66e';
            mCtx.font = '700 18px "Orbitron", "Noto Sans HK", sans-serif';
            mCtx.fillText('1,000', 220, 162);

            const drawHexBar = (x, y, w, h, text, textColor = '#f8f8ff') => {
                mCtx.fillStyle = '#06080f';
                mCtx.strokeStyle = '#1f7fff';
                mCtx.lineWidth = 2;
                mCtx.beginPath();
                mCtx.moveTo(x + 16, y);
                mCtx.lineTo(x + w - 16, y);
                mCtx.lineTo(x + w, y + h / 2);
                mCtx.lineTo(x + w - 16, y + h);
                mCtx.lineTo(x + 16, y + h);
                mCtx.lineTo(x, y + h / 2);
                mCtx.closePath();
                mCtx.fill();
                mCtx.stroke();
                mCtx.font = '700 22px "Noto Sans HK", sans-serif';
                mCtx.fillStyle = textColor;
                mCtx.fillText(text, x + 22, y + h * 0.72);
            };

            drawHexBar(48, 176, 416, 42, 'Cantonese Culture Quiz');
            drawHexBar(48, 232, 180, 38, 'A: Tones', '#ffd07a');
            drawHexBar(284, 232, 180, 38, 'B: Food', '#ffd07a');
            drawHexBar(48, 278, 180, 38, 'C: Market', '#ffd07a');
            drawHexBar(284, 278, 180, 38, 'D: Transport', '#ffd07a');

            const screenTexture = new THREE.CanvasTexture(monitorCanvas);
            const screenMat = new THREE.MeshBasicMaterial({ map: screenTexture });
            const glowMat = new THREE.MeshBasicMaterial({ color: 0x66dcff, transparent: true, opacity: 0.22 });

            const frameCore = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.36), frameMat);
            frameCore.position.set(0.34, 1.92, 0.05);
            kiosk.add(frameCore);

            const panelFrameMat = new THREE.MeshStandardMaterial({ color: 0x141d31, metalness: 0.72, roughness: 0.24 });
            const playerPanelFrame = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.78, 0.05), panelFrameMat);
            playerPanelFrame.position.set(-0.24, 2.02, 0.05);
            playerPanelFrame.rotation.set(0, -Math.PI / 2, 0);
            kiosk.add(playerPanelFrame);

            const judgePanelFrame = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.78, 0.05), panelFrameMat);
            judgePanelFrame.position.set(0.92, 2.02, 0.05);
            judgePanelFrame.rotation.set(0, Math.PI / 2, 0);
            kiosk.add(judgePanelFrame);

            const playerScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.72), screenMat);
            playerScreen.position.set(-0.25, 2.02, 0.078);
            playerScreen.rotation.set(0, -Math.PI / 2, 0);
            kiosk.add(playerScreen);

            const judgeScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.72), screenMat);
            judgeScreen.position.set(0.93, 2.02, 0.078);
            judgeScreen.rotation.set(0, Math.PI / 2, 0);
            kiosk.add(judgeScreen);

            const glowFront = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.8), glowMat);
            glowFront.position.set(-0.25, 2.02, 0.09);
            glowFront.rotation.set(0, -Math.PI / 2, 0);
            kiosk.add(glowFront);

            const glowBack = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.8), glowMat.clone());
            glowBack.position.set(0.93, 2.02, 0.09);
            glowBack.rotation.set(0, Math.PI / 2, 0);
            kiosk.add(glowBack);

            kiosk.rotation.y = 0;
            kiosk.userData.glowFront = glowFront;
            kiosk.userData.glowBack = glowBack;
            return kiosk;
        }

        function createMillionaireChair(x, z, rotY) {
            const chair = new THREE.Group();
            const shellMat = new THREE.MeshStandardMaterial({ color: 0x1a2239, metalness: 0.45, roughness: 0.34 });
            const trimMat = new THREE.MeshStandardMaterial({ color: 0xb78a3d, metalness: 0.8, roughness: 0.24 });
            const seatMat = new THREE.MeshStandardMaterial({ color: 0x07101d, metalness: 0.22, roughness: 0.5 });

            const seat = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.24, 6, 10), shellMat);
            seat.rotation.z = Math.PI / 2;
            seat.position.set(0, 0.82, 0);
            chair.add(seat);

            const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.1, 0.74), seatMat);
            cushion.position.set(0, 0.82, 0);
            chair.add(cushion);

            const back = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.92, 0.12), shellMat);
            back.position.set(0, 1.28, -0.32);
            chair.add(back);

            const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.82, 12), trimMat);
            stem.position.set(0, 0.4, 0);
            chair.add(stem);

            const base = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.5, 0.06, 20), trimMat);
            base.position.set(0, 0.03, 0);
            chair.add(base);

            [-0.4, 0.4].forEach(side => {
                const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 0.72), shellMat);
                arm.position.set(side, 1.02, 0.04);
                arm.rotation.z = side > 0 ? -0.18 : 0.18;
                chair.add(arm);

                const goldTrim = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.56, 0.74), trimMat);
                goldTrim.position.set(side * 0.95, 1.04, 0.04);
                goldTrim.rotation.z = side > 0 ? -0.18 : 0.18;
                chair.add(goldTrim);
            });

            chair.position.set(x, 0.16, z);
            chair.rotation.y = rotY;
            return chair;
        }

        function createMillionaireAudienceBank(x, z, facingDir = 1) {
            const bank = new THREE.Group();
            const tierMat = new THREE.MeshStandardMaterial({ color: 0x08152b, metalness: 0.36, roughness: 0.74 });
            const glowMat = new THREE.MeshBasicMaterial({ color: 0x4cd7ff });
            const silhouetteMat = new THREE.MeshStandardMaterial({ color: 0x090f17, roughness: 0.94 });

            for (let row = 0; row < 3; row++) {
                const step = new THREE.Mesh(
                    new THREE.BoxGeometry(5.2 - row * 0.3, 0.5, 2.2),
                    tierMat
                );
                step.position.set(0, row * 0.58, row * 1.28);
                bank.add(step);

                const rail = new THREE.Mesh(
                    new THREE.BoxGeometry(5.16 - row * 0.3, 0.05, 0.08),
                    glowMat
                );
                rail.position.set(0, row * 0.58 + 0.28, row * 1.28 - 1.04);
                bank.add(rail);

                for (let seat = -2; seat <= 2; seat++) {
                    const spectator = new THREE.Group();
                    const body = new THREE.Mesh(
                        new THREE.CylinderGeometry(0.16, 0.18, 0.46, 10),
                        silhouetteMat
                    );
                    body.position.y = 0.24;
                    spectator.add(body);

                    const head = new THREE.Mesh(
                        new THREE.SphereGeometry(0.13, 10, 10),
                        silhouetteMat
                    );
                    head.position.y = 0.58;
                    spectator.add(head);

                    spectator.position.set(seat * 0.9, row * 0.58 + 0.35, row * 1.28 - 0.18);
                    bank.add(spectator);
                }
            }

            bank.position.set(x, 0.12, z);
            bank.rotation.y = facingDir > 0 ? -0.92 : 0.92;
            return bank;
        }

        function renderMillionaireVisualCard(question) {
            const card = document.getElementById('millionaireVisualCard');
            if (question.type === 'jyutping' && question.visual) {
                card.classList.remove('is-hidden');
                card.innerHTML = `
                    <div class="millionaire-visual-emoji">${question.visual}</div>
                    <div class="millionaire-visual-label">${question.visualLabel || ''}</div>
                `;
            } else {
                card.classList.add('is-hidden');
                card.innerHTML = '';
            }
        }

        function selectQuestions(lang = currentLang) {
            const externalQuestions = buildMillionaireQuestionSet(getExternalMillionaireQuestions(lang));
            if (externalQuestions) {
                return externalQuestions;
            }

            return buildMillionaireQuestionSet(QUESTION_BANK) || [];
        }

        function updateMillionaireMuteButton() {
            const muteBtn = document.getElementById('mMuteBtn');
            if (!muteBtn) return;
            muteBtn.textContent = mState.isMuted ? 'Unmute' : 'Mute';
        }

        function millionaireToggleMute() {
            mState.isMuted = !mState.isMuted;
            if (mState.bgm) {
                mState.bgm.muted = mState.isMuted;
            }
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.muted = mState.isMuted;
            }
            updateMillionaireMuteButton();
        }

        async function enterMillionaireChallenge() {
            disposeMillionaireStage();
            await ensureMillionaireQuestionPoolLoaded();
            mState.active = true;
            mState.currentLevel = 0;
            mState.questions = selectQuestions(currentLang);
            mState.answered = false;
            positionCameraForMillionaire();
            updateMillionaireMuteButton();

            const overlay = document.getElementById('millionaireOverlay');
            overlay.classList.add('show');
            overlay.setAttribute('aria-hidden', 'false');
            overlay.inert = false;
            document.getElementById('questionArea').style.display = '';
            document.getElementById('mResultScreen').style.display = 'none';
            renderMillionaireVisualCard({ type: 'knowledge' });

            try {
                if (!ENABLE_MILLIONAIRE_AUDIO) {
                    throw new Error('Millionaire audio is disabled in the source-code submission.');
                }
                if (!mState.bgm) {
                    mState.bgm = new Audio('src/sound/Who Wants To Be A Millionaire - Full.mp3');
                    mState.bgm.loop = false;
                    mState.bgm.volume = 0.5;
                    mState.bgm.preload = 'auto';
                }
                mState.bgm.muted = mState.isMuted;
                mState.bgm.currentTime = 0;
                const playPromise = mState.bgm.play();
                if (playPromise) {
                    playPromise.catch(err => {
                        console.warn('Millionaire BGM autoplay failed, waiting for next user interaction.', err);
                        const retry = () => {
                            mState.bgm.play().catch(() => {});
                            document.removeEventListener('click', retry);
                            document.removeEventListener('keydown', retry);
                        };
                        document.addEventListener('click', retry, { once: true });
                        document.addEventListener('keydown', retry, { once: true });
                    });
                }
            } catch(e) {
                if (ENABLE_MILLIONAIRE_AUDIO) console.warn('Millionaire BGM load failed.', e);
            }

            renderPrizeLadder();
            showMillionaireQuestion();
        }

        function initMillionaireStage() {
            const canvas = document.getElementById('millionaireStage');

            mState.scene3d = new THREE.Scene();
            mState.scene3d.background = new THREE.Color(0x020814);
            mState.scene3d.fog = new THREE.Fog(0x020814, 18, 40);

            mState.camera3d = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 120);
            mState.camera3d.position.set(0.25, 3.25, 13.8);
            mState.camera3d.lookAt(0, 1.9, -1.6);

            mState.renderer3d = new THREE.WebGLRenderer({ canvas, antialias: true });
            mState.renderer3d.toneMapping = THREE.ACESFilmicToneMapping;
            mState.renderer3d.toneMappingExposure = 1.12;
            mState.resizeHandler = resizeMillionaireStage;
            window.addEventListener('resize', mState.resizeHandler);
            resizeMillionaireStage();

            const s = mState.scene3d;

            const floor = new THREE.Mesh(
                new THREE.PlaneGeometry(40, 26),
                new THREE.MeshStandardMaterial({
                    color: 0x06111f,
                    metalness: 0.9,
                    roughness: 0.16
                })
            );
            floor.rotation.x = -Math.PI / 2;
            floor.position.z = -1;
            s.add(floor);

            const floorGlowMat = new THREE.MeshBasicMaterial({ color: 0x43c8ff, transparent: true, opacity: 0.45 });
            [
                { x: -7.2, z: -1, w: 0.08, d: 19 },
                { x: 7.2, z: -1, w: 0.08, d: 19 },
                { x: 0, z: 6.8, w: 18, d: 0.08 },
                { x: 0, z: -8.8, w: 18, d: 0.08 }
            ].forEach(strip => {
                const mesh = new THREE.Mesh(
                    new THREE.BoxGeometry(strip.w, 0.02, strip.d),
                    floorGlowMat
                );
                mesh.position.set(strip.x, 0.01, strip.z);
                s.add(mesh);
            });

            const outerBase = new THREE.Mesh(
                new THREE.CylinderGeometry(6.5, 7.2, 0.24, 96),
                new THREE.MeshStandardMaterial({ color: 0x081c3b, metalness: 0.78, roughness: 0.3 })
            );
            outerBase.position.set(0, 0.1, -1.2);
            s.add(outerBase);

            const innerBase = new THREE.Mesh(
                new THREE.CylinderGeometry(5.1, 5.8, 0.18, 96),
                new THREE.MeshStandardMaterial({ color: 0x0d2452, metalness: 0.85, roughness: 0.24 })
            );
            innerBase.position.set(0, 0.22, -1.2);
            s.add(innerBase);

            const stageRingOuter = new THREE.Mesh(
                new THREE.TorusGeometry(6.05, 0.05, 10, 96),
                new THREE.MeshBasicMaterial({ color: 0x72e9ff })
            );
            stageRingOuter.rotation.x = -Math.PI / 2;
            stageRingOuter.position.set(0, 0.26, -1.2);
            s.add(stageRingOuter);

            const stageRingInner = new THREE.Mesh(
                new THREE.TorusGeometry(4.75, 0.04, 10, 96),
                new THREE.MeshBasicMaterial({ color: 0xffd66b })
            );
            stageRingInner.rotation.x = -Math.PI / 2;
            stageRingInner.position.set(0, 0.31, -1.2);
            s.add(stageRingInner);

            function buildPortalArch(x) {
                const arch = new THREE.Group();
                const archMat = new THREE.MeshStandardMaterial({
                    color: 0x0e2f66,
                    emissive: 0x0b3f8f,
                    emissiveIntensity: 0.45,
                    metalness: 0.55,
                    roughness: 0.26
                });
                const trimMat = new THREE.MeshBasicMaterial({ color: 0x77ecff, transparent: true, opacity: 0.88 });

                const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 6.8, 0.5), archMat);
                leftPillar.position.set(-0.95, 3.4, 0);
                arch.add(leftPillar);

                const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 6.8, 0.5), archMat);
                rightPillar.position.set(0.95, 3.4, 0);
                arch.add(rightPillar);

                const bridge = new THREE.Mesh(
                    new THREE.TorusGeometry(0.95, 0.18, 12, 48, Math.PI),
                    archMat
                );
                bridge.rotation.z = Math.PI;
                bridge.position.set(0, 6.35, 0);
                arch.add(bridge);

                const glowLeft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 6.2, 0.08), trimMat);
                glowLeft.position.set(-0.58, 3.3, 0.28);
                arch.add(glowLeft);

                const glowRight = new THREE.Mesh(new THREE.BoxGeometry(0.08, 6.2, 0.08), trimMat);
                glowRight.position.set(0.58, 3.3, 0.28);
                arch.add(glowRight);

                const glowBridge = new THREE.Mesh(
                    new THREE.TorusGeometry(0.62, 0.04, 8, 48, Math.PI),
                    trimMat
                );
                glowBridge.rotation.z = Math.PI;
                glowBridge.position.set(0, 6.1, 0.26);
                arch.add(glowBridge);

                arch.position.set(x, 0, -4.4);
                arch.rotation.y = x < 0 ? 0.16 : -0.16;
                return arch;
            }

            const leftArch = buildPortalArch(-6.7);
            const rightArch = buildPortalArch(6.7);
            s.add(leftArch);
            s.add(rightArch);

            const leftAudience = createMillionaireAudienceBank(-11.3, -6.4, -1);
            const rightAudience = createMillionaireAudienceBank(11.3, -6.4, 1);
            s.add(leftAudience);
            s.add(rightAudience);

            const rearAudience = createMillionaireAudienceBank(0, -13.1, 1);
            rearAudience.scale.set(1.65, 0.88, 0.76);
            rearAudience.rotation.y = Math.PI;
            s.add(rearAudience);

            const rearWall = new THREE.Mesh(
                new THREE.PlaneGeometry(22, 10),
                new THREE.MeshStandardMaterial({
                    color: 0x061225,
                    emissive: 0x081a34,
                    emissiveIntensity: 0.34,
                    side: THREE.DoubleSide
                })
            );
            rearWall.position.set(0, 5.2, -14.2);
            s.add(rearWall);

            for (let i = -2; i <= 2; i++) {
                const lightColumn = new THREE.Mesh(
                    new THREE.BoxGeometry(0.24, 8.2, 0.12),
                    new THREE.MeshBasicMaterial({ color: i === 0 ? 0x7be6ff : 0x2f6de6, transparent: true, opacity: 0.85 })
                );
                lightColumn.position.set(i * 3.1, 4.1, -10.2);
                s.add(lightColumn);
            }

            const centerLogoTower = new THREE.Group();

            const podiumBase = new THREE.Mesh(
                new THREE.CylinderGeometry(0.95, 1.18, 0.28, 32),
                new THREE.MeshStandardMaterial({ color: 0x0c1d3d, metalness: 0.62, roughness: 0.28 })
            );
            podiumBase.position.y = 0.14;
            centerLogoTower.add(podiumBase);

            const podiumStem = new THREE.Mesh(
                new THREE.CylinderGeometry(0.22, 0.26, 1.3, 20),
                new THREE.MeshStandardMaterial({ color: 0x0e325f, metalness: 0.72, roughness: 0.24 })
            );
            podiumStem.position.y = 0.9;
            centerLogoTower.add(podiumStem);

            const podiumCap = new THREE.Mesh(
                new THREE.CylinderGeometry(0.44, 0.52, 0.16, 24),
                new THREE.MeshStandardMaterial({ color: 0x173d73, metalness: 0.84, roughness: 0.18 })
            );
            podiumCap.position.y = 1.6;
            centerLogoTower.add(podiumCap);

            const logoCanvas = document.createElement('canvas');
            logoCanvas.width = 768;
            logoCanvas.height = 768;
            const lCtx = logoCanvas.getContext('2d');
            lCtx.clearRect(0, 0, 768, 768);
            lCtx.strokeStyle = '#77eaff';
            lCtx.lineWidth = 6;
            lCtx.beginPath();
            lCtx.arc(384, 384, 270, 0, Math.PI * 2);
            lCtx.stroke();
            lCtx.beginPath();
            lCtx.arc(384, 384, 244, 0, Math.PI * 2);
            lCtx.stroke();
            for (let i = 0; i < 12; i++) {
                const angle = (Math.PI * 2 / 12) * i;
                lCtx.beginPath();
                lCtx.moveTo(384, 384);
                lCtx.lineTo(384 + Math.cos(angle) * 212, 384 + Math.sin(angle) * 212);
                lCtx.strokeStyle = i % 2 === 0 ? 'rgba(255,214,107,0.48)' : 'rgba(119,234,255,0.34)';
                lCtx.lineWidth = 3;
                lCtx.stroke();
            }
            lCtx.font = '700 40px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#eff8ff';
            lCtx.textAlign = 'center';
            lCtx.fillText('WHO WANTS TO BE A', 384, 154);
            lCtx.font = '900 96px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#ffd66b';
            lCtx.shadowColor = '#6ae7ff';
            lCtx.shadowBlur = 26;
            lCtx.fillText('MILLIONAIRE', 384, 418);
            lCtx.shadowBlur = 0;
            lCtx.font = '700 48px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#9bc9ff';
            lCtx.fillText('MILLIONAIRE', 384, 600);
            lCtx.fillStyle = 'rgba(4, 12, 28, 0.94)';
            lCtx.beginPath();
            lCtx.ellipse(384, 410, 198, 182, 0, 0, Math.PI * 2);
            lCtx.fill();
            lCtx.strokeStyle = 'rgba(119,234,255,0.38)';
            lCtx.lineWidth = 4;
            lCtx.beginPath();
            lCtx.ellipse(384, 410, 188, 170, 0, 0, Math.PI * 2);
            lCtx.stroke();
            lCtx.font = '700 40px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#eff8ff';
            lCtx.textAlign = 'center';
            lCtx.fillText('WHO WANTS TO BE A', 384, 154);
            lCtx.font = '900 96px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#ffd66b';
            lCtx.shadowColor = '#6ae7ff';
            lCtx.shadowBlur = 26;
            lCtx.fillText('MILLIONAIRE', 384, 398);
            lCtx.shadowBlur = 0;
            lCtx.strokeStyle = 'rgba(255,214,107,0.55)';
            lCtx.lineWidth = 3;
            lCtx.beginPath();
            lCtx.moveTo(226, 456);
            lCtx.lineTo(542, 456);
            lCtx.stroke();
            lCtx.font = '800 54px "Noto Sans HK", sans-serif';
            lCtx.fillStyle = '#9bc9ff';
            lCtx.fillText('CHALLENGE', 384, 546);

            const logoTexture = new THREE.CanvasTexture(logoCanvas);
            const logoPlane = new THREE.Mesh(
                new THREE.PlaneGeometry(3.7, 3.7),
                new THREE.MeshBasicMaterial({ map: logoTexture, transparent: true })
            );
            logoPlane.position.set(0, 4.2, -4.2);
            centerLogoTower.add(logoPlane);

            const haloRing = new THREE.Mesh(
                new THREE.TorusGeometry(2.08, 0.05, 12, 96),
                new THREE.MeshBasicMaterial({ color: 0x71e7ff })
            );
            haloRing.position.set(0, 4.2, -4.34);
            centerLogoTower.add(haloRing);

            const haloRingInner = new THREE.Mesh(
                new THREE.TorusGeometry(1.7, 0.04, 12, 96),
                new THREE.MeshBasicMaterial({ color: 0xffd66b })
            );
            haloRingInner.position.set(0, 4.2, -4.26);
            centerLogoTower.add(haloRingInner);

            centerLogoTower.position.set(0, 0, -1.2);
            s.add(centerLogoTower);

            const playerChair = createMillionaireChair(-3.15, 1.05, Math.PI * 0.42);
            s.add(playerChair);

            const hostChair = createMillionaireChair(3.15, 0.76, -Math.PI * 0.58);
            s.add(hostChair);

            const aisleLight = new THREE.Mesh(
                new THREE.BoxGeometry(0.14, 0.02, 3.8),
                new THREE.MeshBasicMaterial({ color: 0xffd66b, transparent: true, opacity: 0.7 })
            );
            aisleLight.position.set(0, 0.34, 1.2);
            s.add(aisleLight);

            loadGLB('waiter').then(npc => {
                npc.scale.set(1.42, 1.42, 1.42);
                npc.position.set(3.35, 0.24, 0.2);
                npc.rotation.y = -Math.PI / 2 - 0.14;
                mState.hostBaseY = 0.24;
                mState.hostBaseRotation = npc.rotation.y;
                mState.hostNPC = npc;
                s.add(npc);
            }).catch(e => {
                console.warn('Host NPC load failed.', e);
                const fallback = createStallOwnerMesh(0x214b7a);
                fallback.position.set(3.35, 0.24, 0.2);
                fallback.rotation.y = -Math.PI / 2 - 0.14;
                mState.hostBaseY = 0.24;
                mState.hostBaseRotation = fallback.rotation.y;
                mState.hostNPC = fallback;
                s.add(fallback);
            });

            s.add(new THREE.AmbientLight(0x0d1730, 0.85));

            const hemi = new THREE.HemisphereLight(0x79d8ff, 0x020712, 0.58);
            hemi.position.set(0, 10, 0);
            s.add(hemi);

            const mainSpot = new THREE.SpotLight(0xe6f7ff, 2.2, 38, Math.PI / 6, 0.55, 1.2);
            mainSpot.position.set(0, 13, 7);
            mainSpot.target.position.set(0, 1.7, -1.8);
            s.add(mainSpot);
            s.add(mainSpot.target);

            const hostSpot = new THREE.SpotLight(0xb6deff, 1.4, 24, Math.PI / 7, 0.55, 1.2);
            hostSpot.position.set(6.4, 8.8, 5.6);
            hostSpot.target.position.set(3.2, 1.2, 0.3);
            s.add(hostSpot);
            s.add(hostSpot.target);

            const leftGlow = new THREE.PointLight(0x2d7bff, 1.6, 22);
            leftGlow.position.set(-8.5, 4.5, -2.5);
            s.add(leftGlow);

            const rightGlow = new THREE.PointLight(0x5ce7ff, 1.5, 22);
            rightGlow.position.set(8.5, 4.5, -2.5);
            s.add(rightGlow);

            const rearGlow = new THREE.PointLight(0x1946b8, 1.3, 20);
            rearGlow.position.set(0, 6.2, -11.4);
            s.add(rearGlow);

            const logoGlow = new THREE.PointLight(0xffd66b, 1.0, 9);
            logoGlow.position.set(0, 4.6, -5.4);
            s.add(logoGlow);

            let stageFrame = 0;
            function animateStage() {
                if (!mState.active || !mState.renderer3d) return;
                mState.stageAnimationFrame = requestAnimationFrame(animateStage);
                stageFrame++;

                stageRingOuter.rotation.z += 0.0024;
                stageRingInner.rotation.z -= 0.0018;
                haloRing.rotation.z += 0.004;
                haloRingInner.rotation.z -= 0.003;
                centerLogoTower.position.y = Math.sin(stageFrame * 0.018) * 0.06;
                leftArch.rotation.y = 0.16 + Math.sin(stageFrame * 0.012) * 0.02;
                rightArch.rotation.y = -0.16 - Math.sin(stageFrame * 0.012) * 0.02;
                logoGlow.intensity = 0.9 + Math.sin(stageFrame * 0.025) * 0.18;

                if (mState.hostNPC) {
                    mState.hostNPC.position.y = mState.hostBaseY + Math.sin(stageFrame * 0.025) * 0.035;
                    mState.hostNPC.rotation.y = mState.hostBaseRotation + Math.sin(stageFrame * 0.014) * 0.04;
                }

                mState.renderer3d.render(mState.scene3d, mState.camera3d);
            }
            animateStage();
        }

        function renderPrizeLadder() {
            const el = document.getElementById('prizeLadder');
            let html = '';
            for (let i = PRIZE_LADDER.length - 1; i >= 0; i--) {
                const p = PRIZE_LADDER[i];
                const isCurrent = i === mState.currentLevel;
                const isPast = i < mState.currentLevel;
                const isSafety = p.safety;
                const classes = [
                    'millionaire-ladder-item',
                    isCurrent ? 'is-current' : '',
                    isPast ? 'is-past' : '',
                    isSafety ? 'is-safety' : ''
                ].filter(Boolean).join(' ');
                html += `<div class="${classes}">Q${p.level} 繚 ${p.label}</div>`;
            }
            el.innerHTML = html;
        }

        function showMillionaireQuestion() {
            if (mState.currentLevel >= 15) {
                millionaireWin();
                return;
            }

            mState.answered = false;
            const q = mState.questions[mState.currentLevel];
            const lvl = mState.currentLevel + 1;

            document.getElementById('mQuestionNum').textContent = `Q${lvl} / 15`;

            const typeLabels = currentLang === 'en'
                ? {
                    knowledge: 'Cantonese Knowledge',
                    jyutping: 'Picture to Jyutping',
                    listen: 'Audio to Word'
                }
                : {
                    knowledge: '知識題',
                    jyutping: '粵拼拼寫',
                    listen: '聽音選詞'
                };
            document.getElementById('qTypeTag').textContent = typeLabels[q.type] || '';
            document.getElementById('questionText').textContent = q.q;
            renderMillionaireVisualCard(q);

            const listenBtn = document.getElementById('listenBtn');
            if (q.type === 'listen') {
                listenBtn.style.display = 'inline-flex';
                setTimeout(() => millionairePlayAudio(), 500);
            } else {
                listenBtn.style.display = 'none';
            }

            const grid = document.getElementById('optionsGrid');
            const labels = ['A','B','C','D'];
            grid.innerHTML = q.options.map((opt, i) =>
                `<button class="millionaire-answer-pill ${i % 2 === 0 ? 'is-left' : 'is-right'}" data-idx="${i}" onclick="window._millionaireAnswer(${i})">
                    <span class="millionaire-answer-key">${labels[i]}</span>
                    <span class="millionaire-answer-text">${opt}</span>
                </button>`
            ).join('');

            mState.timer = 30;
            document.getElementById('mTimer').textContent = '30s';
            if (mState.timerInterval) clearInterval(mState.timerInterval);
            if (mState.countdownWarningTimeoutId) {
                clearTimeout(mState.countdownWarningTimeoutId);
                mState.countdownWarningTimeoutId = null;
            }
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
            mState.timerInterval = setInterval(() => {
                if (mState.timer === 1) {
                    clearInterval(mState.timerInterval);
                    clearTimeout(mState.countdownWarningTimeoutId);
                    mState.countdownWarningTimeoutId = null;
                    if (!mState.answered) millionaireTimeOut();
                    return;
                }

                mState.timer--;
                document.getElementById('mTimer').textContent = `${mState.timer}s`;
                if (mState.timer === 10) {
                    mState.countdownWarningTimeoutId = setTimeout(
                        () => {
                            mState.countdownWarningTimeoutId = null;
                            playMillionaireCountdownWarning();
                        },
                        mState.countdownWarningDelayMs
                    );
                }
            }, 1000);

            renderPrizeLadder();
        }

        function playMillionaireCountdownWarning() {
            if (!ENABLE_MILLIONAIRE_AUDIO) return;
            try {
                if (!mState.countdownWarningSfx) {
                    mState.countdownWarningSfx = new Audio('src/sound/last10sCountDown.mp3');
                    mState.countdownWarningSfx.preload = 'auto';
                    mState.countdownWarningSfx.volume = 0.8;
                }
                mState.countdownWarningSfx.muted = mState.isMuted;
                mState.countdownWarningSfx.currentTime = 0;
                mState.countdownWarningSfx.playbackRate = mState.countdownWarningPlaybackRate;
                mState.countdownWarningSfx.play().catch(() => {});
            } catch (e) {
                console.warn('10-second countdown warning sound failed to play.', e);
            }
        }

        function millionairePlayAudio() {
            const q = mState.questions[mState.currentLevel];
            if (q && q.audio) {
                speakText(q.audio);
            }
        }

        function millionaireAnswer(idx) {
            if (mState.answered || !mState.active) return;
            mState.answered = true;
            clearInterval(mState.timerInterval);
            clearTimeout(mState.countdownWarningTimeoutId);
            mState.countdownWarningTimeoutId = null;
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }

            const q = mState.questions[mState.currentLevel];
            const btns = document.querySelectorAll('.millionaire-answer-pill');

            btns[idx].classList.add('is-selected');

            setTimeout(() => {
                if (idx === q.answer) {
                    btns[idx].classList.remove('is-selected');
                    btns[idx].classList.add('is-correct');
                    setTimeout(() => {
                        mState.currentLevel++;
                        if (mState.currentLevel >= 15) {
                            millionaireWin();
                        } else {
                            showMillionaireQuestion();
                        }
                    }, 1200);
                } else {
                    btns[idx].classList.remove('is-selected');
                    btns[idx].classList.add('is-wrong');
                    btns[q.answer].classList.add('is-correct');
                    setTimeout(() => millionaireWrong(), 1500);
                }
            }, 1000);
        }

        function millionaireWrong() {

            let safeXP = 0;
            for (let i = mState.currentLevel - 1; i >= 0; i--) {
                if (PRIZE_LADDER[i].safety) {
                    safeXP = PRIZE_LADDER[i].xp;
                    break;
                }
            }
            showMillionaireResult('❌', currentLang === 'en' ? 'Wrong answer' : '答錯了', safeXP);
        }

        function millionaireTimeOut() {
            mState.answered = true;
            clearTimeout(mState.countdownWarningTimeoutId);
            mState.countdownWarningTimeoutId = null;
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
            showMillionaireResult('⌛', 'Time is out', 0);
        }

        function millionaireWin() {
            showMillionaireResult('🏆', '你成功完成百萬富翁挑戰！', PRIZE_LADDER[14].xp);
        }

        function millionaireCashOut() {
            if (mState.currentLevel === 0) return;
            const xp = PRIZE_LADDER[mState.currentLevel - 1].xp;
            clearInterval(mState.timerInterval);
            clearTimeout(mState.countdownWarningTimeoutId);
            mState.countdownWarningTimeoutId = null;
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
            showMillionaireResult('💰', '你已成功套現！', xp);
        }

        function showMillionaireResult(icon, title, xp) {
            clearInterval(mState.timerInterval);
            document.getElementById('questionArea').style.display = 'none';
            const rs = document.getElementById('mResultScreen');
            rs.style.display = 'flex';
            document.getElementById('mResultIcon').textContent = icon;
            document.getElementById('mResultTitle').textContent = title;
            document.getElementById('mResultXP').textContent = `?脣? ${xp} XP`;

            if (xp > 0) {
                addXP(xp, 1);
            }
        }

        function millionaireExit() {
            mState.active = false;
            clearInterval(mState.timerInterval);

            if (mState.bgm) {
                mState.bgm.pause();
                mState.bgm.currentTime = 0;
            }

            disposeMillionaireStage();

            const overlay = document.getElementById('millionaireOverlay');
            if (overlay.contains(document.activeElement)) {
                document.activeElement.blur();
            }
            overlay.classList.remove('show');
            overlay.inert = true;
            overlay.setAttribute('aria-hidden', 'true');
            document.getElementById('questionArea').style.display = '';
            document.getElementById('mResultScreen').style.display = 'none';
            renderMillionaireVisualCard({ type: 'knowledge' });

            restoreCameraFromMillionaire();
            setTimeout(() => {
                renderer.domElement.requestPointerLock();
            }, 200);
        }

        // ==================== Text cleanup overrides ====================
        function getMillionaireChallengeTitle() {
            return currentLang === 'en'
                ? 'Millionaire Challenge'
                : '\u767e\u4e07\u5bcc\u7fc1\u6311\u6218';
        }

        function getMillionaireHintHtml() {
            return currentLang === 'en'
                ? 'Press <kbd>E</kbd> to start the Millionaire Challenge'
                : '\u6309 <kbd>E</kbd> \u5f00\u59cb\u767e\u4e07\u5bcc\u7fc1\u6311\u6218';
        }

        function getMillionaireResultXpText(xp) {
            return currentLang === 'en'
                ? `Earned ${xp} XP`
                : `\u83b7\u5f97 ${xp} XP`;
        }

        renderPrizeLadder = function() {
            const el = document.getElementById('prizeLadder');
            let html = '';
            for (let i = PRIZE_LADDER.length - 1; i >= 0; i--) {
                const p = PRIZE_LADDER[i];
                const isCurrent = i === mState.currentLevel;
                const isPast = i < mState.currentLevel;
                const isSafety = p.safety;
                const classes = [
                    'millionaire-ladder-item',
                    isCurrent ? 'is-current' : '',
                    isPast ? 'is-past' : '',
                    isSafety ? 'is-safety' : ''
                ].filter(Boolean).join(' ');
                const levelText = `Q${String(p.level).padStart(2, '0')}`;
                const marker = isSafety ? ' &#9733; ' : ' - ';
                html += `<div class="${classes}">${levelText}${marker}${p.label}</div>`;
            }
            el.innerHTML = html;
        };

        checkNearbyStalls = function() {
            nearbyStall = null;
            nearChallengeZone = false;
            const hint = document.getElementById('interactionHint');
            const millionaireHintHtml = getMillionaireHintHtml();

            if (mState.active) {
                hint.classList.remove('show');
                return;
            }

            const insideMillionaireArea = camera.position.x > 17 && camera.position.x < 33 && camera.position.z > -12 && camera.position.z < 12;
            if (insideMillionaireArea) {
                nearChallengeZone = true;
                hint.innerHTML = millionaireHintHtml;
                hint.classList.add('show');
                return;
            }

            const dxC = camera.position.x - 16;
            const dzC = camera.position.z - 0;
            if (Math.sqrt(dxC * dxC + dzC * dzC) < 4) {
                nearChallengeZone = true;
                hint.innerHTML = millionaireHintHtml;
                hint.classList.add('show');
                return;
            }
            
            for (const stallMesh of stallMeshes) {
                const distance = camera.position.distanceTo(stallMesh.position);
                if (distance < CONFIG.INTERACTION_DISTANCE) {
                    nearbyStall = stallMesh.userData.stallKey;
                    const stallName = t(STALLS[nearbyStall].name_key);
                    hint.innerHTML = t('interact_hint').replace('{name}', stallName);
                    hint.classList.add('show');
                    return;
                }
            }
            
            hint.classList.remove('show');
        };

        function getJyutpingMatchStats(result) {
            const comparison = result && result.jyutping_comparison ? result.jyutping_comparison : null;
            const expectedTokens = comparison && comparison.expected_marked
                ? extractMarkedJyutpingTokens(comparison.expected_marked)
                : tokenizeJyutping(result.expected_jyutping || '');
            const recognizedTokens = comparison && comparison.recognized_marked
                ? extractMarkedJyutpingTokens(comparison.recognized_marked)
                : tokenizeJyutping(result.recognized_jyutping || '');

            let matchedCount = 0;
            const maxLen = Math.max(expectedTokens.length, recognizedTokens.length);
            for (let i = 0; i < maxLen; i++) {
                if (
                    expectedTokens[i] &&
                    recognizedTokens[i] &&
                    expectedTokens[i].toLowerCase() === recognizedTokens[i].toLowerCase()
                ) {
                    matchedCount++;
                }
            }

            return {
                expectedCount: expectedTokens.length,
                recognizedCount: recognizedTokens.length,
                matchedCount,
                allMatched:
                    expectedTokens.length > 0 &&
                    expectedTokens.length === recognizedTokens.length &&
                    matchedCount === expectedTokens.length
            };
        }

        function getLearnerFeedbackCopy(result) {
            const score = result.overall_score || 0;
            const matchStats = getJyutpingMatchStats(result);
            const isEnglish = currentLang === 'en';

            if (result.asr_error) {
                console.warn('Pronunciation backend diagnostic:', result.asr_error);
                return isEnglish
                    ? {
                        title: 'Please try again',
                        body: 'We could not process your pronunciation clearly this time.',
                        tip: 'Check the microphone and say the target word again at a steady pace.'
                    }
                    : {
                        title: '\u8bf7\u518d\u8bd5\u4e00\u6b21',
                        body: '\u8fd9\u6b21\u7cfb\u7edf\u672a\u80fd\u6e05\u6670\u5904\u7406\u4f60\u7684\u53d1\u97f3\u3002',
                        tip: '\u8bf7\u68c0\u67e5\u9ea6\u514b\u98ce\uff0c\u7136\u540e\u4ee5\u7a33\u5b9a\u901f\u5ea6\u518d\u8bfb\u4e00\u6b21\u3002'
                    };
            }

            if (!result.recognized_jyutping && !result.recognized_text) {
                return isEnglish
                    ? {
                        title: 'Try once more! \ud83c\udfa4',
                        body: 'We could not clearly recognise your pronunciation this time.',
                        tip: 'Check the highlighted chips above after your next attempt and say each syllable a little more clearly.'
                    }
                    : {
                        title: '\u518d\u8bd5\u4e00\u6b21\uff01 \ud83c\udfa4',
                        body: '\u8fd9\u6b21\u7cfb\u7edf\u672a\u80fd\u6e05\u695a\u8bc6\u522b\u4f60\u7684\u53d1\u97f3\u3002',
                        tip: '\u4e0b\u6b21\u91cd\u8bd5\u65f6\uff0c\u8bf7\u5bf9\u7167\u4e0a\u65b9\u9ad8\u4eae\u97f3\u8282\uff0c\u5e76\u628a\u6bcf\u4e2a\u97f3\u8282\u8bfb\u5f97\u66f4\u6e05\u6670\u3002'
                    };
            }

            if (score >= 0.95) {
                return isEnglish
                    ? {
                        title: 'Excellent! \ud83c\udf89',
                        body: 'Your pronunciation matches the target Jyutping very well.',
                        tip: matchStats.allMatched
                            ? 'You matched all Jyutping syllables. Keep going - try the next word!'
                            : 'You matched the Jyutping pattern very closely. Keep going - try the next word!'
                    }
                    : {
                        title: '\u592a\u597d\u4e86\uff01 \ud83c\udf89',
                        body: '\u4f60\u7684\u53d1\u97f3\u548c\u76ee\u6807\u7ca4\u62fc\u975e\u5e38\u63a5\u8fd1\u3002',
                        tip: matchStats.allMatched
                            ? '\u4f60\u5df2\u7ecf\u5339\u914d\u5168\u90e8\u7ca4\u62fc\u97f3\u8282\uff0c\u53ef\u4ee5\u7ee7\u7eed\u6311\u6218\u4e0b\u4e00\u4e2a\u8bcd\uff01'
                            : '\u4f60\u5df2\u7ecf\u5f88\u63a5\u8fd1\u76ee\u6807\u7ca4\u62fc\uff0c\u53ef\u4ee5\u7ee7\u7eed\u6311\u6218\u4e0b\u4e00\u4e2a\u8bcd\uff01'
                    };
            }

            if (score >= 0.7) {
                return isEnglish
                    ? {
                        title: 'Good job! \u2705',
                        body: 'Your pronunciation is close to the target Jyutping.',
                        tip: 'Review the highlighted syllables above and try to make the tones a little more accurate.'
                    }
                    : {
                        title: '\u505a\u5f97\u4e0d\u9519\uff01 \u2705',
                        body: '\u4f60\u7684\u53d1\u97f3\u5df2\u7ecf\u63a5\u8fd1\u76ee\u6807\u7ca4\u62fc\u3002',
                        tip: '\u8bf7\u7559\u610f\u4e0a\u65b9\u9ad8\u4eae\u7684\u97f3\u8282\uff0c\u5c24\u5176\u58f0\u8c03\u4f4d\u7f6e\uff0c\u518d\u8bd5\u4e00\u6b21\u3002'
                    };
            }

            return isEnglish
                ? {
                    title: 'Keep practising! \ud83d\udcaa',
                    body: 'Some Jyutping syllables or tones are different from the target.',
                    tip: 'Check the highlighted chips above and try again.'
                }
                : {
                    title: '\u7ee7\u7eed\u52aa\u529b\uff01 \ud83d\udcaa',
                    body: '\u6709\u4e9b\u7ca4\u62fc\u97f3\u8282\u6216\u58f0\u8c03\u548c\u76ee\u6807\u4e0d\u540c\u3002',
                    tip: '\u8bf7\u5148\u53c2\u8003\u4e0a\u65b9\u9ad8\u4eae\u5bf9\u6bd4\uff0c\u7136\u540e\u518d\u5c1d\u8bd5\u4e00\u6b21\u3002'
                };
        }

        generateLocalizedFeedback = function(result) {
            const feedback = getLearnerFeedbackCopy(result);
            return `
                <strong>${feedback.title}</strong><br>
                ${feedback.body}<br>
                ${feedback.tip}
            `;
        };

        createChallengeZoneEntrance = function() {
            const streetLight = new THREE.PointLight(0x6adfff, 0.95, 12);
            streetLight.position.set(16, 5, 0);
            scene.add(streetLight);

            const signCanvas = document.createElement('canvas');
            signCanvas.width = 512;
            signCanvas.height = 128;
            const sCtx = signCanvas.getContext('2d');
            sCtx.fillStyle = '#041127';
            sCtx.fillRect(0, 0, 512, 128);
            const signGrad = sCtx.createLinearGradient(0, 0, 512, 128);
            signGrad.addColorStop(0, '#0c49c7');
            signGrad.addColorStop(1, '#07265d');
            sCtx.fillStyle = signGrad;
            sCtx.fillRect(8, 8, 496, 112);
            sCtx.strokeStyle = '#7be8ff';
            sCtx.lineWidth = 4;
            sCtx.strokeRect(4, 4, 504, 120);
            sCtx.font = 'bold 40px "Orbitron", "Microsoft YaHei", sans-serif';
            sCtx.fillStyle = '#ffd700';
            sCtx.textAlign = 'center';
            sCtx.textBaseline = 'middle';
            sCtx.fillText(getMillionaireChallengeTitle(), 256, 64);

            const signTex = new THREE.CanvasTexture(signCanvas);
            signTex.colorSpace = THREE.SRGBColorSpace;

            const signGroup = new THREE.Group();
            const signThickness = 0.18;

            const signBody = new THREE.Mesh(
                new THREE.BoxGeometry(3.68, 1.08, signThickness),
                new THREE.MeshStandardMaterial({
                    color: 0x05070d,
                    roughness: 0.66,
                    metalness: 0.18
                })
            );
            signGroup.add(signBody);

            const signFaceMaterial = new THREE.MeshBasicMaterial({
                map: signTex,
                transparent: true,
                side: THREE.DoubleSide
            });
            const signFront = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 0.9), signFaceMaterial);
            signFront.position.z = signThickness / 2 + 0.003;
            signGroup.add(signFront);

            const signBack = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 0.9), signFaceMaterial.clone());
            signBack.position.z = -(signThickness / 2 + 0.003);
            signBack.rotation.y = Math.PI;
            signGroup.add(signBack);

            signGroup.position.set(16, 6.5, 0);
            signGroup.rotation.y = -Math.PI / 2;
            scene.add(signGroup);

            const corridorLight1 = new THREE.PointLight(0x2e7cff, 0.65, 12);
            corridorLight1.position.set(19, 4, 0);
            scene.add(corridorLight1);
            const corridorLight2 = new THREE.PointLight(0x6ae7ff, 0.55, 12);
            corridorLight2.position.set(22, 4, 0);
            scene.add(corridorLight2);
        };

        createExitSign = function() {
            const exitCenterX = -11.5;
            const facadeGroup = new THREE.Group();
            facadeGroup.position.set(exitCenterX, 0, 13.9);

            const EXIT_LOGO_PATH = new URL('./src/assets/Market/Wall Texture/exit.png', import.meta.url).href;

            const frameMaterial = new THREE.MeshStandardMaterial({
                color: 0x5b6066,
                roughness: 0.42,
                metalness: 0.36
            });
            const doorMaterial = new THREE.MeshStandardMaterial({
                color: 0x1f2740,
                roughness: 0.62,
                metalness: 0.14
            });
            const glassMaterial = new THREE.MeshStandardMaterial({
                color: 0xaec3d6,
                transparent: true,
                opacity: 0.26,
                roughness: 0.24,
                metalness: 0.1
            });
            const thresholdMaterial = new THREE.MeshStandardMaterial({
                color: 0x3d434a,
                roughness: 0.9,
                metalness: 0.06
            });
            const sillMaterial = new THREE.MeshStandardMaterial({
                color: 0xc3c8cd,
                roughness: 0.24,
                metalness: 0.62
            });

            const logoBoard = new THREE.Mesh(
                new THREE.BoxGeometry(4.65, 1.18, 0.18),
                new THREE.MeshStandardMaterial({ color: 0x111417, roughness: 0.72, metalness: 0.12 })
            );
            logoBoard.position.set(0, 6.15, 0.04);
            facadeGroup.add(logoBoard);

            const logoFaceMaterial = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                transparent: true,
                side: THREE.DoubleSide,
                depthWrite: false
            });
            const logoFace = new THREE.Mesh(
                new THREE.PlaneGeometry(4.18, 0.88),
                logoFaceMaterial
            );
            logoFace.position.set(0, 6.15, -0.065);
            logoFace.rotation.y = Math.PI;
            logoFace.renderOrder = 5;
            facadeGroup.add(logoFace);

            textureLoader.load(
                EXIT_LOGO_PATH,
                (texture) => {
                    texture.colorSpace = THREE.SRGBColorSpace;
                    logoFaceMaterial.map = texture;
                    logoFaceMaterial.needsUpdate = true;
                },
                undefined,
                (error) => {
                    console.warn('exit.png load failed, using fallback EXIT logo.', error);
                    const fallbackCanvas = document.createElement('canvas');
                    fallbackCanvas.width = 512;
                    fallbackCanvas.height = 128;
                    const fallbackCtx = fallbackCanvas.getContext('2d');
                    fallbackCtx.fillStyle = '#101316';
                    fallbackCtx.fillRect(0, 0, 512, 128);
                    fallbackCtx.strokeStyle = '#f5d36c';
                    fallbackCtx.lineWidth = 6;
                    fallbackCtx.strokeRect(12, 12, 488, 104);
                    fallbackCtx.font = 'bold 64px "Segoe UI", sans-serif';
                    fallbackCtx.fillStyle = '#ffffff';
                    fallbackCtx.textAlign = 'center';
                    fallbackCtx.textBaseline = 'middle';
                    fallbackCtx.fillText('EXIT', 256, 64);
                    const fallbackTexture = new THREE.CanvasTexture(fallbackCanvas);
                    fallbackTexture.colorSpace = THREE.SRGBColorSpace;
                    logoFaceMaterial.map = fallbackTexture;
                    logoFaceMaterial.needsUpdate = true;
                }
            );

            const topFrame = new THREE.Mesh(
                new THREE.BoxGeometry(4.28, 0.24, 0.16),
                frameMaterial
            );
            topFrame.position.set(0, 4.88, 0.04);
            facadeGroup.add(topFrame);

            const leftJamb = new THREE.Mesh(
                new THREE.BoxGeometry(0.2, 4.78, 0.18),
                frameMaterial
            );
            leftJamb.position.set(-1.98, 2.44, 0.04);
            facadeGroup.add(leftJamb);

            const rightJamb = new THREE.Mesh(
                new THREE.BoxGeometry(0.2, 4.78, 0.18),
                frameMaterial
            );
            rightJamb.position.set(1.98, 2.44, 0.04);
            facadeGroup.add(rightJamb);

            const transom = new THREE.Mesh(
                new THREE.PlaneGeometry(3.72, 0.48),
                glassMaterial
            );
            transom.position.set(0, 4.42, 0.09);
            transom.rotation.y = Math.PI;
            facadeGroup.add(transom);

            function createSimpleDoorLeaf(handleDirection = 1) {
                const doorGroup = new THREE.Group();

                const doorLeaf = new THREE.Mesh(
                    new THREE.BoxGeometry(1.5, 3.45, 0.11),
                    doorMaterial
                );
                doorGroup.add(doorLeaf);

                const inset = new THREE.Mesh(
                    new THREE.BoxGeometry(1.2, 2.95, 0.03),
                    new THREE.MeshStandardMaterial({ color: 0x273252, roughness: 0.68, metalness: 0.08 })
                );
                inset.position.z = 0.07;
                doorGroup.add(inset);

                const window = new THREE.Mesh(
                    new THREE.PlaneGeometry(0.74, 0.46),
                    glassMaterial
                );
                window.position.set(0, 0.62, 0.071);
                doorGroup.add(window);

                const handle = new THREE.Mesh(
                    new THREE.BoxGeometry(0.04, 0.54, 0.03),
                    new THREE.MeshStandardMaterial({ color: 0x8e979f, roughness: 0.2, metalness: 0.78 })
                );
                handle.position.set(handleDirection * 0.44, -0.48, 0.08);
                doorGroup.add(handle);

                return doorGroup;
            }

            const leftDoor = createSimpleDoorLeaf(1);
            leftDoor.position.set(-0.78, 2.06, 0.03);
            facadeGroup.add(leftDoor);

            const rightDoor = createSimpleDoorLeaf(-1);
            rightDoor.position.set(0.78, 2.06, 0.03);
            facadeGroup.add(rightDoor);

            const thresholdPad = new THREE.Mesh(
                new THREE.PlaneGeometry(4.76, 0.96),
                thresholdMaterial
            );
            thresholdPad.rotation.x = -Math.PI / 2;
            thresholdPad.position.set(0, 0.03, -0.18);
            facadeGroup.add(thresholdPad);

            const thresholdSill = new THREE.Mesh(
                new THREE.BoxGeometry(3.98, 0.04, 0.18),
                sillMaterial
            );
            thresholdSill.position.set(0, 0.02, 0.08);
            facadeGroup.add(thresholdSill);

            scene.add(facadeGroup);

            const doorLight = new THREE.PointLight(0xe7eef5, 0.48, 5.5);
            doorLight.position.set(exitCenterX, 4.65, 12.95);
            scene.add(doorLight);
        };

        createMillionaireQuestionKiosk = function() {
            const kiosk = new THREE.Group();
            const metalMat = new THREE.MeshStandardMaterial({ color: 0xdce4f0, metalness: 0.9, roughness: 0.2 });
            const sideMat = new THREE.MeshStandardMaterial({ color: 0x8f9eb4, metalness: 0.82, roughness: 0.26 });
            const frameMat = new THREE.MeshStandardMaterial({ color: 0x101a2d, metalness: 0.68, roughness: 0.24 });
            const cableMat = new THREE.MeshStandardMaterial({ color: 0x0d0f16, metalness: 0.5, roughness: 0.58 });

            const basePlate = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.08, 1.12), metalMat);
            basePlate.position.y = 0.04;
            kiosk.add(basePlate);

            const stemLower = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.06, 0.42), sideMat);
            stemLower.position.set(0, 0.56, 0.02);
            stemLower.rotation.z = -0.2;
            kiosk.add(stemLower);

            const stemUpper = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.76, 0.4), sideMat);
            stemUpper.position.set(0.04, 1.3, 0.05);
            stemUpper.rotation.z = 0.25;
            kiosk.add(stemUpper);

            const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.28, 20), metalMat);
            neck.position.set(0.2, 1.64, 0.06);
            kiosk.add(neck);

            const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.22, 10), cableMat);
            cable.position.set(-0.19, 0.88, 0.24);
            cable.rotation.x = Math.PI / 18;
            kiosk.add(cable);

            const monitorCanvas = document.createElement('canvas');
            monitorCanvas.width = 512;
            monitorCanvas.height = 320;
            const mCtx = monitorCanvas.getContext('2d');
            mCtx.fillStyle = '#3a3d72';
            mCtx.fillRect(0, 0, 512, 320);

            mCtx.fillStyle = '#f2f4ff';
            mCtx.fillRect(0, 0, 5, 320);
            mCtx.fillRect(507, 0, 5, 320);

            mCtx.strokeStyle = '#2f74ff';
            mCtx.lineWidth = 2;
            for (let i = 0; i < 3; i++) {
                mCtx.beginPath();
                mCtx.arc(62 + i * 52, 28, 18, 0, Math.PI * 2);
                mCtx.stroke();
            }

            mCtx.font = '700 18px "Orbitron", "Noto Sans HK", sans-serif';
            mCtx.fillStyle = '#ffbc4d';
            mCtx.fillText('15,000', 220, 28);
            mCtx.fillStyle = '#ffd166';
            mCtx.fillText('14,000', 220, 46);
            mCtx.fillStyle = '#f8fbff';
            mCtx.fillText('10,000', 220, 64);

            mCtx.fillStyle = '#2f8dff';
            mCtx.fillRect(215, 152, 90, 12);
            mCtx.fillStyle = '#fbd66e';
            mCtx.font = '700 18px "Orbitron", "Noto Sans HK", sans-serif';
            mCtx.fillText('1,000', 220, 162);

            const drawHexBar = (x, y, w, h, text, textColor = '#f8f8ff') => {
                mCtx.fillStyle = '#06080f';
                mCtx.strokeStyle = '#1f7fff';
                mCtx.lineWidth = 2;
                mCtx.beginPath();
                mCtx.moveTo(x + 16, y);
                mCtx.lineTo(x + w - 16, y);
                mCtx.lineTo(x + w, y + h / 2);
                mCtx.lineTo(x + w - 16, y + h);
                mCtx.lineTo(x + 16, y + h);
                mCtx.lineTo(x, y + h / 2);
                mCtx.closePath();
                mCtx.fill();
                mCtx.stroke();
                mCtx.font = '700 22px "Noto Sans HK", sans-serif';
                mCtx.fillStyle = textColor;
                mCtx.fillText(text, x + 22, y + h * 0.72);
            };

            drawHexBar(48, 176, 416, 42, 'Cantonese Culture Quiz');
            drawHexBar(48, 232, 180, 38, 'A: Tones', '#ffd07a');
            drawHexBar(284, 232, 180, 38, 'B: Food', '#ffd07a');
            drawHexBar(48, 278, 180, 38, 'C: Market', '#ffd07a');
            drawHexBar(284, 278, 180, 38, 'D: Transport', '#ffd07a');

            const screenTexture = new THREE.CanvasTexture(monitorCanvas);
            const screenMat = new THREE.MeshBasicMaterial({ map: screenTexture });
            const glowMat = new THREE.MeshBasicMaterial({ color: 0x66dcff, transparent: true, opacity: 0.22 });

            const frameCore = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.36), frameMat);
            frameCore.position.set(0.34, 1.92, 0.05);
            kiosk.add(frameCore);

            const panelFrameMat = new THREE.MeshStandardMaterial({ color: 0x141d31, metalness: 0.72, roughness: 0.24 });
            const playerPanelFrame = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.78, 0.05), panelFrameMat);
            playerPanelFrame.position.set(-0.24, 2.02, 0.05);
            playerPanelFrame.rotation.set(0, -Math.PI / 2, 0);
            kiosk.add(playerPanelFrame);

            const judgePanelFrame = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.78, 0.05), panelFrameMat);
            judgePanelFrame.position.set(0.92, 2.02, 0.05);
            judgePanelFrame.rotation.set(0, Math.PI / 2, 0);
            kiosk.add(judgePanelFrame);

            const playerScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.72), screenMat);
            playerScreen.position.set(-0.25, 2.02, 0.078);
            playerScreen.rotation.set(0, -Math.PI / 2, 0);
            kiosk.add(playerScreen);

            const judgeScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.72), screenMat);
            judgeScreen.position.set(0.93, 2.02, 0.078);
            judgeScreen.rotation.set(0, Math.PI / 2, 0);
            kiosk.add(judgeScreen);

            const glowFront = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.8), glowMat);
            glowFront.position.set(-0.25, 2.02, 0.09);
            glowFront.rotation.set(0, -Math.PI / 2, 0);
            kiosk.add(glowFront);

            const glowBack = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.8), glowMat.clone());
            glowBack.position.set(0.93, 2.02, 0.09);
            glowBack.rotation.set(0, Math.PI / 2, 0);
            kiosk.add(glowBack);

            kiosk.rotation.y = 0;
            kiosk.userData.glowFront = glowFront;
            kiosk.userData.glowBack = glowBack;
            return kiosk;
        };

        updateMillionaireMuteButton = function() {
            const muteBtn = document.getElementById('mMuteBtn');
            if (!muteBtn) return;
            muteBtn.textContent = mState.isMuted ? 'Unmute' : 'Mute';
        };

        showMillionaireQuestion = function() {
            if (mState.currentLevel >= 15) {
                millionaireWin();
                return;
            }

            mState.answered = false;
            const q = mState.questions[mState.currentLevel];
            const lvl = mState.currentLevel + 1;

            document.getElementById('mQuestionNum').textContent = `Q${lvl} / 15`;

            const typeLabels = currentLang === 'en'
                ? {
                    knowledge: 'Cantonese Knowledge',
                    jyutping: 'Picture to Jyutping',
                    listen: 'Audio to Word'
                }
                : {
                    knowledge: '\u7ca4\u8bed\u77e5\u8bc6',
                    jyutping: '\u56fe\u7247\u914d\u7ca4\u62fc',
                    listen: '\u542c\u97f3\u9009\u8bcd'
                };
            document.getElementById('qTypeTag').textContent = typeLabels[q.type] || '';
            document.getElementById('questionText').textContent = q.q;
            renderMillionaireVisualCard(q);

            const listenBtn = document.getElementById('listenBtn');
            if (q.type === 'listen') {
                listenBtn.style.display = 'inline-flex';
                setTimeout(() => millionairePlayAudio(), 500);
            } else {
                listenBtn.style.display = 'none';
            }

            const grid = document.getElementById('optionsGrid');
            const labels = ['A', 'B', 'C', 'D'];
            grid.innerHTML = q.options.map((opt, i) =>
                `<button class="millionaire-answer-pill ${i % 2 === 0 ? 'is-left' : 'is-right'}" data-idx="${i}" onclick="window._millionaireAnswer(${i})">
                    <span class="millionaire-answer-key">${labels[i]}</span>
                    <span class="millionaire-answer-text">${opt}</span>
                </button>`
            ).join('');

            mState.timer = 30;
            document.getElementById('mTimer').textContent = '30s';
            if (mState.timerInterval) clearInterval(mState.timerInterval);
            if (mState.countdownWarningTimeoutId) {
                clearTimeout(mState.countdownWarningTimeoutId);
                mState.countdownWarningTimeoutId = null;
            }
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
            mState.timerInterval = setInterval(() => {
                if (mState.timer === 1) {
                    clearInterval(mState.timerInterval);
                    clearTimeout(mState.countdownWarningTimeoutId);
                    mState.countdownWarningTimeoutId = null;
                    if (!mState.answered) millionaireTimeOut();
                    return;
                }

                mState.timer--;
                document.getElementById('mTimer').textContent = `${mState.timer}s`;
                if (mState.timer === 10) {
                    mState.countdownWarningTimeoutId = setTimeout(
                        () => {
                            mState.countdownWarningTimeoutId = null;
                            playMillionaireCountdownWarning();
                        },
                        mState.countdownWarningDelayMs
                    );
                }
            }, 1000);

            renderPrizeLadder();
        };

        millionaireWrong = function() {
            let safeXP = 0;
            for (let i = mState.currentLevel - 1; i >= 0; i--) {
                if (PRIZE_LADDER[i].safety) {
                    safeXP = PRIZE_LADDER[i].xp;
                    break;
                }
            }
            showMillionaireResult('\u274c', currentLang === 'en' ? 'Wrong answer' : '\u7b54\u9519\u4e86', safeXP);
        };

        millionaireTimeOut = function() {
            mState.answered = true;
            clearTimeout(mState.countdownWarningTimeoutId);
            mState.countdownWarningTimeoutId = null;
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
            showMillionaireResult('\u23f3', currentLang === 'en' ? 'Time is out' : '\u65f6\u95f4\u5230\u4e86', 0);
        };

        millionaireWin = function() {
            showMillionaireResult('\ud83c\udfc6', currentLang === 'en' ? 'You completed the Millionaire Challenge!' : '\u4f60\u6210\u529f\u5b8c\u6210\u767e\u4e07\u5bcc\u7fc1\u6311\u6218\uff01', PRIZE_LADDER[14].xp);
        };

        millionaireCashOut = function() {
            if (mState.currentLevel === 0) return;
            const xp = PRIZE_LADDER[mState.currentLevel - 1].xp;
            clearInterval(mState.timerInterval);
            clearTimeout(mState.countdownWarningTimeoutId);
            mState.countdownWarningTimeoutId = null;
            if (mState.countdownWarningSfx) {
                mState.countdownWarningSfx.pause();
                mState.countdownWarningSfx.currentTime = 0;
            }
            showMillionaireResult('\ud83d\udcb0', currentLang === 'en' ? 'You cashed out successfully!' : '\u4f60\u5df2\u6210\u529f\u5957\u73b0\uff01', xp);
        };

        showMillionaireResult = function(icon, title, xp) {
            clearInterval(mState.timerInterval);
            document.getElementById('questionArea').style.display = 'none';
            const rs = document.getElementById('mResultScreen');
            rs.style.display = 'flex';
            document.getElementById('mResultIcon').textContent = icon;
            document.getElementById('mResultTitle').textContent = title;
            document.getElementById('mResultXP').textContent = getMillionaireResultXpText(xp);

            if (xp > 0) {
                addXP(xp, 1);
            }
        };

        // Expose helpers on window for inline onclick handlers.
        window._millionaireAnswer = millionaireAnswer;
        window._millionaireCashOut = millionaireCashOut;
        window._millionaireExit = millionaireExit;
        window._millionairePlayAudio = millionairePlayAudio;
        window._millionaireToggleMute = millionaireToggleMute;

        // ==================== Expose functions globally for the ES module ====================
        window.startPractice = startPractice;
        window.playDemo = playDemo;
        window.evaluateRecording = evaluateRecording;
        window.nextWord = nextWord;
        window.closePracticeModal = closeModal;

        // ==================== Startup ====================
        window.addEventListener('load', () => {

            document.getElementById('langSelectScreen').classList.remove('hidden');
        });
    

