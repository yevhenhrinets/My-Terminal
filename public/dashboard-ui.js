// dashboard-ui.js — отрисовка, инициализация и события

async function initDashboard() {
    currentUser = await fetchCurrentUser();
    if (!currentUser) {
        currentUser = {
            id: 'guest',
            name: 'Гость (Демо-режим)',
            email: 'guest@cloud',
            role: 'user',
            isGuest: true
        };
        showError('ℹ️ Гостевой режим. Для синхронизации с Supabase используйте команду "login" в консоли.');
    }
    if (typeof window.updateGlobalAuthBadge === 'function') {
        window.updateGlobalAuthBadge(currentUser);
    }

    // 💡 Проверяем наличие параметра queue в URL для управления кнопкой в шапке
    const urlParams = new URLSearchParams(window.location.search);
    const queueParam = urlParams.get('queue');
    const headerBtn = document.getElementById('header-action-btn');

    if (!queueParam && headerBtn) {
        // Если параметров нет — оставляем кнопку "В консоль"
        headerBtn.href = 'index.html';
        headerBtn.className = 'btn-console';
        headerBtn.innerHTML = '💻 В консоль';
    } else if (headerBtn) {
        // Если параметр есть — превращаем кнопку в "Ко всем постройкам" или скрываем/меняем по вашему вкусу
        headerBtn.href = 'dashboard.html';
        headerBtn.className = 'btn-console';
        headerBtn.style.backgroundColor = '#64748b';
        headerBtn.innerHTML = '⬅️ Все постройки';
    }

    loadFromLocalStorage();

    if (!localBuildingsData || localBuildingsData.length === 0) {
        localBuildingsData = [
            { queue_group_id: 1, building_name: 'Печь', icon: '🍳', tasks: [{ name: 'Сосиски', duration: 60 }, { name: 'Макароны', duration: 120 }, { name: 'Кипяток', duration: 120 }, { name: 'Яйца', duration: 180 }] },
            { queue_group_id: 2, building_name: 'Уход', icon: '👶', tasks: [{ name: 'Памперс', duration: 60 }] },
            { queue_group_id: 3, building_name: 'Стиральная машина', icon: '🧺', tasks: [{ name: 'Стирка', duration: 180 }] },
            { queue_group_id: 4, building_name: 'Кресло', icon: '🪑', tasks: [{ name: 'Отдых', duration: 120 }] },
            { queue_group_id: 5, building_name: 'Ребёнок', icon: '👶', tasks: [{ name: 'Покормить', duration: 60 }, { name: 'Памперс', duration: 60 }] },
            { queue_group_id: 6, building_name: 'Телевизор', icon: '📺', tasks: [{ name: 'Сериал', duration: 300 }] },
            { queue_group_id: 8, building_name: 'Мультиварка', icon: '🍲', tasks: [{ name: 'Плов', duration: 240 }, { name: 'Каша', duration: 180 }] },
            { queue_group_id: 10, building_name: 'Роутер', icon: '📡', tasks: [{ name: 'Перезагрузка', duration: 30 }] }
        ];
    }
    
    // Применяем фильтр к локальным данным сразу, если они загрузились из localStorage
    if (targetQueueId !== null) {
        localBuildingsData = localBuildingsData.filter(b => Number(b.queue_group_id) === targetQueueId);
        localTimersData = localTimersData.filter(t => Number(t.queue_group_id) === targetQueueId);
        const allowedInitNames = localBuildingsData.flatMap(b => (b.tasks || []).map(t => t.name.toLowerCase()));
        const allowedCostAliases = (window.TaskLaunchCosts && typeof window.TaskLaunchCosts.getAllowedCostAliasesForBuildings === 'function')
            ? window.TaskLaunchCosts.getAllowedCostAliasesForBuildings(localBuildingsData)
            : new Set();
        localInventoryData = (allInventoryData.length > 0 ? allInventoryData : localInventoryData).filter(item => {
            const lower = String(item.name || '').trim().toLowerCase();
            const norm = (window.TaskLaunchCosts && typeof window.TaskLaunchCosts.normalizeName === 'function')
                ? window.TaskLaunchCosts.normalizeName(item.name)
                : lower;
            return allowedInitNames.includes(lower) || lower === 'ускорители' || allowedCostAliases.has(norm);
        });
    }

    renderUI();

    // Запись перехода в дашборд в историю
    try {
        if (typeof window.recordCommandAction === 'function') {
            const cmdText = targetQueueId !== null ? `select building ${targetQueueId}` : 'go to dashboard';
            const desc = targetQueueId !== null ? `Открыта постройка [Очередь #${targetQueueId}]` : 'Открыт дашборд построек';
            window.recordCommandAction(cmdText, desc);
        }
    } catch (e) {
        console.warn('Ошибка записи перехода в дашборд:', e);
    }

    const isOfflineOrGuest = currentUser.isGuest || currentUser.id === 'guest' || !window.supabaseClient || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (isOfflineOrGuest && window.DailyAcceleratorsSync && typeof window.DailyAcceleratorsSync.checkAndGrant === 'function') {
        await window.DailyAcceleratorsSync.checkAndGrant({ user: currentUser }).catch(() => null);
        if (typeof syncDashboardInventoryFromStorage === 'function') {
            syncDashboardInventoryFromStorage();
        }
        renderUI();
    }

    await forceSyncWithDB();

    if (tickerInterval) clearInterval(tickerInterval);
    if (window.tickerStopFn) {
        try { window.tickerStopFn(); } catch (e) {}
        window.tickerStopFn = null;
    }
    if (window.BackgroundModeSync && typeof window.BackgroundModeSync.startBackgroundTicker === 'function') {
        window.tickerStopFn = window.BackgroundModeSync.startBackgroundTicker(localTick, 1000);
    } else {
        tickerInterval = setInterval(localTick, 1000);
    }

    if (window.bgDbSyncInterval) clearInterval(window.bgDbSyncInterval);
    window.bgDbSyncInterval = setInterval(() => {
        if (document.visibilityState === 'visible' && typeof forceSyncWithDB === 'function') {
            forceSyncWithDB();
        }
    }, 30000);

    initNotifications();
}

