// commands.js — универсальный диспетчер с поддержкой 2/3-словных команд (включая go to ...)

const LAST_REPEATABLE_CMD_STORAGE_KEY = 'terminal_last_repeatable_command_v1';
const NON_REPEATABLE_CANONICAL_CMDS = new Set([
    'repeat last command',
    'clear',
    'reload',
    'continue'
]);
let inMemoryLastRepeatableCommand = null;

function buildRepeatDisplayText(rawText, options) {
    if (options && options.fromTwoStepBar && Array.isArray(options.pendingSteps) && options.pendingSteps.length > 0) {
        const payload = String(options.stepPayload !== undefined ? options.stepPayload : rawText).trim();
        const base = String(options.pendingSteps[0] || '').trim();
        const middle = options.pendingSteps.slice(1);
        return middle.length > 0
            ? `${base} ${middle.join(' ')} ${payload}`.trim()
            : `${base} ${payload}`.trim();
    }
    return String(rawText || '').trim();
}

function saveLastRepeatableCommand(entry) {
    if (!entry || !entry.rawText) return;
    inMemoryLastRepeatableCommand = entry;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(LAST_REPEATABLE_CMD_STORAGE_KEY, JSON.stringify(entry));
        }
    } catch (e) {}
}

function loadLastRepeatableCommand() {
    if (inMemoryLastRepeatableCommand && inMemoryLastRepeatableCommand.rawText) {
        return inMemoryLastRepeatableCommand;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem(LAST_REPEATABLE_CMD_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.rawText) {
                    inMemoryLastRepeatableCommand = parsed;
                    return parsed;
                }
            }
        }
    } catch (e) {}
    return null;
}

function clearLastRepeatableCommand() {
    inMemoryLastRepeatableCommand = null;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(LAST_REPEATABLE_CMD_STORAGE_KEY);
        }
    } catch (e) {}
}

