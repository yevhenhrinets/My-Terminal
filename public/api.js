// api.js — конфигурация и надежное подключение к Supabase (с поддержкой прямого REST fallback)
window.SUPABASE_URL = 'https://qecyotztitajldibychu.supabase.co';
window.SUPABASE_ANON_KEY = 'sb_publishable_HdMyTN9U9GOMG1DzpJcrDg_6RCnU37G';

(function(window) {
    const url = window.SUPABASE_URL;
    const key = window.SUPABASE_ANON_KEY;

    async function getActiveBearerToken() {
        try {
            if (window.supabaseClient && window.supabaseClient.auth && typeof window.supabaseClient.auth.getSession === 'function') {
                const { data } = await window.supabaseClient.auth.getSession();
                const token = data && data.session && data.session.access_token;
                if (token) return token;
            }
        } catch (e) {}
        return key;
    }

    // Прямой REST-клиент для Supabase (работает ВСЕГДА, даже если CDN @supabase/supabase-js недоступен или заблокирован)
    window.supabaseDirectApi = {
        async select(table, query = '') {
            const token = await getActiveBearerToken();
            const endpoint = `${url}/rest/v1/${table}${query ? '?' + query : ''}`;
            const res = await fetch(endpoint, {
                method: 'GET',
                cache: 'no-store',
                headers: {
                    'apikey': key,
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json'
                }
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = text; }

            if (!res.ok) {
                const err = new Error(parsed?.message || parsed?.error || `HTTP ${res.status}: ${res.statusText}`);
                err.code = parsed?.code || String(res.status);
                err.details = parsed?.details || '';
                err.hint = parsed?.hint || '';
                err.status = res.status;
                throw err;
            }
            return parsed;
        },

        async insert(table, rows, reqOpts = {}) {
            const token = await getActiveBearerToken();
            const endpoint = `${url}/rest/v1/${table}`;
            const bodyStr = JSON.stringify(rows);
            const useKeepalive = Boolean(reqOpts && reqOpts.keepalive && bodyStr.length < 60000);
            const res = await fetch(endpoint, {
                method: 'POST',
                keepalive: useKeepalive,
                headers: {
                    'apikey': key,
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'return=representation'
                },
                body: bodyStr
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = text; }

            if (!res.ok) {
                const err = new Error(parsed?.message || parsed?.error || `HTTP ${res.status}: ${res.statusText}`);
                err.code = parsed?.code || String(res.status);
                err.details = parsed?.details || '';
                err.hint = parsed?.hint || '';
                err.status = res.status;
                throw err;
            }
            return parsed;
        },

        async upsert(table, rows, reqOpts = {}) {
            const token = await getActiveBearerToken();
            const endpoint = `${url}/rest/v1/${table}`;
            const bodyStr = JSON.stringify(rows);
            const useKeepalive = Boolean(reqOpts && reqOpts.keepalive && bodyStr.length < 60000);
            const res = await fetch(endpoint, {
                method: 'POST',
                keepalive: useKeepalive,
                headers: {
                    'apikey': key,
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'resolution=merge-duplicates,return=representation'
                },
                body: bodyStr
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = text; }

            if (!res.ok) {
                const err = new Error(parsed?.message || parsed?.error || `HTTP ${res.status}: ${res.statusText}`);
                err.code = parsed?.code || String(res.status);
                err.details = parsed?.details || '';
                err.hint = parsed?.hint || '';
                err.status = res.status;
                throw err;
            }
            return parsed;
        },

        async update(table, id, data, reqOpts = {}) {
            return this.updateByFilter(table, `id=eq.${encodeURIComponent(id)}`, data, reqOpts);
        },

        async updateByFilter(table, filterQuery, data, reqOpts = {}) {
            const token = await getActiveBearerToken();
            const endpoint = `${url}/rest/v1/${table}${filterQuery ? '?' + filterQuery : ''}`;
            const bodyStr = JSON.stringify(data);
            const useKeepalive = Boolean(reqOpts && reqOpts.keepalive && bodyStr.length < 60000);
            const res = await fetch(endpoint, {
                method: 'PATCH',
                keepalive: useKeepalive,
                headers: {
                    'apikey': key,
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'return=representation'
                },
                body: bodyStr
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = text; }

            if (!res.ok) {
                const err = new Error(parsed?.message || parsed?.error || `HTTP ${res.status}: ${res.statusText}`);
                err.code = parsed?.code || String(res.status);
                err.details = parsed?.details || '';
                err.hint = parsed?.hint || '';
                err.status = res.status;
                throw err;
            }
            return parsed;
        },

        async delete(table, id, extraFilter = '') {
            const token = await getActiveBearerToken();
            const suffix = extraFilter ? `&${extraFilter}` : '';
            const endpoint = `${url}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}${suffix}`;
            const res = await fetch(endpoint, {
                method: 'DELETE',
                headers: {
                    'apikey': key,
                    'Authorization': `Bearer ${token}`
                }
            });
            if (!res.ok) {
                const text = await res.text();
                let parsed = null;
                try { parsed = JSON.parse(text); } catch (e) { parsed = text; }
                const err = new Error(parsed?.message || parsed?.error || `HTTP ${res.status}: ${res.statusText}`);
                err.code = parsed?.code || String(res.status);
                err.details = parsed?.details || '';
                err.hint = parsed?.hint || '';
                err.status = res.status;
                throw err;
            }
            return true;
        }
    };

    // Диагностическая функция для проверки подключения к Supabase строго в рамках текущего пользователя
    window.testSupabaseConnection = async function(options = {}) {
        const start = performance.now();
        try {
            let singleUserId = options && options.targetUserId ? String(options.targetUserId).trim() : '';
            let isDelegated = Boolean(options && options.delegatedOnly);

            if (!singleUserId && window.MissionsStore && typeof window.MissionsStore.getScopeInfo === 'function') {
                const scope = window.MissionsStore.getScopeInfo();
                if (scope && scope.isAuthenticated && scope.targetUserId) {
                    singleUserId = String(scope.targetUserId);
                    isDelegated = scope.mode === 'admin_delegated';
                }
            }

            if (!singleUserId || singleUserId === 'guest') {
                const latency = Math.round(performance.now() - start);
                return {
                    ok: false,
                    latency,
                    count: 0,
                    data: null,
                    error: {
                        message: 'Требуется авторизация (login) для доступа к облачной таблице поручений.',
                        code: 'AUTH_REQUIRED',
                        details: '',
                        hint: 'Войдите в аккаунт через команду login.',
                        status: 401
                    }
                };
            }

            const safeCols = 'id,title,position,status,created_at,created_display,completed_at,completed_display,is_daily,completed_local_date,owner_id';
            const filter = isDelegated
                ? `select=${safeCols}&owner_id=eq.${encodeURIComponent(singleUserId)}&is_delegated=eq.true&limit=10`
                : `select=${safeCols}&owner_id=eq.${encodeURIComponent(singleUserId)}&limit=10`;

            let data;
            try {
                data = await window.supabaseDirectApi.select('missions', filter);
            } catch (err) {
                const msg = String(err && (err.message || err.details || err.hint) || '').toLowerCase();
                if (!isDelegated && (String(err?.code || '').toUpperCase() === 'PGRST204' || String(err?.code || '').toUpperCase() === '42703' || msg.includes('owner_id'))) {
                    const legacyFilter = `select=id,title,position,status,created_at,created_display,completed_at,completed_display,is_daily,completed_local_date&created_by=eq.${encodeURIComponent(singleUserId)}&limit=10`;
                    data = await window.supabaseDirectApi.select('missions', legacyFilter);
                } else {
                    throw err;
                }
            }

            const latency = Math.round(performance.now() - start);
            return {
                ok: true,
                latency,
                count: Array.isArray(data) ? data.length : 0,
                data: data,
                error: null
            };
        } catch (err) {
            const latency = Math.round(performance.now() - start);
            return {
                ok: false,
                latency,
                count: 0,
                data: null,
                error: {
                    message: err.message,
                    code: err.code || 'UNKNOWN',
                    details: err.details || '',
                    hint: err.hint || '',
                    status: err.status || 0
                }
            };
        }
    };

    // Инициализация стандартного supabaseClient (если подключен @supabase/supabase-js)
    try {
        const sb = window.supabase || (typeof supabase !== 'undefined' ? supabase : null);
        if (sb && typeof sb.createClient === 'function') {
            window.supabaseClient = sb.createClient(url, key);
            console.log('✅ Supabase JS SDK успешно инициализирован');
        } else {
            console.warn('⚠️ Библиотека @supabase/supabase-js не найдена в глобальной области, будет использован прямой REST fallback');
        }
    } catch (e) {
        console.error('Ошибка инициализации Supabase SDK:', e);
    }
})(window);