let bgBannerManualOpen = false;
let bgInstallHintText = '';

function openBackgroundPermissionsCard() {
    bgBannerManualOpen = !bgBannerManualOpen;
    if (bgBannerManualOpen && window.BackgroundModeSync && typeof window.BackgroundModeSync.reopenPromptBanner === 'function') {
        window.BackgroundModeSync.reopenPromptBanner();
    }
    renderBackgroundPermissionBanner();
}

async function handleGrantBackgroundPermissions() {
    if (!window.BackgroundModeSync) return;
    const res = await window.BackgroundModeSync.requestPermissions({ requestWakeLock: true, forceWakeLockNow: true });
    if (typeof syncDashboardTimersToServiceWorker === 'function') {
        syncDashboardTimersToServiceWorker();
    }
    if (res.notification === 'granted') {
        bgBannerManualOpen = false;
        showError('✅ Фоновый режим, уведомления и синхронизация таймеров включены!', 'ready');
    } else if (res.needsManualSettings) {
        bgBannerManualOpen = true;
        showError('⚠️ Уведомления заблокированы браузером — разрешите их в настройках сайта (значок замка слева от адреса).');
    } else {
        showError('ℹ️ Фоновая синхронизация настроена; разрешите уведомления для звуковых/экранных оповещений.', 'ready');
    }
    renderBackgroundPermissionBanner();
}

async function handleInstallPwaClick() {
    if (!window.BackgroundModeSync) return;
    const res = await window.BackgroundModeSync.triggerInstallApp();
    if (res.installed) {
        bgInstallHintText = '';
        showError('✅ Приложение установлено! Фоновые таймеры и синхронизация теперь работают стабильнее.', 'ready');
    } else if (res.iosGuide) {
        bgInstallHintText = 'На iPhone/iPad: нажмите кнопку «Поделиться» внизу Safari ➔ «На экран Домой» — тогда приложение будет работать как отдельное PWA с уведомлениями.';
    } else if (res.manualHint) {
        bgInstallHintText = 'Откройте меню браузера (⋮) ➔ «Установить приложение» / «Добавить на главный экран», чтобы Android не усыплял синхронизацию.';
    }
    renderBackgroundPermissionBanner();
}

function handleDismissBackgroundBanner() {
    bgBannerManualOpen = false;
    bgInstallHintText = '';
    if (window.BackgroundModeSync && typeof window.BackgroundModeSync.dismissPromptBanner === 'function') {
        window.BackgroundModeSync.dismissPromptBanner();
    }
    renderBackgroundPermissionBanner();
}

