// commands/houses.js — строго поэтапное создание Домов, Комнат и Предметов (привязка к аккаунту)

(function () {
    async function requireAuthedUserForHouses() {
        const user = typeof fetchCurrentUser === 'function' ? await fetchCurrentUser(true) : null;
        if (!user || user.isGuest || !user.id || user.id === 'guest') {
            return {
                user: null,
                error: {
                    response: '🔒 Управление Домами доступно только авторизованным пользователям. Выполните вход через Google (команда `login`).',
                    style: 'output-error'
                }
            };
        }
        return { user, error: null };
    }

    async function requireAdminForHouses() {
        const { user, error } = await requireAuthedUserForHouses();
        if (error) return { user: null, error };
        const isAdmin = typeof window.isAdminUser === 'function'
            ? window.isAdminUser(user)
            : (['root', 'support', 'admin'].includes(String(user.role || '').toLowerCase()));
        if (!isAdmin) {
            return {
                user: null,
                error: {
                    response: '🔒 Смена комнат местами и финализация дома — привилегия администраторов.',
                    style: 'output-error'
                }
            };
        }
        return { user, error: null };
    }

    function formatHousesSummary(user) {
        const list = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
        if (!list.length) return 'у вас пока нет домов';
        return list.map(h => `\`${h.number || h.id}\` (${h.name})`).join(', ');
    }

    function formatRoomsSummary(house) {
        if (!house) return 'нет комнат';
        const rooms = Array.isArray(house.rooms) ? house.rooms : [];
        if (rooms.length === 0) {
            return house.builtin ? '`kitchen`, `hall`, `room`, `corridor`' : 'комнат пока нет';
        }
        return rooms.map((r, i) => `${i + 1}: \`${r.name}\``).join(', ');
    }

    function isKeywordStep(payload, acceptedList) {
        const clean = String(payload || '').trim().toLowerCase().replace(/[:.!]+$/g, '').replace(/\s+/g, ' ');
        return acceptedList.includes(clean);
    }

    // 1. Add house / add home (2 этапа: 1: Add house -> 2: <номер или название>)
    CommandRegistry.register({
        names: ['add house', 'add home', 'create house', 'create home', 'new house', 'new home', 'добавить дом', 'додати дім', 'додати будинок'],
        description: 'Создать новый Дом для текущего аккаунта (строго в 2 этапа: Add house ➔ номер/название)',
        category: 'House',
        usage: 'Add house -> 2',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'Add house').trim();
            const baseLabel = matchedCmd.toLowerCase().includes('home') ? 'add home' : 'Add house';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: `⚠️ Команда \`${baseLabel}\` выполняется строго поэтапно (без параметров в одной строке)!\n1️⃣ Этап 1: введите \`${baseLabel}\`\n2️⃣ Этап 2: введите номер или название дома (например: \`2\` или \`Дача\`).`,
                        style: 'output-error'
                    };
                }
                return {
                    response: `🏠 ${baseLabel} (Этап 1/2): введите номер или название нового дома (например: \`2\` или \`House_name\`) и нажмите Enter или ✅.`,
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/2: номер или название дома (напр: 2)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (!payload) {
                return {
                    response: '⚠️ Введите номер или название нового дома (например: `2`).',
                    style: 'output-error',
                    commandSteps: [steps[0] || baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/2: номер или название дома...'
                };
            }

            try {
                const res = await window.UserHousesSync.addHouse(user, payload);
                const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально (отправится в БД при подключении).';
                return {
                    response: `✅ Создан новый пустой дом "${res.house.name}" (адрес: ${res.house.url}) для аккаунта ${user.email}.\n${syncText}\n💡 Следующий шаг: \`Add room\` ➔ название комнаты (напр: \`kitchen\`) ➔ \`to house\` ➔ \`${res.house.number || res.house.name}\`.`,
                    style: 'output-success'
                };
            } catch (err) {
                return {
                    response: '❌ ' + (err && err.message ? err.message : String(err)),
                    style: 'output-error'
                };
            }
        }
    });

    function extractRoomLayoutOptsFromText(raw) {
        let text = String(raw || '').trim();
        let w = null;
        let h = null;
        let col = null;
        let row = null;
        const sizeMatch = text.match(/\b(?:with\s+)?size\s+(\d+)\s*[*xх×]\s*(\d+)\b/i);
        if (sizeMatch) {
            w = parseInt(sizeMatch[1], 10);
            h = parseInt(sizeMatch[2], 10);
            text = (text.slice(0, sizeMatch.index) + ' ' + text.slice(sizeMatch.index + sizeMatch[0].length)).trim();
        }
        const atMatch = text.match(/\bat\s+(\d+)\s*[,;:\s]\s*(\d+)\b/i);
        if (atMatch) {
            col = parseInt(atMatch[1], 10);
            row = parseInt(atMatch[2], 10);
            text = (text.slice(0, atMatch.index) + ' ' + text.slice(atMatch.index + atMatch[0].length)).trim();
        }
        return { cleanName: text.replace(/\s+/g, ' ').trim(), w, h, col, row };
    }

    // 2. Add room (пошагово или 1 строка: Add room -> kitchen [with size WxH] [at col,row] -> to house -> 2/House_name)
    CommandRegistry.register({
        names: ['add room', 'create room', 'new room', 'добавить комнату', 'додати кімнату'],
        description: 'Добавить комнату любого размера (WxH, напр: 8x6) в дом: Add room ➔ имя [with size WxH] [at col,row] ➔ to house ➔ дом',
        category: 'House',
        usage: 'Add room kitchen with size 8x6 at 0,0 to house Дом 1',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'Add room';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeAddRoom = async (roomNameInput, houseRefInput, opts = {}) => {
                const cleanRoom = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(roomNameInput || '').trim())
                    : String(roomNameInput || '').trim();
                const cleanHouse = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(houseRefInput || '').trim())
                    : String(houseRefInput || '').trim();
                if (!cleanRoom) {
                    return { response: '⚠️ Укажите название комнаты (например: `kitchen`).', style: 'output-error' };
                }
                if (!cleanHouse) {
                    return { response: `⚠️ Укажите номер или название дома (доступны: ${formatHousesSummary(user)}).`, style: 'output-error' };
                }
                try {
                    const res = await window.UserHousesSync.addRoom(user, cleanRoom, cleanHouse, opts);
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально (отправится в БД при подключении).';
                    return {
                        response: `✅ Комната "${res.room.name}" (${res.room.w}×${res.room.h}, поз. ${res.room.col},${res.room.row}) добавлена в "${res.house.name}" (всего комнат: ${res.house.rooms.length}).\n${syncText}\n💡 Добавить предмет: \`add thing\` ➔ \`desk\` ➔ \`${res.room.name}\` ➔ \`${res.house.number || res.house.name}\` ➔ \`2\`.`,
                        style: 'output-success'
                    };
                } catch (err) {
                    const msg = err && err.message ? err.message : String(err);
                    return {
                        response: `❌ ${msg}\nДоступные дома: ${formatHousesSummary(user)}`,
                        style: 'output-error'
                    };
                }
            };

            // Однострочный режим: Add room Балкон [with size 4x5] [at 8,8] to house Дом 1
            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const houseSep = rawArgs.match(/^(.*?)\s+(?:to|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                if (!houseSep) {
                    return {
                        response: '⚠️ Укажите дом через `to house`.\nПример: `Add room Балкон with size 4x5 at 13,0 to house Дом 1`\nИли введите просто `Add room` для пошагового ввода.',
                        style: 'output-error'
                    };
                }
                const extracted = extractRoomLayoutOptsFromText(houseSep[1]);
                return await executeAddRoom(extracted.cleanName, houseSep[2], {
                    ...(extracted.w ? { w: extracted.w, h: extracted.h } : {}),
                    ...(Number.isInteger(extracted.col) ? { col: extracted.col, row: extracted.row } : {})
                });
            }

            if (!options || !options.fromTwoStepBar) {
                return {
                    response: '🚪 Add room (Этап 1): введите название новой комнаты (можно с `with size WxH` и `at col,row`, напр: `Балкон` или `Балкон with size 5x4 at 10,7`) и нажмите Enter или ✅.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'room',
                    inputValue: '',
                    inputPlaceholder: 'room: название (напр: Балкон или kitchen)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            const cleanVal = (typeof window.stripLeadingValidArticle === 'function')
                ? window.stripLeadingValidArticle(payload)
                : payload;

            // Этап 2 -> получили название комнаты -> парсер сам подставляет `to house`
            if (steps.length === 1) {
                if (!cleanVal) {
                    return {
                        response: '⚠️ Введите название комнаты (например: `kitchen`).',
                        style: 'output-error',
                        commandSteps: [steps[0] || baseLabel],
                        nextStepLabel: 'room',
                        inputValue: '',
                        inputPlaceholder: 'room: название комнаты (напр: kitchen)...'
                    };
                }
                return {
                    response: `🚪 Комната: "${cleanVal}" ➔ парсер добавил \`to house\`.\n🏠 Следующий шаг: введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [steps[0] || baseLabel, cleanVal, 'to house'],
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома (напр: Дом 1)...'
                };
            }

            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            // Поддержка ручного ввода модификаторов size / at перед домом
            if (lastChip === 'to house' && /^with\s+size\s+(\d+)\s*[*xх×]\s*(\d+)$/i.test(cleanVal)) {
                const m = cleanVal.match(/^with\s+size\s+(.+)$/i);
                const basePart = steps.slice(0, -1);
                return {
                    response: `📐 Размер комнаты: ${m[1].trim()}.\n🏠 Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...basePart, 'with size', m[1].trim(), 'to house'],
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома...'
                };
            }
            if (lastChip === 'to house' && /^at\s+(\d+\s*[,;:\s]\s*\d+)$/i.test(cleanVal)) {
                const m = cleanVal.match(/^at\s+(.+)$/i);
                const basePart = steps.slice(0, -1);
                return {
                    response: `📍 Позиция комнаты: ${m[1].trim()}.\n🏠 Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...basePart, 'at', m[1].trim(), 'to house'],
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома...'
                };
            }
            if (lastChip === 'to house' && isKeywordStep(payload, ['to house', 'to home', 'in house', 'in home', 'в дом', 'до дому', 'до будинку'])) {
                return {
                    response: `🏠 Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: steps,
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома (напр: 2)...'
                };
            }

            // Совместимость, если ключ передан вручную без автоподстановки
            if (steps.length === 2) {
                if (!isKeywordStep(payload, ['to house', 'to home', 'в дом', 'до дому', 'до будинку'])) {
                    return {
                        response: `⚠️ Введите \`to house\` (для комнаты "${steps[1]}").`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'to house',
                        inputValue: '',
                        inputPlaceholder: 'Введите to house...'
                    };
                }
                return {
                    response: `🏠 Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [steps[0], steps[1], 'to house'],
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома (напр: 2)...'
                };
            }

            // Финал -> создаём комнату в выбранном доме
            const extracted = extractRoomLayoutOptsFromText(String(steps[1] || ''));
            let finalW = extracted.w;
            let finalH = extracted.h;
            let finalCol = extracted.col;
            let finalRow = extracted.row;
            for (let i = 2; i < steps.length - 1; i++) {
                const k = String(steps[i] || '').toLowerCase();
                if (k === 'with size' && steps[i + 1]) {
                    const sm = String(steps[i + 1]).match(/^(\d+)\s*[*xх×]\s*(\d+)$/i);
                    if (sm) { finalW = parseInt(sm[1], 10); finalH = parseInt(sm[2], 10); }
                } else if (k === 'at' && steps[i + 1]) {
                    const cm = parseMoveCoords(steps[i + 1]);
                    if (cm) { finalCol = cm.col; finalRow = cm.row; }
                }
            }
            if (!cleanVal) {
                return {
                    response: `⚠️ Укажите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-error',
                    commandSteps: steps,
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома...'
                };
            }

            const finalRes = await executeAddRoom(extracted.cleanName, cleanVal, {
                ...(finalW ? { w: finalW, h: finalH } : {}),
                ...(Number.isInteger(finalCol) ? { col: finalCol, row: finalRow } : {})
            });
            if (finalRes.style === 'output-error') {
                return {
                    ...finalRes,
                    commandSteps: steps,
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: номер или название дома...'
                };
            }
            return finalRes;
        }
    });

    function parseAddThingOneLine(rawArgs) {
        const str = String(rawArgs || '').trim();
        if (!str) return null;
        const m = str.match(/^(.*?)\s+(?:to|in)\s+(?:the\s+)?room\s+(.*?)\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
        if (!m) return null;
        let thingPart = m[1].trim();
        const roomRef = m[2].trim();
        let housePart = m[3].trim();
        let sizeInput = null;
        const sizeMatch = thingPart.match(/^(.*?)\s+(?:with\s+)?size\s+([1-9]|1[0-6])\s*[*xх×]\s*([1-9]|1[0-6])\s*$/i);
        if (sizeMatch) {
            thingPart = sizeMatch[1].trim();
            sizeInput = `${sizeMatch[2]}x${sizeMatch[3]}`;
        }
        let queueInput = 0;
        const qMatch = housePart.match(/^(.*?)\s+(?:with\s+queue(?:\s+id)?|queue(?:\s+id)?)\s+([^\s]+)\s*$/i);
        if (qMatch) {
            housePart = qMatch[1].trim();
            queueInput = qMatch[2].trim();
        }
        return { thingName: thingPart, sizeInput, roomRef, houseRef: housePart, queueInput };
    }

    // 3. Add thing (парсер сам подставляет with size, to room, of house, with queue id)
    CommandRegistry.register({
        names: ['add thing', 'add item', 'add furniture', 'new thing', 'добавить предмет', 'добавить вещь', 'додати річ', 'додати предмет'],
        description: 'Добавить предмет в комнату дома (пошагово или одной строкой): Add thing <предмет> [with size WxH] to room <комната> of house <дом> [with queue id <номер>]',
        category: 'House',
        usage: 'add thing Кровать with size 2x4 to room Спальня of house Дом 1 with queue id 0',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'add thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeAddThing = async ({ thingName, sizeInput, roomRef, houseRef, queueInput }) => {
                const cleanThing = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(thingName || '').trim())
                    : String(thingName || '').trim();
                const cleanRoom = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(roomRef || '').trim())
                    : String(roomRef || '').trim();
                const cleanHouse = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(houseRef || '').trim())
                    : String(houseRef || '').trim();
                const cleanQRaw = String(queueInput === undefined || queueInput === null ? '0' : queueInput)
                    .trim()
                    .replace(/^(?:with\s+)?queue(?:\s+id)?\s+/i, '')
                    .trim();
                const lowerQ = cleanQRaw.toLowerCase();
                let queueNum = 0;
                if (lowerQ && !['0', '-', 'none', 'нет', 'без', 'skip', 'пропустить'].includes(lowerQ)) {
                    if (!/^\d+$/.test(cleanQRaw)) {
                        return {
                            response: '⚠️ Укажите числовой номер очереди (например: `2`) или `0` / `-` если без очереди.',
                            style: 'output-error'
                        };
                    }
                    queueNum = parseInt(cleanQRaw, 10) || 0;
                }
                const cleanSize = (sizeInput && !['-', 'default', 'skip', 'по умолчанию', 'авто'].includes(String(sizeInput).trim().toLowerCase()))
                    ? String(sizeInput).replace(/^(?:with\s+)?size\s+/i, '').trim()
                    : null;

                try {
                    const res = await window.UserHousesSync.addThing(
                        user,
                        cleanThing,
                        cleanRoom,
                        cleanHouse,
                        queueNum,
                        cleanSize ? { sizeInput: cleanSize } : {}
                    );
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально (отправится в БД при подключении).';
                    const qText = queueNum > 0 ? `with queue id #${queueNum}` : 'без очереди';
                    const colorText = res.thing.color ? `, цвет: ${res.thing.color}` : '';
                    const shapeText = res.thing.shape && res.thing.shape !== 'rect' ? `, форма: ${res.thing.shape}` : '';
                    const doorText = Math.min(res.thing.w, res.thing.h) <= 2 ? 'проходит в двери (≤ 2 пл.)' : 'не проходит в двери (> 2 пл.)';
                    return {
                        response: `✅ Предмет "${res.thing.name}" (${res.thing.w}×${res.thing.h}${colorText}${shapeText}, ${qText}, ${doorText}) размещён в комнате "${res.room.name}" дома "${res.house.name}" (коорд. ${res.thing.col},${res.thing.row}, ID: \`${res.thing.id}\`).\n${syncText}\n💡 Изменить позже: \`make size of thing\`, \`color thing\`, \`add link\`.`,
                        style: 'output-success'
                    };
                } catch (err) {
                    return {
                        response: '❌ ' + (err && err.message ? err.message : String(err)),
                        style: 'output-error'
                    };
                }
            };

            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const parsedOne = parseAddThingOneLine(rawArgs);
                if (!parsedOne || !parsedOne.thingName || !parsedOne.roomRef || !parsedOne.houseRef) {
                    return {
                        response: '⚠️ Формат в одну строку:\n`Add thing <предмет> [with size 2x2] to room <комната> of house <дом> [with queue id <номер>]`\nЛибо введите просто `add thing` для пошагового ввода.',
                        style: 'output-error'
                    };
                }
                return await executeAddThing(parsedOne);
            }

            if (!options || !options.fromTwoStepBar) {
                return {
                    response: '🪑 add thing (Шаг 1): введите название предмета (например: `Комод`, `Умывальник`, `Кровать`, `table brown`). Ключевые слова `with size`, `to room`, `of house`, `with queue id` парсер подставит автоматически.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'thing',
                    inputValue: '',
                    inputPlaceholder: 'thing: название (напр: Кровать или Комод)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
            const cleanPayload = (typeof window.stripLeadingValidArticle === 'function')
                ? window.stripLeadingValidArticle(payload)
                : payload;
            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            // Шаг после `add thing`: название предмета -> парсер подставляет `with size`
            if (steps.length === 1) {
                if (!cleanPayload) {
                    return {
                        response: '⚠️ Введите название предмета (например: `table brown` или `Комод`).',
                        style: 'output-error',
                        commandSteps: [steps[0] || baseLabel],
                        nextStepLabel: 'thing',
                        inputValue: '',
                        inputPlaceholder: 'thing: название предмета...'
                    };
                }
                const inlineSizeMatch = cleanPayload.match(/^(.*?)\s+(?:with\s+)?size\s+([1-9]|1[0-6])\s*[*xх×]\s*([1-9]|1[0-6])\s*$/i);
                if (inlineSizeMatch) {
                    const cleanName = inlineSizeMatch[1].trim();
                    const sz = `${inlineSizeMatch[2]}x${inlineSizeMatch[3]}`;
                    return {
                        response: `🪑 Предмет: "${cleanName}" (${sz}) ➔ парсер добавил \`to room\`.\n🚪 Введите название или номер комнаты.`,
                        style: 'output-info',
                        commandSteps: [steps[0] || baseLabel, cleanName, 'with size', sz, 'to room'],
                        nextStepLabel: 'to room',
                        inputValue: '',
                        inputPlaceholder: 'to room: комната (напр: Спальня или kitchen)...'
                    };
                }
                return {
                    response: `🪑 Предмет: "${cleanPayload}" ➔ парсер добавил \`with size\`.\n📐 Введите размер \`XxY\` (от 1 до 16, напр: \`2x2\`, \`2x4\`) или \`-\` / \`skip\` для размера по умолчанию.`,
                    style: 'output-info',
                    commandSteps: [steps[0] || baseLabel, cleanPayload, 'with size'],
                    nextStepLabel: 'with size',
                    inputValue: '',
                    inputPlaceholder: 'with size: размер (напр: 2x2 или -)...'
                };
            }

            // Обработка этапа `with size`
            if (lastChip === 'with size') {
                if (isKeywordStep(payload, ['with size', 'size', 'размер'])) {
                    return {
                        response: '📐 Введите размер `XxY` (напр: `2x2`, `2x4`) или `-` для размера по умолчанию.',
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'with size',
                        inputValue: '',
                        inputPlaceholder: 'with size: размер (напр: 2x2 или -)...'
                    };
                }
                if (isKeywordStep(payload, ['to room', 'in room', 'in the room', 'в комнату', 'до кімнати'])) {
                    return {
                        response: '🚪 Введите название или номер комнаты (например: `kitchen` или `Спальня`).',
                        style: 'output-info',
                        commandSteps: [...steps, '-', 'to room'],
                        nextStepLabel: 'to room',
                        inputValue: '',
                        inputPlaceholder: 'to room: комната (напр: kitchen или 2)...'
                    };
                }
                const sizeStripped = cleanPayload.replace(/^(?:with\s+)?size\s+/i, '').trim();
                if (['-', '0', 'skip', 'default', 'auto', 'по умолчанию', 'авто', 'пропустить'].includes(sizeStripped.toLowerCase())) {
                    return {
                        response: '📐 Размер: по умолчанию ➔ парсер добавил `to room`.\n🚪 Введите название или номер комнаты (например: `kitchen` или `2`).',
                        style: 'output-info',
                        commandSteps: [...steps, '-', 'to room'],
                        nextStepLabel: 'to room',
                        inputValue: '',
                        inputPlaceholder: 'to room: комната (напр: kitchen или 2)...'
                    };
                }
                const parsedSz = window.UserHousesSync && window.UserHousesSync.parseThingShapeInput
                    ? window.UserHousesSync.parseThingShapeInput(sizeStripped)
                    : null;
                if (!parsedSz || parsedSz.w === null || parsedSz.h === null) {
                    return {
                        response: '⚠️ Укажите размер в формате `XxY` (от 1 до 16, напр: `2x2`, `2x4`) или `-` чтобы оставить размер по умолчанию.',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'with size',
                        inputValue: '',
                        inputPlaceholder: 'with size: размер (напр: 2x2 или -)...'
                    };
                }
                const normSize = `${parsedSz.w}x${parsedSz.h}`;
                return {
                    response: `📐 Размер: ${normSize} ➔ парсер добавил \`to room\`.\n🚪 Введите название или номер комнаты (например: \`kitchen\` или \`Спальня\`).`,
                    style: 'output-info',
                    commandSteps: [...steps, normSize, 'to room'],
                    nextStepLabel: 'to room',
                    inputValue: '',
                    inputPlaceholder: 'to room: комната (напр: kitchen или 2)...'
                };
            }

            // Обработка этапа `to room` (и старой цепочки steps.length === 2)
            if (lastChip === 'to room' || steps.length === 2) {
                if (steps.length === 2 && !isKeywordStep(payload, ['to room', 'in room', 'в комнату', 'до кімнати'])) {
                    return {
                        response: `⚠️ Введите \`to room\` (чтобы указать комнату для "${steps[1]}").`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'to room',
                        inputValue: '',
                        inputPlaceholder: 'Введите to room...'
                    };
                }
                if (isKeywordStep(payload, ['to room', 'in room', 'in the room', 'в комнату', 'до кімнати'])) {
                    return {
                        response: '🚪 Введите название или номер комнаты (например: `kitchen` или `2`).',
                        style: 'output-info',
                        commandSteps: lastChip === 'to room' ? steps : [...steps, 'to room'],
                        nextStepLabel: 'to room',
                        inputValue: '',
                        inputPlaceholder: 'to room: комната (напр: kitchen или 2)...'
                    };
                }
                if (!cleanPayload) {
                    return {
                        response: '⚠️ Введите название или номер комнаты (например: `kitchen` или `2`).',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'to room',
                        inputValue: '',
                        inputPlaceholder: 'to room: комната (напр: kitchen или 2)...'
                    };
                }
                return {
                    response: `🚪 Комната: "${cleanPayload}" ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanPayload, 'of house'],
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: 'of house: номер или название дома (напр: Дом 1)...'
                };
            }

            // Извлечение уже введённых частей по ключевым меткам
            const findValAfterKeyword = (kw) => {
                const idx = steps.findIndex(s => String(s || '').trim().toLowerCase() === kw);
                return (idx !== -1 && idx + 1 < steps.length) ? steps[idx + 1] : '';
            };

            // Обработка этапа `of house`
            if (lastChip === 'of house') {
                if (isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'to house', 'дома', 'из дома', 'в доме', 'будинку'])) {
                    return {
                        response: `🏠 Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: номер или название дома (напр: Дом 1)...'
                    };
                }
                if (!cleanPayload) {
                    return {
                        response: `⚠️ Введите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: номер или название дома...'
                    };
                }
                const targetHouse = window.UserHousesSync ? window.UserHousesSync.findHouse(user, cleanPayload) : null;
                if (!targetHouse) {
                    return {
                        response: `❌ Дом "${cleanPayload}" не найден в вашем аккаунте. Доступны: ${formatHousesSummary(user)}.`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: номер или название дома...'
                    };
                }
                const roomRefSoFar = findValAfterKeyword('to room') || steps[3];
                const targetRoom = window.UserHousesSync.findRoom(targetHouse, roomRefSoFar);
                if (!targetRoom) {
                    return {
                        response: `❌ Комната "${roomRefSoFar}" не найдена в "${targetHouse.name}" (${formatRoomsSummary(targetHouse)}).\nСначала создайте её командой \`Add room\`, или нажмите ✕ на шаге комнаты.`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'Другой дом...'
                    };
                }
                return {
                    response: `🏠 Дом: "${targetHouse.name}" ➔ парсер добавил \`with queue id\`.\n🔢 Финальный шаг: введите номер очереди (например: \`2\`, или \`0\` / \`-\` если без привязки).`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanPayload, 'with queue id'],
                    nextStepLabel: 'with queue id',
                    inputValue: '',
                    inputPlaceholder: 'with queue id: номер очереди (напр: 2 или 0)...'
                };
            }

            // Финал (`with queue id` или ручной ввод `with queue id`)
            if (lastChip !== 'with queue id' && isKeywordStep(payload, ['with queue id', 'with queue', 'queue id', 'queue', 'id очереди', 'очередь'])) {
                return {
                    response: '🔢 Финальный шаг: введите номер очереди (например: `2`, или `0` / `-` если предмет без привязки к очереди).',
                    style: 'output-info',
                    commandSteps: [...steps, 'with queue id'],
                    nextStepLabel: 'with queue id',
                    inputValue: '',
                    inputPlaceholder: 'with queue id: номер очереди (напр: 2 или 0)...'
                };
            }
            if (lastChip === 'with queue id' && isKeywordStep(payload, ['with queue id', 'with queue', 'queue id', 'queue', 'id очереди', 'очередь'])) {
                return {
                    response: '🔢 Введите числовой номер очереди (например: `2`, или `0` / `-` если без очереди).',
                    style: 'output-info',
                    commandSteps: steps,
                    nextStepLabel: 'with queue id',
                    inputValue: '',
                    inputPlaceholder: 'with queue id: номер очереди (напр: 2 или 0)...'
                };
            }

            const thingName = steps[1];
            const sizeInput = findValAfterKeyword('with size');
            const roomRef = findValAfterKeyword('to room') || steps[3];
            const houseRef = findValAfterKeyword('of house') || steps[5];
            const finalRes = await executeAddThing({
                thingName,
                sizeInput,
                roomRef,
                houseRef,
                queueInput: payload
            });
            if (finalRes.style === 'output-error') {
                return {
                    ...finalRes,
                    commandSteps: steps,
                    nextStepLabel: 'with queue id',
                    inputValue: '',
                    inputPlaceholder: 'with queue id: номер очереди (напр: 2 или 0)...'
                };
            }
            return finalRes;
        }
    });

    // 4. Просмотр своих домов, комнат и вещей
    CommandRegistry.register({
        names: ['show houses', 'my houses', 'houses', 'дома', 'мои дома', 'показати будинки', 'показать дома'],
        description: 'Показать список домов, комнат и предметов текущего аккаунта',
        category: 'House',
        usage: 'show houses',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
                return rejectInlineParamsError('show houses', '');
            }

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }

            const list = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (list.length === 0) {
                return {
                    response: '🏘️ У вашего аккаунта пока нет домов. Создайте первый командой `Add house`.',
                    style: 'output-info'
                };
            }

            const lines = [`🏘️ Дома аккаунта ${user.email} (${list.length}):`];
            list.forEach((h, idx) => {
                const rooms = Array.isArray(h.rooms) ? h.rooms : [];
                const things = Array.isArray(h.things) ? h.things : [];
                const readyTag = (h.isReady || h.ready || h.locked) ? ' • ✅ готов (зафиксирован)' : '';
                const typeNote = (h.builtin ? 'встроенный шаблон + ваши добавления' : (rooms.length === 0 ? 'пустой' : `${rooms.length} комн.`)) + readyTag;
                lines.push(`\n${idx + 1}. 🏠 ${h.name} [${typeNote}] — ${h.url}`);
                if (rooms.length > 0) {
                    lines.push(`   🚪 Комнаты: ${rooms.map((r, rIdx) => `${rIdx + 1}) ${r.name}`).join(', ')}`);
                }
                if (things.length > 0) {
                    lines.push(`   🪑 Предметы (${things.length}): ${things.map(t => `${t.name} (${t.roomName}${t.queueId > 0 ? ', queue #' + t.queueId : ''})`).join(', ')}`);
                }
            });

            return {
                response: lines.join('\n'),
                style: 'output-info'
            };
        }
    });

    // 5. SQL-скрипт для создания таблиц Домов и раскладов в Supabase
    CommandRegistry.register({
        names: ['houses sql', 'house sql', 'houses db', 'sql houses'],
        description: 'Показать SQL-скрипт для создания таблиц user_houses и house_layouts в Supabase',
        category: 'House',
        usage: 'houses sql',
        handler: async () => {
            const sql = (window.UserHousesSync && typeof window.UserHousesSync.getSetupSql === 'function')
                ? window.UserHousesSync.getSetupSql()
                : '';
            return {
                response: `🗄️ SQL-скрипт для создания таблиц Домов (user_houses + house_layouts с RLS по аккаунтам) в Supabase SQL Editor:\n\n${sql}`,
                style: 'output-info'
            };
        }
    });

    // 6. Принудительная синхронизация домов и раскладов с БД
    CommandRegistry.register({
        names: ['sync houses', 'синхронизировать дома'],
        description: 'Синхронизировать дома и расклады с базой данных Supabase',
        category: 'House',
        usage: 'sync houses',
        handler: async () => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;
            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user);
            }
            if (window.HouseLayoutSync && typeof window.HouseLayoutSync.flushPendingHouseLayouts === 'function') {
                await window.HouseLayoutSync.flushPendingHouseLayouts();
            }
            const missingUh = window.UserHousesSync && typeof window.UserHousesSync.isTableMissing === 'function' && window.UserHousesSync.isTableMissing();
            const missingHl = window.HouseLayoutSync && typeof window.HouseLayoutSync.isHouseLayoutsTableMissing === 'function' && window.HouseLayoutSync.isHouseLayoutsTableMissing();
            const diagUh = window.UserHousesSync && typeof window.UserHousesSync.getDiagnostics === 'function' ? window.UserHousesSync.getDiagnostics() : {};
            const diagHl = window.HouseLayoutSync && typeof window.HouseLayoutSync.getDiagnostics === 'function' ? window.HouseLayoutSync.getDiagnostics() : {};
            const errNotes = [diagUh.lastAuthError || diagHl.lastAuthError, diagUh.lastHousesSyncError || diagHl.lastHousesSyncError, diagUh.lastLayoutSyncError || diagHl.lastLayoutSyncError].filter(Boolean);
            const syncAt = diagUh.lastSyncAt || diagHl.lastSyncAt || '';

            if (missingUh || missingHl) {
                return {
                    response: `⚠️ Таблицы \`user_houses\` / \`house_layouts\` ещё не созданы в Supabase (сейчас используется резервное хранилище).\nВведите \`houses sql\` чтобы получить SQL-скрипт для Supabase SQL Editor.${errNotes.length ? '\nДетали: ' + errNotes.join(' | ') : ''}`,
                    style: 'output-error'
                };
            }
            if (errNotes.length > 0) {
                return {
                    response: `⚠️ Синхронизация домов завершена с предупреждениями: ${errNotes.join(' | ')}`,
                    style: 'output-error'
                };
            }
            return {
                response: `🟢 Дома и расклады аккаунта ${user.email} синхронизированы с таблицами Supabase (\`user_houses\`, \`house_layouts\`)${syncAt ? ` в ${syncAt}` : ''}.`,
                style: 'output-success'
            };
        }
    });

    async function resolveHouseContext(options, houseRef) {
        const runtime = options && options.houseRuntime;
        if (options && options.fromHouseUI && runtime && runtime.user && !runtime.user.isGuest && runtime.user.id && runtime.user.id !== 'guest' && runtime.house && runtime.room) {
            return { user: runtime.user, house: runtime.house, room: runtime.room, error: null };
        }
        const { user, error } = await requireAuthedUserForHouses();
        if (error) return { user: null, house: null, room: null, error };

        if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
            await window.UserHousesSync.syncFromDb(user).catch(() => {});
        }
        const house = window.UserHousesSync ? window.UserHousesSync.findHouse(user, houseRef) : null;
        if (!house) {
            return {
                user,
                house: null,
                room: null,
                error: {
                    response: `❌ Дом "${houseRef}" не найден в вашем аккаунте. Доступны: ${formatHousesSummary(user)}.`,
                    style: 'output-error'
                }
            };
        }
        const engine = window.HouseLayoutEngine;
        const room = engine && typeof engine.loadHeadlessHouseRoom === 'function'
            ? engine.loadHeadlessHouseRoom(user, house)
            : null;
        if (!room) {
            return {
                user,
                house,
                room: null,
                error: {
                    response: `❌ Не удалось загрузить расстановку дома "${house.name}".`,
                    style: 'output-error'
                }
            };
        }
        if (window.HouseLayoutSync && typeof window.HouseLayoutSync.fetchRoomLayoutFromDb === 'function') {
            try {
                const remote = await window.HouseLayoutSync.fetchRoomLayoutFromDb(room.id);
                const localTs = Number(localStorage.getItem(room.tsKey) || '0') || 0;
                const remoteTs = remote ? (Number(remote.ts) || (remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0)) : 0;
                if (remote && remote.layout && remoteTs > localTs) {
                    engine.applyLayoutMap(room, remote.layout);
                    engine.saveRoomLayoutLocalOnly(user, room, remoteTs);
                }
            } catch (e) {}
        }
        return { user, house, room, error: null };
    }

    function parseRotationDelta(rawDir) {
        const clean = String(rawDir || '').trim().toLowerCase().replace(/°/g, '');
        if (['+90', '90', 'cw', 'right', 'по', 'по часовой', 'за годинниковою', 'вправо', 'clockwise'].includes(clean)) return 90;
        if (['-90', 'ccw', 'left', 'против', 'против часовой', 'проти годинникової', 'влево', 'counterclockwise', '270'].includes(clean)) return -90;
        return null;
    }

    function parseMoveCoords(rawCoords) {
        const clean = String(rawCoords || '').trim().replace(/[()[\]]/g, '');
        const match = clean.match(/^(\d+)\s*[,;:\s]\s*(\d+)$/);
        if (!match) return null;
        return { col: parseInt(match[1], 10), row: parseInt(match[2], 10) };
    }

    // 7. Поворот предмета в комнате дома (по часовой +90 / против часовой -90)
    CommandRegistry.register({
        names: ['rotate thing', 'rotate item', 'rotate', 'повернуть предмет', 'повернуть вещь', 'повернуть', 'повернути предмет', 'повернути'],
        description: 'Повернуть предмет в доме на +90° или -90° (строго поэтапно: rotate thing ➔ предмет ➔ +90/-90 ➔ of house ➔ дом)',
        category: 'House',
        usage: 'rotate thing -> sofa2 -> +90 -> of house -> 2',
        handler: async (parameters, options = {}) => {
            const baseLabel = 'rotate thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                const { error } = await requireAuthedUserForHouses();
                if (error) return error;
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `rotate thing` выполняется строго поэтапно!\n1️⃣ `rotate thing`\n2️⃣ предмет (напр: `sofa2` или `Диван`)\n3️⃣ `+90` или `-90`\n4️⃣ `of house`\n5️⃣ номер или название дома (напр: `2`).',
                        style: 'output-error'
                    };
                }
                return {
                    response: '↻ rotate thing (Этап 1/5): введите ID или название предмета и нажмите Enter или ✅.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/5: предмет (напр: fridge2 или Диван)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) {
                    return {
                        response: '⚠️ Укажите ID или название предмета.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Этап 2/5: предмет...'
                    };
                }
                return {
                    response: `↻ Предмет: "${payload}".\n➡️ Этап 3/5: введите \`+90\` (по часовой) или \`-90\` (против часовой).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload],
                    inputValue: '',
                    inputPlaceholder: 'Этап 3/5: +90 или -90...'
                };
            }

            if (steps.length === 2) {
                if (parseRotationDelta(payload) === null) {
                    return {
                        response: '⚠️ Укажите направление поворота: `+90` (или `cw`) либо `-90` (или `ccw`).',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: '+90 или -90...'
                    };
                }
                const { user } = await requireAuthedUserForHouses();
                return {
                    response: `↻ Направление: ${parseRotationDelta(payload) > 0 ? '+90°' : '-90°'} ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме'])) {
                    return {
                        response: '⚠️ Введите `of house`.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Введите of house...'
                    };
                }
                const { user } = await requireAuthedUserForHouses();
                return {
                    response: `🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            const itemRef = steps[1];
            const deltaDeg = parseRotationDelta(steps[2]);
            const houseRef = payload;

            if (deltaDeg === null) {
                return { response: '❌ Некорректный угол поворота.', style: 'output-error' };
            }

            const ctx = await resolveHouseContext(options, houseRef);
            if (ctx.error) return ctx.error;

            const engine = window.HouseLayoutEngine;
            const item = engine.resolveItemInRoom(ctx.room, itemRef);
            if (!item) {
                return { response: `❌ Предмет "${itemRef}" не найден в "${ctx.house.name}".`, style: 'output-error' };
            }
            if (item.hidden) {
                return { response: `⚠️ Предмет "${engine.getItemLabel(item)}" скрыт. Сначала верните его командой \`unhide thing\`.`, style: 'output-error' };
            }

            const nextDims = engine.getRotatedDimensions(item.baseW, item.baseH, (item.rot || 0) + deltaDeg);
            const spot = engine.findRotationSpot(ctx.room, item, nextDims.w, nextDims.h);
            if (!spot) {
                return {
                    response: '⚠️ Нет свободного места для поворота на 90°',
                    style: 'output-error',
                    houseMutation: { action: 'rotate_blocked', houseId: ctx.house.id, roomId: ctx.room.id, itemId: item.id, reason: 'no_space' }
                };
            }

            item.rot = nextDims.rot;
            item.w = nextDims.w;
            item.h = nextDims.h;
            item.col = spot.col;
            item.row = spot.row;

            await engine.persistRoomLayout(ctx.user, ctx.house, ctx.room, { asyncCloud: Boolean(options.fromHouseUI) });
            const itemName = engine.getItemLabel(item);
            return {
                response: `↻ Предмет "${itemName}" повёрнут на ${deltaDeg > 0 ? '+90°' : '-90°'} (угол: ${item.rot}°, позиция: ${item.col},${item.row}) в "${ctx.house.name}".`,
                style: 'output-success',
                houseMutation: { action: 'rotate', houseId: ctx.house.id, roomId: ctx.room.id, itemId: item.id, deltaDeg, rot: item.rot, col: item.col, row: item.row }
            };
        }
    });

    // 8. Скрытие предмета в комнате дома
    CommandRegistry.register({
        names: ['hide thing', 'hide item', 'hide furniture', 'hide', 'скрыть предмет', 'скрыть вещь', 'скрыть', 'убрать предмет', 'сховати предмет', 'сховати'],
        description: 'Скрыть предмет в комнате дома (строго поэтапно: hide thing ➔ предмет ➔ of house ➔ дом)',
        category: 'House',
        usage: 'hide thing -> fridge2 -> of house -> 2',
        handler: async (parameters, options = {}) => {
            const baseLabel = 'hide thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                const { error } = await requireAuthedUserForHouses();
                if (error) return error;
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `hide thing` выполняется строго поэтапно!\n1️⃣ `hide thing`\n2️⃣ предмет\n3️⃣ `of house`\n4️⃣ дом',
                        style: 'output-error'
                    };
                }
                return {
                    response: '🙈 hide thing (Этап 1/4): введите ID или название предмета и нажмите Enter или ✅.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/4: предмет...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) {
                    return { response: '⚠️ Укажите предмет.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Предмет...' };
                }
                const { user } = await requireAuthedUserForHouses();
                return {
                    response: `🙈 Предмет: "${payload}" ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            if (steps.length === 2) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме'])) {
                    return { response: '⚠️ Введите `of house`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Введите of house...' };
                }
                const { user } = await requireAuthedUserForHouses();
                return {
                    response: `🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            const itemRef = steps[1];
            const houseRef = payload;
            const ctx = await resolveHouseContext(options, houseRef);
            if (ctx.error) return ctx.error;

            const engine = window.HouseLayoutEngine;
            const item = engine.resolveItemInRoom(ctx.room, itemRef);
            if (!item) {
                return { response: `❌ Предмет "${itemRef}" не найден в "${ctx.house.name}".`, style: 'output-error' };
            }

            item.hidden = true;
            await engine.persistRoomLayout(ctx.user, ctx.house, ctx.room, { asyncCloud: Boolean(options.fromHouseUI) });
            const itemName = engine.getItemLabel(item);
            return {
                response: `🙈 Предмет "${itemName}" скрыт в "${ctx.house.name}". Вернуть можно командой \`unhide thing\`.`,
                style: 'output-success',
                houseMutation: { action: 'hide', houseId: ctx.house.id, roomId: ctx.room.id, itemId: item.id, itemName }
            };
        }
    });

    // 9. Отмена скрытия предмета (показ обратно) в комнате дома
    CommandRegistry.register({
        names: ['unhide thing', 'unhide item', 'unhide', 'show thing', 'show item', 'restore thing', 'вернуть предмет', 'показать предмет', 'отменить скрытие', 'показати предмет'],
        description: 'Вернуть скрытый предмет в комнату дома (строго поэтапно: unhide thing ➔ предмет/all ➔ of house ➔ дом)',
        category: 'House',
        usage: 'unhide thing -> fridge2 -> of house -> 2',
        handler: async (parameters, options = {}) => {
            const baseLabel = 'unhide thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                const { error } = await requireAuthedUserForHouses();
                if (error) return error;
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `unhide thing` выполняется строго поэтапно!\n1️⃣ `unhide thing`\n2️⃣ предмет (или `all`)\n3️⃣ `of house`\n4️⃣ дом',
                        style: 'output-error'
                    };
                }
                return {
                    response: '👁️ unhide thing (Этап 1/4): введите ID/название скрытого предмета (или `all` для всех) и нажмите Enter или ✅.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/4: предмет или all...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) {
                    return { response: '⚠️ Укажите предмет или `all`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Предмет или all...' };
                }
                const { user } = await requireAuthedUserForHouses();
                return {
                    response: `👁️ Возврат: "${payload}" ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            if (steps.length === 2) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме'])) {
                    return { response: '⚠️ Введите `of house`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Введите of house...' };
                }
                const { user } = await requireAuthedUserForHouses();
                return {
                    response: `🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            const itemRef = steps[1];
            const houseRef = payload;
            const ctx = await resolveHouseContext(options, houseRef);
            if (ctx.error) return ctx.error;

            const engine = window.HouseLayoutEngine;
            const lowerRef = String(itemRef || '').trim().toLowerCase();

            if (['all', 'все', 'всё', 'всі'].includes(lowerRef)) {
                let restoredCount = 0;
                const restoredIds = [];
                ctx.room.items.forEach(item => {
                    if (item.hidden) {
                        item.hidden = false;
                        const activeOthers = ctx.room.items.filter(x => !x.hidden && x.id !== item.id);
                        if (!engine.canPlaceItem(ctx.room, item.id, item.col, item.row, item.w, item.h, activeOthers) ||
                            (ctx.room.quadrants && engine.straddlesQuadrantWall(ctx.room, item.col, item.row, item.w, item.h))) {
                            const spot = engine.findFreePlacementInRoom(ctx.room, item, activeOthers);
                            if (spot) {
                                item.col = spot.col;
                                item.row = spot.row;
                            }
                        }
                        restoredCount++;
                        restoredIds.push(item.id);
                    }
                });
                if (restoredCount > 0) {
                    await engine.persistRoomLayout(ctx.user, ctx.house, ctx.room, { asyncCloud: Boolean(options.fromHouseUI) });
                }
                return {
                    response: restoredCount > 0
                        ? `👁️ Возвращено скрытых предметов: ${restoredCount} в "${ctx.house.name}".`
                        : `ℹ️ В "${ctx.house.name}" нет скрытых предметов.`,
                    style: restoredCount > 0 ? 'output-success' : 'output-info',
                    houseMutation: { action: 'unhide_all', houseId: ctx.house.id, roomId: ctx.room.id, restoredCount, restoredIds }
                };
            }

            const item = engine.resolveItemInRoom(ctx.room, itemRef);
            if (!item) {
                return { response: `❌ Предмет "${itemRef}" не найден в "${ctx.house.name}".`, style: 'output-error' };
            }

            item.hidden = false;
            const activeOthers = ctx.room.items.filter(x => !x.hidden && x.id !== item.id);
            if (!engine.canPlaceItem(ctx.room, item.id, item.col, item.row, item.w, item.h, activeOthers) ||
                (ctx.room.quadrants && engine.straddlesQuadrantWall(ctx.room, item.col, item.row, item.w, item.h))) {
                const spot = engine.findFreePlacementInRoom(ctx.room, item, activeOthers);
                if (spot) {
                    item.col = spot.col;
                    item.row = spot.row;
                }
            }

            await engine.persistRoomLayout(ctx.user, ctx.house, ctx.room, { asyncCloud: Boolean(options.fromHouseUI) });
            const itemName = engine.getItemLabel(item);
            return {
                response: `👁️ Возвращён предмет "${itemName}" (коорд. ${item.col},${item.row}) в "${ctx.house.name}".`,
                style: 'output-success',
                houseMutation: { action: 'unhide', houseId: ctx.house.id, roomId: ctx.room.id, itemId: item.id, col: item.col, row: item.row }
            };
        }
    });

    // 10. Перемещение предмета на новые координаты сетки
    CommandRegistry.register({
        names: ['move thing', 'move item', 'move furniture', 'переместить предмет', 'передвинуть предмет', 'перемістити предмет'],
        description: 'Переместить предмет в комнате на указанные координаты col,row (move thing ➔ предмет ➔ col,row ➔ of house ➔ дом)',
        category: 'House',
        usage: 'move thing -> fridge2 -> 2,1 -> of house -> 2',
        handler: async (parameters, options = {}) => {
            const baseLabel = 'move thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                const { error } = await requireAuthedUserForHouses();
                if (error) return error;
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `move thing` выполняется строго поэтапно!\n1️⃣ `move thing`\n2️⃣ предмет\n3️⃣ `col,row` (напр: `2,1`)\n4️⃣ `of house`\n5️⃣ дом',
                        style: 'output-error'
                    };
                }
                return {
                    response: '↔️ move thing (Этап 1/5): введите ID или название предмета.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/5: предмет...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) return { response: '⚠️ Укажите предмет.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Предмет...' };
                return { response: `↔️ Предмет: "${payload}".\n➡️ Введите координаты \`col,row\` (напр: \`2,1\`).`, style: 'output-info', commandSteps: [...steps, payload], inputValue: '', inputPlaceholder: 'col,row...' };
            }
            if (steps.length === 2) {
                if (!parseMoveCoords(payload)) {
                    return { response: '⚠️ Введите координаты в формате `col,row` (напр: `2,1`).', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'col,row...' };
                }
                const { user } = await requireAuthedUserForHouses();
                return { response: `↔️ Координаты: ${payload} ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`, style: 'output-info', commandSteps: [...steps, payload, 'of house'], inputValue: '', inputPlaceholder: 'Номер или название дома...' };
            }
            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме'])) {
                    return { response: '⚠️ Введите `of house`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Введите of house...' };
                }
                const { user } = await requireAuthedUserForHouses();
                return { response: `🏠 Введите номер или название дома (доступны: ${user ? formatHousesSummary(user) : '1, 2, 3'}).`, style: 'output-info', commandSteps: [...steps, 'of house'], inputValue: '', inputPlaceholder: 'Дом...' };
            }

            const itemRef = steps[1];
            const coords = parseMoveCoords(steps[2]);
            const houseRef = payload;
            if (!coords) return { response: '❌ Некорректные координаты.', style: 'output-error' };

            const ctx = await resolveHouseContext(options, houseRef);
            if (ctx.error) return ctx.error;

            const engine = window.HouseLayoutEngine;
            const item = engine.resolveItemInRoom(ctx.room, itemRef);
            if (!item) return { response: `❌ Предмет "${itemRef}" не найден в "${ctx.house.name}".`, style: 'output-error' };

            const moveCheck = engine.canMoveItemTo(ctx.room, item, item.col, item.row, coords.col, coords.row, ctx.room.items);
            if (!moveCheck.ok) {
                const msg = moveCheck.reason === 'door_size'
                    ? `🚪 Объект ${item.w}×${item.h} не проходит в двери (${engine.DOOR_WIDTH_TILES} пл.)`
                    : '❌ Нельзя разместить предмет на указанных координатах (занято или стена).';
                return {
                    response: msg,
                    style: 'output-error',
                    houseMutation: { action: 'move_blocked', reason: moveCheck.reason }
                };
            }

            item.col = coords.col;
            item.row = coords.row;
            await engine.persistRoomLayout(ctx.user, ctx.house, ctx.room, { asyncCloud: Boolean(options.fromHouseUI) });
            return {
                response: `↔️ Предмет "${engine.getItemLabel(item)}" перемещён на ${item.col},${item.row} в "${ctx.house.name}".`,
                style: 'output-success',
                houseMutation: { action: 'move', houseId: ctx.house.id, roomId: ctx.room.id, itemId: item.id, col: item.col, row: item.row }
            };
        }
    });

    // 11. Смена двух комнат местами с переносом всей мебели (привилегия админов, пока дом не готов)
    CommandRegistry.register({
        names: [
            'swap rooms', 'shift rooms', 'switch rooms', 'move rooms',
            'поменять комнаты', 'поменять комнаты местами', 'сменить комнаты',
            'переместить комнаты', 'обменять комнаты', 'змінити кімнати'
        ],
        description: 'Поменять две комнаты дома местами с сохранением порядка всей мебели (только админ, пока дом не готов)',
        category: 'House',
        usage: 'swap rooms -> kitchen -> hall -> of house -> 2',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAdminForHouses();
            if (error) return error;

            const baseLabel = 'swap rooms';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `swap rooms` выполняется поэтапно:\n1️⃣ `swap rooms`\n2️⃣ первая комната (напр: `kitchen` или `kitchen, hall`)\n3️⃣ вторая комната (если не ввели через запятую)\n4️⃣ `of house`\n5️⃣ номер или название дома (напр: `2` или `skip` если дом один).',
                        style: 'output-error'
                    };
                }
                return {
                    response: '🔁 swap rooms (Этап 1): введите название/номер первой комнаты (напр: `kitchen`, `hall`, `room`, `corridor`) или сразу две через запятую (`kitchen, hall`).',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Первая комната (или: kitchen, hall)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            // Этап 2: первая комната (или обе через запятую)
            if (steps.length === 1) {
                if (!payload) {
                    return {
                        response: '⚠️ Укажите название или номер комнаты (напр: `kitchen` или `kitchen, hall`).',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Первая комната (или: kitchen, hall)...'
                    };
                }
                if (payload.includes(',')) {
                    const parts = payload.split(',').map(s => s.trim()).filter(Boolean);
                    if (parts.length !== 2) {
                        return {
                            response: '⚠️ Укажите ровно 2 комнаты через запятую (например: `kitchen, hall`).',
                            style: 'output-error',
                            commandSteps: steps,
                            inputValue: '',
                            inputPlaceholder: 'Например: kitchen, hall...'
                        };
                    }
                    if (parts[0].toLowerCase() === parts[1].toLowerCase()) {
                        return {
                            response: '⚠️ Укажите две разные комнаты.',
                            style: 'output-error',
                            commandSteps: steps,
                            inputValue: '',
                            inputPlaceholder: 'Например: kitchen, hall...'
                        };
                    }
                    const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                    const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                    return {
                        response: `🔁 Меняем местами: "${parts[0]}" ↔ "${parts[1]}" ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                        style: 'output-info',
                        commandSteps: [steps[0] || baseLabel, parts[0], parts[1], 'of house'],
                        inputValue: '',
                        inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Номер или название дома...'
                    };
                }
                return {
                    response: `🔁 Первая комната: "${payload}".\n➡️ Введите название/номер второй комнаты.`,
                    style: 'output-info',
                    commandSteps: [...steps, payload],
                    inputValue: '',
                    inputPlaceholder: 'Вторая комната (напр: hall)...'
                };
            }

            // Этап 3: вторая комната -> парсер сам подставляет `of house`
            if (steps.length === 2) {
                if (!payload) {
                    return {
                        response: '⚠️ Укажите вторую комнату.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Вторая комната (напр: hall)...'
                    };
                }
                if (payload.toLowerCase() === String(steps[1] || '').trim().toLowerCase()) {
                    return {
                        response: '⚠️ Укажите комнату, отличную от первой.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Вторая комната...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🔁 Меняем местами: "${steps[1]}" ↔ "${payload}" ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Номер или название дома...'
                };
            }

            // Legacy-совместимость для `of house`
            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме', 'для дома'])) {
                    return {
                        response: '⚠️ Введите `of house`.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Введите of house...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🏠 Финальный шаг: введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Номер или название дома...'
                };
            }

            // Финал (steps.length >= 4): выполнение смены комнат
            const roomARef = steps[1];
            const roomBRef = steps[2];
            let houseRef = payload;

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }

            const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (isKeywordStep(houseRef, ['skip', 'пропустить']) && boundList.length === 1) {
                houseRef = boundList[0].id;
            }
            if (!houseRef) {
                return {
                    response: `⚠️ Укажите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-error',
                    commandSteps: steps,
                    inputValue: '',
                    inputPlaceholder: 'Номер или название дома...'
                };
            }

            const ctx = await resolveHouseContext(options, houseRef);
            if (ctx.error) return ctx.error;

            if (ctx.house && (ctx.house.isReady || ctx.house.ready || ctx.house.locked)) {
                return {
                    response: `🔒 Дом "${ctx.house.name}" уже готов (позиционирование завершено) — менять комнаты местами больше нельзя.`,
                    style: 'output-error'
                };
            }

            try {
                const res = await window.UserHousesSync.swapRooms(user, ctx.house.id, roomARef, roomBRef, ctx.room);
                const syncText = res.synced
                    ? '💾 Синхронизировано с БД.'
                    : '💾 Сохранено локально (отправится в БД при подключении).';
                return {
                    response: `✅ Комнаты "${res.roomAName}" и "${res.roomBName}" поменялись местами в "${res.house.name}" (перенесено предметов: ${res.movedCount}, порядок мебели внутри сохранён).\n${syncText}`,
                    style: 'output-success',
                    houseMutation: {
                        action: 'swap_rooms',
                        houseId: res.house.id,
                        roomA: res.roomAName,
                        roomB: res.roomBName,
                        movedCount: res.movedCount
                    }
                };
            } catch (err) {
                return {
                    response: '❌ ' + (err && err.message ? err.message : String(err)),
                    style: 'output-error'
                };
            }
        }
    });

    // 12. Поворот всей мебели в комнате на +90° или -90° как единого целого (пол и название не меняются)
    CommandRegistry.register({
        names: ['rotate room', 'turn room', 'повернуть комнату', 'развернуть комнату', 'повернути кімнату'],
        description: 'Повернуть всю мебель в комнате на +90° или -90° как единое целое (пол и название не меняются, поэтапно: rotate room ➔ комната ➔ +90/-90 ➔ of house ➔ дом)',
        category: 'House',
        usage: 'rotate room -> kitchen -> +90 -> of house -> 2',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'rotate room';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            // Этап 1: rotate room
            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `rotate room` выполняется строго поэтапно (без параметров в одной строке)!\n1️⃣ `rotate room`\n2️⃣ комната (напр: `kitchen`, `hall`, `room`, `corridor` или `1..4`)\n3️⃣ `+90` или `-90`\n4️⃣ `of house`\n5️⃣ номер или название дома (или `skip` если дом один).',
                        style: 'output-error'
                    };
                }
                return {
                    response: '↻ rotate room (Этап 1/5): введите название или номер комнаты (напр: `kitchen`, `hall`, `room`, `corridor` или `1`).',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/5: комната (напр: kitchen)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            // Этап 2: комната
            if (steps.length === 1) {
                if (!payload) {
                    return {
                        response: '⚠️ Укажите название или номер комнаты (напр: `kitchen` или `1`).',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Этап 2/5: комната (напр: kitchen)...'
                    };
                }
                return {
                    response: `↻ Комната: "${payload}".\n➡️ Этап 3/5: введите \`+90\` (по часовой) или \`-90\` (против часовой).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload],
                    inputValue: '',
                    inputPlaceholder: 'Этап 3/5: +90 или -90...'
                };
            }

            // Этап 3: направление поворота (+90 / -90) -> парсер сам подставляет `of house`
            if (steps.length === 2) {
                const parsedDelta = parseRotationDelta(payload);
                if (parsedDelta === null) {
                    return {
                        response: '⚠️ Укажите направление поворота: `+90` (или `cw`) либо `-90` (или `ccw`).',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: '+90 или -90...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `↻ Поворот комнаты на ${parsedDelta > 0 ? '+90° (по часовой)' : '-90° (против часовой)'} ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Номер или название дома...'
                };
            }

            // Legacy-совместимость для `of house`
            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме', 'для дома'])) {
                    return {
                        response: '⚠️ Введите `of house`.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Введите of house...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Номер или название дома...'
                };
            }

            // Этап 5: выполнение поворота комнаты
            const roomRef = steps[1];
            const deltaDeg = parseRotationDelta(steps[2]);
            let houseRef = payload;

            if (deltaDeg === null) {
                return { response: '❌ Некорректный угол поворота комнаты.', style: 'output-error' };
            }

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }

            const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (isKeywordStep(houseRef, ['skip', 'пропустить']) && boundList.length === 1) {
                houseRef = boundList[0].id;
            }
            if (!houseRef) {
                return {
                    response: `⚠️ Укажите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-error',
                    commandSteps: steps,
                    inputValue: '',
                    inputPlaceholder: 'Этап 5/5: номер или название дома...'
                };
            }

            const ctx = await resolveHouseContext(options, houseRef);
            if (ctx.error) return ctx.error;

            try {
                const res = await window.UserHousesSync.rotateRoom(user, ctx.house.id, roomRef, deltaDeg, ctx.room);
                if (!res.rotatedCount) {
                    return {
                        response: `ℹ️ В комнате "${res.roomName}" дома "${res.house.name}" нет мебели для поворота (пол и название комнаты сохранены).`,
                        style: 'output-info'
                    };
                }
                const syncText = res.synced
                    ? '💾 Синхронизировано с БД.'
                    : '💾 Сохранено локально (отправится в БД при подключении).';
                return {
                    response: `↻ Мебель комнаты "${res.roomName}" в "${res.house.name}" повёрнута на ${res.deltaDeg > 0 ? '+90° (по часовой)' : '-90° (против часовой)'} (предметов: ${res.rotatedCount}; пол и название комнаты не изменены).\n${syncText}`,
                    style: 'output-success',
                    houseMutation: {
                        action: 'rotate_room',
                        houseId: res.house.id,
                        roomName: res.roomName,
                        deltaDeg: res.deltaDeg,
                        rotatedCount: res.rotatedCount
                    }
                };
            } catch (err) {
                return {
                    response: '❌ ' + (err && err.message ? err.message : String(err)),
                    style: 'output-error'
                };
            }
        }
    });

    // 13. Отметка дома как готового (после чего менять комнаты местами больше нельзя)
    CommandRegistry.register({
        names: ['finish house', 'ready house', 'house ready', 'lock house', 'завершить дом', 'дом готов', 'готовый дом'],
        description: 'Отметить дом как готовый и зафиксировать расположение комнат (только админ, поэтапно: finish house ➔ дом)',
        category: 'House',
        usage: 'finish house -> 2',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAdminForHouses();
            if (error) return error;

            const baseLabel = 'finish house';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `finish house` выполняется в 2 этапа:\n1️⃣ `finish house`\n2️⃣ номер или название дома (напр: `2`).',
                        style: 'output-error'
                    };
                }
                return {
                    response: `🔒 finish house (Этап 1/2): введите номер или название дома, чтобы зафиксировать расположение комнат (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/2: номер или название дома (напр: 2)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            let payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }
            const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (isKeywordStep(payload, ['skip', 'пропустить']) && boundList.length === 1) {
                payload = boundList[0].id;
            }
            if (!payload) {
                return {
                    response: `⚠️ Укажите номер или название дома (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-error',
                    commandSteps: steps,
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/2: номер или название дома...'
                };
            }

            try {
                const res = await window.UserHousesSync.markHouseReady(user, payload);
                if (res.alreadyReady) {
                    return {
                        response: `ℹ️ Дом "${res.house.name}" уже отмечен как готовый.`,
                        style: 'output-info'
                    };
                }
                const syncText = res.synced
                    ? '💾 Синхронизировано с БД.'
                    : '💾 Сохранено локально (отправится в БД при подключении).';
                return {
                    response: `🔒 Дом "${res.house.name}" отмечен как готовый! Смена комнат местами для него теперь заблокирована.\n${syncText}`,
                    style: 'output-success'
                };
            } catch (err) {
                return {
                    response: '❌ ' + (err && err.message ? err.message : String(err)),
                    style: 'output-error',
                    commandSteps: steps,
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/2: номер или название дома...'
                };
            }
        }
    });

    // 14. Изменение цвета предмета в доме (после создания)
    CommandRegistry.register({
        names: ['color thing', 'color item', 'paint thing', 'paint item', 'цвет предмета', 'цвет', 'покрасить предмет', 'покрасить', 'колір предмета'],
        description: 'Изменить цвет предмета в доме (поэтапно: color thing ➔ предмет ➔ цвет ➔ of house ➔ дом)',
        category: 'House',
        usage: 'color thing -> hall_table -> brown -> of house -> 1',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'color thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `color thing` выполняется строго поэтапно!\n1️⃣ `color thing`\n2️⃣ ID или название предмета\n3️⃣ цвет (`brown`, `green`, `blue`, `red`, `yellow`, `white`, `gray`, `black`, `orange`, `purple` или `#hex`)\n4️⃣ `of house`\n5️⃣ дом (`1`, `2`, `3` или `skip`)',
                        style: 'output-error'
                    };
                }
                return {
                    response: '🎨 color thing (Этап 1/5): введите ID или название предмета (напр: `hall_table`, `table_brown`, `table`).',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/5: предмет (напр: hall_table)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) {
                    return { response: '⚠️ Укажите ID или название предмета.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Этап 2/5: предмет...' };
                }
                return {
                    response: `🎨 Предмет: "${payload}".\n➡️ Этап 3/5: введите цвет (\`brown\`, \`green\`, \`blue\`, \`red\`, \`yellow\`, \`white\`, \`gray\`, \`black\`, \`orange\`, \`purple\` или \`#hex\`).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload],
                    inputValue: '',
                    inputPlaceholder: 'Этап 3/5: цвет (напр: brown или green)...'
                };
            }

            if (steps.length === 2) {
                const parsedColor = window.UserHousesSync && window.UserHousesSync.parseThingColorInput
                    ? window.UserHousesSync.parseThingColorInput(payload)
                    : null;
                if (!parsedColor) {
                    return {
                        response: '⚠️ Укажите цвет: `brown`, `green`, `blue`, `red`, `yellow`, `white`, `gray`, `black`, `orange`, `purple` или `#RRGGBB`.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Цвет (напр: brown)...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🎨 Цвет: \`${parsedColor}\` ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Дом...'
                };
            }

            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме', 'для дома'])) {
                    return { response: '⚠️ Введите `of house`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Введите of house...' };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Дом...'
                };
            }

            const itemRef = steps[1];
            const colorInput = steps[2];
            let houseRef = payload;

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }
            const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (isKeywordStep(houseRef, ['skip', 'пропустить']) && boundList.length === 1) {
                houseRef = boundList[0].id;
            }
            if (!houseRef) {
                return { response: `⚠️ Укажите дом (доступны: ${formatHousesSummary(user)}).`, style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Этап 5/5: дом...' };
            }

            try {
                const res = await window.UserHousesSync.setThingColor(user, houseRef, itemRef, colorInput);
                const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                return {
                    response: `🎨 Цвет предмета "${res.itemName}" в "${res.house.name}" изменён на \`${res.color}\`.\n${syncText}`,
                    style: 'output-success',
                    houseMutation: { action: 'color_thing', houseId: res.house.id, itemId: res.item.id, color: res.color }
                };
            } catch (err) {
                return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
            }
        }
    });

    // 15. Изменение формы и/или размера предмета в доме (после создания)
    CommandRegistry.register({
        names: ['shape thing', 'shape item', 'resize thing', 'resize item', 'size thing', 'форма предмета', 'форма'],
        description: 'Изменить форму и размер предмета (поэтапно: shape thing ➔ предмет ➔ 2x1 / 1x2 / 2x2 / rect / corner / round ➔ of house ➔ дом)',
        category: 'House',
        usage: 'shape thing -> hall_table -> 2x1 -> of house -> 1',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'shape thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `shape thing` выполняется строго поэтапно!\n1️⃣ `shape thing`\n2️⃣ ID или название предмета\n3️⃣ форма/размер (`2x1`, `1x2`, `2x2`, `1x1`, `rect`, `corner`, `round` или `round 2x2`)\n4️⃣ `of house`\n5️⃣ дом (`1`, `2`, `3` или `skip`)',
                        style: 'output-error'
                    };
                }
                return {
                    response: '📐 shape thing (Этап 1/5): введите ID или название предмета (напр: `hall_table`, `table_brown`, `table`).',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/5: предмет...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) {
                    return { response: '⚠️ Укажите ID или название предмета.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Этап 2/5: предмет...' };
                }
                return {
                    response: `📐 Предмет: "${payload}".\n➡️ Этап 3/5: введите форму или размер (\`2x1\`, \`1x2\`, \`2x2\`, \`1x1\`, \`rect\`, \`corner\`, \`round\` или \`round 2x2\`).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload],
                    inputValue: '',
                    inputPlaceholder: 'Этап 3/5: 2x1 / round / corner...'
                };
            }

            if (steps.length === 2) {
                const parsedShape = window.UserHousesSync && window.UserHousesSync.parseThingShapeInput
                    ? window.UserHousesSync.parseThingShapeInput(payload)
                    : null;
                if (!parsedShape) {
                    return {
                        response: '⚠️ Укажите форму или размер (напр: `2x1`, `1x2`, `2x2`, `1x1`, `rect`, `corner`, `round`, `round 2x2`).',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: '2x1 / round / corner...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `📐 Форма/размер: \`${payload}\` ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Дом...'
                };
            }

            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме', 'для дома'])) {
                    return { response: '⚠️ Введите `of house`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Введите of house...' };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Дом...'
                };
            }

            const itemRef = steps[1];
            const shapeInput = steps[2];
            let houseRef = payload;

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }
            const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (isKeywordStep(houseRef, ['skip', 'пропустить']) && boundList.length === 1) {
                houseRef = boundList[0].id;
            }
            if (!houseRef) {
                return { response: `⚠️ Укажите дом (доступны: ${formatHousesSummary(user)}).`, style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Этап 5/5: дом...' };
            }

            try {
                const res = await window.UserHousesSync.setThingShape(user, houseRef, itemRef, shapeInput);
                const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                return {
                    response: `📐 Предмет "${res.itemName}" в "${res.house.name}" обновлён: форма \`${res.shape}\`, размер ${res.w}×${res.h} (поз. ${res.item.col},${res.item.row}).\n${syncText}`,
                    style: 'output-success',
                    houseMutation: { action: 'shape_thing', houseId: res.house.id, itemId: res.item.id, shape: res.shape, w: res.w, h: res.h }
                };
            } catch (err) {
                return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
            }
        }
    });

    // 16. Привязка или смена Queue ID предмета (после создания)
    CommandRegistry.register({
        names: ['queue thing', 'queue item', 'set queue', 'link queue', 'очередь предмета', 'привязать очередь', 'очередь'],
        description: 'Привязать или изменить Queue ID для предмета в доме (поэтапно: queue thing ➔ предмет ➔ номер/0 ➔ of house ➔ дом)',
        category: 'House',
        usage: 'queue thing -> hall_table -> 2 -> of house -> 1',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'queue thing';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!options || !options.fromTwoStepBar) {
                if (rawArgs) {
                    return {
                        response: '⚠️ Команда `queue thing` выполняется строго поэтапно!\n1️⃣ `queue thing`\n2️⃣ ID или название предмета\n3️⃣ номер очереди (`1`, `2`, `6`... или `0` чтобы отвязать)\n4️⃣ `of house`\n5️⃣ дом (`1`, `2`, `3` или `skip`)',
                        style: 'output-error'
                    };
                }
                return {
                    response: '🔢 queue thing (Этап 1/5): введите ID или название предмета.',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    inputValue: '',
                    inputPlaceholder: 'Этап 2/5: предмет...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                if (!payload) {
                    return { response: '⚠️ Укажите ID или название предмета.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Этап 2/5: предмет...' };
                }
                return {
                    response: `🔢 Предмет: "${payload}".\n➡️ Этап 3/5: введите номер очереди (напр: \`2\`, или \`0\` / \`-\` чтобы отвязать).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload],
                    inputValue: '',
                    inputPlaceholder: 'Этап 3/5: номер очереди (напр: 2 или 0)...'
                };
            }

            if (steps.length === 2) {
                const lowerQ = payload.toLowerCase();
                if (lowerQ !== '0' && lowerQ !== '-' && lowerQ !== 'none' && lowerQ !== 'нет' && lowerQ !== 'без' && !/^\d+$/.test(payload)) {
                    return {
                        response: '⚠️ Введите числовой номер очереди (напр: `2`) или `0` / `-` чтобы отвязать.',
                        style: 'output-error',
                        commandSteps: steps,
                        inputValue: '',
                        inputPlaceholder: 'Номер очереди...'
                    };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🔢 Queue: \`${payload}\` ➔ парсер добавил \`of house\`.\n🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Дом...'
                };
            }

            if (steps.length === 3) {
                if (!isKeywordStep(payload, ['of house', 'of home', 'in house', 'in home', 'дома', 'в доме', 'для дома'])) {
                    return { response: '⚠️ Введите `of house`.', style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Введите of house...' };
                }
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🏠 Введите номер или название дома${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, 'of house'],
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'Дом (или skip)...' : 'Дом...'
                };
            }

            const itemRef = steps[1];
            const queueInput = steps[2];
            let houseRef = payload;

            if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                await window.UserHousesSync.syncFromDb(user).catch(() => {});
            }
            const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
            if (isKeywordStep(houseRef, ['skip', 'пропустить']) && boundList.length === 1) {
                houseRef = boundList[0].id;
            }
            if (!houseRef) {
                return { response: `⚠️ Укажите дом (доступны: ${formatHousesSummary(user)}).`, style: 'output-error', commandSteps: steps, inputValue: '', inputPlaceholder: 'Этап 5/5: дом...' };
            }

            try {
                const res = await window.UserHousesSync.setThingQueue(user, houseRef, itemRef, queueInput);
                const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                const qText = res.queueId > 0 ? `привязан к Queue #${res.queueId}` : 'отвязан от очереди (Queue #0)';
                return {
                    response: `🔢 Предмет "${res.itemName}" в "${res.house.name}" ${qText}.\n${syncText}`,
                    style: 'output-success',
                    houseMutation: { action: 'queue_thing', houseId: res.house.id, itemId: res.item.id, queueId: res.queueId }
                };
            } catch (err) {
                return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
            }
        }
    });

    // 16.9. Строгое уточнение объекта для make size of: обязательно указать thing или room ДО параметров
    CommandRegistry.register({
        names: ['make size of', 'make size', 'set size of', 'set size'],
        description: 'Уточните объект изменения размера ДО параметров: make size of thing или make size of room',
        category: 'House',
        usage: 'make size of thing <предмет> ... equal <W>x<H> | make size of room <комната> ... equal <W>x<H>',
        handler: async () => {
            return {
                response: '⚠️ Укажите объект (`thing` или `room`) в названии команды ДО указания параметров:\n• Предмет: `make size of thing` (или `make size of thing Шкаф in room Спальня of house Дом 1 equal 2x2`)\n• Комната: `make size of room` (или `make size of room Кухня of house Дом 1 equal 8x6`)',
                style: 'output-error'
            };
        }
    });

    // 17. Быстрое изменение размера любой вещи (одной строкой или поэтапно, с обязательным словом thing ДО параметров):
    // make size of thing Кровать 2 in the room Спальня of house Дом 2 equal 1x2
    CommandRegistry.register({
        names: ['make size of thing', 'make size thing', 'set size of thing', 'размер предмета', 'задать размер', 'розмір предмета'],
        description: 'Изменить размер X×Y любого предмета в комнате (X — горизонталь, Y — вертикаль): make size of thing <предмет> in room <комната> of house <дом> equal <X>x<Y>',
        category: 'House',
        usage: 'make size of thing Кровать 2 in room Спальня of house Дом 2 equal 1x2',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'make size of thing';
            let rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeResize = async ({ itemRef, roomRef, houseRef, sizeRaw }) => {
                const parsedShape = window.UserHousesSync && window.UserHousesSync.parseThingShapeInput
                    ? window.UserHousesSync.parseThingShapeInput(sizeRaw)
                    : null;
                if (!parsedShape || parsedShape.w === null || parsedShape.h === null) {
                    return {
                        response: `⚠️ Укажите размер в формате \`XxY\` или \`X*Y\` (от 1 до 16, например: \`1x2\`, \`2x1\`, \`2x4\`, \`3*2\`). Получено: "${sizeRaw}".`,
                        style: 'output-error'
                    };
                }

                if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                    await window.UserHousesSync.syncFromDb(user).catch(() => {});
                }

                let resolvedHouseRef = String(houseRef || '').trim();
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const runtimeHouse = options && options.houseRuntime && options.houseRuntime.house;
                const runtimeRoom = options && options.houseRuntime && options.houseRuntime.room;

                if ((!resolvedHouseRef || isKeywordStep(resolvedHouseRef, ['skip', 'пропустить']))) {
                    if (runtimeHouse && runtimeHouse.id) {
                        resolvedHouseRef = runtimeHouse.id;
                    } else if (boundList.length === 1) {
                        resolvedHouseRef = boundList[0].id;
                    }
                }
                if (!resolvedHouseRef) {
                    return {
                        response: `⚠️ Укажите дом (\`of house <номер или название>\`). Доступны: ${formatHousesSummary(user)}.`,
                        style: 'output-error'
                    };
                }

                const cleanRoomRef = (roomRef && !isKeywordStep(roomRef, ['skip', 'пропустить', 'any', 'all'])) ? roomRef : '';

                try {
                    const liveRoom = (runtimeHouse && runtimeRoom && (
                        String(runtimeHouse.id).toLowerCase() === resolvedHouseRef.toLowerCase() ||
                        String(runtimeHouse.name || '').toLowerCase() === resolvedHouseRef.toLowerCase() ||
                        String(runtimeHouse.number || '') === resolvedHouseRef
                    )) ? runtimeRoom : null;

                    const res = await window.UserHousesSync.setThingShape(
                        user,
                        resolvedHouseRef,
                        itemRef,
                        sizeRaw,
                        liveRoom,
                        { roomRef: cleanRoomRef || null, resetRot: true }
                    );
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                    const roomText = res.targetRoom ? ` в комнате "${res.targetRoom.name}"` : '';
                    return {
                        response: `📐 Размер предмета "${res.itemName}"${roomText} в "${res.house.name}" установлен: **${res.w}×${res.h}** (X=${res.w} по горизонтали, Y=${res.h} по вертикали; поз. ${res.item.col},${res.item.row}).\n${syncText}`,
                        style: 'output-success',
                        houseMutation: { action: 'shape_thing', houseId: res.house.id, itemId: res.item.id, shape: res.shape, w: res.w, h: res.h, rot: res.rot }
                    };
                } catch (err) {
                    return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
                }
            };

            // 1) Однострочный режим: make size of thing Кровать 2 in the room Спальня of house Дом 2 equal 1x2
            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const parsed = window.UserHousesSync && typeof window.UserHousesSync.parseMakeSizeArgs === 'function'
                    ? window.UserHousesSync.parseMakeSizeArgs(rawArgs)
                    : null;
                if (!parsed || !parsed.itemRef || !parsed.sizeRaw) {
                    return {
                        response: '⚠️ Формат команды:\n`make size of thing <предмет> in room <комната> of house <дом> equal <X>x<Y>`\nПример: `make size of thing Кровать 2 in room Спальня of house Дом 2 equal 1x2` (или `1*2`).\n📏 Стандарт осей: **X** — ширина по горизонтали, **Y** — высота по вертикали.',
                        style: 'output-error'
                    };
                }
                return await executeResize(parsed);
            }

            // 2) Если ввели без параметров — запускаем пошаговый режим
            if (!options || !options.fromTwoStepBar) {
                return {
                    response: `📐 ${baseLabel} (Этап 1): введите предмет (напр: \`Шкаф\`, \`Кровать 2\`, \`bed2\`).\n💡 Или одной строкой: \`make size of thing Кровать 2 in room Спальня of house Дом 2 equal 1x2\``,
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'thing',
                    inputValue: '',
                    inputPlaceholder: 'thing: предмет (напр: Кровать 2 или Шкаф)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            // Если пользователь повторно ввёл `thing`
            if ((steps.length === 1 || lastChip === 'thing') && isKeywordStep(payload, ['thing', 'item', 'предмет', 'вещь'])) {
                return {
                    response: '🪑 Введите название или ID предмета (напр: `Шкаф`, `Кровать 2`).',
                    style: 'output-info',
                    commandSteps: steps.length === 1 ? [steps[0], 'thing'] : steps,
                    nextStepLabel: 'thing',
                    inputValue: '',
                    inputPlaceholder: 'thing: название предмета...'
                };
            }

            if (steps.length === 1 || (steps.length === 2 && lastChip === 'thing')) {
                let cleanItem = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(payload)
                    : payload;
                cleanItem = cleanItem.replace(/^(?:thing|item|предмет|вещь)\s+/i, '').trim();
                if (!cleanItem) {
                    return {
                        response: '⚠️ Укажите название или ID предмета.',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'thing',
                        inputValue: '',
                        inputPlaceholder: 'thing: предмет...'
                    };
                }
                return {
                    response: `🪑 Предмет: "${cleanItem}" ➔ парсер добавил \`in room\`.\n🚪 Введите комнату (напр: \`Спальня\`, \`Кухня\`, \`hall\`) или \`skip\`.`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanItem, 'in room'],
                    nextStepLabel: 'in room',
                    inputValue: '',
                    inputPlaceholder: 'in room: комната (или skip)...'
                };
            }

            const itemOffset = String(steps[1] || '').trim().toLowerCase() === 'thing' ? 2 : 1;
            const findValAfter = (kws) => {
                const idx = steps.findIndex(s => kws.includes(String(s || '').trim().toLowerCase()));
                return (idx !== -1 && idx + 1 < steps.length) ? steps[idx + 1] : '';
            };

            if (lastChip === 'in room' || (steps.length === itemOffset + 1)) {
                if (isKeywordStep(payload, ['in room', 'in the room', 'of room', 'to room', 'в комнате'])) {
                    return {
                        response: '🚪 Введите комнату (напр: `Спальня`, `Кухня`, `hall`) или `skip`.',
                        style: 'output-info',
                        commandSteps: lastChip === 'in room' ? steps : [...steps, 'in room'],
                        nextStepLabel: 'in room',
                        inputValue: '',
                        inputPlaceholder: 'in room: комната (или skip)...'
                    };
                }
                const cleanRoom = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(payload)
                    : payload;
                const roomVal = isKeywordStep(cleanRoom, ['skip', 'пропустить']) ? 'skip' : cleanRoom;
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                const skipHint = boundList.length === 1 ? ' (или `skip` для единственного дома)' : '';
                return {
                    response: `🚪 Комната: \`${roomVal}\` ➔ парсер добавил \`of house\`.\n🏠 Введите дом${skipHint} (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, roomVal, 'of house'],
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: boundList.length === 1 ? 'of house: дом (или skip)...' : 'of house: дом (напр: Дом 2)...'
                };
            }

            if (lastChip === 'of house') {
                if (isKeywordStep(payload, ['of house', 'of home', 'in house', 'to house', 'дома', 'в доме'])) {
                    const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                    return {
                        response: `🏠 Введите дом (доступны: ${formatHousesSummary(user)}).`,
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: boundList.length === 1 ? 'of house: дом (или skip)...' : 'of house: дом (напр: Дом 2)...'
                    };
                }
                const cleanHouse = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(payload)
                    : payload;
                if (!cleanHouse) {
                    return {
                        response: `⚠️ Укажите дом (${formatHousesSummary(user)}).`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: дом...'
                    };
                }
                return {
                    response: `🏠 Дом: \`${cleanHouse}\` ➔ парсер добавил \`equal\`.\n📐 Введите размер \`XxY\` (или \`X*Y\`), напр: \`1x2\`, \`2x4\`, \`3x2\`.`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanHouse, 'equal'],
                    nextStepLabel: 'equal',
                    inputValue: '',
                    inputPlaceholder: 'equal: размер (напр: 1x2 или 2x4)...'
                };
            }

            if (lastChip !== 'equal' && isKeywordStep(payload, ['equal', 'equals', 'equal to', 'to', '=', 'равно', 'равным'])) {
                return {
                    response: '📐 Введите размер `XxY` (или `X*Y`), напр: `1x2`, `2x4`, `3x2`.',
                    style: 'output-info',
                    commandSteps: [...steps, 'equal'],
                    nextStepLabel: 'equal',
                    inputValue: '',
                    inputPlaceholder: 'equal: размер (напр: 1x2)...'
                };
            }
            if (lastChip === 'equal' && isKeywordStep(payload, ['equal', 'equals', 'equal to', 'to', '=', 'равно', 'равным'])) {
                return {
                    response: '📐 Введите размер `XxY` (или `X*Y`), напр: `1x2`, `2x4`, `3x2`.',
                    style: 'output-info',
                    commandSteps: steps,
                    nextStepLabel: 'equal',
                    inputValue: '',
                    inputPlaceholder: 'equal: размер (напр: 1x2)...'
                };
            }

            const cleanSizePayload = payload.replace(/^(?:equal(?:\s+to)?|equals|=|равно|равным)\s+/i, '').trim();
            return await executeResize({
                itemRef: steps[itemOffset],
                roomRef: findValAfter(['in room', 'in the room', 'of room']) || steps[itemOffset + 2],
                houseRef: findValAfter(['of house', 'of home', 'in house']) || steps[itemOffset + 4],
                sizeRaw: cleanSizePayload
            });
        }
    });

    // 18. Строгое переименование дома: Rename house Дом 1 to Чапаева (без LocalFS-фоллбэка и без bare 'rename')
    CommandRegistry.register({
        names: [
            'rename house',
            'rename home',
            'переименовать дом',
            'переименуй дом',
            'перейменувати будинок',
            'перейменувати дім'
        ],
        description: 'Переименовать дом: Rename house Дом 1 to Чапаева (поддерживает 1 строку и пошаговый ввод)',
        category: 'House',
        usage: 'Rename house Дом 1 to Чапаева',
        handler: async (parameters, options = {}) => {
            const matchedCmd = String((parameters && parameters.matchedCmd) || 'rename house').trim().toLowerCase();
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeHouseRename = async (oldRefInput, newNameInput) => {
                const { user, error } = await requireAuthedUserForHouses();
                if (error) return error;

                if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                    await window.UserHousesSync.syncFromDb(user).catch(() => {});
                }

                const cleanOldRef = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(oldRefInput || '').trim(), { allowTheBeforeAny: true })
                    : String(oldRefInput || '').trim();
                const cleanNewName = String(newNameInput || '').trim().replace(/^(?:to|в|на)\s+/i, '').replace(/^["']|["']$/g, '').trim();

                try {
                    const res = await window.UserHousesSync.renameHouse(user, cleanOldRef, cleanNewName);
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                    return {
                        response: `🏠 Дом "${res.oldName}" переименован в "${res.newName}"!\n${syncText}\n💡 Теперь можно открывать: \`go to ${res.newName}\` или просто \`${res.newName}\`.`,
                        style: 'output-success',
                        houseMutation: {
                            action: 'rename_house',
                            houseId: res.house.id,
                            oldName: res.oldName,
                            newName: res.newName
                        }
                    };
                } catch (err) {
                    return {
                        response: '❌ ' + (err && err.message ? err.message : String(err)) + `\nДоступны: ${formatHousesSummary(user)}`,
                        style: 'output-error'
                    };
                }
            };

            // Однострочный режим: Rename house Дом 1 to Чапаева
            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const sepMatch = rawArgs.match(/^(.*?)\s+(?:to|->|→|=>|в|на)\s+(.+)$/i);
                if (sepMatch) {
                    const oldRef = sepMatch[1].trim();
                    const newName = sepMatch[2].trim();
                    if (oldRef && newName) {
                        return await executeHouseRename(oldRef, newName);
                    }
                }
                return {
                    response: '⚠️ Укажите формат: `Rename house <текущий дом> to <новое название>`\nПример: `Rename house Дом 1 to Чапаева`, `Rename house Дом 2 to Строителей`.',
                    style: 'output-error'
                };
            }

            // Поэтапный режим: rename house -> <дом> -> (авто: to) -> <новое имя>
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = matchedCmd.includes('home') ? matchedCmd : 'rename house';
            if (!options || !options.fromTwoStepBar) {
                return {
                    response: `🏠 Rename house (Шаг 1/2): введите номер или название дома для переименования (доступны: ${formatHousesSummary(user)}).\n💡 Или одной строкой: \`Rename house Дом 1 to Чапаева\`.`,
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'house',
                    inputValue: '',
                    inputPlaceholder: 'house: какой дом переименовать (напр: Дом 1)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();

            if (steps.length === 1) {
                const cleanOld = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(payload, { allowTheBeforeAny: true })
                    : payload;
                if (!cleanOld) {
                    return {
                        response: `⚠️ Укажите дом (${formatHousesSummary(user)}).`,
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'house',
                        inputValue: '',
                        inputPlaceholder: 'house: какой дом переименовать...'
                    };
                }
                return {
                    response: `🏠 Выбран дом: "${cleanOld}" ➔ парсер добавил \`to\`.\n✏️ Шаг 2/2: введите новое название дома (напр: \`Чапаева\`, \`Строителей\`, \`Аврора\`).`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanOld, 'to'],
                    nextStepLabel: 'new name',
                    inputValue: '',
                    inputPlaceholder: 'new name: новое название (напр: Чапаева)...'
                };
            }

            if (steps.length === 2 || (steps[steps.length - 1].toLowerCase() === 'to' && isKeywordStep(payload, ['to', 'в', 'на', '->']))) {
                if (!isKeywordStep(payload, ['to', 'в', 'на', '->'])) {
                    return {
                        response: '⚠️ Введите `to` (или сразу новое название).',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'new name',
                        inputValue: '',
                        inputPlaceholder: 'Введите to...'
                    };
                }
                return {
                    response: '✏️ Введите новое название дома (напр: `Чапаева`).',
                    style: 'output-info',
                    commandSteps: steps[steps.length - 1].toLowerCase() === 'to' ? steps : [...steps, 'to'],
                    nextStepLabel: 'new name',
                    inputValue: '',
                    inputPlaceholder: 'new name: новое название (напр: Чапаева)...'
                };
            }

            return await executeHouseRename(steps[1], payload);
        }
    });

    // 19. Add link (привязать очередь к предмету: Add link with queue <id> to thing <предмет> in room <комната> of house <дом>)
    CommandRegistry.register({
        names: ['add link', 'link thing', 'attach queue', 'привязать очередь', 'привязать вещь', 'привʼязати чергу'],
        description: 'Привязать номер очереди Дашборда к предмету в комнате: Add link with queue <id> to thing <предмет> in room <комната> of house <дом>',
        category: 'House',
        usage: 'Add link with queue 10 to thing Диван in room Зал of house Чапаева',
        handler: async (parameters, options = {}) => {
            const matchedCmd = String((parameters && parameters.matchedCmd) || 'add link').trim().toLowerCase();
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
            const baseLabel = matchedCmd === 'add link' ? 'Add link' : matchedCmd;

            const executeAddLink = async ({ queueInput, thingRef, roomRef, houseRef }) => {
                const { user, error } = await requireAuthedUserForHouses();
                if (error) return error;
                if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                    await window.UserHousesSync.syncFromDb(user).catch(() => {});
                }

                let resolvedHouseRef = String(houseRef || '').trim();
                const runtimeHouse = options && options.houseRuntime && options.houseRuntime.house;
                const runtimeRoom = options && options.houseRuntime && options.houseRuntime.room;
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                if (!resolvedHouseRef || isKeywordStep(resolvedHouseRef, ['skip', 'пропустить'])) {
                    if (runtimeHouse && runtimeHouse.id) resolvedHouseRef = runtimeHouse.id;
                    else if (boundList.length === 1) resolvedHouseRef = boundList[0].id;
                }
                if (!resolvedHouseRef) {
                    return {
                        response: `⚠️ Укажите дом (\`of house <номер или название>\`). Доступны: ${formatHousesSummary(user)}.`,
                        style: 'output-error'
                    };
                }

                const cleanRoomRef = (roomRef && !isKeywordStep(roomRef, ['skip', 'пропустить', 'any', 'all'])) ? roomRef : '';
                try {
                    const liveRoom = (runtimeHouse && runtimeRoom && (
                        String(runtimeHouse.id).toLowerCase() === resolvedHouseRef.toLowerCase() ||
                        String(runtimeHouse.name || '').toLowerCase() === resolvedHouseRef.toLowerCase() ||
                        String(runtimeHouse.number || '') === resolvedHouseRef
                    )) ? runtimeRoom : null;

                    const res = await window.UserHousesSync.addLink(
                        user,
                        queueInput,
                        thingRef,
                        cleanRoomRef,
                        resolvedHouseRef,
                        liveRoom
                    );
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                    const qText = res.queueId > 0 ? `привязан к Queue #${res.queueId}` : 'отвязан от очереди (Queue #0)';
                    const rText = res.targetRoom ? ` (комната "${res.targetRoom.name}")` : '';
                    return {
                        response: `🔗 Предмет "${res.itemName}"${rText} в "${res.house.name}" ${qText}.\n${syncText}`,
                        style: 'output-success',
                        houseMutation: { action: 'add_link', houseId: res.house.id, itemId: res.item.id, queueId: res.queueId }
                    };
                } catch (err) {
                    return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
                }
            };

            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const m = rawArgs.match(/^(?:with\s+)?queue(?:\s+id)?\s+([^\s]+)\s+to\s+(?:thing\s+|item\s+)?(.+)$/i);
                if (!m) {
                    return {
                        response: '⚠️ Формат команды:\n`Add link with queue <номер> to thing <предмет> in room <комната> of house <дом>`\nПример: `Add link with queue 10 to thing Диван in room Зал of house Чапаева`.',
                        style: 'output-error'
                    };
                }
                const queueInput = m[1].trim();
                const rest = m[2].trim();
                const locMatch = rest.match(/^(.*?)(?:\s+(?:in|to)\s+(?:the\s+)?room\s+(.*?))?(?:\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+))?$/i);
                let thingRef = rest;
                let roomRef = '';
                let houseRef = '';
                const rIdx = rest.search(/\s+(?:in|to)\s+(?:the\s+)?room\s+/i);
                const hIdx = rest.search(/\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+/i);
                if (rIdx !== -1 || hIdx !== -1) {
                    const splitAt = (rIdx !== -1 && hIdx !== -1) ? Math.min(rIdx, hIdx) : (rIdx !== -1 ? rIdx : hIdx);
                    thingRef = rest.slice(0, splitAt).trim();
                    const tail = rest.slice(splitAt).trim();
                    const rm = tail.match(/(?:^|\s)(?:in|to)\s+(?:the\s+)?room\s+(.*?)(?=\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+|$)/i);
                    const hm = tail.match(/(?:^|\s)(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                    if (rm) roomRef = rm[1].trim();
                    if (hm) houseRef = hm[1].trim();
                } else if (locMatch && locMatch[1]) {
                    thingRef = locMatch[1].trim();
                }
                return await executeAddLink({ queueInput, thingRef, roomRef, houseRef });
            }

            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            if (!options || !options.fromTwoStepBar) {
                return {
                    response: '🔗 Add link (Шаг 1/4) ➔ парсер добавил `with queue`.\n🔢 Введите ID очереди Дашборда (например: `10`, или `0` / `-` для отвязки).',
                    style: 'output-info',
                    commandSteps: [baseLabel, 'with queue'],
                    nextStepLabel: 'with queue',
                    inputValue: '',
                    inputPlaceholder: 'with queue: ID очереди (напр: 10)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel, 'with queue'];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            const findValAfter = (kws) => {
                const idx = steps.findIndex(s => kws.includes(String(s || '').trim().toLowerCase()));
                return (idx !== -1 && idx + 1 < steps.length) ? steps[idx + 1] : '';
            };

            if (lastChip === 'with queue' || lastChip === 'with queue id' || steps.length === 1) {
                if (isKeywordStep(payload, ['with queue', 'with queue id', 'queue', 'queue id'])) {
                    return {
                        response: '🔢 Введите ID очереди (например: `10`, или `0` / `-` для отвязки).',
                        style: 'output-info',
                        commandSteps: steps.length === 1 ? [steps[0], 'with queue'] : steps,
                        nextStepLabel: 'with queue',
                        inputValue: '',
                        inputPlaceholder: 'with queue: ID очереди (напр: 10)...'
                    };
                }
                const cleanQ = payload.replace(/^(?:with\s+)?queue(?:\s+id)?\s+/i, '').trim();
                if (!cleanQ) {
                    return {
                        response: '⚠️ Укажите номер очереди (напр: `10`).',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'with queue',
                        inputValue: '',
                        inputPlaceholder: 'with queue: ID очереди...'
                    };
                }
                const nextSteps = steps.length === 1
                    ? [steps[0], 'with queue', cleanQ, 'to thing']
                    : [...steps, cleanQ, 'to thing'];
                return {
                    response: `🔢 Очередь: \`#${cleanQ}\` ➔ парсер добавил \`to thing\`.\n🪑 Шаг 2/4: введите название или ID предмета (например: \`Диван\`, \`sofa\`).`,
                    style: 'output-info',
                    commandSteps: nextSteps,
                    nextStepLabel: 'to thing',
                    inputValue: '',
                    inputPlaceholder: 'to thing: предмет (напр: Диван)...'
                };
            }

            if (lastChip === 'to thing') {
                if (isKeywordStep(payload, ['to thing', 'thing', 'to item', 'item'])) {
                    return {
                        response: '🪑 Введите название или ID предмета (например: `Диван`, `sofa`).',
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'to thing',
                        inputValue: '',
                        inputPlaceholder: 'to thing: предмет...'
                    };
                }
                const cleanThing = payload.replace(/^to\s+(?:thing|item)\s+/i, '').trim();
                if (!cleanThing) {
                    return {
                        response: '⚠️ Укажите название или ID предмета.',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'to thing',
                        inputValue: '',
                        inputPlaceholder: 'to thing: предмет...'
                    };
                }
                return {
                    response: `🪑 Предмет: "${cleanThing}" ➔ парсер добавил \`in room\`.\n🚪 Шаг 3/4: введите комнату (напр: \`Зал\`, \`Кухня\`, \`Спальня\`) или \`skip\`.`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanThing, 'in room'],
                    nextStepLabel: 'in room',
                    inputValue: '',
                    inputPlaceholder: 'in room: комната (или skip)...'
                };
            }

            if (lastChip === 'in room') {
                if (isKeywordStep(payload, ['in room', 'in the room', 'to room', 'room'])) {
                    return {
                        response: '🚪 Введите комнату (напр: `Зал`, `Спальня`) или `skip`.',
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'in room',
                        inputValue: '',
                        inputPlaceholder: 'in room: комната (или skip)...'
                    };
                }
                const cleanRoom = payload.replace(/^(?:in|to)\s+(?:the\s+)?room\s+/i, '').trim() || 'skip';
                return {
                    response: `🚪 Комната: \`${cleanRoom}\` ➔ парсер добавил \`of house\`.\n🏠 Шаг 4/4: введите дом (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, cleanRoom, 'of house'],
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: 'of house: дом (напр: Чапаева или Дом 1)...'
                };
            }

            if (lastChip === 'of house' && isKeywordStep(payload, ['of house', 'in house', 'to house', 'house', 'of home'])) {
                return {
                    response: `🏠 Введите дом (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: steps,
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: 'of house: дом...'
                };
            }

            const cleanHouse = payload.replace(/^(?:of|in|to)\s+(?:the\s+)?(?:house|home)\s+/i, '').trim();
            return await executeAddLink({
                queueInput: findValAfter(['with queue', 'with queue id']),
                thingRef: findValAfter(['to thing', 'to item']),
                roomRef: findValAfter(['in room', 'in the room', 'to room']),
                houseRef: cleanHouse
            });
        }
    });

    // 20. Перемещение комнаты без наезда: move room <комната> [of house <дом>] to <col,row>
    CommandRegistry.register({
        names: ['move room', 'переместить комнату', 'передвинуть комнату', 'перемістити кімнату'],
        description: 'Переместить комнату на плане дома (без наезда на другие комнаты): move room <комната> of house <дом> to <col,row>',
        category: 'House',
        usage: 'move room Ванная of house Дом 1 to 13,7',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'move room';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeMoveRoom = async (roomRef, houseRef, coordsRaw) => {
                const coords = parseMoveCoords(coordsRaw);
                if (!coords) {
                    return { response: `⚠️ Укажите координаты \`col,row\` (например: \`13,7\`). Получено: "${coordsRaw}".`, style: 'output-error' };
                }
                let resolvedHouseRef = String(houseRef || '').trim();
                const runtimeHouse = options && options.houseRuntime && options.houseRuntime.house;
                const runtimeRoom = options && options.houseRuntime && options.houseRuntime.room;
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                if (!resolvedHouseRef || isKeywordStep(resolvedHouseRef, ['skip', 'пропустить'])) {
                    if (runtimeHouse && runtimeHouse.id) resolvedHouseRef = runtimeHouse.id;
                    else if (boundList.length === 1) resolvedHouseRef = boundList[0].id;
                }
                if (!resolvedHouseRef) {
                    return { response: `⚠️ Укажите дом. Доступны: ${formatHousesSummary(user)}.`, style: 'output-error' };
                }
                const liveRoom = (runtimeHouse && runtimeRoom && (
                    String(runtimeHouse.id).toLowerCase() === resolvedHouseRef.toLowerCase() ||
                    String(runtimeHouse.name || '').toLowerCase() === resolvedHouseRef.toLowerCase()
                )) ? runtimeRoom : null;
                try {
                    const res = await window.UserHousesSync.moveRoom(user, resolvedHouseRef, roomRef, coords.col, coords.row, liveRoom);
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                    return {
                        response: `🚪 Комната "${res.roomRecord.name}" в "${res.house.name}" перемещена на (${res.roomRecord.col},${res.roomRecord.row}) [${res.roomRecord.w}×${res.roomRecord.h}].\n${syncText}`,
                        style: 'output-success',
                        houseMutation: { action: 'move_room', houseId: res.house.id, roomId: res.roomRecord.id, col: res.roomRecord.col, row: res.roomRecord.row }
                    };
                } catch (err) {
                    return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
                }
            };

            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const toMatch = rawArgs.match(/^(.*?)\s+(?:to|at)\s+(\d+\s*[,;:\s]\s*\d+)\s*$/i);
                if (!toMatch) {
                    return {
                        response: '⚠️ Формат: `move room <комната> [of house <дом>] to <col,row>`\nПример: `move room Коридор of house Дом 1 to 7,7`.',
                        style: 'output-error'
                    };
                }
                let left = toMatch[1].trim();
                const coordsRaw = toMatch[2].trim();
                let houseRef = '';
                const hm = left.match(/^(.*?)\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                if (hm) {
                    left = hm[1].trim();
                    houseRef = hm[2].trim();
                }
                return await executeMoveRoom(left, houseRef, coordsRaw);
            }

            if (!options || !options.fromTwoStepBar) {
                return {
                    response: `🚪 move room (Шаг 1/3): введите название комнаты.\n💡 Или одной строкой: \`move room <комната> of house <дом> to <col,row>\``,
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'room',
                    inputValue: '',
                    inputPlaceholder: 'room: название комнаты...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            if (steps.length === 1) {
                return {
                    response: `🚪 Комната: "${payload}" ➔ парсер добавил \`of house\`.\n🏠 Введите дом (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: 'of house: дом...'
                };
            }
            if (lastChip === 'of house') {
                if (isKeywordStep(payload, ['of house', 'in house', 'of home'])) {
                    return { response: `🏠 Введите дом (${formatHousesSummary(user)}).`, style: 'output-info', commandSteps: steps, nextStepLabel: 'of house', inputValue: '', inputPlaceholder: 'of house: дом...' };
                }
                return {
                    response: `🏠 Дом: "${payload}" ➔ парсер добавил \`to\`.\n📍 Введите новые координаты \`col,row\` (например: \`7,7\`).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'to'],
                    nextStepLabel: 'to',
                    inputValue: '',
                    inputPlaceholder: 'to: координаты col,row (напр: 7,7)...'
                };
            }
            if (lastChip === 'to' && isKeywordStep(payload, ['to', 'at'])) {
                return { response: '📍 Введите координаты `col,row` (например: `7,7`).', style: 'output-info', commandSteps: steps, nextStepLabel: 'to', inputValue: '', inputPlaceholder: 'to: col,row...' };
            }
            return await executeMoveRoom(steps[1], steps[3], payload);
        }
    });

    // 21. Изменение размера комнаты: make size of room <комната> [of house <дом>] equal <W>x<H>
    CommandRegistry.register({
        names: ['make size of room', 'set size of room', 'resize room', 'размер комнаты', 'розмір кімнати'],
        description: 'Изменить размер W×H комнаты без наезда на другие: make size of room <комната> [of house <дом>] equal <W>x<H>',
        category: 'House',
        usage: 'make size of room Спальня of house Дом 1 equal 7x6',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'make size of room';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeResizeRoom = async (roomRef, houseRef, sizeRaw) => {
                const sm = String(sizeRaw || '').trim().match(/^(\d+)\s*[*xх×]\s*(\d+)$/i);
                if (!sm) {
                    return { response: `⚠️ Укажите размер комнаты в формате \`WxH\` (например: \`8x6\`, минимум \`2x2\`). Получено: "${sizeRaw}".`, style: 'output-error' };
                }
                const newW = parseInt(sm[1], 10);
                const newH = parseInt(sm[2], 10);
                if (newW < 2 || newH < 2) {
                    return { response: `⚠️ Минимальный размер комнаты — 2×2 (например: \`8x6\`). Получено: "${sizeRaw}".`, style: 'output-error' };
                }

                let resolvedHouseRef = String(houseRef || '').trim();
                const runtimeHouse = options && options.houseRuntime && options.houseRuntime.house;
                const runtimeRoom = options && options.houseRuntime && options.houseRuntime.room;
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                if (!resolvedHouseRef || isKeywordStep(resolvedHouseRef, ['skip', 'пропустить'])) {
                    if (runtimeHouse && runtimeHouse.id) resolvedHouseRef = runtimeHouse.id;
                    else if (boundList.length === 1) resolvedHouseRef = boundList[0].id;
                }
                if (!resolvedHouseRef) {
                    return { response: `⚠️ Укажите дом. Доступны: ${formatHousesSummary(user)}.`, style: 'output-error' };
                }
                const liveRoom = (runtimeHouse && runtimeRoom && (
                    String(runtimeHouse.id).toLowerCase() === resolvedHouseRef.toLowerCase() ||
                    String(runtimeHouse.name || '').toLowerCase() === resolvedHouseRef.toLowerCase()
                )) ? runtimeRoom : null;
                try {
                    const res = await window.UserHousesSync.resizeRoom(user, resolvedHouseRef, roomRef, newW, newH, liveRoom);
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                    return {
                        response: `📐 Размер комнаты "${res.roomRecord.name}" в "${res.house.name}" изменён на **${res.w}×${res.h}** (поз. ${res.roomRecord.col},${res.roomRecord.row}).\n${syncText}`,
                        style: 'output-success',
                        houseMutation: { action: 'resize_room', houseId: res.house.id, roomId: res.roomRecord.id, w: res.w, h: res.h }
                    };
                } catch (err) {
                    return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
                }
            };

            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const eqMatch = rawArgs.match(/^(.*?)\s+(?:equal(?:\s+to)?|equals|=|равно|рівно)\s+([^\s]+)\s*$/i);
                if (!eqMatch) {
                    return {
                        response: '⚠️ Формат: `make size of room <комната> [of house <дом>] equal <W>x<H>`\nПример: `make size of room Кухня of house Дом 1 equal 8x6`.',
                        style: 'output-error'
                    };
                }
                let left = eqMatch[1].trim();
                const sizeRaw = eqMatch[2].trim();
                let houseRef = '';
                const hm = left.match(/^(.*?)\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                if (hm) {
                    left = hm[1].trim();
                    houseRef = hm[2].trim();
                }
                return await executeResizeRoom(left, houseRef, sizeRaw);
            }

            if (!options || !options.fromTwoStepBar) {
                return {
                    response: `📐 make size of room (Шаг 1/3): введите название комнаты.\n💡 Или одной строкой: \`make size of room <комната> of house <дом> equal <W>x<H>\``,
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'room',
                    inputValue: '',
                    inputPlaceholder: 'room: название комнаты...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            if (steps.length === 1) {
                return {
                    response: `🚪 Комната: "${payload}" ➔ парсер добавил \`of house\`.\n🏠 Введите дом (доступны: ${formatHousesSummary(user)}).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'of house'],
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: 'of house: дом...'
                };
            }
            if (lastChip === 'of house') {
                if (isKeywordStep(payload, ['of house', 'in house', 'of home'])) {
                    return { response: `🏠 Введите дом (${formatHousesSummary(user)}).`, style: 'output-info', commandSteps: steps, nextStepLabel: 'of house', inputValue: '', inputPlaceholder: 'of house: дом...' };
                }
                return {
                    response: `🏠 Дом: "${payload}" ➔ парсер добавил \`equal\`.\n📐 Введите размер \`WxH\` (например: \`8x6\`).`,
                    style: 'output-info',
                    commandSteps: [...steps, payload, 'equal'],
                    nextStepLabel: 'equal',
                    inputValue: '',
                    inputPlaceholder: 'equal: размер WxH...'
                };
            }
            if (lastChip === 'equal' && isKeywordStep(payload, ['equal', 'equals', '=', 'равно'])) {
                return { response: '📐 Введите размер `WxH` (например: `8x6`).', style: 'output-info', commandSteps: steps, nextStepLabel: 'equal', inputValue: '', inputPlaceholder: 'equal: WxH...' };
            }
            return await executeResizeRoom(steps[1], steps[3], payload);
        }
    });

    // 22. Шторы на окнах: open window / close window / toggle curtains
    const registerCurtainCommand = (names, targetState, desc) => {
        CommandRegistry.register({
            names,
            description: desc,
            category: 'House',
            usage: `${names[0]} [окно] [of house <дом>]`,
            handler: async (parameters, options = {}) => {
                const { user, error } = await requireAuthedUserForHouses();
                if (error) return error;

                const baseLabel = String((parameters && parameters.matchedCmd) || names[0]).trim();
                const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

                const applyCurtains = async (itemRef, houseRef) => {
                    let resolvedHouseRef = String(houseRef || '').trim();
                    const runtimeHouse = options && options.houseRuntime && options.houseRuntime.house;
                    const runtimeRoom = options && options.houseRuntime && options.houseRuntime.room;
                    const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                    if (!resolvedHouseRef || isKeywordStep(resolvedHouseRef, ['skip', 'пропустить'])) {
                        if (runtimeHouse && runtimeHouse.id) resolvedHouseRef = runtimeHouse.id;
                        else if (boundList.length === 1) resolvedHouseRef = boundList[0].id;
                    }
                    if (!resolvedHouseRef) {
                        return {
                            response: `⚠️ Укажите дом (\`of house <номер или название>\`). Доступны: ${formatHousesSummary(user)}.`,
                            style: 'output-error'
                        };
                    }
                    const liveRoom = (runtimeHouse && runtimeRoom && (
                        String(runtimeHouse.id).toLowerCase() === resolvedHouseRef.toLowerCase() ||
                        String(runtimeHouse.name || '').toLowerCase() === resolvedHouseRef.toLowerCase()
                    )) ? runtimeRoom : null;

                    try {
                        const res = await window.UserHousesSync.setWindowCurtains(user, resolvedHouseRef, itemRef, targetState, liveRoom);
                        const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                        const stateEmoji = res.curtainState === 'closed' ? '🪟 Шторы закрыты' : '🪟 Шторы открыты';
                        return {
                            response: `${stateEmoji} (${res.label}) в доме "${res.house.name}".\n${syncText}`,
                            style: 'output-success',
                            houseMutation: { action: 'window_curtains', houseId: res.house.id, curtainState: res.curtainState }
                        };
                    } catch (err) {
                        return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
                    }
                };

                if (!options || !options.fromTwoStepBar) {
                    let itemRef = '';
                    let houseRef = '';
                    if (rawArgs) {
                        const hm = rawArgs.match(/^(.*?)\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                        if (hm) {
                            itemRef = hm[1].trim();
                            houseRef = hm[2].trim();
                        } else {
                            itemRef = rawArgs;
                        }
                        const rm = itemRef.match(/^(.*?)\s+(?:in|of|at)\s+(?:the\s+)?room\s+(.+)$/i);
                        if (rm) {
                            itemRef = rm[1].trim();
                        }
                    }
                    const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                    if (houseRef || (options && options.houseRuntime && options.houseRuntime.house) || boundList.length === 1) {
                        return await applyCurtains(itemRef, houseRef);
                    }
                    return {
                        response: `🪟 ${baseLabel}: введите дом (доступны: ${formatHousesSummary(user)}).`,
                        style: 'output-info',
                        commandSteps: itemRef ? [baseLabel, itemRef, 'of house'] : [baseLabel, 'all', 'of house'],
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: дом (напр: Дом 2)...'
                    };
                }

                const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
                const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
                const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();
                if (steps.length === 1) {
                    return await applyCurtains('', payload);
                }
                if (lastChip === 'of house' && isKeywordStep(payload, ['of house', 'in house'])) {
                    return { response: `🏠 Введите дом (${formatHousesSummary(user)}).`, style: 'output-info', commandSteps: steps, nextStepLabel: 'of house', inputValue: '', inputPlaceholder: 'of house: дом...' };
                }
                return await applyCurtains(steps[1] === 'all' ? '' : steps[1], payload);
            }
        });
    };

    registerCurtainCommand(
        ['open window', 'open windows', 'open curtains', 'открыть шторы', 'открыть окно', 'відкрити штори'],
        'open',
        'Открыть шторы на окне (или всех окнах дома)'
    );
    registerCurtainCommand(
        ['close window', 'close windows', 'close curtains', 'закрыть шторы', 'закрыть окно', 'закрити штори'],
        'closed',
        'Закрыть шторы на окне (или всех окнах дома)'
    );
    registerCurtainCommand(
        ['toggle curtains', 'curtains', 'шторы'],
        'toggle',
        'Переключить состояние штор на окне (открыты/закрыты)'
    );

    // 23. Копирование комнаты целиком (с размерами и всей мебелью/вещами, по умолчанию справа от оригинала)
    //     copy room 5 as 6 | пошагово: copy room -> 5 -> (авто: as) -> 6
    CommandRegistry.register({
        names: [
            'copy room', 'duplicate room', 'clone room',
            'копировать комнату', 'скопировать комнату', 'дублировать комнату',
            'скопіювати кімнату', 'копіювати кімнату'
        ],
        description: 'Скопировать комнату со всем содержимым и размером справа от оригинала: copy room 5 as 6',
        category: 'House',
        usage: 'copy room 5 as 6',
        handler: async (parameters, options = {}) => {
            const { user, error } = await requireAuthedUserForHouses();
            if (error) return error;

            const baseLabel = 'copy room';
            const rawArgs = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const findHousesContainingRoom = (roomRef) => {
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];
                if (!window.UserHousesSync || typeof window.UserHousesSync.findRoom !== 'function') return [];
                return boundList.filter(h => Boolean(window.UserHousesSync.findRoom(h, roomRef)));
            };

            const resolveHouseForCopy = (srcRoomRef, explicitHouseRef) => {
                let resolvedHouseRef = String(explicitHouseRef || '').trim();
                const runtimeHouse = options && options.houseRuntime && options.houseRuntime.house;
                const runtimeRoom = options && options.houseRuntime && options.houseRuntime.room;
                const boundList = typeof window.getUserBoundHouses === 'function' ? window.getUserBoundHouses(user) : [];

                if (!resolvedHouseRef || isKeywordStep(resolvedHouseRef, ['skip', 'пропустить'])) {
                    if (runtimeHouse && runtimeHouse.id) {
                        resolvedHouseRef = runtimeHouse.id;
                    } else if (boundList.length === 1) {
                        resolvedHouseRef = boundList[0].id;
                    } else {
                        const matchedHouses = findHousesContainingRoom(srcRoomRef);
                        if (matchedHouses.length === 1) {
                            resolvedHouseRef = matchedHouses[0].id;
                        } else if (matchedHouses.length > 1) {
                            return { ambiguousHouses: matchedHouses };
                        } else if (boundList.length === 0) {
                            return { errorMsg: '⚠️ У вашего аккаунта пока нет домов. Создайте первый командой `Add house`.' };
                        } else {
                            return { errorMsg: `❌ Комната "${srcRoomRef}" не найдена ни в одном из ваших домов (${formatHousesSummary(user)}).` };
                        }
                    }
                }
                const liveRoom = (runtimeHouse && runtimeRoom && (
                    String(runtimeHouse.id).toLowerCase() === resolvedHouseRef.toLowerCase() ||
                    String(runtimeHouse.name || '').toLowerCase() === resolvedHouseRef.toLowerCase() ||
                    String(runtimeHouse.number || '') === resolvedHouseRef
                )) ? runtimeRoom : null;
                return { houseRef: resolvedHouseRef, liveRoom };
            };

            const executeCopyRoom = async (srcRef, newName, explicitHouseRef = '') => {
                if (window.UserHousesSync && typeof window.UserHousesSync.syncFromDb === 'function') {
                    await window.UserHousesSync.syncFromDb(user).catch(() => {});
                }
                const cleanSrc = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(srcRef || '').trim())
                    : String(srcRef || '').trim();
                const cleanNew = String(newName || '').trim()
                    .replace(/^(?:as|to|into|как|в)\s+/i, '')
                    .replace(/^["']|["']$/g, '')
                    .trim();
                if (!cleanSrc) {
                    return { response: '⚠️ Укажите исходную комнату для копирования.', style: 'output-error' };
                }
                if (!cleanNew) {
                    return { response: '⚠️ Укажите новое имя для копии комнаты.', style: 'output-error' };
                }

                const hRes = resolveHouseForCopy(cleanSrc, explicitHouseRef);
                if (hRes.ambiguousHouses) {
                    return { ambiguousHouses: hRes.ambiguousHouses, cleanSrc, cleanNew };
                }
                if (hRes.errorMsg) {
                    return { response: hRes.errorMsg, style: 'output-error' };
                }

                try {
                    const res = await window.UserHousesSync.copyRoom(user, hRes.houseRef, cleanSrc, cleanNew, hRes.liveRoom);
                    const syncText = res.synced ? '💾 Синхронизировано с БД.' : '💾 Сохранено локально.';
                    const itemsText = `скопировано предметов: ${res.copiedItemsCount}`;
                    return {
                        response: `📋 Комната "${res.sourceRoom.name}" скопирована как "${res.newRoom.name}" (${res.newRoom.w}×${res.newRoom.h}, поз. ${res.newRoom.col},${res.newRoom.row} — справа от оригинала; ${itemsText}) в "${res.house.name}".\n${syncText}`,
                        style: 'output-success',
                        houseMutation: {
                            action: 'copy_room',
                            houseId: res.house.id,
                            sourceRoomId: res.sourceRoom.id,
                            roomId: res.newRoom.id,
                            roomName: res.newRoom.name,
                            col: res.newRoom.col,
                            row: res.newRoom.row,
                            w: res.newRoom.w,
                            h: res.newRoom.h,
                            copiedItemsCount: res.copiedItemsCount
                        }
                    };
                } catch (err) {
                    return { response: '❌ ' + (err && err.message ? err.message : String(err)), style: 'output-error' };
                }
            };

            const parseOneLineCopyArgs = (str) => {
                let text = String(str || '').trim();
                let houseRef = '';
                const hmEnd = text.match(/^(.*?)\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                if (hmEnd) {
                    text = hmEnd[1].trim();
                    houseRef = hmEnd[2].trim();
                }
                const asMatch = text.match(/^(.*?)\s+(?:as|to|into|->|→|=>|как|в)\s+(.+)$/i);
                if (!asMatch) return null;
                let srcRef = asMatch[1].trim();
                const newName = asMatch[2].trim();
                const hmSrc = srcRef.match(/^(.*?)\s+(?:of|in)\s+(?:the\s+)?(?:house|home)\s+(.+)$/i);
                if (hmSrc && !houseRef) {
                    srcRef = hmSrc[1].trim();
                    houseRef = hmSrc[2].trim();
                }
                if (!srcRef || !newName) return null;
                return { srcRef, newName, houseRef };
            };

            if ((!options || !options.fromTwoStepBar) && rawArgs) {
                const parsed = parseOneLineCopyArgs(rawArgs);
                if (!parsed) {
                    return {
                        response: '⚠️ Формат команды: `copy room <комната> as <новое имя>` (или с домом: `copy room 5 as 6 of house Дом 1`).\n💡 Либо введите просто `copy room` для пошагового ввода.',
                        style: 'output-error'
                    };
                }
                const res = await executeCopyRoom(parsed.srcRef, parsed.newName, parsed.houseRef);
                if (res && res.ambiguousHouses) {
                    const listStr = res.ambiguousHouses.map(h => `"${h.name}"`).join(', ');
                    return {
                        response: `🏠 Комната "${res.cleanSrc}" есть в нескольких домах: ${listStr} ➔ парсер добавил \`of house\`.\nВведите номер или название дома.`,
                        style: 'output-info',
                        commandSteps: [baseLabel, res.cleanSrc, 'as', res.cleanNew, 'of house'],
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: номер или название дома...'
                    };
                }
                return res;
            }

            if (!options || !options.fromTwoStepBar) {
                return {
                    response: '📋 copy room (Шаг 1/3): введите название или номер комнаты для копирования (ключевое слово `as` подставится автоматически).',
                    style: 'output-info',
                    commandSteps: [baseLabel],
                    nextStepLabel: 'room',
                    inputValue: '',
                    inputPlaceholder: 'room: название или номер комнаты (напр: 5)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) ? options.pendingSteps : [baseLabel];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawArgs).trim();
            const lastChip = String(steps[steps.length - 1] || '').trim().toLowerCase();

            // Шаг 2: ввод исходной комнаты (или сразу "5 as 6")
            if (steps.length === 1) {
                if (!payload) {
                    return {
                        response: '⚠️ Укажите название или номер исходной комнаты.',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'room',
                        inputValue: '',
                        inputPlaceholder: 'room: название или номер комнаты (напр: 5)...'
                    };
                }
                const inlineAs = parseOneLineCopyArgs(payload);
                if (inlineAs) {
                    const res = await executeCopyRoom(inlineAs.srcRef, inlineAs.newName, inlineAs.houseRef);
                    if (res && res.ambiguousHouses) {
                        const listStr = res.ambiguousHouses.map(h => `"${h.name}"`).join(', ');
                        return {
                            response: `🏠 Комната "${res.cleanSrc}" есть в нескольких домах: ${listStr} ➔ парсер добавил \`of house\`.\nВведите дом.`,
                            style: 'output-info',
                            commandSteps: [steps[0] || baseLabel, res.cleanSrc, 'as', res.cleanNew, 'of house'],
                            nextStepLabel: 'of house',
                            inputValue: '',
                            inputPlaceholder: 'of house: номер или название дома...'
                        };
                    }
                    return res;
                }
                return {
                    response: `🚪 Комната: "${payload}" ➔ парсер добавил \`as\`.\n✏️ Шаг 3/3: введите имя новой комнаты (например: \`6\`).`,
                    style: 'output-info',
                    commandSteps: [steps[0] || baseLabel, payload, 'as'],
                    nextStepLabel: 'as',
                    inputValue: '',
                    inputPlaceholder: 'as: имя новой комнаты (напр: 6)...'
                };
            }

            // Шаг 3: ввод нового имени после `as`
            if (lastChip === 'as') {
                if (isKeywordStep(payload, ['as', 'to', 'into', 'как', 'в'])) {
                    return {
                        response: '✏️ Введите имя новой комнаты (например: `6`).',
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'as',
                        inputValue: '',
                        inputPlaceholder: 'as: имя новой комнаты (напр: 6)...'
                    };
                }
                const cleanNew = payload.replace(/^(?:as|to|into|как|в)\s+/i, '').trim();
                if (!cleanNew) {
                    return {
                        response: '⚠️ Укажите новое имя комнаты.',
                        style: 'output-error',
                        commandSteps: steps,
                        nextStepLabel: 'as',
                        inputValue: '',
                        inputPlaceholder: 'as: имя новой комнаты (напр: 6)...'
                    };
                }
                const res = await executeCopyRoom(steps[1], cleanNew, '');
                if (res && res.ambiguousHouses) {
                    const listStr = res.ambiguousHouses.map(h => `"${h.name}"`).join(', ');
                    return {
                        response: `🏠 Комната "${res.cleanSrc}" есть в нескольких домах: ${listStr} ➔ парсер добавил \`of house\`.\nВведите номер или название дома.`,
                        style: 'output-info',
                        commandSteps: [...steps, res.cleanNew, 'of house'],
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: номер или название дома...'
                    };
                }
                return res;
            }

            // Совместимость, если пользователь сам вводил 'as'
            if (steps.length === 2) {
                if (!isKeywordStep(payload, ['as', 'to', 'into', 'как', 'в'])) {
                    const res = await executeCopyRoom(steps[1], payload, '');
                    if (res && res.ambiguousHouses) {
                        return {
                            response: `🏠 Укажите дом (${res.ambiguousHouses.map(h => `"${h.name}"`).join(', ')}).`,
                            style: 'output-info',
                            commandSteps: [...steps, 'as', res.cleanNew, 'of house'],
                            nextStepLabel: 'of house',
                            inputValue: '',
                            inputPlaceholder: 'of house: номер или название дома...'
                        };
                    }
                    return res;
                }
                return {
                    response: '✏️ Введите имя новой комнаты (например: `6`).',
                    style: 'output-info',
                    commandSteps: [...steps, 'as'],
                    nextStepLabel: 'as',
                    inputValue: '',
                    inputPlaceholder: 'as: имя новой комнаты (напр: 6)...'
                };
            }

            // Шаг 4: выбор дома после `of house`
            if (lastChip === 'of house') {
                if (isKeywordStep(payload, ['of house', 'in house', 'of home', 'house'])) {
                    return {
                        response: `🏠 Введите номер или название дома (${formatHousesSummary(user)}).`,
                        style: 'output-info',
                        commandSteps: steps,
                        nextStepLabel: 'of house',
                        inputValue: '',
                        inputPlaceholder: 'of house: номер или название дома...'
                    };
                }
                const newNameVal = steps[3] || '';
                const cleanHouse = payload.replace(/^(?:of|in)\s+(?:the\s+)?(?:house|home)\s+/i, '').trim();
                const res = await executeCopyRoom(steps[1], newNameVal, cleanHouse);
                if (res && res.ambiguousHouses) {
                    return { response: `⚠️ Укажите один конкретный дом (${formatHousesSummary(user)}).`, style: 'output-error' };
                }
                return res;
            }

            const finalRes = await executeCopyRoom(steps[1], payload, '');
            if (finalRes && finalRes.ambiguousHouses) {
                return {
                    response: `🏠 Укажите дом (${finalRes.ambiguousHouses.map(h => `"${h.name}"`).join(', ')}).`,
                    style: 'output-info',
                    commandSteps: [...steps, finalRes.cleanNew, 'of house'],
                    nextStepLabel: 'of house',
                    inputValue: '',
                    inputPlaceholder: 'of house: номер или название дома...'
                };
            }
            return finalRes;
        }
    });
})();

