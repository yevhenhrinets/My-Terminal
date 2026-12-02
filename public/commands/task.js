// commands/task.js — обработчик задач (Add task: пошагово building -> task -> time с сохранением совместимости; Del task / Show tasks)

function isExplicitDurationWithUnit(str) {
    return /^\d+\s*(?:ч|час(?:а|ов)?|h|hr|hrs|м|мин(?:ут(?:а|ы)?)?|m|min|mins|с|сек(?:унд(?:а|ы)?)?|s|sec|secs)$/i.test(String(str || '').trim());
}

function isValidTaskDuration(str) {
    const clean = String(str || '').trim().toLowerCase();
    if (!clean) return false;
    if (/^(?:\d+\s*(?:ч|час(?:а|ов)?|h|hr|hrs|м|мин(?:ут(?:а|ы)?)?|m|min|mins|с|сек(?:унд(?:а|ы)?)?|s|sec|secs)\s*)+$/i.test(clean)) {
        return parseTaskDuration(clean) > 0;
    }
    if (/^\d+$/.test(clean)) {
        return parseInt(clean, 10) > 0;
    }
    return false;
}

function parseTaskDuration(str) {
    if (!str) return 60;
    const clean = String(str).trim().toLowerCase();
    const compoundMatches = [...clean.matchAll(/(\d+)\s*(ч|час(?:а|ов)?|h|hr|hrs|м|мин(?:ут(?:а|ы)?)?|m|min|mins|с|сек(?:унд(?:а|ы)?)?|s|sec|secs)/gi)];
    if (compoundMatches.length > 0) {
        let total = 0;
        for (const m of compoundMatches) {
            const n = parseInt(m[1], 10) || 0;
            const unit = m[2].toLowerCase();
            if (unit.startsWith('ч') || unit.startsWith('h')) total += n * 3600;
            else if (unit.startsWith('м') || unit.startsWith('m')) total += n * 60;
            else total += n;
        }
        return total > 0 ? total : 60;
    }
    const num = parseInt(clean, 10) || 1;
    if (clean.includes('м') || clean.includes('m')) return num * 60;
    if (clean.includes('ч') || clean.includes('h')) return num * 3600;
    if (clean.includes('с') || clean.includes('s')) return num;
    return num;
}

function tokenizeTaskPayload(str) {
    const tokens = [];
    const regex = /"([^"]*)"|'([^']*)'|([^\s]+)/g;
    let match;
    while ((match = regex.exec(String(str || ''))) !== null) {
        tokens.push(match[1] !== undefined ? match[1] : (match[2] !== undefined ? match[2] : match[3]));
    }
    return tokens;
}

function stripLeadingWords(words, stopList) {
    let idx = 0;
    while (idx < words.length && stopList.includes(String(words[idx]).toLowerCase())) {
        idx++;
    }
    return words.slice(idx);
}

async function findBuildingMatch(userId, buildingQuery) {
    const q = String(buildingQuery || '').trim();
    if (!q) return { ok: false, error: '❌ Укажите название постройки.' };

    if (userId === 'guest') {
        const buildings = typeof getDemoBuildings === 'function' ? getDemoBuildings() : [];
        const qLower = q.toLowerCase();
        const target = buildings.find(b => b.building_name.trim().toLowerCase() === qLower)
            || buildings.find(b => b.building_name.toLowerCase().includes(qLower));
        if (!target) {
            return {
                ok: false,
                error: `❌ Постройка "${q}" не найдена. Доступны: Печь, Кухня, Лесопилка.`
            };
        }
        return { ok: true, buildingName: target.building_name };
    }

    try {
        const { data: buildings, error: fetchErr } = await window.supabaseClient
            .from('terminal_buildings')
            .select('id, building_name, queue_group_id')
            .eq('created_by', userId)
            .ilike('building_name', q);

        if (fetchErr) throw fetchErr;
        if (!buildings || buildings.length === 0) {
            return {
                ok: false,
                error: `❌ Ошибка: Постройка с именем "${q}" не найдена в базе!\nПроверьте точное название через команду \`show buildings\`.`
            };
        }
        return { ok: true, buildingName: buildings[0].building_name };
    } catch (err) {
        return { ok: false, error: '❌ Ошибка проверки постройки: ' + (err && err.message ? err.message : err) };
    }
}