async function renderBackgroundPermissionBanner() {
    const banner = document.getElementById('bg-permission-banner');
    const headerBtn = document.getElementById('bg-mode-header-btn');
    if (!window.BackgroundModeSync) return;

    const status = await window.BackgroundModeSync.getStatus();

    if (headerBtn) {
        if (!status.needsAttention) {
            headerBtn.textContent = '🔔 Фон: Вкл';
            headerBtn.style.background = '#059669';
            headerBtn.style.borderColor = '#047857';
        } else {
            headerBtn.textContent = '⚡ Разрешить фон';
            headerBtn.style.background = '#d97706';
            headerBtn.style.borderColor = '#b45309';
        }
    }

    if (!banner) return;
    const shouldShow = bgBannerManualOpen || (status.needsAttention && !status.dismissed);
    if (!shouldShow) {
        banner.style.display = 'none';
        return;
    }

    banner.style.display = 'flex';
    banner.classList.toggle('is-active', !status.needsAttention);

    const isReady = !status.needsAttention;
    const titleText = isReady
        ? '✅ Фоновый режим и синхронизация активны'
        : '⚡ Разрешить работу в фоновом режиме';
    const descText = isReady
        ? 'Уведомления и синхронизация Service Worker разрешены: таймеры Дашборда завершаются вовремя, а склад обновляется в БД.'
        : 'Дайте разрешение на уведомления и фоновую синхронизацию, чтобы таймеры в Дашборде срабатывали вовремя, а задачи синхронизировались с БД даже в свёрнутом режиме.';

    const installBtnHtml = (!status.installed && (status.canInstall || status.isIOS))
        ? `<button type="button" class="bg-perm-btn-install" onclick="handleInstallPwaClick()">📲 Установить приложение</button>`
        : (!status.installed
            ? `<button type="button" class="bg-perm-btn-secondary" onclick="handleInstallPwaClick()">📲 Как установить PWA</button>`
            : '');

    const wakeLockHtml = status.wakeLockSupported
        ? `<label class="bg-perm-wakelock-label">
                <input type="checkbox" ${status.wakeLockPref ? 'checked' : ''} onchange="window.BackgroundModeSync && window.BackgroundModeSync.setWakeLockPreference(this.checked)">
                🔆 Не гасить экран при активных таймерах
           </label>`
        : '';

    const deniedHintHtml = status.notification === 'denied'
        ? `<div class="bg-perm-hint">🔒 Уведомления сейчас запрещены в настройках браузера. Откройте настройки сайта (иконка слева от адреса) и включите «Уведомления» и «Фоновая синхронизация».</div>`
        : '';

    const installHintHtml = bgInstallHintText
        ? `<div class="bg-perm-hint">📲 ${bgInstallHintText}</div>`
        : '';

    const primaryLabel = isReady ? '🔄 Обновить фоновую синхронизацию' : '✅ Разрешить фоновый режим';
    const closeLabel = isReady ? 'Скрыть' : 'Позже';

    banner.innerHTML = `
        <div class="bg-permission-banner-head">
            <div>
                <div class="bg-permission-banner-title">${titleText}</div>
                <p class="bg-permission-banner-desc">${descText}</p>
            </div>
        </div>
        ${deniedHintHtml}
        ${installHintHtml}
        <div class="bg-permission-banner-actions">
            <button type="button" class="bg-perm-btn-primary" onclick="handleGrantBackgroundPermissions()">${primaryLabel}</button>
            ${installBtnHtml}
            ${wakeLockHtml}
            <button type="button" class="bg-perm-btn-secondary" onclick="handleDismissBackgroundBanner()">${closeLabel}</button>
        </div>
    `;
}

function initNotifications() {
    if (window.BackgroundModeSync) {
        if (typeof window.BackgroundModeSync.subscribe === 'function') {
            window.BackgroundModeSync.subscribe(() => {
                renderBackgroundPermissionBanner();
            });
        }
        if (typeof syncDashboardTimersToServiceWorker === 'function') {
            syncDashboardTimersToServiceWorker();
        }
        renderBackgroundPermissionBanner();
    }
}

let selectedBuildingQueueId = (typeof targetQueueId !== 'undefined' && targetQueueId !== null)
    ? Number(targetQueueId)
    : null;
let isWarehouseOpen = false;

function toggleDashboardBuilding(queueId) {
    const numId = Number(queueId);
    if (selectedBuildingQueueId === numId) {
        selectedBuildingQueueId = null;
    } else {
        selectedBuildingQueueId = numId;
    }
    renderBuildingControls();
}

function closeDashboardBuilding() {
    selectedBuildingQueueId = null;
    renderBuildingControls();
}

