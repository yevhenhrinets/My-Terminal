// missions-store.js — Надежное хранилище поручений (Missions) с фиксацией времени выполнения и таймзоны
// Архитектура: Строгая изоляция по пользователю + Single-User Admin Delegation + Offline-First + Monotonic Lock
// Гарантии приватности:
// 1. Поручения доступны только авторизованному пользователю-владельцу (строго по user.id).
// 2. Админ может создавать поручения для конкретного одного пользователя; пользователь-получатель НИКОГДА не видит кто создал поручение.
// 3. Админ может просматривать делегированные поручения строго ОДНОГО выбранного пользователя за раз (никогда всех или двух одновременно).

(function(window) {
    const STORAGE_KEY_PREFIX = 'cloud_missions_store';
    const OPS_QUEUE_KEY_PREFIX = 'cloud_missions_ops_queue';
    const COMPLETION_LOCKS_KEY_PREFIX = 'cloud_missions_completion_locks_v1';
    const LAST_SYNC_KEY_PREFIX = 'cloud_missions_last_sync';
    const LEGACY_KEYS = [
        'cloud_missions_store',
        'cloud_missions_ops_queue',
        'cloud_missions_completion_locks_v1',
        'cloud_missions_deleted',
        'cloud_missions_last_sync'
    ];

    const SAFE_SELECT_COLUMNS_SELF = 'id,title,position,status,created_at,created_display,completed_at,completed_display,is_daily,completed_local_date,owner_id';
    const SAFE_SELECT_COLUMNS_ADMIN = 'id,title,position,status,created_at,created_display,completed_at,completed_display,is_daily,completed_local_date,owner_id,is_delegated';
    const SAFE_SELECT_COLUMNS_LEGACY = 'id,title,position,status,created_at,created_display,completed_at,completed_display,is_daily,completed_local_date';

    function getFormattedTimezone(dateInput = new Date()) {
        const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
        if (isNaN(d.getTime())) return '';

        const dateStr = d.toLocaleDateString('ru-RU', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        });
        const timeStr = d.toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });

        const offsetMin = -d.getTimezoneOffset();
        const sign = offsetMin >= 0 ? '+' : '-';
        const absMin = Math.abs(offsetMin);
        const hours = String(Math.floor(absMin / 60)).padStart(2, '0');
        const mins = String(absMin % 60).padStart(2, '0');
        const offsetStr = `GMT${sign}${hours}:${mins}`;

        let tzName = '';
        try {
            tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        } catch (e) {
            tzName = '';
        }

        const tzLabel = tzName ? `${offsetStr}, ${tzName}` : offsetStr;
        return `${dateStr} ${timeStr} (${tzLabel})`;
    }

    function formatTimeAgo(dateInput, nowMs = Date.now()) {
        if (!dateInput) return '';
        const ts = dateInput instanceof Date ? dateInput.getTime() : new Date(dateInput).getTime();
        if (!Number.isFinite(ts) || ts <= 0) return '';

        const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
        if (diffSec < 60) return 'только что';

        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) return `${diffMin} мин. назад`;

        const diffHours = Math.floor(diffMin / 60);
        if (diffHours < 24) return `${diffHours} ч. назад`;

        const diffDays = Math.floor(diffHours / 24);
        if (diffDays < 30) return `${diffDays} дн. назад`;

        const diffMonths = Math.floor(diffDays / 30);
        if (diffMonths < 12) return `${diffMonths} мес. назад`;

        const diffYears = Math.floor(diffDays / 365);
        return `${diffYears} г. назад`;
    }

    function toTimeMs(val) {
        if (!val) return 0;
        const ms = val instanceof Date ? val.getTime() : new Date(val).getTime();
        return Number.isFinite(ms) ? ms : 0;
    }

    function getLocalDateKey(dateInput = new Date()) {
        const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
        if (isNaN(d.getTime())) return '';
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function isDailyMission(raw) {
        return Boolean(raw && (raw.is_daily === true || raw.is_daily === 'true' || raw.daily === true));
    }

    function isCancelledStatus(raw) {
        return String(raw && raw.status || '').toLowerCase() === 'cancelled';
    }

    function isClosedMission(raw) {
        if (!raw) return false;
        return Boolean(isCancelledStatus(raw) || raw.status === 'completed' || raw.completed_at);
    }

    // Никогда не сохраняем и не возвращаем created_by / данные создателя на клиент
    function normalizeRecord(raw, ownerFallback = null) {
        const cancelled = isCancelledStatus(raw);
        const isClosed = cancelled || Boolean(raw.completed_at || raw.status === 'completed');
        const createdAt = raw.created_at || new Date().toISOString();
        const completedAt = isClosed ? (raw.completed_at || new Date().toISOString()) : null;
        const dailyFlag = isDailyMission(raw);
        let completedLocalDate = raw.completed_local_date ? String(raw.completed_local_date) : null;
        if (!completedLocalDate && isClosed && completedAt && dailyFlag) {
            completedLocalDate = getLocalDateKey(completedAt);
        }
        const ownerId = raw.owner_id ? String(raw.owner_id) : (ownerFallback ? String(ownerFallback) : null);
        return {
            id: String(raw.id),
            title: String(raw.title || ''),
            position: Number(raw.position) > 0 ? Number(raw.position) : 1,
            status: cancelled ? 'cancelled' : (isClosed ? 'completed' : 'pending'),
            created_at: createdAt,
            created_display: raw.created_display || getFormattedTimezone(createdAt),
            completed_at: completedAt,
            completed_display: isClosed ? (raw.completed_display || getFormattedTimezone(completedAt)) : null,
            owner_id: ownerId,
            is_daily: dailyFlag,
            completed_local_date: isClosed ? completedLocalDate : null
        };
    }

    function toMutablePatchRow(m) {
        const cancelled = isCancelledStatus(m);
        const isClosed = cancelled || Boolean(m.completed_at || m.status === 'completed');
        const createdAt = m.created_at || new Date().toISOString();
        const dailyFlag = isDailyMission(m);
        return {
            title: String(m.title || ''),
            position: Number(m.position) > 0 ? Number(m.position) : 1,
            status: cancelled ? 'cancelled' : (isClosed ? 'completed' : 'pending'),
            created_at: createdAt,
            created_display: m.created_display || getFormattedTimezone(createdAt),
            completed_at: isClosed ? m.completed_at : null,
            completed_display: isClosed ? (m.completed_display || getFormattedTimezone(m.completed_at)) : null,
            is_daily: dailyFlag,
            completed_local_date: isClosed && m.completed_local_date ? String(m.completed_local_date) : null
        };
    }

    function toInsertDbRow(m, ownerId, createdById, isDelegated) {
        return {
            id: String(m.id),
            ...toMutablePatchRow(m),
            owner_id: String(ownerId),
            created_by: String(createdById),
            is_delegated: Boolean(isDelegated)
        };
    }

    function stripDailyColumns(rows) {
        return (rows || []).map(row => {
            if (!row || typeof row !== 'object') return row;
            const copy = { ...row };
            delete copy.is_daily;
            delete copy.completed_local_date;
            return copy;
        });
    }

    function stripOwnerColumnsForLegacySelf(rows, ownerId) {
        return (rows || []).map(row => {
            if (!row || typeof row !== 'object') return row;
            const copy = { ...row };
            delete copy.owner_id;
            delete copy.is_delegated;
            if (!copy.created_by && ownerId) {
                copy.created_by = String(ownerId);
            }
            return copy;
        });
    }

    function isMissingDailyColumnError(err) {
        if (!err) return false;
        const code = String(err.code || '').toUpperCase();
        const msg = String(err.message || err.details || err.hint || err || '').toLowerCase();
        return ((code === 'PGRST204' || code === '42703') && (msg.includes('is_daily') || msg.includes('completed_local_date')))
            || msg.includes('is_daily')
            || msg.includes('completed_local_date');
    }

    function isMissingOwnerColumnError(err) {
        if (!err) return false;
        const code = String(err.code || '').toUpperCase();
        const msg = String(err.message || err.details || err.hint || err || '').toLowerCase();
        return ((code === 'PGRST204' || code === '42703') && (msg.includes('owner_id') || msg.includes('is_delegated')))
            || msg.includes('owner_id')
            || msg.includes('is_delegated');
    }

    function rowDiffersFromDb(localNorm, remoteRaw) {
        if (!remoteRaw) return true;
        const r = normalizeRecord(remoteRaw, localNorm.owner_id);
        return (
            localNorm.status !== r.status ||
            Number(localNorm.position) !== Number(r.position) ||
            String(localNorm.title) !== String(r.title) ||
            String(localNorm.created_at || '') !== String(r.created_at || '') ||
            String(localNorm.completed_at || '') !== String(r.completed_at || '') ||
            Boolean(localNorm.is_daily) !== Boolean(r.is_daily) ||
            String(localNorm.completed_local_date || '') !== String(r.completed_local_date || '')
        );
    }

    function sortActiveList(list) {
        return list
            .filter(m => !isClosedMission(m))
            .sort((a, b) => {
                const dailyA = isDailyMission(a) ? 1 : 0;
                const dailyB = isDailyMission(b) ? 1 : 0;
                if (dailyA !== dailyB) return dailyA - dailyB;
                const posA = (a.position === null || a.position === undefined || Number(a.position) <= 0) ? 999999 : Number(a.position);
                const posB = (b.position === null || b.position === undefined || Number(b.position) <= 0) ? 999999 : Number(b.position);
                if (posA !== posB) return posA - posB;
                return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
            });
    }

    function isOfflineNetworkError(err) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
        const msg = String(err && (err.message || err) || '').toLowerCase();
        return (
            msg.includes('failed to fetch') ||
            msg.includes('networkerror') ||
            msg.includes('network request failed') ||
            msg.includes('load failed') ||
            msg.includes('err_internet_disconnected') ||
            (err && err.name === 'TypeError' && !err.status)
        );
    }

    function isRealAuthUser(user) {
        return Boolean(user && !user.isGuest && user.id && String(user.id).trim() !== '' && String(user.id) !== 'guest');
    }

    function checkIsAdmin(user) {
        if (!isRealAuthUser(user)) return false;
        if (typeof window.isAdminUser === 'function') {
            return Boolean(window.isAdminUser(user));
        }
        const role = String(user.role || '').toLowerCase().trim();
        const email = String(user.email || '').toLowerCase().trim();
        return ['root', 'support', 'admin'].includes(role) || email === 'yevhenhrinets@gmail.com' || email === 'e.grinec@gmail.com';
    }

    function validateSingleUserId(rawId) {
        if (Array.isArray(rawId) || (rawId && typeof rawId === 'object')) {
            throw new Error('Нельзя выбирать несколько пользователей одновременно. Укажите одного конкретного пользователя.');
        }
        const str = String(rawId || '').trim();
        const lower = str.toLowerCase();
        if (!str || str === 'guest' || lower === 'all' || lower === '*' || lower === 'все' || lower === 'всі' || lower === 'everyone' || lower === 'any' || lower === 'both') {
            throw new Error('Нельзя выбирать всех или нескольких пользователей. Выберите одного конкретного пользователя.');
        }
        if (/[,;|\s]/.test(str)) {
            throw new Error('Укажите ровно одного пользователя (множественный выбор запрещён).');
        }
        return str;
    }

    function validateSingleQueryInput(rawInput) {
        if (Array.isArray(rawInput)) {
            throw new Error('Нельзя запрашивать нескольких пользователей одновременно.');
        }
        const trimmed = String(rawInput || '').trim();
        const lower = trimmed.toLowerCase();
        if (!trimmed) {
            throw new Error('Укажите email, никнейм или ID одного пользователя.');
        }
        if (
            lower === '*' ||
            lower === 'all' ||
            lower === 'все' ||
            lower === 'всі' ||
            lower === 'всех' ||
            lower === 'всем' ||
            lower === 'everyone' ||
            lower === 'any' ||
            lower === 'both' ||
            /[,;|]/.test(trimmed)
        ) {
            throw new Error('Запрещено просматривать или выбирать всех или сразу нескольких пользователей. Укажите только ОДНОГО конкретного пользователя.');
        }
        const emailMatches = trimmed.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
        if (emailMatches.length > 1) {
            throw new Error('Нельзя указать два и более email одновременно. Укажите только одного пользователя.');
        }
        const uuidMatches = trimmed.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
        if (uuidMatches.length > 1) {
            throw new Error('Нельзя указать несколько ID пользователей одновременно. Укажите только одного пользователя.');
        }
        return trimmed;
    }

    function sanitizeProfileRecord(row) {
        if (!row || !row.id) return null;
        return {
            id: String(row.id),
            email: row.email ? String(row.email) : '',
            name: row.name ? String(row.name) : '',
            nickname: row.nickname ? String(row.nickname) : '',
            role: row.role ? String(row.role) : 'user'
        };
    }

    function formatProfileLabel(profile) {
        if (!profile) return 'Пользователь';
        const displayName = profile.name || profile.nickname || profile.email || profile.id;
        if (profile.email && displayName !== profile.email) {
            return `${displayName} (${profile.email})`;
        }
        return displayName;
    }

    class MissionsStoreClass {
        constructor() {
            this.missions = [];
            this.pendingOps = [];
            this.completionLocks = {};
            this.opSeqCounter = 0;
            this.isSyncingWithSupabase = false;
            this._activeSyncPromise = null;
            this._syncRequestedAgain = false;
            this.actorUser = null;
            this.isAuthenticated = false;
            this.isAdmin = false;
            this.scopeMode = 'unauthenticated'; // 'unauthenticated' | 'self' | 'admin_delegated'
            this.targetUserId = null;
            this.targetUserLabel = '';
            this.targetUserProfile = null;
            this.authReady = false;
            this._missingOwnerColumnsInDb = false;
            this._missingDailyColumnsInDb = false;
            this.syncStatus = 'auth_required';
            this.lastError = null;
            this.lastSyncTime = null;
            this.remoteCount = null;
            this.init();
        }

        getScopeSuffix() {
            if (!this.isAuthenticated || !this.targetUserId) return null;
            if (this.scopeMode === 'admin_delegated') {
                return `admin_for::${this.targetUserId}`;
            }
            return `u::${this.targetUserId}`;
        }

        getScopedKeys() {
            const suffix = this.getScopeSuffix();
            if (!suffix) return null;
            return {
                storageKey: `${STORAGE_KEY_PREFIX}::${suffix}`,
                opsKey: `${OPS_QUEUE_KEY_PREFIX}::${suffix}`,
                locksKey: `${COMPLETION_LOCKS_KEY_PREFIX}::${suffix}`,
                lastSyncKey: `${LAST_SYNC_KEY_PREFIX}::${suffix}`
            };
        }

        getScopeInfo() {
            return {
                authReady: this.authReady,
                isAuthenticated: this.isAuthenticated,
                isAdmin: this.isAdmin,
                actorUserId: this.actorUser ? this.actorUser.id : null,
                actorEmail: this.actorUser ? this.actorUser.email : null,
                scopeMode: this.scopeMode,
                mode: this.scopeMode,
                targetUserId: this.targetUserId,
                targetUserLabel: this.targetUserLabel,
                targetUserProfile: this.targetUserProfile ? { ...this.targetUserProfile } : null
            };
        }

        purgeLegacyUnscopedStorage() {
            try {
                LEGACY_KEYS.forEach(k => localStorage.removeItem(k));
            } catch (e) {}
        }

        clearInMemoryScopeState(nextSyncStatus = null) {
            this.missions = [];
            this.pendingOps = [];
            this.completionLocks = {};
            this.opSeqCounter = 0;
            this.remoteCount = null;
            this.lastError = null;
            this.lastSyncTime = null;
            if (nextSyncStatus) {
                this.syncStatus = nextSyncStatus;
            }
        }

        loadScopedStateFromStorage() {
            const keys = this.getScopedKeys();
            this.clearInMemoryScopeState();
            if (!keys) {
                this.syncStatus = 'auth_required';
                this.notify();
                return;
            }

            this.lastSyncTime = localStorage.getItem(keys.lastSyncKey) || null;
            this.completionLocks = this.loadCompletionLocks();

            try {
                const opsRaw = localStorage.getItem(keys.opsKey);
                const parsedOps = opsRaw ? JSON.parse(opsRaw) : [];
                this.pendingOps = Array.isArray(parsedOps) ? parsedOps : [];
                this.opSeqCounter = this.pendingOps.reduce((max, op) => Math.max(max, Number(op.seq) || 0), 0);
            } catch (e) {
                this.pendingOps = [];
            }

            const saved = localStorage.getItem(keys.storageKey);
            if (saved) {
                try {
                    const parsed = JSON.parse(saved);
                    if (Array.isArray(parsed)) {
                        const normalized = parsed.map(r => normalizeRecord(r, this.targetUserId));
                        this.syncLocksFromList(normalized);
                        const safe = this.enforceCompletionWatermark(normalized).list;
                        this.missions = safe;
                        this.resetExpiredDailyMissions(false);
                        this.reindexActiveMissions();
                    }
                } catch (e) {
                    console.error('Ошибка парсинга заданий из localStorage:', e);
                    this.missions = [];
                }
            }

            this.syncStatus = (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'offline' : 'local';
            this.notify();
        }

        loadCompletionLocks() {
            const keys = this.getScopedKeys();
            if (!keys) return {};
            try {
                const raw = localStorage.getItem(keys.locksKey);
                const parsed = raw ? JSON.parse(raw) : {};
                return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
            } catch (e) {
                return {};
            }
        }

        saveCompletionLocks(map) {
            this.completionLocks = (map && typeof map === 'object') ? map : {};
            const keys = this.getScopedKeys();
            if (!keys) return;
            try {
                localStorage.setItem(keys.locksKey, JSON.stringify(this.completionLocks));
            } catch (e) {}
        }

        recordCompletionLock(mission) {
            if (!mission || !mission.id) return;
            if (!isClosedMission(mission) || !mission.completed_at) return;

            const locks = this.loadCompletionLocks();
            const id = String(mission.id);
            const newCompletedMs = toTimeMs(mission.completed_at);
            const prev = locks[id];
            const prevCompletedMs = prev ? toTimeMs(prev.completed_at) : 0;
            const resolvedStatus = isCancelledStatus(mission) ? 'cancelled' : 'completed';

            if (!prev || newCompletedMs >= prevCompletedMs) {
                locks[id] = {
                    id,
                    status: resolvedStatus,
                    title: String(mission.title || (prev && prev.title) || ''),
                    created_at: mission.created_at || (prev && prev.created_at) || new Date().toISOString(),
                    completed_at: mission.completed_at,
                    completed_display: mission.completed_display || getFormattedTimezone(mission.completed_at)
                };
                this.saveCompletionLocks(locks);
            }
        }

        removeCompletionLock(id) {
            const locks = this.loadCompletionLocks();
            const key = String(id);
            if (locks[key]) {
                delete locks[key];
                this.saveCompletionLocks(locks);
            }
        }

        syncLocksFromList(list) {
            const locks = this.loadCompletionLocks();
            let changed = false;
            (list || []).forEach(m => {
                if (!m || !m.id) return;
                if (!isClosedMission(m) || !m.completed_at) return;
                const id = String(m.id);
                const compMs = toTimeMs(m.completed_at);
                const prev = locks[id];
                const resolvedStatus = isCancelledStatus(m) ? 'cancelled' : 'completed';
                if (!prev || compMs >= toTimeMs(prev.completed_at)) {
                    locks[id] = {
                        id,
                        status: resolvedStatus,
                        title: String(m.title || (prev && prev.title) || ''),
                        created_at: m.created_at || (prev && prev.created_at) || new Date().toISOString(),
                        completed_at: m.completed_at,
                        completed_display: m.completed_display || getFormattedTimezone(m.completed_at)
                    };
                    changed = true;
                }
            });
            if (changed) this.saveCompletionLocks(locks);
            else this.completionLocks = locks;
            return locks;
        }

        enforceCompletionWatermark(list, locksOverride = null) {
            const locks = locksOverride || this.loadCompletionLocks();
            const healedIds = new Set();

            const result = (list || []).map(item => {
                const norm = normalizeRecord(item, this.targetUserId);
                const lock = locks[norm.id];
                if (!lock || !lock.completed_at) {
                    if (norm.completed_at) this.recordCompletionLock(norm);
                    return norm;
                }

                const lockCompletedMs = toTimeMs(lock.completed_at);
                const itemCreatedMs = toTimeMs(norm.created_at);
                const lockStatus = lock.status === 'cancelled' ? 'cancelled' : 'completed';

                if (norm.status === 'pending') {
                    if (itemCreatedMs <= lockCompletedMs) {
                        norm.status = lockStatus;
                        norm.completed_at = lock.completed_at;
                        norm.completed_display = lock.completed_display || getFormattedTimezone(lock.completed_at);
                        healedIds.add(norm.id);
                    } else {
                        this.removeCompletionLock(norm.id);
                    }
                } else {
                    const normCompletedMs = toTimeMs(norm.completed_at);
                    if (lockCompletedMs > normCompletedMs) {
                        norm.status = lockStatus;
                        norm.completed_at = lock.completed_at;
                        norm.completed_display = lock.completed_display || getFormattedTimezone(lock.completed_at);
                        healedIds.add(norm.id);
                    }
                }
                return norm;
            });

            return { list: result, healedIds };
        }

        applyAuthUserState(user) {
            const prevActorId = this.actorUser ? this.actorUser.id : null;
            const prevAuth = this.isAuthenticated;

            if (!isRealAuthUser(user)) {
                this.actorUser = null;
                this.isAuthenticated = false;
                this.isAdmin = false;
                this.scopeMode = 'unauthenticated';
                this.targetUserId = null;
                this.targetUserLabel = '';
                this.targetUserProfile = null;
                this.clearInMemoryScopeState('auth_required');
                this.notify();
                return false;
            }

            const newActorId = String(user.id);
            this.actorUser = {
                id: newActorId,
                email: user.email ? String(user.email) : '',
                name: user.name ? String(user.name) : '',
                nickname: user.nickname ? String(user.nickname) : '',
                role: user.role ? String(user.role) : 'user',
                isGuest: false
            };
            this.isAuthenticated = true;
            this.isAdmin = checkIsAdmin(this.actorUser);

            const actorChanged = !prevAuth || prevActorId !== newActorId;
            if (actorChanged || (this.scopeMode === 'admin_delegated' && !this.isAdmin) || !this.targetUserId) {
                this.scopeMode = 'self';
                this.targetUserId = newActorId;
                this.targetUserLabel = formatProfileLabel(this.actorUser);
                this.targetUserProfile = sanitizeProfileRecord(this.actorUser);
                this.loadScopedStateFromStorage();
                return true;
            }

            return false;
        }

        async refreshAuthContext(opts = {}) {
            const doSync = opts && opts.sync !== false;
            let user = null;
            try {
                if (typeof window.fetchCurrentUser === 'function') {
                    user = await window.fetchCurrentUser(true);
                } else if (typeof window.getCachedAuthUser === 'function') {
                    user = window.getCachedAuthUser();
                }
            } catch (e) {
                user = null;
            }

            this.authReady = true;
            this.applyAuthUserState(user);

            if (this.isAuthenticated && doSync) {
                await this.trySyncSupabase(false).catch(() => {});
            }
            return this.getScopeInfo();
        }

        async ensureSelfScope(opts = {}) {
            const user = (opts && opts.user) || (typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : null);
            this.authReady = true;
            this.applyAuthUserState(user);

            if (!this.isAuthenticated || !this.actorUser) {
                throw new Error('Требуется вход в аккаунт (команда login). Поручения доступны только авторизованному пользователю.');
            }

            if (this.scopeMode !== 'self' || this.targetUserId !== this.actorUser.id) {
                this.scopeMode = 'self';
                this.targetUserId = this.actorUser.id;
                this.targetUserLabel = formatProfileLabel(this.actorUser);
                this.targetUserProfile = sanitizeProfileRecord(this.actorUser);
                this.loadScopedStateFromStorage();
            }

            if (opts && opts.sync) {
                await this.trySyncSupabase(Boolean(opts.throwOnError)).catch(err => {
                    if (opts.throwOnError) throw err;
                });
            }
            return this.getScopeInfo();
        }

        async setScopeToSelf(opts = {}) {
            return await this.ensureSelfScope(opts);
        }

        async setAdminTargetUser(targetUserInput, opts = {}) {
            const currentActor = typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : this.actorUser;
            this.authReady = true;
            this.applyAuthUserState(currentActor);

            if (!this.isAuthenticated || !this.actorUser) {
                throw new Error('Требуется вход в аккаунт.');
            }
            if (!this.isAdmin) {
                throw new Error('Доступ запрещён: просмотр и создание поручений для других пользователей доступны только администратору.');
            }

            if (targetUserInput === null || targetUserInput === 'self') {
                return await this.setScopeToSelf(opts);
            }

            const rawId = typeof targetUserInput === 'object' && targetUserInput !== null
                ? targetUserInput.id
                : targetUserInput;
            const singleId = validateSingleUserId(rawId);

            if (singleId === this.actorUser.id) {
                return await this.setScopeToSelf(opts);
            }

            // Строго сбрасываем текущее состояние перед загрузкой другого одиночного пользователя
            this.clearInMemoryScopeState();
            this.scopeMode = 'admin_delegated';
            this.targetUserId = singleId;
            this.targetUserProfile = (typeof targetUserInput === 'object' && targetUserInput !== null)
                ? sanitizeProfileRecord(targetUserInput)
                : { id: singleId, email: '', name: '', nickname: '', role: 'user' };
            this.targetUserLabel = formatProfileLabel(this.targetUserProfile);
            this.loadScopedStateFromStorage();

            if (opts && opts.sync !== false) {
                await this.trySyncSupabase(Boolean(opts.throwOnError));
            }
            return this.getScopeInfo();
        }

        // Загрузка списка профилей ТОЛЬКО для админа (чтобы выбрать ровно ОДНОГО пользователя; никаких поручений при этом не загружается)
        async listSelectableUsersForAdmin() {
            const actor = typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : this.actorUser;
            if (!isRealAuthUser(actor) || !checkIsAdmin(actor)) {
                throw new Error('Доступ запрещён: список пользователей доступен только администратору.');
            }

            if (!window.supabaseClient && !window.supabaseDirectApi) {
                return [];
            }

            try {
                let rows = [];
                if (window.supabaseClient) {
                    const { data, error } = await window.supabaseClient
                        .from('profiles')
                        .select('id,email,name,nickname,role')
                        .order('email', { ascending: true });
                    if (!error && Array.isArray(data)) {
                        rows = data;
                    }
                } else if (window.supabaseDirectApi) {
                    const data = await window.supabaseDirectApi.select('profiles', 'select=id,email,name,nickname,role&order=email.asc');
                    if (Array.isArray(data)) rows = data;
                }

                const byId = new Map();
                rows.forEach(r => {
                    const clean = sanitizeProfileRecord(r);
                    if (clean && clean.id !== actor.id) {
                        byId.set(clean.id, clean);
                    }
                });
                return Array.from(byId.values());
            } catch (e) {
                return [];
            }
        }

        // Разрешение ровно ОДНОГО пользователя по email, никнейму или UUID (только для админа)
        async resolveSingleTargetUser(queryInput) {
            const actor = typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : this.actorUser;
            if (!isRealAuthUser(actor) || !checkIsAdmin(actor)) {
                throw new Error('Доступ запрещён: выбор целевого пользователя доступен только администратору.');
            }

            const query = validateSingleQueryInput(queryInput);
            const qLower = query.toLowerCase();

            if (qLower === 'me' || qLower === 'self' || qLower === 'я' || qLower === 'себе' || qLower === String(actor.email || '').toLowerCase() || query === actor.id) {
                return sanitizeProfileRecord(actor);
            }

            const users = await this.listSelectableUsersForAdmin();

            // 1. Точное совпадение по UUID или email
            const exactMatches = users.filter(u =>
                String(u.id) === query ||
                String(u.email || '').toLowerCase() === qLower
            );
            if (exactMatches.length === 1) {
                return exactMatches[0];
            }
            if (exactMatches.length > 1) {
                throw new Error('Найдено несколько совпадений. Укажите точный ID или email одного пользователя.');
            }

            // 2. Точное совпадение по nickname или name
            const nameMatches = users.filter(u =>
                String(u.nickname || '').toLowerCase() === qLower ||
                String(u.name || '').toLowerCase() === qLower
            );
            if (nameMatches.length === 1) {
                return nameMatches[0];
            }
            if (nameMatches.length > 1) {
                throw new Error(`Найдено ${nameMatches.length} пользователей с таким именем. Укажите точный email или ID одного пользователя.`);
            }

            // 3. Прямой точечный поиск в Supabase (если общий список profiles ограничен RLS)
            if (window.supabaseClient) {
                const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query);
                if (isUuid) {
                    const { data } = await window.supabaseClient
                        .from('profiles')
                        .select('id,email,name,nickname,role')
                        .eq('id', query)
                        .limit(2);
                    if (Array.isArray(data) && data.length === 1) return sanitizeProfileRecord(data[0]);
                } else if (query.includes('@')) {
                    const { data } = await window.supabaseClient
                        .from('profiles')
                        .select('id,email,name,nickname,role')
                        .ilike('email', query)
                        .limit(2);
                    if (Array.isArray(data) && data.length === 1) return sanitizeProfileRecord(data[0]);
                }
            }

            // 4. Частичное совпадение по подстроке — только если найден ровно ОДИН кандидат
            const partial = users.filter(u =>
                String(u.email || '').toLowerCase().includes(qLower) ||
                String(u.nickname || '').toLowerCase().includes(qLower) ||
                String(u.name || '').toLowerCase().includes(qLower)
            );
            if (partial.length === 1) {
                return partial[0];
            }
            if (partial.length > 1) {
                throw new Error(`Найдено несколько пользователей (${partial.length}). Укажите точный email одного пользователя.`);
            }

            throw new Error(`Пользователь "${query}" не найден. Убедитесь, что он входил в систему хотя бы раз, и укажите точный email или ID.`);
        }

        // Изолированный просмотр делегированных поручений для ОДНОГО пользователя (без смешивания с текущим self-стором)
        async fetchDelegatedMissionsForSingleUser(targetUserInput) {
            const actor = typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : this.actorUser;
            if (!isRealAuthUser(actor) || !checkIsAdmin(actor)) {
                throw new Error('Доступ запрещён: просмотр поручений пользователя доступен только администратору.');
            }
            const target = typeof targetUserInput === 'object' && targetUserInput && targetUserInput.id
                ? sanitizeProfileRecord(targetUserInput)
                : await this.resolveSingleTargetUser(targetUserInput);

            const targetId = validateSingleUserId(target.id);
            if (targetId === actor.id) {
                throw new Error('Для просмотра своих поручений используйте команду `missions`.');
            }

            const raw = await this.fetchRemoteMissionsForScope({
                mode: 'admin_delegated',
                targetUserId: targetId
            });
            const normalized = (raw || []).map(r => normalizeRecord(r, targetId));
            return {
                targetUser: target,
                active: sortActiveList(normalized),
                completed: normalized.filter(m => isClosedMission(m)).sort((a, b) => toTimeMs(b.completed_at) - toTimeMs(a.completed_at))
            };
        }

        // Создание поручения админом для ОДНОГО конкретного пользователя (без раскрытия создателя пользователю)
        async createDelegatedMissionForUser(targetUserInput, title, placement = 'end', isDaily = false) {
            const actor = typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : this.actorUser;
            if (!isRealAuthUser(actor) || !checkIsAdmin(actor)) {
                throw new Error('Доступ запрещён: создавать поручения для других пользователей может только администратор.');
            }

            const cleanTitle = (title || '').trim();
            if (!cleanTitle) throw new Error('Текст поручения не может быть пустым');

            const target = typeof targetUserInput === 'object' && targetUserInput && targetUserInput.id
                ? sanitizeProfileRecord(targetUserInput)
                : await this.resolveSingleTargetUser(targetUserInput);
            const targetId = validateSingleUserId(target.id);

            if (targetId === actor.id) {
                await this.ensureSelfScope({ user: actor, sync: false });
                return {
                    targetUser: target,
                    mission: await this.addMission(cleanTitle, actor.id, placement, isDaily)
                };
            }

            // Если сейчас активен именно этот targetUser — работаем через активный single-user стор
            if (this.scopeMode === 'admin_delegated' && this.targetUserId === targetId) {
                const mission = await this.addMission(cleanTitle, actor.id, placement, isDaily);
                return { targetUser: target, mission };
            }

            const dailyFlag = Boolean(isDaily);
            const isStart = !dailyFlag && (placement === 'start' || placement === 'top' || placement === 'beginning');

            let existingRemote = [];
            try {
                existingRemote = await this.fetchRemoteMissionsForScope({
                    mode: 'admin_delegated',
                    targetUserId: targetId
                });
            } catch (err) {
                if (isMissingOwnerColumnError(err)) {
                    throw new Error('Для назначения поручений другим пользователям обновите схему таблицы missions в Supabase (добавьте owner_id и is_delegated через "Схема таблицы Supabase SQL").');
                }
                throw err;
            }

            const activeExisting = sortActiveList((existingRemote || []).map(r => normalizeRecord(r, targetId)));
            const now = new Date();
            const targetPosition = isStart
                ? 1
                : (activeExisting.length > 0 ? Math.max(...activeExisting.map(m => Number(m.position) || 0)) + 1 : 1);

            const newMission = normalizeRecord({
                id: 'm_' + now.getTime() + '_' + Math.random().toString(36).substring(2, 7),
                title: cleanTitle,
                position: targetPosition,
                status: 'pending',
                created_at: now.toISOString(),
                created_display: getFormattedTimezone(now),
                completed_at: null,
                completed_display: null,
                owner_id: targetId,
                is_daily: dailyFlag,
                completed_local_date: null
            }, targetId);

            if (isStart && activeExisting.length > 0) {
                for (let idx = 0; idx < activeExisting.length; idx++) {
                    const ex = activeExisting[idx];
                    await this.patchRemoteMission(ex.id, { position: idx + 2 }, {
                        mode: 'admin_delegated',
                        targetUserId: targetId
                    });
                }
            }

            const insertRow = toInsertDbRow(newMission, targetId, actor.id, true);
            await this.insertRemoteMissions([insertRow], {}, {
                mode: 'admin_delegated',
                targetUserId: targetId
            });

            return { targetUser: target, mission: newMission };
        }

        // Удаление одного поручения админом у конкретного targetUserId (для undo)
        async deleteDelegatedMissionForUser(targetUserId, missionId) {
            const actor = typeof window.fetchCurrentUser === 'function' ? await window.fetchCurrentUser(true) : this.actorUser;
            if (!isRealAuthUser(actor) || !checkIsAdmin(actor)) {
                throw new Error('Доступ запрещён.');
            }
            const cleanTargetId = validateSingleUserId(targetUserId);
            if (this.scopeMode === 'admin_delegated' && this.targetUserId === cleanTargetId) {
                return await this.deleteMission(missionId);
            }
            await this.deleteRemoteMission(String(missionId), {
                mode: 'admin_delegated',
                targetUserId: cleanTargetId
            });
            return true;
        }

        init() {
            this.purgeLegacyUnscopedStorage();

            // Синхронное чтение кэшированного реального пользователя (если есть) до асинхронной проверки сессии
            let cachedUser = null;
            try {
                if (typeof window.getCachedAuthUser === 'function') {
                    cachedUser = window.getCachedAuthUser();
                } else {
                    const raw = localStorage.getItem('terminal_cached_auth_user');
                    if (raw) cachedUser = JSON.parse(raw);
                }
            } catch (e) {
                cachedUser = null;
            }

            if (isRealAuthUser(cachedUser)) {
                this.applyAuthUserState(cachedUser);
            } else {
                this.applyAuthUserState(null);
            }

            if (typeof window !== 'undefined') {
                window.addEventListener('online', () => {
                    if (this.isAuthenticated) {
                        this.trySyncSupabase(false).catch(() => {});
                    }
                });

                window.addEventListener('offline', () => {
                    this.syncStatus = this.isAuthenticated ? 'offline' : 'auth_required';
                    this.notify();
                });

                window.addEventListener('focus', () => {
                    if (this.isAuthenticated && navigator.onLine !== false) {
                        this.trySyncSupabase(false).catch(() => {});
                    }
                });

                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible' && this.isAuthenticated && navigator.onLine !== false) {
                        this.trySyncSupabase(false).catch(() => {});
                    } else if (document.visibilityState === 'hidden' && this.isAuthenticated && navigator.onLine !== false) {
                        this.flushPendingWithKeepalive();
                    }
                });

                window.addEventListener('pagehide', () => {
                    if (this.isAuthenticated && navigator.onLine !== false) {
                        this.flushPendingWithKeepalive();
                    }
                });

                window.addEventListener('storage', (event) => {
                    if (event.key === 'terminal_cached_auth_user') {
                        this.refreshAuthContext({ sync: true }).catch(() => {});
                        return;
                    }
                    const keys = this.getScopedKeys();
                    if (!keys) return;
                    if (event.key === keys.locksKey) {
                        this.completionLocks = this.loadCompletionLocks();
                    }
                    if (event.key === keys.storageKey && event.newValue) {
                        try {
                            const parsed = JSON.parse(event.newValue);
                            if (Array.isArray(parsed)) {
                                this.missions = this.enforceCompletionWatermark(parsed.map(r => normalizeRecord(r, this.targetUserId))).list;
                                this.notify();
                            }
                        } catch (e) {}
                    } else if (event.key === keys.opsKey && event.newValue) {
                        try {
                            const parsedOps = JSON.parse(event.newValue);
                            if (Array.isArray(parsedOps)) {
                                this.pendingOps = parsedOps;
                                this.notify();
                            }
                        } catch (e) {}
                    }
                });

                if (window.supabaseClient && window.supabaseClient.auth && typeof window.supabaseClient.auth.onAuthStateChange === 'function') {
                    window.supabaseClient.auth.onAuthStateChange((event, session) => {
                        if (event === 'SIGNED_OUT' || !session || !session.user) {
                            this.applyAuthUserState(null);
                            this.authReady = true;
                        } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
                            this.refreshAuthContext({ sync: true }).catch(() => {});
                        }
                    });
                }
            }

            // Асинхронная проверка текущей сессии и начальная синхронизация строго по пользователю
            this.refreshAuthContext({ sync: true }).catch(err => {
                console.warn('Начальная проверка сессии поручений:', err);
            });
        }

        saveLocal() {
            const keys = this.getScopedKeys();
            if (!keys) return;
            try {
                this.syncLocksFromList(this.missions);
                const sanitized = (this.missions || []).map(r => normalizeRecord(r, this.targetUserId));
                this.missions = sanitized;
                localStorage.setItem(keys.storageKey, JSON.stringify(sanitized));
                this.notify();
            } catch (e) {
                console.error('Ошибка сохранения заданий в localStorage:', e);
            }
        }

        saveOpsQueue() {
            const keys = this.getScopedKeys();
            if (!keys) return;
            try {
                localStorage.setItem(keys.opsKey, JSON.stringify(this.pendingOps));
            } catch (e) {
                console.error('Ошибка сохранения очереди операций в localStorage:', e);
            }
        }

        enqueueOp(type, payload) {
            const now = Date.now();
            const op = {
                opId: 'op_' + now + '_' + (++this.opSeqCounter) + '_' + Math.random().toString(36).slice(2, 6),
                seq: this.opSeqCounter,
                ts: now,
                type,
                userInitiated: true,
                payload
            };
            this.pendingOps.push(op);
            this.saveOpsQueue();
            return op;
        }

        getPendingOpsCount() {
            return Array.isArray(this.pendingOps) ? this.pendingOps.length : 0;
        }

        notify() {
            window.dispatchEvent(new CustomEvent('missions:updated', {
                detail: {
                    missions: this.missions,
                    active: this.getActiveMissions(),
                    all: this.getAllMissions(),
                    syncStatus: this.syncStatus,
                    lastError: this.lastError,
                    lastSyncTime: this.lastSyncTime,
                    remoteCount: this.remoteCount,
                    pendingOpsCount: this.getPendingOpsCount(),
                    scope: this.getScopeInfo()
                }
            }));
        }

        formatError(err) {
            if (!err) return null;
            const now = new Date().toLocaleTimeString('ru-RU');
            return {
                message: err.message || String(err),
                code: err.code || err.status || 'ERROR',
                details: err.details || '',
                hint: err.hint || '',
                status: err.status || 0,
                time: now
            };
        }

        getFormattedTimezone(date) {
            return getFormattedTimezone(date);
        }

        formatTimeAgo(dateInput, nowMs) {
            return formatTimeAgo(dateInput, nowMs);
        }

        resetExpiredDailyMissions(persist = true) {
            if (!this.isAuthenticated || !Array.isArray(this.missions) || this.missions.length === 0) return false;
            const todayKey = getLocalDateKey();
            const now = new Date();
            const nowDisplay = getFormattedTimezone(now);
            let changed = false;

            this.missions.forEach(m => {
                if (!m || !isDailyMission(m) || !isClosedMission(m)) return;
                const closedDay = m.completed_local_date || (m.completed_at ? getLocalDateKey(m.completed_at) : '');
                if (closedDay && closedDay !== todayKey) {
                    const prevCompMs = toTimeMs(m.completed_at);
                    const safeMs = Math.max(now.getTime(), prevCompMs > 0 ? prevCompMs + 1000 : now.getTime());
                    const safeIso = new Date(safeMs).toISOString();
                    m.status = 'pending';
                    m.completed_at = null;
                    m.completed_display = null;
                    m.completed_local_date = null;
                    m.created_at = safeIso;
                    m.created_display = nowDisplay || getFormattedTimezone(safeIso);
                    this.removeCompletionLock(m.id);
                    this.enqueueOp('restore', {
                        id: String(m.id),
                        restored_at: safeIso,
                        created_at: m.created_at,
                        created_display: m.created_display,
                        dailyReset: true
                    });
                    changed = true;
                }
            });

            if (changed) {
                this.reindexActiveMissions();
                if (persist) {
                    this.saveLocal();
                }
            }
            return changed;
        }

        getActiveMissions() {
            if (!this.isAuthenticated) return [];
            this.resetExpiredDailyMissions(true);
            return sortActiveList(this.missions);
        }

        getCompletedMissions() {
            if (!this.isAuthenticated) return [];
            this.resetExpiredDailyMissions(true);
            return this.missions
                .filter(m => isClosedMission(m))
                .sort((a, b) => {
                    const ta = new Date(a.completed_at || 0).getTime();
                    const tb = new Date(b.completed_at || 0).getTime();
                    if (tb !== ta) return tb - ta;
                    const ca = new Date(a.created_at || 0).getTime();
                    const cb = new Date(b.created_at || 0).getTime();
                    if (cb !== ca) return cb - ca;
                    return String(b.id).localeCompare(String(a.id));
                });
        }

        getAllMissions() {
            if (!this.isAuthenticated) return [];
            this.resetExpiredDailyMissions(true);
            return [...this.missions].sort((a, b) => {
                const aDone = isClosedMission(a);
                const bDone = isClosedMission(b);
                if (!aDone && bDone) return -1;
                if (aDone && !bDone) return 1;
                if (!aDone && !bDone) {
                    const dailyA = isDailyMission(a) ? 1 : 0;
                    const dailyB = isDailyMission(b) ? 1 : 0;
                    if (dailyA !== dailyB) return dailyA - dailyB;
                    const posA = (a.position === null || a.position === undefined || Number(a.position) <= 0) ? 999999 : Number(a.position);
                    const posB = (b.position === null || b.position === undefined || Number(b.position) <= 0) ? 999999 : Number(b.position);
                    if (posA !== posB) return posA - posB;
                    return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
                }
                const ta = new Date(a.completed_at || 0).getTime();
                const tb = new Date(b.completed_at || 0).getTime();
                if (tb !== ta) return tb - ta;
                const ca = new Date(a.created_at || 0).getTime();
                const cb = new Date(b.created_at || 0).getTime();
                if (cb !== ca) return cb - ca;
                return String(b.id).localeCompare(String(a.id));
            });
        }

        getCompletedStartNumber() {
            return this.getActiveMissions().length + 1;
        }

        applyOpsInOrder(remoteList, opsList) {
            const workingMap = new Map();
            (remoteList || []).forEach(r => {
                const norm = normalizeRecord(r, this.targetUserId);
                workingMap.set(norm.id, norm);
                if (norm.completed_at) {
                    this.recordCompletionLock(norm);
                }
            });

            const locks = this.loadCompletionLocks();
            const deletedIds = new Set();
            const dirtyIds = new Set();

            const reindexWorking = () => {
                const active = sortActiveList(Array.from(workingMap.values()));
                active.forEach((m, idx) => {
                    m.position = idx + 1;
                });
            };

            const sortedOps = [...opsList].sort((a, b) => (a.ts - b.ts) || ((a.seq || 0) - (b.seq || 0)));

            for (const op of sortedOps) {
                const p = op.payload || {};
                if (op.type === 'add') {
                    const id = String(p.id);
                    if (deletedIds.has(id)) continue;
                    const createdAt = p.created_at || new Date(op.ts).toISOString();
                    const existing = workingMap.get(id);
                    const lock = locks[id];

                    if (lock && toTimeMs(createdAt) <= toTimeMs(lock.completed_at)) {
                        if (existing) {
                            existing.status = lock.status === 'cancelled' ? 'cancelled' : 'completed';
                            existing.completed_at = lock.completed_at;
                            existing.completed_display = lock.completed_display || getFormattedTimezone(lock.completed_at);
                        }
                        continue;
                    }

                    if (!existing) {
                        const active = sortActiveList(Array.from(workingMap.values()));
                        const isStart = p.placement === 'start' || p.placement === 'top' || p.placement === 'beginning';
                        let pos = 1;
                        if (isStart) {
                            active.forEach((item, idx) => {
                                item.position = idx + 2;
                                dirtyIds.add(item.id);
                            });
                            pos = 1;
                        } else {
                            pos = active.length > 0 ? Math.max(...active.map(m => Number(m.position) || 0)) + 1 : 1;
                        }
                        workingMap.set(id, {
                            id,
                            title: String(p.title || ''),
                            position: pos,
                            status: 'pending',
                            created_at: createdAt,
                            created_display: p.created_display || getFormattedTimezone(createdAt),
                            completed_at: null,
                            completed_display: null,
                            owner_id: this.targetUserId,
                            is_daily: Boolean(p.is_daily),
                            completed_local_date: null
                        });
                        dirtyIds.add(id);
                    }
                } else if (op.type === 'complete' || op.type === 'cancel') {
                    const id = String(p.id);
                    const targetStatus = (op.type === 'cancel' || p.status === 'cancelled') ? 'cancelled' : 'completed';
                    const completedAt = p.completed_at || new Date(op.ts).toISOString();
                    const completedDisplay = p.completed_display || getFormattedTimezone(completedAt);
                    let target = workingMap.get(id);

                    if (!target) {
                        const localMatch = (this.missions || []).find(m => String(m.id) === id);
                        if (localMatch && !deletedIds.has(id)) {
                            target = normalizeRecord(localMatch, this.targetUserId);
                            workingMap.set(id, target);
                        }
                    }

                    if (target) {
                        const targetCompMs = toTimeMs(target.completed_at);
                        const opCompMs = toTimeMs(completedAt);
                        if (!target.completed_at || opCompMs >= targetCompMs) {
                            target.completed_at = completedAt;
                            target.completed_display = completedDisplay;
                            target.status = targetStatus;
                            target.completed_local_date = p.completed_local_date || (target.is_daily ? getLocalDateKey(completedAt) : null);
                        }
                        this.recordCompletionLock(target);
                        dirtyIds.add(id);
                        reindexWorking();
                    }
                } else if (op.type === 'restore') {
                    const id = String(p.id);
                    const target = workingMap.get(id);
                    if (target) {
                        const restoreIso = p.restored_at || p.created_at || new Date(op.ts).toISOString();
                        const restoreMs = toTimeMs(restoreIso);
                        const targetCompMs = toTimeMs(target.completed_at);

                        if (!target.completed_at || restoreMs > targetCompMs) {
                            const active = sortActiveList(Array.from(workingMap.values()));
                            target.completed_at = null;
                            target.completed_display = null;
                            target.completed_local_date = null;
                            target.status = 'pending';
                            target.created_at = p.created_at || restoreIso;
                            target.created_display = p.created_display || getFormattedTimezone(target.created_at);
                            target.position = active.length > 0 ? Math.max(...active.map(m => Number(m.position) || 0)) + 1 : 1;
                            this.removeCompletionLock(id);
                            dirtyIds.add(id);
                        }
                    }
                } else if (op.type === 'delete') {
                    const id = String(p.id);
                    workingMap.delete(id);
                    deletedIds.add(id);
                    this.removeCompletionLock(id);
                    reindexWorking();
                } else if (op.type === 'reorder') {
                    const orderedIds = Array.isArray(p.orderedIds) ? p.orderedIds.map(String) : [];
                    if (orderedIds.length > 0) {
                        const active = sortActiveList(Array.from(workingMap.values()));
                        const orderedSet = new Set(orderedIds);
                        const orderedQueue = orderedIds.filter(id => {
                            const item = workingMap.get(id);
                            return item && !isClosedMission(item);
                        });

                        let queueCursor = 0;
                        const mergedActive = active.map(item => {
                            if (orderedSet.has(item.id) && queueCursor < orderedQueue.length) {
                                return workingMap.get(orderedQueue[queueCursor++]);
                            }
                            return item;
                        });

                        const placedSet = new Set(mergedActive.map(m => m.id));
                        orderedQueue.forEach(id => {
                            if (!placedSet.has(id) && workingMap.has(id)) {
                                mergedActive.push(workingMap.get(id));
                            }
                        });

                        mergedActive.forEach((item, idx) => {
                            if (item.position !== idx + 1) {
                                item.position = idx + 1;
                                dirtyIds.add(item.id);
                            }
                        });
                    }
                }
            }

            reindexWorking();

            const watermarked = this.enforceCompletionWatermark(Array.from(workingMap.values()));
            watermarked.healedIds.forEach(id => dirtyIds.add(id));

            return {
                mergedList: watermarked.list,
                deletedIds: Array.from(deletedIds),
                dirtyIds
            };
        }

        async fetchRemoteMissionsForScope(scopeOverride = null) {
            const mode = scopeOverride ? scopeOverride.mode : this.scopeMode;
            const targetId = validateSingleUserId(scopeOverride ? scopeOverride.targetUserId : this.targetUserId);
            const isDelegated = mode === 'admin_delegated';

            const execSelect = async (queryStr, sbBuilderFn) => {
                if (window.supabaseDirectApi) {
                    return await window.supabaseDirectApi.select('missions', queryStr);
                }
                if (window.supabaseClient) {
                    const { data, error } = await sbBuilderFn();
                    if (error) throw error;
                    return data;
                }
                throw new Error('Supabase API недоступен');
            };

            const cols = isDelegated ? SAFE_SELECT_COLUMNS_ADMIN : SAFE_SELECT_COLUMNS_SELF;
            const encodedId = encodeURIComponent(targetId);
            const primaryQuery = isDelegated
                ? `select=${cols}&owner_id=eq.${encodedId}&is_delegated=eq.true&order=position.asc`
                : `select=${cols}&owner_id=eq.${encodedId}&order=position.asc`;

            try {
                const rows = await execSelect(primaryQuery, () => {
                    let q = window.supabaseClient
                        .from('missions')
                        .select(cols)
                        .eq('owner_id', targetId);
                    if (isDelegated) {
                        q = q.eq('is_delegated', true);
                    }
                    return q.order('position', { ascending: true });
                });
                this._missingOwnerColumnsInDb = false;
                return (rows || []).map(r => normalizeRecord(r, targetId));
            } catch (err) {
                if (isMissingDailyColumnError(err) && !isMissingOwnerColumnError(err)) {
                    this._missingDailyColumnsInDb = true;
                    const fallbackCols = isDelegated ? 'id,title,position,status,created_at,created_display,completed_at,completed_display,owner_id,is_delegated' : 'id,title,position,status,created_at,created_display,completed_at,completed_display,owner_id';
                    const qStr = isDelegated
                        ? `select=${fallbackCols}&owner_id=eq.${encodedId}&is_delegated=eq.true&order=position.asc`
                        : `select=${fallbackCols}&owner_id=eq.${encodedId}&order=position.asc`;
                    const rows = await execSelect(qStr, () => {
                        let q = window.supabaseClient.from('missions').select(fallbackCols).eq('owner_id', targetId);
                        if (isDelegated) q = q.eq('is_delegated', true);
                        return q.order('position', { ascending: true });
                    });
                    return (rows || []).map(r => normalizeRecord(r, targetId));
                }

                if (isMissingOwnerColumnError(err)) {
                    this._missingOwnerColumnsInDb = true;
                    if (isDelegated) {
                        throw new Error('Для делегирования и просмотра поручений пользователей обновите таблицу missions в Supabase (добавьте колонки owner_id и is_delegated через "Схема таблицы Supabase SQL").');
                    }
                    // Совместимый fallback для личных поручений владельца (строго по created_by = user.id, без передачи created_by дальше)
                    const legacyCols = this._missingDailyColumnsInDb ? 'id,title,position,status,created_at,created_display,completed_at,completed_display' : SAFE_SELECT_COLUMNS_LEGACY;
                    const legacyQuery = `select=${legacyCols}&created_by=eq.${encodedId}&order=position.asc`;
                    const rows = await execSelect(legacyQuery, () =>
                        window.supabaseClient.from('missions').select(legacyCols).eq('created_by', targetId).order('position', { ascending: true })
                    );
                    return (rows || []).map(r => normalizeRecord(r, targetId));
                }

                throw err;
            }
        }

        async fetchRemoteMissions() {
            if (!this.isAuthenticated || !this.targetUserId) {
                throw new Error('Требуется вход в аккаунт (login).');
            }
            return await this.fetchRemoteMissionsForScope({
                mode: this.scopeMode,
                targetUserId: this.targetUserId
            });
        }

        async deleteRemoteMission(id, scopeOverride = null) {
            const mode = scopeOverride ? scopeOverride.mode : this.scopeMode;
            const targetId = validateSingleUserId(scopeOverride ? scopeOverride.targetUserId : this.targetUserId);
            const isDelegated = mode === 'admin_delegated';
            const cleanId = String(id);

            if (this._missingOwnerColumnsInDb) {
                if (isDelegated) {
                    throw new Error('Требуется обновление схемы missions в Supabase.');
                }
                if (window.supabaseDirectApi) {
                    return await window.supabaseDirectApi.delete('missions', cleanId, `created_by=eq.${encodeURIComponent(targetId)}`);
                }
                if (window.supabaseClient) {
                    const { error } = await window.supabaseClient.from('missions').delete().eq('id', cleanId).eq('created_by', targetId);
                    if (error) throw error;
                    return true;
                }
                return true;
            }

            const extraFilter = isDelegated
                ? `owner_id=eq.${encodeURIComponent(targetId)}&is_delegated=eq.true`
                : `owner_id=eq.${encodeURIComponent(targetId)}`;

            if (window.supabaseDirectApi) {
                return await window.supabaseDirectApi.delete('missions', cleanId, extraFilter);
            }
            if (window.supabaseClient) {
                let q = window.supabaseClient.from('missions').delete().eq('id', cleanId).eq('owner_id', targetId);
                if (isDelegated) q = q.eq('is_delegated', true);
                const { error } = await q;
                if (error) throw error;
                return true;
            }
            return true;
        }

        async insertRemoteMissions(rows, reqOpts = {}, scopeOverride = null) {
            if (!rows || rows.length === 0) return [];
            const mode = scopeOverride ? scopeOverride.mode : this.scopeMode;
            const targetId = validateSingleUserId(scopeOverride ? scopeOverride.targetUserId : this.targetUserId);
            const isDelegated = mode === 'admin_delegated';

            const execUpsert = async (payloadRows) => {
                if (window.supabaseDirectApi) {
                    return await window.supabaseDirectApi.upsert('missions', payloadRows, reqOpts);
                }
                if (window.supabaseClient) {
                    const { data, error } = await window.supabaseClient.from('missions').upsert(payloadRows, { onConflict: 'id' }).select(SAFE_SELECT_COLUMNS_SELF);
                    if (error) throw error;
                    return data;
                }
                return [];
            };

            let currentRows = this._missingDailyColumnsInDb ? stripDailyColumns(rows) : rows;
            if (this._missingOwnerColumnsInDb) {
                if (isDelegated) {
                    throw new Error('Для назначения поручений другим пользователям обновите таблицу missions в Supabase (добавьте owner_id и is_delegated).');
                }
                currentRows = stripOwnerColumnsForLegacySelf(currentRows, targetId);
            }

            try {
                return await execUpsert(currentRows);
            } catch (err) {
                let nextRows = currentRows;
                let handled = false;
                if (isMissingDailyColumnError(err)) {
                    this._missingDailyColumnsInDb = true;
                    nextRows = stripDailyColumns(nextRows);
                    handled = true;
                }
                if (isMissingOwnerColumnError(err)) {
                    this._missingOwnerColumnsInDb = true;
                    if (isDelegated) {
                        throw new Error('Для назначения поручений другим пользователям обновите таблицу missions в Supabase (добавьте owner_id и is_delegated).');
                    }
                    nextRows = stripOwnerColumnsForLegacySelf(nextRows, targetId);
                    handled = true;
                }
                if (handled) {
                    return await execUpsert(nextRows);
                }
                throw err;
            }
        }

        async patchRemoteMission(id, patchData, scopeOverride = null, reqOpts = {}) {
            const mode = scopeOverride ? scopeOverride.mode : this.scopeMode;
            const targetId = validateSingleUserId(scopeOverride ? scopeOverride.targetUserId : this.targetUserId);
            const isDelegated = mode === 'admin_delegated';
            const cleanId = String(id);

            const execPatch = async (payload) => {
                const encodedId = encodeURIComponent(cleanId);
                const encodedOwner = encodeURIComponent(targetId);

                if (this._missingOwnerColumnsInDb) {
                    if (isDelegated) {
                        throw new Error('Для редактирования делегированных поручений обновите схему missions в Supabase.');
                    }
                    if (window.supabaseDirectApi) {
                        return await window.supabaseDirectApi.updateByFilter('missions', `id=eq.${encodedId}&created_by=eq.${encodedOwner}`, payload, reqOpts);
                    }
                    if (window.supabaseClient) {
                        const { data, error } = await window.supabaseClient
                            .from('missions')
                            .update(payload)
                            .eq('id', cleanId)
                            .eq('created_by', targetId)
                            .select(SAFE_SELECT_COLUMNS_LEGACY);
                        if (error) throw error;
                        return data;
                    }
                    return [];
                }

                const filterQuery = isDelegated
                    ? `id=eq.${encodedId}&owner_id=eq.${encodedOwner}&is_delegated=eq.true`
                    : `id=eq.${encodedId}&owner_id=eq.${encodedOwner}`;

                if (window.supabaseDirectApi) {
                    return await window.supabaseDirectApi.updateByFilter('missions', filterQuery, payload, reqOpts);
                }
                if (window.supabaseClient) {
                    let q = window.supabaseClient
                        .from('missions')
                        .update(payload)
                        .eq('id', cleanId)
                        .eq('owner_id', targetId);
                    if (isDelegated) q = q.eq('is_delegated', true);
                    const { data, error } = await q.select(SAFE_SELECT_COLUMNS_SELF);
                    if (error) throw error;
                    return data;
                }
                return [];
            };

            let payload = this._missingDailyColumnsInDb ? stripDailyColumns([patchData])[0] : patchData;
            try {
                return await execPatch(payload);
            } catch (err) {
                let retryPayload = payload;
                let handled = false;
                if (isMissingDailyColumnError(err)) {
                    this._missingDailyColumnsInDb = true;
                    retryPayload = stripDailyColumns([retryPayload])[0];
                    handled = true;
                }
                if (isMissingOwnerColumnError(err)) {
                    this._missingOwnerColumnsInDb = true;
                    if (isDelegated) {
                        throw new Error('Для работы с поручениями пользователей обновите схему missions в Supabase.');
                    }
                    handled = true;
                }
                if (handled) {
                    return await execPatch(retryPayload);
                }
                throw err;
            }
        }

        flushPendingWithKeepalive() {
            try {
                if (!this.isAuthenticated || !this.actorUser || !this.targetUserId) return;
                if (!this.pendingOps || this.pendingOps.length === 0) return;
                if (!window.supabaseDirectApi) return;
                const touchedIds = new Set();
                const addIds = new Set();
                this.pendingOps.forEach(op => {
                    if (op && op.payload && op.payload.id) {
                        touchedIds.add(String(op.payload.id));
                        if (op.type === 'add') addIds.add(String(op.payload.id));
                    }
                    if (op && op.payload && Array.isArray(op.payload.orderedIds)) {
                        op.payload.orderedIds.forEach(id => touchedIds.add(String(id)));
                    }
                });

                const isDelegated = this.scopeMode === 'admin_delegated';
                const newRows = [];
                this.missions.forEach(m => {
                    const idStr = String(m.id);
                    if (!touchedIds.has(idStr)) return;
                    if (addIds.has(idStr)) {
                        let row = toInsertDbRow(m, this.targetUserId, this.actorUser.id, isDelegated);
                        if (this._missingDailyColumnsInDb) row = stripDailyColumns([row])[0];
                        if (this._missingOwnerColumnsInDb && !isDelegated) row = stripOwnerColumnsForLegacySelf([row], this.targetUserId)[0];
                        newRows.push(row);
                    } else {
                        let patch = toMutablePatchRow(m);
                        if (this._missingDailyColumnsInDb) patch = stripDailyColumns([patch])[0];
                        this.patchRemoteMission(idStr, patch, null, { keepalive: true }).catch(() => {});
                    }
                });

                if (newRows.length > 0 && !(this._missingOwnerColumnsInDb && isDelegated)) {
                    window.supabaseDirectApi.upsert('missions', newRows, { keepalive: true }).catch(() => {});
                }
            } catch (e) {}
        }

        async trySyncSupabase(throwOnError = false) {
            if (!this.isAuthenticated || !this.actorUser || !this.targetUserId) {
                this.syncStatus = 'auth_required';
                this.lastError = null;
                this.notify();
                if (throwOnError) {
                    throw new Error('Требуется вход в аккаунт (команда login). Поручения доступны только авторизованному пользователю.');
                }
                return false;
            }

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                this.syncStatus = 'offline';
                this.lastError = null;
                this.notify();
                if (throwOnError) {
                    throw new Error('Нет подключения к интернету. Изменения сохранены локально и отправятся при подключении.');
                }
                return false;
            }

            if (this._activeSyncPromise) {
                this._syncRequestedAgain = true;
                return this._activeSyncPromise;
            }

            this._activeSyncPromise = this._executeSyncCycle(throwOnError)
                .finally(() => {
                    const needAgain = this._syncRequestedAgain;
                    this._syncRequestedAgain = false;
                    this._activeSyncPromise = null;
                    if (needAgain && this.isAuthenticated && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
                        setTimeout(() => {
                            this.trySyncSupabase(false).catch(() => {});
                        }, 30);
                    }
                });

            return this._activeSyncPromise;
        }

        async _executeSyncCycle(throwOnError = false) {
            const syncScopeMode = this.scopeMode;
            const syncTargetId = this.targetUserId;
            const syncActorId = this.actorUser ? this.actorUser.id : null;
            if (!syncTargetId || !syncActorId) return false;

            const isDelegated = syncScopeMode === 'admin_delegated';
            this.isSyncingWithSupabase = true;
            this.syncStatus = 'syncing';
            this.notify();

            try {
                const opsSnapshot = [...this.pendingOps].sort((a, b) => (a.ts - b.ts) || ((a.seq || 0) - (b.seq || 0)));

                const rawRemoteRecords = await this.fetchRemoteMissionsForScope({
                    mode: syncScopeMode,
                    targetUserId: syncTargetId
                });
                if (!Array.isArray(rawRemoteRecords)) {
                    throw new Error('Supabase вернул пустой или некорректный ответ');
                }

                // Если пользователь переключил целевого пользователя во время сетевого запроса — не перезаписываем новый экран старыми данными
                if (this.scopeMode !== syncScopeMode || this.targetUserId !== syncTargetId) {
                    this.isSyncingWithSupabase = false;
                    return false;
                }

                const localById = new Map();
                (this.missions || []).forEach(m => {
                    if (m && m.id) localById.set(String(m.id), m);
                });

                const remoteRecords = rawRemoteRecords.map(r => {
                    if (!r || !r.id) return r;
                    const loc = localById.get(String(r.id));
                    if (loc && r.is_daily === undefined && loc.is_daily) {
                        return { ...r, is_daily: true, completed_local_date: r.completed_local_date ?? loc.completed_local_date ?? null };
                    }
                    return r;
                });

                const remoteById = new Map();
                remoteRecords.forEach(r => {
                    if (r && r.id) remoteById.set(String(r.id), normalizeRecord(r, syncTargetId));
                });

                if (opsSnapshot.length === 0) {
                    const normalizedRemote = remoteRecords.map(r => normalizeRecord(r, syncTargetId));
                    this.syncLocksFromList(normalizedRemote);

                    const currentLocks = this.loadCompletionLocks();
                    let locksTrimmed = false;
                    Object.keys(currentLocks).forEach(lockId => {
                        if (!remoteById.has(lockId)) {
                            delete currentLocks[lockId];
                            locksTrimmed = true;
                        }
                    });
                    if (locksTrimmed) this.saveCompletionLocks(currentLocks);

                    const { list: safeList, healedIds } = this.enforceCompletionWatermark(normalizedRemote, currentLocks);
                    if (healedIds.size > 0) {
                        for (const item of safeList) {
                            if (healedIds.has(item.id)) {
                                await this.patchRemoteMission(item.id, toMutablePatchRow(item), {
                                    mode: syncScopeMode,
                                    targetUserId: syncTargetId
                                });
                            }
                        }
                    }

                    this.remoteCount = safeList.length;

                    if (this.pendingOps.length === 0) {
                        this.missions = safeList;
                        this.resetExpiredDailyMissions(false);
                        this.saveLocal();
                    } else {
                        this._syncRequestedAgain = true;
                    }
                } else {
                    const { mergedList, deletedIds, dirtyIds } = this.applyOpsInOrder(remoteRecords, opsSnapshot);
                    const remoteIdSet = new Set(remoteRecords.map(r => String(r.id)));

                    for (const delId of deletedIds) {
                        if (remoteIdSet.has(String(delId))) {
                            await this.deleteRemoteMission(delId, {
                                mode: syncScopeMode,
                                targetUserId: syncTargetId
                            });
                        }
                    }

                    const explicitRestoreTimeById = new Map();
                    opsSnapshot.forEach(op => {
                        if (op && op.type === 'restore' && op.payload && op.payload.id) {
                            const rMs = toTimeMs(op.payload.restored_at || op.payload.created_at || op.ts);
                            const idKey = String(op.payload.id);
                            if (rMs > (explicitRestoreTimeById.get(idKey) || 0)) {
                                explicitRestoreTimeById.set(idKey, rMs);
                            }
                        }
                    });

                    mergedList.forEach(m => {
                        const rem = remoteById.get(m.id);
                        if (rem && isClosedMission(rem) && m.status === 'pending') {
                            const remCompMs = toTimeMs(rem.completed_at);
                            const restoreMs = explicitRestoreTimeById.get(m.id) || 0;
                            if (!(restoreMs > remCompMs && toTimeMs(m.created_at) > remCompMs)) {
                                m.status = isCancelledStatus(rem) ? 'cancelled' : 'completed';
                                m.completed_at = rem.completed_at;
                                m.completed_display = rem.completed_display || getFormattedTimezone(rem.completed_at);
                                this.recordCompletionLock(m);
                            }
                        }
                    });

                    const newRowsToInsert = [];
                    const existingToPatch = [];

                    mergedList.forEach(m => {
                        const rem = remoteById.get(m.id);
                        if (!rem) {
                            newRowsToInsert.push(toInsertDbRow(m, syncTargetId, syncActorId, isDelegated));
                        } else if (dirtyIds.has(m.id) || rowDiffersFromDb(m, rem)) {
                            existingToPatch.push({ id: m.id, patch: toMutablePatchRow(m) });
                        }
                    });

                    if (newRowsToInsert.length > 0) {
                        await this.insertRemoteMissions(newRowsToInsert, { keepalive: true }, {
                            mode: syncScopeMode,
                            targetUserId: syncTargetId
                        });
                    }
                    for (const entry of existingToPatch) {
                        await this.patchRemoteMission(entry.id, entry.patch, {
                            mode: syncScopeMode,
                            targetUserId: syncTargetId
                        }, { keepalive: true });
                    }

                    const flushedIds = new Set(opsSnapshot.map(o => o.opId));
                    this.pendingOps = this.pendingOps.filter(o => !flushedIds.has(o.opId));
                    this.saveOpsQueue();

                    if (this.pendingOps.length === 0) {
                        this.missions = mergedList;
                        this.remoteCount = mergedList.length;
                        this.saveLocal();
                    } else {
                        this.remoteCount = mergedList.length;
                        this._syncRequestedAgain = true;
                    }
                }

                this.syncStatus = this.pendingOps.length > 0 ? 'local' : 'synced';
                this.lastError = null;
                this.lastSyncTime = new Date().toLocaleTimeString('ru-RU');
                const keys = this.getScopedKeys();
                if (keys) localStorage.setItem(keys.lastSyncKey, this.lastSyncTime);
                this.isSyncingWithSupabase = false;
                this.notify();

                return {
                    success: true,
                    count: this.missions.length,
                    remoteCount: this.remoteCount,
                    time: this.lastSyncTime
                };
            } catch (err) {
                this.isSyncingWithSupabase = false;
                if (isOfflineNetworkError(err)) {
                    this.syncStatus = 'offline';
                    this.lastError = null;
                } else {
                    console.error('Ошибка синхронизации с Supabase:', err);
                    this.lastError = this.formatError(err);
                    this.syncStatus = 'error';
                }
                this.notify();
                if (throwOnError) throw err;
                return false;
            }
        }

        async addMission(title, _ignoredActor = null, placement = 'end', isDaily = false) {
            if (!this.isAuthenticated || !this.actorUser || !this.targetUserId) {
                throw new Error('Требуется авторизация (команда login) для создания поручений.');
            }
            if (this.scopeMode === 'admin_delegated' && !this.isAdmin) {
                throw new Error('Недостаточно прав для создания поручения другому пользователю.');
            }

            const cleanTitle = (title || '').trim();
            if (!cleanTitle) throw new Error('Текст поручения не может быть пустым');

            const dailyFlag = Boolean(isDaily);
            const isStart = !dailyFlag && (placement === 'start' || placement === 'top' || placement === 'beginning');
            const normalizedPlacement = isStart ? 'start' : 'end';

            const active = this.getActiveMissions();
            const now = new Date();
            const targetPosition = isStart
                ? 1
                : (active.length > 0 ? Math.max(...active.map(m => Number(m.position) || 0)) + 1 : 1);

            const newMission = {
                id: 'm_' + now.getTime() + '_' + Math.random().toString(36).substring(2, 7),
                title: cleanTitle,
                position: targetPosition,
                status: 'pending',
                created_at: now.toISOString(),
                created_display: getFormattedTimezone(now),
                completed_at: null,
                completed_display: null,
                owner_id: this.targetUserId,
                is_daily: dailyFlag,
                completed_local_date: null
            };

            if (isStart) {
                active.forEach((m, idx) => {
                    m.position = idx + 2;
                });
                this.missions.unshift(newMission);
            } else {
                this.missions.push(newMission);
            }
            this.reindexActiveMissions();

            this.enqueueOp('add', {
                id: newMission.id,
                title: newMission.title,
                placement: normalizedPlacement,
                created_at: newMission.created_at,
                created_display: newMission.created_display,
                owner_id: this.targetUserId,
                is_daily: dailyFlag
            });

            this.saveLocal();
            await Promise.race([
                this.trySyncSupabase(false).catch(() => {}),
                new Promise(r => setTimeout(r, 1400))
            ]);

            return newMission;
        }

        async completeMission(id) {
            if (!this.isAuthenticated || !this.targetUserId) {
                throw new Error('Требуется вход в аккаунт (login).');
            }
            const mission = this.missions.find(m => String(m.id) === String(id));
            if (!mission) throw new Error('Поручение с таким ID не найдено');

            const createdMs = toTimeMs(mission.created_at);
            const completedMs = Math.max(Date.now(), createdMs > 0 ? createdMs + 1000 : Date.now());
            const completedDate = new Date(completedMs);
            mission.completed_at = completedDate.toISOString();
            mission.completed_display = getFormattedTimezone(completedDate);
            mission.completed_local_date = mission.is_daily ? getLocalDateKey(completedDate) : null;
            mission.status = 'completed';

            this.recordCompletionLock(mission);
            this.reindexActiveMissions();

            this.enqueueOp('complete', {
                id: String(mission.id),
                completed_at: mission.completed_at,
                completed_display: mission.completed_display,
                completed_local_date: mission.completed_local_date,
                status: 'completed'
            });

            this.saveLocal();
            await Promise.race([
                this.trySyncSupabase(false).catch(() => {}),
                new Promise(r => setTimeout(r, 1400))
            ]);

            return mission;
        }

        async cancelMission(id) {
            if (!this.isAuthenticated || !this.targetUserId) {
                throw new Error('Требуется вход в аккаунт (login).');
            }
            const mission = this.missions.find(m => String(m.id) === String(id));
            if (!mission) throw new Error('Поручение с таким ID не найдено');

            const createdMs = toTimeMs(mission.created_at);
            const cancelledMs = Math.max(Date.now(), createdMs > 0 ? createdMs + 1000 : Date.now());
            const cancelledDate = new Date(cancelledMs);
            mission.completed_at = cancelledDate.toISOString();
            mission.completed_display = getFormattedTimezone(cancelledDate);
            mission.completed_local_date = mission.is_daily ? getLocalDateKey(cancelledDate) : null;
            mission.status = 'cancelled';

            this.recordCompletionLock(mission);
            this.reindexActiveMissions();

            this.enqueueOp('cancel', {
                id: String(mission.id),
                completed_at: mission.completed_at,
                completed_display: mission.completed_display,
                completed_local_date: mission.completed_local_date,
                status: 'cancelled'
            });

            this.saveLocal();
            await Promise.race([
                this.trySyncSupabase(false).catch(() => {}),
                new Promise(r => setTimeout(r, 1400))
            ]);

            return mission;
        }

        async restoreMission(id) {
            if (!this.isAuthenticated || !this.targetUserId) {
                throw new Error('Требуется вход в аккаунт (login).');
            }
            const mission = this.missions.find(m => String(m.id) === String(id));
            if (!mission) throw new Error('Поручение не найдено');

            const prevCompletedMs = toTimeMs(mission.completed_at);
            const restoreMs = Math.max(Date.now(), prevCompletedMs > 0 ? prevCompletedMs + 1000 : Date.now());
            const restoreDate = new Date(restoreMs);
            const nowIso = restoreDate.toISOString();
            const active = this.getActiveMissions();

            mission.completed_at = null;
            mission.completed_display = null;
            mission.completed_local_date = null;
            mission.status = 'pending';
            mission.created_at = nowIso;
            mission.created_display = getFormattedTimezone(restoreDate);
            mission.position = active.length > 0 ? Math.max(...active.map(m => Number(m.position) || 0)) + 1 : 1;

            this.removeCompletionLock(mission.id);
            this.reindexActiveMissions();

            this.enqueueOp('restore', {
                id: String(mission.id),
                restored_at: nowIso,
                created_at: mission.created_at,
                created_display: mission.created_display
            });

            this.saveLocal();
            await Promise.race([
                this.trySyncSupabase(false).catch(() => {}),
                new Promise(r => setTimeout(r, 1400))
            ]);

            return mission;
        }

        async deleteMission(id) {
            if (!this.isAuthenticated || !this.targetUserId) {
                throw new Error('Требуется вход в аккаунт (login).');
            }
            const index = this.missions.findIndex(m => String(m.id) === String(id));
            if (index === -1) return false;

            const [removed] = this.missions.splice(index, 1);
            const strId = String(removed.id);

            this.removeCompletionLock(strId);
            this.reindexActiveMissions();

            this.enqueueOp('delete', {
                id: strId
            });

            this.saveLocal();
            await Promise.race([
                this.trySyncSupabase(false).catch(() => {}),
                new Promise(r => setTimeout(r, 1400))
            ]);

            return true;
        }

        reindexActiveMissions() {
            const active = this.getActiveMissions();
            active.forEach((item, idx) => {
                item.position = idx + 1;
            });
        }

        async reorderActiveMissions(orderedIds) {
            if (!this.isAuthenticated || !this.targetUserId) {
                throw new Error('Требуется вход в аккаунт (login).');
            }
            if (!Array.isArray(orderedIds)) return;

            const cleanIds = orderedIds.map(String);
            cleanIds.forEach((id, index) => {
                const mission = this.missions.find(m => String(m.id) === id);
                if (mission) {
                    mission.position = index + 1;
                }
            });

            this.enqueueOp('reorder', {
                orderedIds: cleanIds
            });

            this.saveLocal();
            await Promise.race([
                this.trySyncSupabase(false).catch(() => {}),
                new Promise(r => setTimeout(r, 1400))
            ]);
        }
    }

    window.MissionsStore = new MissionsStoreClass();
})(window);
