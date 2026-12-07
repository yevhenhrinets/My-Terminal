// commands/missions.js — консольные команды для поручений и списка заданий
// Строгое соблюдение приватности:
// - Поручения доступны только авторизованному пользователю-владельцу.
// - Админ может создавать поручения для ОДНОГО конкретного пользователя (пользователь не видит кто создал поручение).
// - Админ может просматривать делегированные поручения строго ОДНОГО выбранного пользователя за раз.

(function() {
    async function requireAuthenticatedUser() {
        const user = typeof fetchCurrentUser === 'function' ? await fetchCurrentUser(true) : null;
        if (!user || user.isGuest || !user.id || user.id === 'guest') {
            return null;
        }
        return user;
    }

    function checkIsAdmin(user) {
        if (!user || user.isGuest || !user.id || user.id === 'guest') return false;
        if (typeof window.isAdminUser === 'function') {
            return Boolean(window.isAdminUser(user));
        }
        const role = String(user.role || '').toLowerCase().trim();
        const email = String(user.email || '').toLowerCase().trim();
        return ['root', 'support', 'admin'].includes(role) || email === 'yevhenhrinets@gmail.com' || email === 'e.grinec@gmail.com';
    }

    function formatUserDisplay(u) {
        if (!u) return 'Пользователь';
        const base = u.name || u.nickname || u.email || u.id;
        return (u.email && base !== u.email) ? `${base} (${u.email})` : base;
    }

    // 0. Быстрый переход на страницу поручений missions.html
    CommandRegistry.register({
        names: ['go to missions', 'missions.html', 'open missions', 'go missions', 'todo', 'go to todo', 'go todo', 'open todo', 'список дел', 'страница заданий', 'страница поручений', 'missions page'],
        description: 'Быстрый переход на страницу поручений missions.html',
        category: '📋 Задания',
        usage: 'go to missions | missions.html | todo',
        handler: async (parameters, options = {}) => {
            if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
                return rejectInlineParamsError(parameters.matchedCmd || 'go to missions', '');
            }
            if (options && options.skipRedirect) {
                return {
                    response: '🆕 Открываю страницу поручений в новой вкладке: /missions.html',
                    style: 'output-info'
                };
            }
            setTimeout(() => {
                window.location.href = '/missions.html';
            }, 250);
            return {
                response: '🚀 Открываю страницу поручений: missions.html...',
                style: 'output-info'
            };
        }
    });

    // 1. Команда просмотра своих активных поручений (только для авторизованного владельца)
    CommandRegistry.register({
        names: ['missions', 'show missions', 'поручения', 'поручення', 'задания', 'завдання'],
        description: 'Список ваших активных поручений (только владелец)',
        category: '📋 Задания',
        usage: 'missions | show missions | add mission | done mission',
        handler: async (parameters, options = {}) => {
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
            if (!(options && options.fromTwoStepBar) && rawArgs) {
                return rejectInlineParamsError(
                    'done mission',
                    '1',
                    '💡 Для списка ваших поручений введите просто `missions`, для добавления — `add mission`, для перехода — `go to missions`.'
                );
            }

            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Поручения доступны только авторизованному пользователю.\nВведите `login` для входа в свой аккаунт.',
                    style: 'output-error'
                };
            }

            await window.MissionsStore.ensureSelfScope({ user: currentUser, sync: true });

            const activeMissions = window.MissionsStore.getActiveMissions();
            const pendingCount = typeof window.MissionsStore.getPendingOpsCount === 'function' ? window.MissionsStore.getPendingOpsCount() : 0;
            const pendingNote = pendingCount > 0 ? `\n📡 В очереди синхронизации с БД: ${pendingCount}` : '';

            if (!activeMissions || activeMissions.length === 0) {
                return {
                    response: `📋 В вашем активном списке нет невыполненных поручений.${pendingNote}\n💡 Добавьте новое дело: \`add mission\` (в 2 этапа)\n🔗 Открыть страницу: введите \`go to missions\` или \`missions.html\``,
                    style: 'output-info'
                };
            }

            let text = `📋 Ваши активные поручения (${activeMissions.length} в очереди):${pendingNote}\n`;
            text += `-----------------------------------------\n`;

            activeMissions.forEach((m, idx) => {
                const pos = m.position || (idx + 1);
                const dailyTag = m.is_daily ? ' 🔁 [Ежедневное]' : '';
                text += `[#${pos}] ⏳ ${m.title}${dailyTag}\n    Создано: ${m.created_display || m.created_at}\n`;
            });

            text += `-----------------------------------------\n`;
            text += `💡 Быстрый переход на страницу: введите \`go to missions\` или \`missions.html\`\n`;
            text += `💡 Выполнить из консоли (2 этапа): \`done mission\` ➔ номер | \`add mission\` ➔ текст | \`completed missions\``;

            return { response: text, style: 'output-info' };
        }
    });

    // 1.1. Команда просмотра выполненных и отменённых поручений (только для авторизованного владельца)
    CommandRegistry.register({
        names: ['completed missions', 'done missions', 'выполненные поручения', 'виконані завдання'],
        description: 'Список ваших выполненных поручений с точным временем выполнения',
        category: '📋 Задания',
        usage: 'completed missions',
        handler: async (parameters, options = {}) => {
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
            if (!(options && options.fromTwoStepBar) && rawArgs) {
                return rejectInlineParamsError(parameters.matchedCmd || 'completed missions', '');
            }
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Поручения доступны только авторизованному пользователю.\nВведите `login` для входа в свой аккаунт.',
                    style: 'output-error'
                };
            }

            await window.MissionsStore.ensureSelfScope({ user: currentUser, sync: true });

            const activeCount = window.MissionsStore.getActiveMissions().length;
            const completed = window.MissionsStore.getCompletedMissions();
            if (!completed || completed.length === 0) {
                return { response: '🗄️ Выполненных поручений пока нет.', style: 'output-info' };
            }
            let text = `🗄️ Ваши выполненные и отменённые поручения (${completed.length}, от новых к старым):\n`;
            text += `-----------------------------------------\n`;
            completed.slice(0, 20).forEach((m, idx) => {
                const num = activeCount + idx + 1;
                const isCancelled = m.status === 'cancelled';
                const d = m.completed_at ? new Date(m.completed_at) : null;
                const timeStr = (d && !isNaN(d.getTime()))
                    ? `${d.toLocaleDateString('ru-RU')} в ${d.toLocaleTimeString('ru-RU')}`
                    : (m.completed_display || m.completed_at || '—');
                text += `[#${num}] ${isCancelled ? '🚫' : '✅'} ${m.title}\n    ${isCancelled ? 'Отменено' : 'Выполнено'}: ${timeStr}\n`;
            });
            if (completed.length > 20) {
                text += `... и ещё ${completed.length - 20} (откройте \`go to missions\` для полного списка).\n`;
            }
            return { response: text.trim(), style: 'output-info' };
        }
    });

    // 1.2. Админ-команда просмотра поручений, созданных для ОДНОГО конкретного пользователя
    CommandRegistry.register({
        names: ['missions for', 'show missions for', 'user missions', 'поручения для', 'поручения пользователя'],
        description: 'Админ: просмотр поручений для ОДНОГО пользователя (строго 1 пользователь за раз)',
        category: '📋 Задания',
        usage: 'missions for -> <email | ник | ID одного пользователя>',
        handler: async (parameters, options = {}) => {
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Требуется вход в аккаунт (`login`).',
                    style: 'output-error'
                };
            }
            if (!checkIsAdmin(currentUser)) {
                return {
                    response: '❌ Доступ запрещён: просматривать поручения, созданные для другого пользователя, может только администратор.',
                    style: 'output-error'
                };
            }

            const prefix = (parameters && parameters.matchedCmd) ? String(parameters.matchedCmd).trim() : 'missions for';
            const rawInput = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (rawInput) {
                    return rejectInlineParamsError(prefix, 'user@example.com');
                }
                let usersHint = '';
                try {
                    const users = await window.MissionsStore.listSelectableUsersForAdmin();
                    if (users && users.length > 0) {
                        const listStr = users.slice(0, 12).map(u => `  • ${formatUserDisplay(u)}`).join('\n');
                        usersHint = `\nДоступные пользователи (выберите строго ОДНОГО):\n${listStr}`;
                    }
                } catch (e) {}
                return {
                    response: `🛡️ Просмотр поручений для ОДНОГО конкретного пользователя (нельзя указывать "all" или нескольких сразу).${usersHint}\nВведите email, никнейм или ID одного пользователя:`,
                    style: 'output-info',
                    commandSteps: [prefix],
                    inputValue: '',
                    inputPlaceholder: 'Email, никнейм или ID ОДНОГО пользователя...'
                };
            }

            const targetQuery = String(options.stepPayload !== undefined ? options.stepPayload : rawInput).trim();
            if (!targetQuery) {
                return { response: '❌ Укажите email, никнейм или ID одного пользователя.', style: 'output-error' };
            }

            try {
                const result = await window.MissionsStore.fetchDelegatedMissionsForSingleUser(targetQuery);
                const label = formatUserDisplay(result.targetUser);
                const active = result.active || [];
                const completed = result.completed || [];

                if (active.length === 0 && completed.length === 0) {
                    return {
                        response: `🛡️ Пользователь: ${label}\n📋 Поручений, созданных администратором для этого пользователя, пока нет.\n(Личные поручения пользователя скрыты по правилам приватности.)`,
                        style: 'output-info'
                    };
                }

                let text = `🛡️ Поручения, созданные для пользователя: ${label}\n`;
                text += `(Личные поручения самого пользователя скрыты; показан строго 1 пользователь)\n`;
                text += `-----------------------------------------\n`;
                if (active.length > 0) {
                    text += `📌 Активные (${active.length}):\n`;
                    active.forEach((m, idx) => {
                        const pos = m.position || (idx + 1);
                        const dailyTag = m.is_daily ? ' 🔁 [Ежедневное]' : '';
                        text += `  [#${pos}] ⏳ ${m.title}${dailyTag}\n      Создано: ${m.created_display || m.created_at}\n`;
                    });
                } else {
                    text += `📌 Активных поручений нет.\n`;
                }

                if (completed.length > 0) {
                    text += `\n🗄️ Завершённые / отменённые (${completed.length}):\n`;
                    completed.slice(0, 15).forEach((m, idx) => {
                        const num = active.length + idx + 1;
                        const isCancelled = m.status === 'cancelled';
                        text += `  [#${num}] ${isCancelled ? '🚫' : '✅'} ${m.title} (${m.completed_display || m.completed_at || '—'})\n`;
                    });
                }

                return { response: text.trim(), style: 'output-info' };
            } catch (err) {
                return {
                    response: `❌ ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 2. Прямая команда Add mission (только для себя, строго пошагово)
    CommandRegistry.register({
        names: ['add mission', 'add daily mission', 'добавить задание', 'додати завдання', 'добавить поручение', 'додати доручення', 'add task mission'],
        description: 'Добавление личного поручения (обычное или ежедневное с daily)',
        category: '📋 Задания',
        usage: 'add mission -> <текст> [daily]',
        handler: async (parameters, options = {}) => {
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Поручения доступны только авторизованному пользователю.\nВведите `login` для входа в свой аккаунт.',
                    style: 'output-error'
                };
            }

            let rawInput = (parameters && parameters.raw_args ? String(parameters.raw_args) : (parameters && Array.isArray(parameters.args) ? parameters.args.join(' ') : '')).trim();
            const prefix = (parameters && parameters.matchedCmd) ? parameters.matchedCmd : 'add mission';
            let isDaily = prefix.toLowerCase().includes('daily');

            if (rawInput && !(options && options.fromTwoStepBar)) {
                return rejectInlineParamsError(prefix, 'Развесить стирку');
            }

            if (!rawInput) {
                return {
                    response: '📋 Режим создания личного поручения активирован. Введите текст поручения (добавьте `daily` в конце для ежедневного) и нажмите Enter (или ✕ для отмены).',
                    style: 'output-info',
                    commandPrefix: prefix,
                    inputValue: '',
                    inputPlaceholder: 'Введите текст поручения (или добавьте daily в конце)...'
                };
            }

            const dailySuffixRe = /\s+(?:daily|ежедневное|ежедневно|щоденне)\s*$/i;
            const dailyPrefixRe = /^(?:daily|ежедневное|ежедневно|щоденне)\s+/i;
            if (dailySuffixRe.test(rawInput)) {
                isDaily = true;
                rawInput = rawInput.replace(dailySuffixRe, '').trim();
            } else if (dailyPrefixRe.test(rawInput)) {
                isDaily = true;
                rawInput = rawInput.replace(dailyPrefixRe, '').trim();
            }

            const cleanText = rawInput.trim();
            if (!cleanText) {
                return {
                    response: '❌ Укажите текст поручения.',
                    style: 'output-error'
                };
            }

            try {
                await window.MissionsStore.ensureSelfScope({ user: currentUser, sync: false });
                const newMission = await window.MissionsStore.addMission(cleanText, currentUser.id, 'end', isDaily);
                const offlineHint = (typeof navigator !== 'undefined' && navigator.onLine === false)
                    ? '\n📡 Офлайн-режим: поручение сохранено локально и отправится в базу при появлении сети.'
                    : '';
                const dailyNote = newMission.is_daily ? '\n🔁 Тип: Ежедневное (в конце активного списка, обновление в 00:00)' : '';
                return {
                    response: `🟢 Поручение успешно создано!\n📋 [#${newMission.position}] "${newMission.title}"${dailyNote}\n⏱️ Время фиксации: ${newMission.created_display}${offlineHint}\n🔗 Открыть страницу заданий: /missions.html`,
                    style: 'output-success',
                    editedEntity: 'mission',
                    undoAction: newMission && newMission.id ? {
                        type: 'missions_delete',
                        missionId: newMission.id,
                        description: `добавление поручения "${newMission.title}"`
                    } : undefined
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка добавления поручения: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 2.1. Админ-команда создания поручения для ОДНОГО конкретного пользователя (пользователь не увидит автора)
    CommandRegistry.register({
        names: ['add mission for', 'assign mission', 'создать поручение для', 'поручение пользователю'],
        description: 'Админ: создать поручение для ОДНОГО пользователя (пользователь не видит создателя)',
        category: '📋 Задания',
        usage: 'add mission for -> <пользователь> -> <текст поручения [daily]>',
        handler: async (parameters, options = {}) => {
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return { response: '🔒 Требуется вход в аккаунт (`login`).', style: 'output-error' };
            }
            if (!checkIsAdmin(currentUser)) {
                return {
                    response: '❌ Доступ запрещён: создавать поручения для других пользователей может только администратор.',
                    style: 'output-error'
                };
            }

            const prefix = (parameters && parameters.matchedCmd) ? String(parameters.matchedCmd).trim() : 'add mission for';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (rawArgs) {
                    return rejectInlineParamsError(prefix, 'user@example.com');
                }
                let usersHint = '';
                try {
                    const users = await window.MissionsStore.listSelectableUsersForAdmin();
                    if (users && users.length > 0) {
                        const listStr = users.slice(0, 12).map(u => `  • ${formatUserDisplay(u)}`).join('\n');
                        usersHint = `\nДоступные пользователи (выберите строго ОДНОГО):\n${listStr}`;
                    }
                } catch (e) {}
                return {
                    response: `🛡️ Шаг 1/2: Укажите ОДНОГО пользователя (email, никнейм или ID), для которого создаётся поручение.${usersHint}`,
                    style: 'output-info',
                    commandSteps: [prefix],
                    inputValue: '',
                    inputPlaceholder: 'Шаг 1/2: email, никнейм или ID одного пользователя...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [prefix];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length <= 1) {
                if (!payload) {
                    return {
                        response: '⚠️ Введите email, никнейм или ID одного пользователя:',
                        style: 'output-error',
                        commandSteps: [steps[0] || prefix],
                        inputValue: '',
                        inputPlaceholder: 'Email, никнейм или ID одного пользователя...'
                    };
                }
                try {
                    const target = await window.MissionsStore.resolveSingleTargetUser(payload);
                    const targetLabel = formatUserDisplay(target);
                    return {
                        response: `🎯 Выбран пользователь: ${targetLabel}\n📝 Шаг 2/2: Введите текст поручения (или добавьте \`daily\` в конце):`,
                        style: 'output-info',
                        commandSteps: [steps[0] || prefix, target.id],
                        nextStepLabel: `for ${target.email || target.nickname || target.id}`,
                        inputValue: '',
                        inputPlaceholder: 'Шаг 2/2: текст поручения...'
                    };
                } catch (err) {
                    return {
                        response: `❌ ${err.message}`,
                        style: 'output-error'
                    };
                }
            }

            const targetUserId = steps[1];
            let cleanText = payload;
            let isDaily = false;
            const dailySuffixRe = /\s+(?:daily|ежедневное|ежедневно|щоденне)\s*$/i;
            const dailyPrefixRe = /^(?:daily|ежедневное|ежедневно|щоденне)\s+/i;
            if (dailySuffixRe.test(cleanText)) {
                isDaily = true;
                cleanText = cleanText.replace(dailySuffixRe, '').trim();
            } else if (dailyPrefixRe.test(cleanText)) {
                isDaily = true;
                cleanText = cleanText.replace(dailyPrefixRe, '').trim();
            }

            if (!cleanText) {
                return { response: '❌ Текст поручения не может быть пустым.', style: 'output-error' };
            }

            try {
                const { targetUser, mission } = await window.MissionsStore.createDelegatedMissionForUser(
                    targetUserId,
                    cleanText,
                    'end',
                    isDaily
                );
                const label = formatUserDisplay(targetUser);
                const dailyNote = mission.is_daily ? '\n🔁 Тип: Ежедневное' : '';
                return {
                    response: `🟢 Поручение создано для пользователя: ${label}\n📋 [#${mission.position}] "${mission.title}"${dailyNote}\n🕶️ Приватность: пользователь получит это поручение без указания, кто его создал.`,
                    style: 'output-success',
                    editedEntity: 'mission',
                    undoAction: mission && mission.id ? {
                        type: 'missions_delete_delegated',
                        targetUserId: targetUser.id,
                        missionId: mission.id,
                        description: `назначение поручения "${mission.title}" для ${label}`
                    } : undefined
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка создания поручения: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 3. Команда выполнения поручения из консоли (строго в 2 этапа: done mission -> 1)
    CommandRegistry.register({
        names: ['done mission', 'complete mission', 'выполнить поручение', 'виконати завдання'],
        description: 'Отметить своё поручение как выполненное (строго в 2 этапа)',
        category: '📋 Задания',
        usage: 'done mission -> <номер>',
        handler: async (parameters, options = {}) => {
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Поручения доступны только авторизованному пользователю.\nВведите `login` для входа в свой аккаунт.',
                    style: 'output-error'
                };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'done mission').trim().toLowerCase();
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (rawArgs) {
                    return rejectInlineParamsError(matchedCmd, '1');
                }
                return {
                    response: `✅ Режим завершения поручения (\`${matchedCmd}\`) активирован. Введите номер поручения (например: 1) и нажмите Enter (или ✕ для отмены).`,
                    style: 'output-info',
                    commandPrefix: matchedCmd,
                    inputValue: '',
                    inputPlaceholder: 'Введите номер поручения (напр: 1)...'
                };
            }

            const target = parameters.args && parameters.args[0];
            if (!target) {
                return {
                    response: '❌ Укажите номер поручения для завершения (например: `1`).',
                    style: 'output-error'
                };
            }

            await window.MissionsStore.ensureSelfScope({ user: currentUser, sync: true });

            const activeMissions = window.MissionsStore.getActiveMissions();
            const posNum = parseInt(target, 10);
            let mission = null;

            if (!isNaN(posNum)) {
                mission = activeMissions.find(m => m.position === posNum) || activeMissions[posNum - 1];
            } else {
                mission = activeMissions.find(m => String(m.id) === String(target));
            }

            if (!mission) {
                return {
                    response: `❌ Поручение под номером или ID "${target}" не найдено в вашем активном списке.`,
                    style: 'output-error'
                };
            }

            try {
                const completed = await window.MissionsStore.completeMission(mission.id);
                const agoText = typeof window.MissionsStore.formatTimeAgo === 'function'
                    ? window.MissionsStore.formatTimeAgo(completed.completed_at)
                    : '';
                const agoPart = agoText ? ` (${agoText})` : '';
                const offlineHint = (typeof navigator !== 'undefined' && navigator.onLine === false)
                    ? '\n📡 Офлайн-режим: отметка сохранена локально и уйдёт в базу при подключении.'
                    : '';
                return {
                    response: `✅ Поручение выполнено!\n🎯 "${completed.title}"\n⏰ Отметка выполнения: ${completed.completed_display}${agoPart}\n🗄️ Задание убрано из активного списка и зафиксировано в таблице архива.${offlineHint}`,
                    style: 'output-success',
                    editedEntity: 'mission',
                    undoAction: {
                        type: 'missions_reopen',
                        missionId: mission.id,
                        description: `выполнение поручения "${completed.title}"`
                    }
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка выполнения: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 3.1. Команда отмены поручения из консоли (строго в 2 этапа: cancel mission -> 1)
    CommandRegistry.register({
        names: ['cancel mission', 'отменить поручение', 'отменить задание', 'скасувати завдання'],
        description: 'Отменить своё поручение (строго в 2 этапа)',
        category: '📋 Задания',
        usage: 'cancel mission -> <номер>',
        handler: async (parameters, options = {}) => {
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Поручения доступны только авторизованному пользователю.\nВведите `login` для входа в свой аккаунт.',
                    style: 'output-error'
                };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'cancel mission').trim().toLowerCase();
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (rawArgs) {
                    return rejectInlineParamsError(matchedCmd, '1');
                }
                return {
                    response: `🚫 Режим отмены поручения (\`${matchedCmd}\`) активирован. Введите номер поручения (например: 1) и нажмите Enter (или ✕ для отмены).`,
                    style: 'output-info',
                    commandPrefix: matchedCmd,
                    inputValue: '',
                    inputPlaceholder: 'Введите номер поручения (напр: 1)...'
                };
            }

            const target = parameters.args && parameters.args[0];
            if (!target) {
                return {
                    response: '❌ Укажите номер поручения для отмены (например: `1`).',
                    style: 'output-error'
                };
            }

            await window.MissionsStore.ensureSelfScope({ user: currentUser, sync: true });

            const activeMissions = window.MissionsStore.getActiveMissions();
            const posNum = parseInt(target, 10);
            let mission = null;

            if (!isNaN(posNum)) {
                mission = activeMissions.find(m => m.position === posNum) || activeMissions[posNum - 1];
            } else {
                mission = activeMissions.find(m => String(m.id) === String(target));
            }

            if (!mission) {
                return {
                    response: `❌ Поручение под номером или ID "${target}" не найдено в вашем активном списке.`,
                    style: 'output-error'
                };
            }

            try {
                const cancelled = await window.MissionsStore.cancelMission(mission.id);
                const offlineHint = (typeof navigator !== 'undefined' && navigator.onLine === false)
                    ? '\n📡 Офлайн-режим: отметка сохранена локально и уйдёт в базу при подключении.'
                    : '';
                return {
                    response: `🚫 Поручение отменено!\n🎯 "${cancelled.title}"\n⏰ Время отмены: ${cancelled.completed_display}\n🗄️ Задание убрано из активного списка и зафиксировано как отменённое в таблице.${offlineHint}`,
                    style: 'output-success',
                    editedEntity: 'mission',
                    undoAction: {
                        type: 'missions_reopen',
                        missionId: mission.id,
                        description: `отмена поручения "${cancelled.title}"`
                    }
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка отмены: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 4. Команда синхронизации с базой данных Supabase (строго для текущего пользователя)
    CommandRegistry.register({
        names: ['sync missions', 'синхронизировать задания', 'sync supabase', 'ping supabase'],
        description: 'Принудительная синхронизация ваших поручений с Supabase',
        category: '📋 Задания',
        usage: 'sync missions | ping supabase',
        handler: async () => {
            if (!window.MissionsStore) {
                return { response: '❌ Ошибка: модуль MissionsStore не загружен.', style: 'output-error' };
            }

            const currentUser = await requireAuthenticatedUser();
            if (!currentUser) {
                return {
                    response: '🔒 Синхронизация поручений доступна только авторизованному пользователю.\nВведите `login` для входа.',
                    style: 'output-error'
                };
            }

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                const pendingCount = typeof window.MissionsStore.getPendingOpsCount === 'function' ? window.MissionsStore.getPendingOpsCount() : 0;
                return {
                    response: `📡 Нет подключения к интернету.\nЛокальные изменения (в очереди: ${pendingCount}) автоматически синхронизируются при восстановлении сети.`,
                    style: 'output-info'
                };
            }

            try {
                await window.MissionsStore.ensureSelfScope({ user: currentUser, sync: false });

                if (typeof window.flushAllOfflineConsoleQueues === 'function') {
                    await window.flushAllOfflineConsoleQueues();
                }

                if (typeof window.testSupabaseConnection === 'function') {
                    const ping = await window.testSupabaseConnection({ targetUserId: currentUser.id });
                    if (!ping.ok) {
                        return {
                            response: `🚨 Ошибка базы данных Supabase!\nКод: ${ping.error.code} (HTTP ${ping.error.status})\nСообщение: ${ping.error.message}\n${ping.error.details ? 'Детали: ' + ping.error.details + '\n' : ''}${ping.error.hint ? 'Подсказка: ' + ping.error.hint + '\n' : ''}💡 Проверьте настройки RLS в Supabase SQL.`,
                            style: 'output-error'
                        };
                    }
                }

                const res = await window.MissionsStore.trySyncSupabase(true);
                const count = window.MissionsStore.getAllMissions().length;
                const remoteStr = res && res.remoteCount !== undefined ? ` (в базе Supabase: ${res.remoteCount})` : '';
                return {
                    response: `🟢 Двусторонняя синхронизация с Supabase выполнена успешно!\n📦 Ваших поручений: ${count}${remoteStr}\n🔗 Страница поручений: /missions.html`,
                    style: 'output-success'
                };
            } catch (err) {
                return {
                    response: `🚨 Ошибка синхронизации с Supabase:\n${err.message}\nКод: ${err.code || err.status || 'N/A'}\n${err.details ? 'Детали: ' + err.details : ''}`,
                    style: 'output-error'
                };
            }
        }
    });
})();