function toggleDashboardWarehouse() {
    isWarehouseOpen = !isWarehouseOpen;
    renderInventory();
}

window.toggleDashboardBuilding = toggleDashboardBuilding;
window.closeDashboardBuilding = closeDashboardBuilding;
window.toggleDashboardWarehouse = toggleDashboardWarehouse;

function getTaskWarehouseCount(taskName) {
    const invSource = (typeof allInventoryData !== 'undefined' && Array.isArray(allInventoryData) && allInventoryData.length > 0)
        ? allInventoryData
        : (localInventoryData || []);
    const targetLower = String(taskName || '').trim().toLowerCase();
    if (!targetLower) return 0;

    let total = 0;
    invSource.forEach(item => {
        if (!item) return;
        const itemLower = String(item.name || '').trim().toLowerCase();
        const isMatch = (
            itemLower === targetLower ||
            (targetLower === 'вытереть' && itemLower === 'вытерто') ||
            (targetLower === 'прогулка 10 м' && itemLower === 'прогулка')
        );
        if (isMatch) {
            const cnt = Number(item.count);
            total += isNaN(cnt) ? 1 : Math.max(0, cnt);
        }
    });
    return total;
}

function getBuildingDisplayIcon(buildingObj) {
    if (!buildingObj) return '🏭';
    if (buildingObj.icon && String(buildingObj.icon).trim()) return String(buildingObj.icon).trim();
    return getItemEmoji(buildingObj.building_name) || '🏭';
}

function renderUI() {
    renderBuildingControls(); // 👈 Визуальные постройки и таймауты выбранной постройки
    renderQueues();           // 👈 Активные очереди
    renderInventory();        // 👈 Готовый склад (по клику на кнопку)
}