async function processCommand(rawText, options = {}) {
    const cleanRaw = String(rawText || '').trim().toLowerCase().replace(/\s+/g, ' ');

    let lookupKey = cleanRaw;
    let parsed = parseCommand(rawText);

    // 1. Сначала проверяем точное совпадение всей строки (напр. "who am i", "go to missions", "trash notes")
    if (window.CommandRegistry.getHandler(lookupKey)) {
        // Оставляем lookupKey как есть
    } else {
        // 2. Используем команду из parseCommand (которая уже проверяет 3-словные и 2-словные команды)
        lookupKey = parsed.cmd.toLowerCase();

        if (!window.CommandRegistry.getHandler(lookupKey)) {
            if (parsed.parameters.args.length >= 2) {
                const threeWordKey = lookupKey + ' ' + parsed.parameters.args[0].toLowerCase() + ' ' + parsed.parameters.args[1].toLowerCase();
                if (window.CommandRegistry.getHandler(threeWordKey)) {
                    lookupKey = threeWordKey;
                }
            }
            if (!window.CommandRegistry.getHandler(lookupKey) && parsed.parameters.args.length >= 1) {
                const twoWordKey = lookupKey + ' ' + parsed.parameters.args[0].toLowerCase();
                if (window.CommandRegistry.getHandler(twoWordKey)) {
                    lookupKey = twoWordKey;
                }
            }
        }
    }

    const parameters = { ...parsed.parameters, matchedCmd: lookupKey };
    let handler = window.CommandRegistry.getHandler(lookupKey);

    let response = '';
    let style = '';
    let action = null;
    let editedEntity = null;
    let skipHistorySave = false;
    let inputValue = null;
    let commandPrefix = null;
    let commandSteps = null;
    let nextStepLabel = null;
    let stepEchoText = null;
    let inputPlaceholder = null;
    let isHtml = false;
    let houseMutation = null;

    // Фоллбэк: если введено чистое имя переименованного/пользовательского дома (напр. "Чапаева")
    if (!handler && cleanRaw && typeof window.UserHousesSync !== 'undefined' && typeof fetchCurrentUser === 'function') {
        try {
            const u = await fetchCurrentUser();
            if (u && !u.isGuest) {
                const candidateHouseName = (typeof window.stripLeadingValidArticle === 'function')
                    ? window.stripLeadingValidArticle(String(rawText || '').trim(), { allowTheBeforeAny: true })
                    : String(rawText || '').trim();
                const houseMatch = candidateHouseName ? window.UserHousesSync.findHouse(u, candidateHouseName) : null;
                if (houseMatch) {
                    const goToHandler = window.CommandRegistry.getHandler('go to');
                    if (goToHandler) {
                        const res = await goToHandler(
                            { args: [houseMatch.name], raw_args: houseMatch.name, matchedCmd: 'go to' },
                            { ...options, fromTwoStepBar: true }
                        );
                        if (res) {
                            response = res.response || '';
                            style = res.style || '';
                            action = res.action || null;
                            editedEntity = res.editedEntity || null;
                            skipHistorySave = res.skipHistorySave || false;
                            inputValue = (res.inputValue !== undefined && res.inputValue !== null) ? res.inputValue : null;
                            commandPrefix = res.commandPrefix || null;
                            commandSteps = Array.isArray(res.commandSteps) ? res.commandSteps : null;
                            nextStepLabel = res.nextStepLabel || null;
                            stepEchoText = res.stepEchoText || null;
                            inputPlaceholder = res.inputPlaceholder || null;
                            isHtml = Boolean(res.isHtml);
                            houseMutation = res.houseMutation || null;
                        }
                        const status = style === 'output-error' ? 'failure' : 'success';
                        if (!skipHistorySave) {
                            await saveToCloud(rawText, 'go to', { args: [houseMatch.name], raw_args: houseMatch.name, matchedCmd: 'go to' }, response, `[${status.toUpperCase()}] ${response}`, status);
                        }
                        return { response, style, action, editedEntity, inputValue, commandPrefix, commandSteps, nextStepLabel, stepEchoText, inputPlaceholder, isHtml, houseMutation };
                    }
                }
            }
        } catch (e) {}
    }

    if (!handler) {
        response = `Команда не найдена: '${String(rawText || '').trim()}'. Введите 'commands list' для списка команд или 'support' для обращения в поддержку.`;
        style = 'output-error';
    } else {
        let undoUser = (options && options.houseRuntime && options.houseRuntime.user) || null;
        if (!undoUser && typeof fetchCurrentUser === 'function') {
            try {
                undoUser = await fetchCurrentUser();
            } catch (e) {}
        }
        let undoPre = null;
        try {
            if (window.CommandUndo && typeof window.CommandUndo.capturePreSnapshot === 'function') {
                undoPre = window.CommandUndo.capturePreSnapshot(rawText, lookupKey, undoUser);
            }
        } catch (e) {}

        try {
            const res = await handler(parameters, options);
            if (res) {
                response = res.response || '';
                style = res.style || '';
                action = res.action || null;
                editedEntity = res.editedEntity || null;
                skipHistorySave = res.skipHistorySave || false;
                inputValue = (res.inputValue !== undefined && res.inputValue !== null) ? res.inputValue : null;
                commandPrefix = res.commandPrefix || null;
                commandSteps = Array.isArray(res.commandSteps) ? res.commandSteps : null;
                nextStepLabel = res.nextStepLabel || null;
                stepEchoText = res.stepEchoText || null;
                inputPlaceholder = res.inputPlaceholder || null;
                isHtml = Boolean(res.isHtml);
                houseMutation = res.houseMutation || null;

                if (undoPre && window.CommandUndo && typeof window.CommandUndo.finalizePostSnapshot === 'function') {
                    window.CommandUndo.finalizePostSnapshot(undoPre, res, undoUser);
                }

                const canonicalCmd = window.CommandRegistry && typeof window.CommandRegistry.resolveName === 'function'
                    ? (window.CommandRegistry.resolveName(lookupKey) || lookupKey)
                    : lookupKey;
                const isIntermediateStep = Boolean(commandSteps && commandSteps.length > 0) ||
                    Boolean(commandPrefix) ||
                    (inputValue !== null && inputValue !== undefined);
                const shouldRecordRepeat = !(options && (options.isAutoRefresh || options.isRepeatInvocation)) &&
                    !res.skipRepeatSave &&
                    action !== 'clear' &&
                    !NON_REPEATABLE_CANONICAL_CMDS.has(String(canonicalCmd || '').toLowerCase()) &&
                    !isIntermediateStep;

                if (shouldRecordRepeat) {
                    saveLastRepeatableCommand({
                        rawText: String(rawText || ''),
                        displayText: buildRepeatDisplayText(rawText, options),
                        canonicalCmd,
                        options: {
                            fromTwoStepBar: Boolean(options && options.fromTwoStepBar),
                            pendingSteps: Array.isArray(options && options.pendingSteps) ? [...options.pendingSteps] : null,
                            stepPayload: (options && options.stepPayload !== undefined) ? options.stepPayload : null,
                            stepLabel: (options && options.stepLabel) ? String(options.stepLabel) : null
                        },
                        ts: Date.now()
                    });
                }
            }
        } catch (err) {
            console.error('Ошибка выполнения команды:', err);
            response = `❌ Ошибка выполнения команды: ${err.message || err}`;
            style = 'output-error';
        }
    }

    const status = style === 'output-error' ? 'failure' : 'success';
    const consoleResultLog = `[${status.toUpperCase()}] ${response}`;

    if (!skipHistorySave) {
        await saveToCloud(rawText, parsed.cmd, parameters, response, consoleResultLog, status);
    }

    return { response, style, action, editedEntity, inputValue, commandPrefix, commandSteps, nextStepLabel, stepEchoText, inputPlaceholder, isHtml, houseMutation };
}

if (typeof window !== 'undefined') {
    window.processCommand = processCommand;
    window.LastCommandRepeatSync = {
        getLast: loadLastRepeatableCommand,
        save: saveLastRepeatableCommand,
        clear: clearLastRepeatableCommand
    };
}