// 1. Добавление задачи: Add task (пошагово: with name -> in building -> time; поддержка 1 строки)
async function handleAddTask(parameters, options = {}) {
    const currentUser = await fetchCurrentUser();
    if (!currentUser) return { response: t('not_authorized'), style: 'output-error' };

    const rawArgsStr = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
    const matchedCmd = String((parameters && parameters.matchedCmd) || 'add task').trim().toLowerCase();
    const baseCmd = 'add task';

    if (!(options && options.fromTwoStepBar)) {
        if (rawArgsStr) {
            const explicitMatch = rawArgsStr.match(/^(?:with\s+name\s+)?(.+?)\s+(?:in\s+building|in\s+the\s+building|в\s+постройке|в\s+постройку)\s+(.+?)\s+(?:(?:time|for|на|duration)\s+)?(\S+)\s*$/i);
            if (explicitMatch) {
                const taskName = explicitMatch[1].replace(/^["']|["']$/g, '').trim();
                const buildingQuery = explicitMatch[2].replace(/^["']|["']$/g, '').trim();
                const durationStr = explicitMatch[3].trim();
                if (taskName && buildingQuery && isValidTaskDuration(durationStr)) {
                    return await modifyTaskInBuilding(currentUser.id, buildingQuery, taskName, durationStr, 'add');
                }
            }
            const tokens = tokenizeTaskPayload(rawArgsStr.replace(/^with\s+name\s+/i, ''));
            if (tokens.length >= 3 && isExplicitDurationWithUnit(tokens[tokens.length - 1])) {
                const buildingQuery = tokens[0];
                const durationStr = tokens[tokens.length - 1];
                const taskName = tokens.slice(1, tokens.length - 1).join(' ').trim();
                if (buildingQuery && taskName && durationStr) {
                    const lookup = await findBuildingMatch(currentUser.id, buildingQuery);
                    if (lookup.ok) {
                        return await modifyTaskInBuilding(currentUser.id, lookup.buildingName || buildingQuery, taskName, durationStr, 'add');
                    }
                }
            }
            return rejectInlineParamsError('add task', 'Отнести на кухню in building Таблетки 45м', '💡 Либо пошагово: `add task` ➔ название ➔ постройка ➔ время.');
        }
        return {
            response: '📋 Режим добавления задачи (Шаг 1/3 — Задача).\nВведите название задачи (например: `Отнести на кухню`) — парсер сам подставит `with name` и далее `in building` — и нажмите Enter (или ✕ для отмены).',
            style: 'output-info',
            commandSteps: [baseCmd],
            nextStepLabel: 'with name',
            inputValue: '',
            inputPlaceholder: 'with name: название задачи (напр: Отнести на кухню)...'
        };
    }

    const steps = (Array.isArray(options.pendingSteps) && options.pendingSteps.length > 0)
        ? options.pendingSteps
        : [matchedCmd || baseCmd];
    const activeBase = steps[0] || baseCmd;
    const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgsStr).trim();
    const stripTaskKw = (str) => String(str || '')
        .replace(/^(?:with\s+name|task\s+name|name|название)\s*:?\s+/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();
    const stripBuildingKw = (str) => String(str || '')
        .replace(/^(?:in\s+building|in\s+the\s+building|building\s+name|building|в\s+постройке|постройка)\s*:?\s+/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();
    const stripTimeKw = (str) => String(str || '')
        .replace(/^(?:time|duration|время)\s*:?\s+/i, '')
        .trim();

    // Шаг 1: ввод названия задачи (или обратная совместимость "<Постройка> <Задача> <Время>")
    if (steps.length === 1) {
        const cleanTaskPayload = stripTaskKw(payload);
        if (!cleanTaskPayload) {
            return {
                response: '⚠️ Введите название задачи (например: `Отнести на кухню`).',
                style: 'output-error',
                commandSteps: [activeBase],
                nextStepLabel: 'with name',
                inputValue: '',
                inputPlaceholder: 'with name: название задачи (напр: Отнести на кухню)...'
            };
        }

        const tokens = tokenizeTaskPayload(cleanTaskPayload);
        if (tokens.length >= 3 && isExplicitDurationWithUnit(tokens[tokens.length - 1])) {
            const buildingCandidate = tokens[0];
            const lookup = await findBuildingMatch(currentUser.id, buildingCandidate);
            if (lookup.ok) {
                const durationStr = tokens[tokens.length - 1];
                const taskName = tokens.slice(1, tokens.length - 1).join(' ').trim();
                const res = await modifyTaskInBuilding(currentUser.id, lookup.buildingName || buildingCandidate, taskName, durationStr, 'add');
                res.stepEchoText = `[${activeBase}] ${payload}`;
                return res;
            }
        }

        return {
            response: `📝 Задача: **${cleanTaskPayload}** (Шаг 2/3 — Постройка, парсер добавил \`in building\`).\nВведите название постройки (например: \`Таблетки\` или \`Печь\`) и нажмите Enter (или ✕ для отмены).`,
            style: 'output-info',
            isHtml: true,
            commandSteps: [activeBase, cleanTaskPayload, 'in building'],
            nextStepLabel: 'in building',
            inputValue: '',
            inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
        };
    }

    // Legacy / ручной ввод ключевого слова `in building`
    if (steps.length === 2) {
        const lower = payload.toLowerCase();
        if (['in building', 'in the building', 'building', 'в постройке'].includes(lower)) {
            return {
                response: '🏭 Введите название постройки (например: `Таблетки` или `Печь`).',
                style: 'output-info',
                commandSteps: [activeBase, steps[1], 'in building'],
                nextStepLabel: 'in building',
                inputValue: '',
                inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
            };
        }
        const buildingInput = stripBuildingKw(payload);
        const lookup = await findBuildingMatch(currentUser.id, buildingInput);
        if (!lookup.ok) {
            return {
                response: lookup.error,
                style: 'output-error',
                commandSteps: [activeBase, steps[1], 'in building'],
                nextStepLabel: 'in building',
                inputValue: '',
                inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
            };
        }
        const matchedBuildingName = lookup.buildingName || buildingInput;
        return {
            response: `🏭 Постройка: **${matchedBuildingName}** (Шаг 3/3 — Время).\nВведите длительность (например: \`45м\`, \`10m\`, \`1ч\`, \`30с\`) и нажмите Enter (или ✕ для отмены).`,
            style: 'output-info',
            isHtml: true,
            commandSteps: [activeBase, steps[1], 'in building', matchedBuildingName],
            nextStepLabel: 'time',
            inputValue: '',
            inputPlaceholder: 'time: длительность (напр: 45м, 10m, 1ч, 30с)...'
        };
    }

    // Шаг 2 -> ввод постройки
    if (steps.length === 3) {
        const taskName = steps[1];
        const buildingInput = stripBuildingKw(payload);
        if (!buildingInput) {
            return {
                response: '⚠️ Введите название постройки (например: `Таблетки` или `Печь`).',
                style: 'output-error',
                commandSteps: [activeBase, taskName, 'in building'],
                nextStepLabel: 'in building',
                inputValue: '',
                inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
            };
        }

        const lookup = await findBuildingMatch(currentUser.id, buildingInput);
        if (!lookup.ok) {
            return {
                response: lookup.error,
                style: 'output-error',
                commandSteps: [activeBase, taskName, 'in building'],
                nextStepLabel: 'in building',
                inputValue: '',
                inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
            };
        }

        const matchedBuildingName = lookup.buildingName || buildingInput;
        return {
            response: `🏭 Постройка: **${matchedBuildingName}** (Шаг 3/3 — Время).\nВведите длительность (например: \`45м\`, \`10m\`, \`1ч\`, \`30с\`) и нажмите Enter (или ✕ для отмены).`,
            style: 'output-info',
            isHtml: true,
            commandSteps: [activeBase, taskName, 'in building', matchedBuildingName],
            nextStepLabel: 'time',
            inputValue: '',
            inputPlaceholder: 'time: длительность (напр: 45м, 10m, 1ч, 30с)...'
        };
    }

    // Финал: ввод времени и сохранение задачи (steps.length >= 4)
    const taskName = steps[1];
    const buildingQuery = steps[3];
    const durationStr = stripTimeKw(payload);

    if (steps.length === 4 && ['time', 'время', 'for'].includes(durationStr.toLowerCase())) {
        return {
            response: '⏱️ Введите длительность (например: `45м`, `10m`, `1ч`, `30с`).',
            style: 'output-info',
            commandSteps: [...steps, 'time'],
            nextStepLabel: 'time',
            inputValue: '',
            inputPlaceholder: 'time: длительность (напр: 45м, 10m, 1ч, 30с)...'
        };
    }

    if (!durationStr || !isValidTaskDuration(durationStr)) {
        return {
            response: `❌ Неверный формат времени${durationStr ? ` "${durationStr}"` : ''}. Введите длительность (например: \`45м\`, \`10m\`, \`1ч\`, \`30с\`).`,
            style: 'output-error',
            commandSteps: [activeBase, taskName, 'in building', buildingQuery],
            nextStepLabel: 'time',
            inputValue: '',
            inputPlaceholder: 'time: длительность (напр: 45м, 10m, 1ч, 30с)...'
        };
    }

    return await modifyTaskInBuilding(currentUser.id, buildingQuery, taskName, durationStr, 'add');
}

// 2. Удаление задачи: Del task / Delete task (пошагово: with name -> in building; поддержка 1 строки)
async function handleDeleteTask(parameters, options = {}) {
    const currentUser = await fetchCurrentUser();
    if (!currentUser) return { response: t('not_authorized'), style: 'output-error' };

    const rawArgsStr = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
    const matchedCmd = String((parameters && parameters.matchedCmd) || 'delete task').trim().toLowerCase();
    const baseCmd = matchedCmd || 'delete task';

    const stripTaskKw = (str) => String(str || '')
        .replace(/^(?:with\s+name|task\s+name|name|название)\s*:?\s+/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();
    const stripBuildingKw = (str) => String(str || '')
        .replace(/^(?:in\s+building|in\s+the\s+building|of\s+building|building\s+name|building|в\s+постройке|из\s+постройки|постройка)\s*:?\s+/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();

    if (!(options && options.fromTwoStepBar)) {
        if (rawArgsStr) {
            const explicitDel = rawArgsStr.match(/^(?:with\s+name\s+)?(.+?)\s+(?:in\s+building|in\s+the\s+building|of\s+building|from\s+building|в\s+постройке|из\s+постройки)\s+(.+)$/i);
            if (explicitDel) {
                const tName = stripTaskKw(explicitDel[1]);
                const bQuery = stripBuildingKw(explicitDel[2]);
                if (tName && bQuery) {
                    return await modifyTaskInBuilding(currentUser.id, bQuery, tName, null, 'del');
                }
            }
            return rejectInlineParamsError(
                baseCmd,
                'Отнести на кухню in building Таблетки',
                '💡 Либо пошагово: `delete task` ➔ название задачи ➔ постройка.'
            );
        }
        return {
            response: '🗑️ Режим удаления задачи (Шаг 1/2 — Название задачи).\nВведите название задачи (например: `Отнести на кухню`) — парсер сам подставит `with name` и `in building` — и нажмите Enter (или ✕ для отмены).',
            style: 'output-info',
            commandSteps: [baseCmd],
            nextStepLabel: 'with name',
            inputValue: '',
            inputPlaceholder: 'with name: название задачи (напр: Отнести на кухню)...'
        };
    }

    const steps = (Array.isArray(options.pendingSteps) && options.pendingSteps.length > 0)
        ? options.pendingSteps
        : [baseCmd];
    const activeBase = steps[0] || baseCmd;
    const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgsStr).trim();

    if (steps.length === 1) {
        const inlineExplicit = payload.match(/^(?:with\s+name\s+)?(.+?)\s+(?:in\s+building|in\s+the\s+building|of\s+building|from\s+building|в\s+постройке|из\s+постройки)\s+(.+)$/i);
        if (inlineExplicit) {
            const tName = stripTaskKw(inlineExplicit[1]);
            const bQuery = stripBuildingKw(inlineExplicit[2]);
            if (tName && bQuery) {
                return await modifyTaskInBuilding(currentUser.id, bQuery, tName, null, 'del');
            }
        }

        const taskName = stripTaskKw(payload);
        if (!taskName) {
            return {
                response: '⚠️ Введите название задачи (например: `Отнести на кухню`).',
                style: 'output-error',
                commandSteps: [activeBase],
                nextStepLabel: 'with name',
                inputValue: '',
                inputPlaceholder: 'with name: название задачи (напр: Отнести на кухню)...'
            };
        }

        // Обратная совместимость: если ввели в одну строку "<Постройка> <Задача>" и первое слово совпадает с постройкой
        const tokens = tokenizeTaskPayload(taskName);
        if (tokens.length >= 2) {
            const lookup = await findBuildingMatch(currentUser.id, tokens[0]);
            if (lookup.ok) {
                const candidateTask = tokens.slice(1).join(' ').trim();
                if (candidateTask) {
                    return await modifyTaskInBuilding(currentUser.id, lookup.buildingName || tokens[0], candidateTask, null, 'del');
                }
            }
        }

        return {
            response: `🗑️ Задача: **${taskName}** ➔ парсер добавил \`in building\`.\n🏭 Шаг 2/2: введите название постройки (например: \`Таблетки\` или \`Печь\`) и нажмите Enter.`,
            style: 'output-info',
            isHtml: true,
            commandSteps: [activeBase, taskName, 'in building'],
            nextStepLabel: 'in building',
            inputValue: '',
            inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
        };
    }

    if (steps.length === 2) {
        const lower = payload.toLowerCase();
        if (['in building', 'in the building', 'of building', 'building', 'в постройке'].includes(lower)) {
            return {
                response: '🏭 Введите название постройки (например: `Таблетки` или `Печь`).',
                style: 'output-info',
                commandSteps: [activeBase, steps[1], 'in building'],
                nextStepLabel: 'in building',
                inputValue: '',
                inputPlaceholder: 'in building: название постройки (напр: Таблетки или Печь)...'
            };
        }
        const buildingQuery = stripBuildingKw(payload);
        if (!buildingQuery) {
            return {
                response: '⚠️ Введите название постройки (например: `Таблетки` или `Печь`).',
                style: 'output-error',
                commandSteps: [activeBase, steps[1], 'in building'],
                nextStepLabel: 'in building',
                inputValue: '',
                inputPlaceholder: 'in building: название постройки...'
            };
        }
        return await modifyTaskInBuilding(currentUser.id, buildingQuery, steps[1], null, 'del');
    }

    const taskName = steps[1];
    const buildingQuery = stripBuildingKw(payload);
    if (!taskName || !buildingQuery) {
        return {
            response: '❌ Укажите название задачи и постройку (например: `Отнести на кухню` ➔ `Таблетки`).',
            style: 'output-error',
            commandSteps: [activeBase, taskName || '', 'in building'].filter(Boolean),
            nextStepLabel: 'in building',
            inputValue: '',
            inputPlaceholder: 'in building: название постройки...'
        };
    }

    return await modifyTaskInBuilding(currentUser.id, buildingQuery, taskName, null, 'del');
}

// 3. Список задач: Show tasks (0 параметров) или Show building tasks (2 этапа)
async function handleShowTasks(parameters, options = {}, forceFilterMode = false) {
    const currentUser = await fetchCurrentUser();
    if (!currentUser) return { response: t('not_authorized'), style: 'output-error' };

    const rawArgs = parameters.args || [];
    const filterBuilding = rawArgs.filter(w => !['show', 'list', 'task', 'tasks', 'building', 'for', 'задачи', 'задача', 'завдання', 'показать', 'filter', 'find'].includes(w.toLowerCase())).join(' ').trim();

    if (!(options && options.fromTwoStepBar)) {
        if (filterBuilding) {
            return rejectInlineParamsError('show building tasks', 'Печь', '💡 Для просмотра всех задач без фильтра введите просто `show tasks`.');
        }
        if (forceFilterMode) {
            return {
                response: '📋 Фильтр задач по постройке: введите название постройки (например: `Печь`) и нажмите Enter (или ✕ для отмены).',
                style: 'output-info',
                commandPrefix: 'show building tasks',
                inputValue: '',
                inputPlaceholder: 'Название постройки (напр: Печь)...'
            };
        }
    }

    if (forceFilterMode && !filterBuilding) {
        return { response: '❌ Укажите название постройки для фильтрации (например: `Печь`).', style: 'output-error' };
    }

    if (currentUser.isGuest) {
        const buildings = typeof getDemoBuildings === 'function' ? getDemoBuildings() : [];
        let list = buildings;
        if (filterBuilding) {
            list = buildings.filter(b => b.building_name.toLowerCase().includes(filterBuilding.toLowerCase()));
        }

        if (list.length === 0) {
            return { response: `❌ Постройка "${filterBuilding}" не найдена.`, style: 'output-error' };
        }

        let resp = '📋 Задачи в постройках (Демо/Offline):\n';
        list.forEach(b => {
            resp += `\n[Очередь #${b.queue_group_id}] **${b.building_name}**:\n`;
            if (b.tasks && b.tasks.length > 0) {
                b.tasks.forEach(t => {
                    const cRule = (window.TaskLaunchCosts && typeof window.TaskLaunchCosts.getRule === 'function')
                        ? window.TaskLaunchCosts.getRule(t.name, b.building_name)
                        : null;
                    const costText = cRule ? ` [при запуске: ${window.TaskLaunchCosts.formatCostText(cRule)}]` : '';
                    resp += `  • ${t.name} (${t.duration} сек)${costText}\n`;
                });
            } else {
                resp += `  • (нет задач — добавьте пошагово через \`add task\`)\n`;
            }
        });
        return { response: resp, style: 'output-info', isHtml: true };
    }

    try {
        let query = window.supabaseClient
            .from('terminal_buildings')
            .select('*')
            .eq('created_by', currentUser.id)
            .order('queue_group_id', { ascending: true });

        if (filterBuilding) {
            query = query.ilike('building_name', `%${filterBuilding}%`);
        }

        const { data, error } = await query;
        if (error) throw error;

        if (!data || data.length === 0) {
            return { response: '📋 Задачи не найдены. Создайте первую: `add task` (пошагово).', style: 'output-info' };
        }

        let resp = '📋 Задачи в ваших постройках:\n';
        data.forEach(b => {
            resp += `\n[Очередь #${b.queue_group_id}] **${b.building_name}**:\n`;
            if (b.tasks && b.tasks.length > 0) {
                b.tasks.forEach(t => {
                    const cRule = (window.TaskLaunchCosts && typeof window.TaskLaunchCosts.getRule === 'function')
                        ? window.TaskLaunchCosts.getRule(t.name, b.building_name)
                        : null;
                    const costText = cRule ? ` [при запуске: ${window.TaskLaunchCosts.formatCostText(cRule)}]` : '';
                    resp += `  • ${t.name} (${t.duration} сек)${costText}\n`;
                });
            } else {
                resp += `  • (нет задач — добавьте пошагово через \`add task\`)\n`;
            }
        });
        return { response: resp, style: 'output-info', isHtml: true };
    } catch (err) {
        return { response: '❌ Ошибка загрузки задач: ' + err.message, style: 'output-error' };
    }
}

async function modifyTaskInBuilding(userId, buildingQuery, taskName, durationStr, action) {
    try {
        if (userId === 'guest') {
            const buildings = typeof getDemoBuildings === 'function' ? getDemoBuildings() : [];
            const qLower = buildingQuery.trim().toLowerCase();
            const targetBuilding = buildings.find(b => b.building_name.trim().toLowerCase() === qLower)
                || buildings.find(b => b.building_name.toLowerCase().includes(qLower));
            if (!targetBuilding) {
                return { response: `❌ Постройка "${buildingQuery}" не найдена. Доступны: Печь, Кухня, Лесопилка.`, style: 'output-error' };
            }
            if (action === 'add') {
                const durationSeconds = parseTaskDuration(durationStr);
                targetBuilding.tasks = targetBuilding.tasks || [];
                const exist = targetBuilding.tasks.find(t => t.name.toLowerCase() === taskName.toLowerCase());
                if (exist) {
                    exist.duration = durationSeconds;
                } else {
                    targetBuilding.tasks.push({ name: taskName, duration: durationSeconds });
                }
                if (typeof saveDemoBuildings === 'function') saveDemoBuildings(buildings);
                return { response: `🟢 Задача "${taskName}" (${durationStr}) добавлена в "${targetBuilding.building_name}"!`, style: 'output-success' };
            } else if (action === 'del') {
                targetBuilding.tasks = (targetBuilding.tasks || []).filter(t => t.name.toLowerCase() !== taskName.toLowerCase());
                if (typeof saveDemoBuildings === 'function') saveDemoBuildings(buildings);
                return { response: `🗑️ Задача "${taskName}" удалена из постройки "${targetBuilding.building_name}".`, style: 'output-success' };
            }
        }

        const { data: buildings, error: fetchErr } = await window.supabaseClient
            .from('terminal_buildings')
            .select('*')
            .eq('created_by', userId)
            .ilike('building_name', buildingQuery.trim());

        if (fetchErr) throw fetchErr;

        if (!buildings || buildings.length === 0) {
            return {
                response: `❌ Ошибка: Постройка с именем "${buildingQuery}" не найдена в базе!\nПроверьте точное название через команду \`show buildings\`.`,
                style: 'output-error'
            };
        }

        const prevSnapshots = buildings.map(b => ({
            id: b.id,
            tasks: JSON.parse(JSON.stringify(b.tasks || []))
        }));

        if (action === 'add') {
            const durationSeconds = parseTaskDuration(durationStr);

            for (const building of buildings) {
                let tasks = JSON.parse(JSON.stringify(building.tasks || []));
                const existingIdx = tasks.findIndex(t => t.name.toLowerCase() === taskName.toLowerCase());

                if (existingIdx !== -1) {
                    tasks[existingIdx].duration = durationSeconds;
                } else {
                    tasks.push({ name: taskName, duration: durationSeconds });
                }

                const { error: updateErr } = await window.supabaseClient
                    .from('terminal_buildings')
                    .update({ tasks: tasks, updated_at: new Date().toISOString() })
                    .eq('id', building.id);

                if (updateErr) throw updateErr;

                await window.supabaseClient
                    .from('timer_templates')
                    .upsert([{
                        name: taskName,
                        duration_seconds: durationSeconds,
                        created_by: userId
                    }], { onConflict: 'name,created_by' });
            }

            return {
                response: `🟢 Задача "${taskName}" (${durationStr}) успешно закреплена за постройкой "${buildings[0].building_name}" (Очередь #${buildings[0].queue_group_id})!`,
                style: 'output-success',
                undoAction: {
                    type: 'supabase_restore_building_tasks',
                    snapshots: prevSnapshots,
                    description: `добавление задачи "${taskName}" в "${buildings[0].building_name}"`
                }
            };
        } else if (action === 'del') {
            for (const building of buildings) {
                let tasks = JSON.parse(JSON.stringify(building.tasks || []));
                tasks = tasks.filter(t => t.name.toLowerCase() !== taskName.toLowerCase());

                const { error: updateErr } = await window.supabaseClient
                    .from('terminal_buildings')
                    .update({ tasks: tasks, updated_at: new Date().toISOString() })
                    .eq('id', building.id);

                if (updateErr) throw updateErr;
            }

            return {
                response: `🗑️ Задача "${taskName}" удалена из постройки "${buildingQuery}".`,
                style: 'output-success',
                undoAction: {
                    type: 'supabase_restore_building_tasks',
                    snapshots: prevSnapshots,
                    description: `удаление задачи "${taskName}" из "${buildings[0].building_name}"`
                }
            };
        }
    } catch (err) {
        return { response: '❌ Ошибка: ' + err.message, style: 'output-error' };
    }
}

CommandRegistry.register({
    names: ['add task', 'create task', 'task add', 'tasks add', 'добавить задачу', 'создать задачу', 'додати завдання', 'створити завдання'],
    description: 'Закрепить задачу за постройкой (пошагово: with name ➔ in building ➔ time)',
    usage: 'add task -> with name <Задача> -> in building <Постройка> -> <Время>',
    category: '🏭 Постройки',
    handler: handleAddTask
});

CommandRegistry.register({
    names: ['show tasks', 'list tasks', 'tasks', 'task', 'task show', 'tasks show', 'задачи', 'задача', 'завдання', 'показать задачи', 'список задач'],
    description: 'Список задач во всех постройках',
    usage: 'show tasks | show building tasks -> <Постройка>',
    category: '🏭 Постройки',
    handler: async (parameters, options = {}) => {
        const fullText = (parameters.args || []).join(' ').toLowerCase();
        if (fullText.includes('add') || fullText.includes('добавить') || fullText.includes('создать')) {
            return await handleAddTask(parameters, options);
        }
        if (fullText.includes('del') || fullText.includes('delete') || fullText.includes('удалить') || fullText.includes('rm')) {
            return await handleDeleteTask(parameters, options);
        }
        return await handleShowTasks(parameters, options, false);
    }
});

CommandRegistry.register({
    names: ['show building tasks', 'filter tasks', 'find tasks', 'задачи постройки'],
    description: 'Задачи конкретной постройки (строго в 2 этапа)',
    usage: 'show building tasks -> <Постройка>',
    category: '🏭 Постройки',
    handler: async (parameters, options = {}) => {
        return await handleShowTasks(parameters, options, true);
    }
});

CommandRegistry.register({
    names: ['del task', 'delete task', 'remove task', 'task del', 'tasks del', 'task delete', 'удалить задачу', 'видалити завдання'],
    description: 'Удалить задачу из постройки (пошагово: with name ➔ in building)',
    usage: 'delete task -> with name <Задача> -> in building <Постройка>',
    category: '🏭 Постройки',
    handler: handleDeleteTask
});