// РЕНДЕР ДИНАМИЧЕСКИХ ПОСТРОЕК И КНОПОК
function renderBuildingControls() {
    const container = document.getElementById('buildings-controls');
    if (!container) return;

    if (!localBuildingsData || localBuildingsData.length === 0) {
        if (container.dataset.ctrlSig !== 'empty') {
            container.dataset.ctrlSig = 'empty';
            container.innerHTML = '<div style="color: var(--text-muted, #94a3b8); font-size: 13px;">Построек нет. Создайте их из консоли командой `add building <Название> <Очередь>`</div>';
        }
        return;
    }

    if (selectedBuildingQueueId !== null && !localBuildingsData.some(b => Number(b.queue_group_id) === Number(selectedBuildingQueueId))) {
        selectedBuildingQueueId = (typeof targetQueueId !== 'undefined' && targetQueueId !== null) ? Number(targetQueueId) : null;
    }

    const uid = (typeof currentUser !== 'undefined' && currentUser && currentUser.id) ? currentUser.id : 'guest';
    const hasCooldownHelper = Boolean(window.TaskCooldowns && typeof window.TaskCooldowns.getRule === 'function');
    const hasLaunchCostHelper = Boolean(window.TaskLaunchCosts && typeof window.TaskLaunchCosts.getRule === 'function');
    const costInvSource = (typeof allInventoryData !== 'undefined' && Array.isArray(allInventoryData) && allInventoryData.length > 0)
        ? allInventoryData
        : localInventoryData;
    const structParts = [];
    const timerUpdates = [];
    const stripParts = [];
    const seenStripKeys = new Set();

    localBuildingsData.forEach(b => {
        const isOpen = selectedBuildingQueueId !== null && Number(b.queue_group_id) === Number(selectedBuildingQueueId);
        const taskSigs = [];
        if (b.tasks && b.tasks.length > 0) {
            b.tasks.forEach((t, idx) => {
                const rule = hasCooldownHelper ? window.TaskCooldowns.getRule(t.name) : null;
                let mode = 'ready';
                if (rule) {
                    const inQueue = (localTimersData || []).some(item => {
                        const r = window.TaskCooldowns.getRule(item.name);
                        return r && r.key === rule.key;
                    });
                    if (inQueue) {
                        mode = 'queued';
                    } else {
                        const cd = window.TaskCooldowns.getState(t.name, uid);
                        if (cd && cd.active) {
                            mode = 'cooldown';
                            if (isOpen) {
                                const domKey = `${rule.key}_${b.queue_group_id}_${idx}`;
                                timerUpdates.push({ domId: `cooldown-timer-${domKey}`, text: `⏳ ${cd.formatted}` });
                            }
                            if (!seenStripKeys.has(rule.key)) {
                                seenStripKeys.add(rule.key);
                                stripParts.push({
                                    key: rule.key,
                                    label: `${getItemEmoji(rule.label)} ${rule.label}`,
                                    formatted: cd.formatted
                                });
                            }
                        }
                    }
                }
                let costSig = '';
                if (isOpen && hasLaunchCostHelper) {
                    const cRule = window.TaskLaunchCosts.getRule(t.name, b.building_name);
                    if (cRule) {
                        const cAvail = window.TaskLaunchCosts.checkAvailability(cRule, costInvSource);
                        costSig = ':cost=' + (cAvail.ok ? '1' : '0') + '_' + cAvail.items.map(i => i.available).join('/');
                    }
                }
                const stockSig = isOpen ? `:s=${getTaskWarehouseCount(t.name)}` : '';
                taskSigs.push(`${t.name}:${t.duration}:${mode}${costSig}${stockSig}`);
            });
        }
        structParts.push(`${b.queue_group_id}:${b.building_name}:${getBuildingDisplayIcon(b)}:${isOpen ? '1' : '0'}:${taskSigs.join(',')}`);
    });

    const activeStripAll = hasCooldownHelper && typeof window.TaskCooldowns.getAllActive === 'function'
        ? window.TaskCooldowns.getAllActive(uid)
        : [];
    activeStripAll.forEach(item => {
        if (!seenStripKeys.has(item.key)) {
            seenStripKeys.add(item.key);
            stripParts.push({
                key: item.key,
                label: `${getItemEmoji(item.label)} ${item.label}`,
                formatted: item.formatted
            });
        }
    });

    const nextCtrlSig = `sel:${selectedBuildingQueueId === null ? 'none' : selectedBuildingQueueId}||${structParts.join('|')}||strip:${stripParts.map(s => s.key).join(',')}`;

    if (container.dataset.ctrlSig === nextCtrlSig) {
        timerUpdates.forEach(u => {
            const el = document.getElementById(u.domId);
            if (el) el.textContent = u.text;
        });
        stripParts.forEach(s => {
            const stripEl = document.getElementById(`cooldown-strip-${s.key}`);
            if (stripEl) stripEl.textContent = s.formatted;
        });
        return;
    }

    let html = '';
    if (stripParts.length > 0) {
        const stripBadges = stripParts.map(s =>
            `<span class="cooldown-strip-item">${s.label}: <strong id="cooldown-strip-${s.key}">${s.formatted}</strong></span>`
        ).join('');
        html += `<div class="cooldown-strip">⏳ Кулдаун: ${stripBadges}</div>`;
    }

    html += '<div class="buildings-picker">';
    localBuildingsData.forEach(b => {
        const icon = getBuildingDisplayIcon(b);
        const isSelected = selectedBuildingQueueId !== null && Number(b.queue_group_id) === Number(selectedBuildingQueueId);
        html += `<button type="button" class="building-tile-btn ${isSelected ? 'is-active' : ''}" aria-expanded="${isSelected ? 'true' : 'false'}" onclick="toggleDashboardBuilding(${b.queue_group_id})">
            <span class="building-tile-icon">${icon}</span>
            <span class="building-tile-name">${b.building_name}</span>
        </button>`;
    });
    html += '</div>';

    const activeBuilding = selectedBuildingQueueId !== null
        ? localBuildingsData.find(b => Number(b.queue_group_id) === Number(selectedBuildingQueueId))
        : null;

    if (activeBuilding) {
        const activeIcon = getBuildingDisplayIcon(activeBuilding);
        html += `<div class="building-tasks-panel">
            <div class="building-tasks-header">
                <span class="building-tasks-title">${activeIcon} ${activeBuilding.building_name}</span>
                <button type="button" class="building-tasks-close" onclick="closeDashboardBuilding()" title="Свернуть постройку">✕ Свернуть</button>
            </div>`;

        if (activeBuilding.tasks && activeBuilding.tasks.length > 0) {
            html += '<div class="building-tasks-list">';
            activeBuilding.tasks.forEach((t, idx) => {
                const taskIcon = t.icon || getItemEmoji(t.name);
                const safeName = String(t.name || '').replace(/'/g, "\\'");
                const rule = hasCooldownHelper ? window.TaskCooldowns.getRule(t.name) : null;
                const costRule = hasLaunchCostHelper ? window.TaskLaunchCosts.getRule(t.name, activeBuilding.building_name) : null;
                let btnClass = 'btn-action';
                let btnExtra = '';
                let btnTitle = '';

                if (costRule) {
                    const costAvail = window.TaskLaunchCosts.checkAvailability(costRule, costInvSource);
                    const costSummary = costAvail.items.map(c => `${c.emoji} ${c.label}: ${c.available}/${c.needed}`).join(', ');
                    btnExtra += `<span class="cost-chip ${costAvail.ok ? '' : 'is-missing'}">${window.TaskLaunchCosts.formatCostBadge(costRule)}</span>`;
                    btnTitle = `При запуске: ${window.TaskLaunchCosts.formatCostText(costRule)} (на складе: ${costSummary})`;
                    if (!costAvail.ok) {
                        btnClass = 'btn-action btn-missing-cost';
                    }
                }

                if (rule) {
                    const inQueue = (localTimersData || []).some(item => {
                        const r = window.TaskCooldowns.getRule(item.name);
                        return r && r.key === rule.key;
                    });
                    if (inQueue) {
                        btnClass = 'btn-action btn-in-queue';
                        btnExtra += `<span class="cooldown-chip">🔄 В очереди</span>`;
                        btnTitle = `Задача «${t.name}» уже в очереди или выполняется`;
                    } else {
                        const cd = window.TaskCooldowns.getState(t.name, uid);
                        if (cd && cd.active) {
                            const domKey = `${rule.key}_${activeBuilding.queue_group_id}_${idx}`;
                            btnClass = 'btn-action btn-cooldown';
                            btnExtra += `<span id="cooldown-timer-${domKey}" class="cooldown-chip">⏳ ${cd.formatted}</span>`;
                            btnTitle = `Перезарядка ${rule.label}: осталось ${cd.formatted}`;
                        }
                    }
                }

                const formattedDur = formatTaskButtonDuration(t.duration);
                const stockCount = getTaskWarehouseCount(t.name);
                html += `<button type="button" class="${btnClass} building-task-btn" title="${btnTitle}" onclick="quickAddTimer('${safeName}', ${activeBuilding.queue_group_id}, ${t.duration})">
                    <span class="task-btn-main">${taskIcon} ${t.name}</span>
                    <span class="task-btn-details">
                        <span class="task-btn-meta">🕰 ${formattedDur}</span>
                        <span class="task-btn-meta">🎒 x${stockCount}</span>
                        ${btnExtra}
                    </span>
                </button>`;
            });
            html += '</div>';
        } else {
            html += `<div style="font-size: 12px; color: var(--subtle-text);">(нет доступных таймаутов)</div>`;
        }

        html += '</div>';
    }

    container.dataset.ctrlSig = nextCtrlSig;
    container.innerHTML = html;
}

function formatTaskButtonDuration(secondsInput) {
    const totalSec = Math.max(0, Math.round(Number(secondsInput) || 0));
    if (totalSec < 60) {
        return `${totalSec}с`;
    }
    if (totalSec < 3600) {
        const mins = Math.floor(totalSec / 60);
        return `${mins}м`;
    }
    if (totalSec < 86400) {
        const hours = Math.floor(totalSec / 3600);
        const mins = Math.floor((totalSec % 3600) / 60);
        return mins > 0 ? `${hours}ч ${mins}м` : `${hours}ч`;
    }
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    return hours > 0 ? `${days}д ${hours}ч` : `${days}д`;
}

// Вспомогательный выбор эмодзи по названию (для обратной совместимости)
function getItemEmoji(name) {
    const lowerName = String(name || '').toLowerCase();
    if (lowerName.includes('памперс')) return '💩';
    if (lowerName.includes('покорм') || lowerName.includes('корм')) return '🍽️';
    if (lowerName.includes('ребен') || lowerName.includes('ребён')) return '👶';
    if (lowerName.includes('сосиск')) return '🌭';
    if (lowerName.includes('кипяток')) return '🔥';
    if (lowerName.includes('яйц')) return '🥚';
    if (lowerName.includes('макарон')) return '🍝';
    if (lowerName.includes('каша')) return '🥣';
    if (lowerName.includes('пельмен')) return '🥟';
    if (lowerName.includes('стирк')) return '🫧';
    if (lowerName.includes('дезик')) return '🧴';
    if (lowerName.includes('побрить')) return '🪒';
    if (lowerName.includes('руки')) return '🧼';
    if (lowerName.includes('код')) return '💻';
    if (lowerName.includes('дуолинго')) return '🦉';
    if (lowerName.includes('плов')) return '🍚';
    if (lowerName.includes('ускорит')) return '💊';
    return '📦';
}

function formatRemainingCountdown(rem) {
    if (rem >= 3600) {
        const hours = Math.floor(rem / 3600);
        const mins = Math.floor((rem % 3600) / 60);
        return mins > 0 ? `${hours}ч ${mins}м` : `${hours}ч`;
    }
    const mins = Math.floor(rem / 60);
    const secs = rem % 60;
    return `${mins}м ${secs < 10 ? '0' : ''}${secs}с`;
}

function renderQueues() {
    const container = document.getElementById('queues-container');
    if (!container) return;

    if (!localTimersData || localTimersData.length === 0) {
        if (container.dataset.structSig !== 'empty') {
            container.dataset.structSig = 'empty';
            container.innerHTML = '<div class="card">Все постройки и кастрюли свободны.</div>';
        }
        return;
    }

    const queues = {};
    const now = Date.now();
    localTimersData.forEach(t => {
        if (!queues[t.queue_group_id]) queues[t.queue_group_id] = [];
        queues[t.queue_group_id].push(t);
    });
    Object.values(queues).forEach(items => {
        items.sort((a, b) => {
            const ta = a && a.ends_at ? new Date(a.ends_at).getTime() : 0;
            const tb = b && b.ends_at ? new Date(b.ends_at).getTime() : 0;
            return ta - tb;
        });
    });

    const availBoosters = typeof getAvailableAcceleratorsCount === 'function' ? getAvailableAcceleratorsCount() : 0;
    const structParts = [];
    const timeUpdates = [];

    for (const [qId, items] of Object.entries(queues)) {
        const buildingObj = localBuildingsData.find(b => Number(b.queue_group_id) === Number(qId));
        const buildingTitle = buildingObj ? `${buildingObj.icon || '🏭'} ${buildingObj.building_name}` : `🏭 Производство #${qId}`;
        const slotSigs = [];
        for (let i = 0; i < 4; i++) {
            const item = items[i];
            if (!item) {
                slotSigs.push('empty');
                continue;
            }
            const isRunning = item.status === 'running';
            let rem = 0;
            let pillsNeeded = 0;
            let canAfford = 0;
            if (isRunning && item.ends_at) {
                const endTime = new Date(item.ends_at).getTime();
                rem = Math.max(0, Math.floor((endTime - now) / 1000));
                pillsNeeded = typeof calculateBoosterPills === 'function' ? calculateBoosterPills(rem) : Math.max(1, Math.ceil(Math.max(1, rem) / 900));
                canAfford = availBoosters >= pillsNeeded ? 1 : 0;
                timeUpdates.push({ id: item.id, text: formatRemainingCountdown(rem) });
            }
            slotSigs.push(`${item.id}:${item.name}:${item.status}:${pillsNeeded}:${canAfford}`);
        }
        structParts.push(`${qId}|${buildingTitle}|${items.length}|${slotSigs.join(',')}`);
    }

    const nextSig = structParts.join('||');
    if (container.dataset.structSig === nextSig) {
        for (const upd of timeUpdates) {
            const timeEl = document.getElementById(`slot-time-${upd.id}`);
            if (timeEl) timeEl.textContent = upd.text;
        }
        return;
    }

    let html = '';
    for (const [qId, items] of Object.entries(queues)) {
        const buildingObj = localBuildingsData.find(b => Number(b.queue_group_id) === Number(qId));
        const buildingTitle = buildingObj ? `${buildingObj.icon || '🏭'} ${buildingObj.building_name}` : `🏭 Производство #${qId}`;
        
        html += `<div class="card">
            <div class="card-header">
                <span>${buildingTitle}</span>
                <span>${items.length}/4</span>
            </div>
            <div style="display: flex; gap: 8px; overflow-x: auto; padding-top: 4px;">`;

        for (let i = 0; i < 4; i++) {
            const item = items[i];
            if (item) {
                const isRunning = item.status === 'running';
                let timeStr = '';
                let pillsNeeded = 0;
                
                if (isRunning && item.ends_at) {
                    const endTime = new Date(item.ends_at).getTime();
                    const rem = Math.max(0, Math.floor((endTime - now) / 1000));
                    timeStr = formatRemainingCountdown(rem);
                    pillsNeeded = typeof calculateBoosterPills === 'function' ? calculateBoosterPills(rem) : Math.max(1, Math.ceil(Math.max(1, rem) / 900));
                }

                const canAfford = availBoosters >= pillsNeeded;
                const emoji = getItemEmoji(item.name);
                const pillHtml = (isRunning && item.ends_at)
                    ? `<button type="button" class="booster-pill-btn ${canAfford ? '' : 'is-insufficient'}" onclick="accelerateRunningTimer('${item.id}')" title="Мгновенно завершить (нужно ${pillsNeeded} шт. из склада «Ускорители», доступно: ${availBoosters} шт.)">💊 ${pillsNeeded}</button>`
                    : '';
                
                html += `<div class="timer-slot" style="flex: 1; min-width: 70px; border: 2px solid ${isRunning ? '#22c55e' : '#eab308'}; border-radius: 10px; padding: 8px 4px; text-align: center; display: flex; flex-direction: column; justify-content: space-between; align-items: center;">
                    <div style="font-size: 22px; margin-bottom: 2px;">${emoji}</div>
                    <div style="font-size: 11px; font-weight: bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%;">${item.name}</div>
                    <div id="${isRunning ? `slot-time-${item.id}` : ''}" style="font-size: 10px; color: ${isRunning ? '#16a34a' : '#d97706'}; margin-top: 4px; font-weight: 600;">
                        ${isRunning ? timeStr : '⏳ В очереди'}
                    </div>
                    ${pillHtml}
                </div>`;
            } else {
                html += `<div class="timer-slot-empty" style="flex: 1; min-width: 70px; border-radius: 10px; padding: 8px; height: 75px; display: flex; align-items: center; justify-content: center; font-size: 18px;">+</div>`;
            }
        }
        html += `</div></div>`;
    }
    container.dataset.structSig = nextSig;
    container.innerHTML = html;
}

function renderInventory() {
    const container = document.getElementById('inventory-container');
    const toggleBtn = document.getElementById('warehouse-toggle-btn');
    const toggleIndicator = document.getElementById('warehouse-toggle-indicator');

    if (toggleBtn) {
        toggleBtn.classList.toggle('is-open', isWarehouseOpen);
        toggleBtn.setAttribute('aria-expanded', isWarehouseOpen ? 'true' : 'false');
    }
    if (toggleIndicator) {
        toggleIndicator.textContent = isWarehouseOpen ? '▾' : '▸';
    }
    if (!container) return;

    if (!isWarehouseOpen) {
        container.style.display = 'none';
        return;
    }

    container.style.display = 'flex';
    if (!localInventoryData || localInventoryData.length === 0) {
        container.innerHTML = '<div class="badge">Склад пуст</div>';
        return;
    }

    const aggregatedMap = {};
    localInventoryData.forEach(item => {
        let name = item.name;
        if (name === 'Прогулка 10 м') name = 'Прогулка';

        const count = Number(item.count);
        const safeCount = isNaN(count) ? 1 : count;
        if (!aggregatedMap[name]) {
            aggregatedMap[name] = 0;
        }
        aggregatedMap[name] += safeCount;
    });

    const visibleEntries = Object.entries(aggregatedMap).filter(([name, count]) => count > 0 || name.toLowerCase() === 'ускорители');
    if (visibleEntries.length === 0) {
        container.innerHTML = '<div class="badge">Склад пуст</div>';
        return;
    }

    container.innerHTML = visibleEntries.map(([name, count]) => {
        const emoji = getItemEmoji(name);
        const titleAttr = String(name || '').trim().toLowerCase() === 'ускорители'
            ? ' title="Ежедневно: +1 в 09:00 и +2 в 21:00 (всего 3/день)"'
            : '';
        return `<div class="badge"${titleAttr}>${emoji} ${name}: <strong>${count} шт.</strong></div>`;
    }).join('');
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        if (typeof localTick === 'function') localTick();
        forceSyncWithDB();
    } else if (typeof syncDashboardTimersToServiceWorker === 'function') {
        syncDashboardTimersToServiceWorker();
    }
});

window.addEventListener('online', () => {
    if (typeof localTick === 'function') localTick();
    if (typeof forceSyncWithDB === 'function') forceSyncWithDB();
});

window.addEventListener('focus', () => {
    if (typeof localTick === 'function') localTick();
    if (typeof forceSyncWithDB === 'function') forceSyncWithDB();
});

window.addEventListener('pageshow', () => {
    if (typeof localTick === 'function') localTick();
    if (typeof forceSyncWithDB === 'function') forceSyncWithDB();
});

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDashboard);
} else {
    initDashboard();
}
