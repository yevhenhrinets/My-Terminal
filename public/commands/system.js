CommandRegistry.register({
    names: ['date', 'дата', 'show date'],
    
    description: 'Date',
    category: 'Datetime',
    usage: 'Date | show date',
    
    handler: async (parameters, options = {}) => {
        if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
            return rejectInlineParamsError(parameters.matchedCmd || 'date', '');
        }
        const now = new Date();
        const timeStr = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        const days = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
        const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
        return { response: `${timeStr} ${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]}`, style: 'output-success' };
    }
});

CommandRegistry.register({
    names: ['time', 'время', 'час'],
    
    description: 'Time',
    category: 'Datetime',
    usage: 'Time',
    
    handler: async (parameters, options = {}) => {
        if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
            return rejectInlineParamsError(parameters.matchedCmd || 'time', '');
        }
        const now = new Date();
        return { response: now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), style: 'output-success' };
    }
});

CommandRegistry.register({
    names: ['datetime'],
    
    description: 'Datetime',
    category: 'Datetime',
    usage: 'Datetime',
    
    handler: async (parameters, options = {}) => {
        if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
            return rejectInlineParamsError(parameters.matchedCmd || 'datetime', '');
        }
        return { response: formatDate(new Date().toISOString()), style: 'output-success' };
    }
});

CommandRegistry.register({
    names: ['echo', 'эхо', 'луна', 'print'],
    
    description: 'Вывод текста (строго в 2 этапа)',
    category: 'System',
    usage: 'echo | print',
    
    handler: async (parameters, options = {}) => {
        const text = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
        const prefix = (parameters && parameters.matchedCmd) ? parameters.matchedCmd : 'echo';

        if (text && !(options && options.fromTwoStepBar)) {
            return {
                response: `⚠️ Команда \`${prefix}\` работает только в 2 этапа — текст нельзя вводить сразу в команде!\n1) Введите \`${prefix}\` без текста\n2) Введите текст после появления команды под строкой ввода.`,
                style: 'output-error'
            };
        }

        if (!text) {
            return {
                response: `📢 Режим \`${prefix}\` активирован. Введите текст в поле ввода и нажмите Enter (или ✕ для отмены).`,
                style: 'output-info',
                commandPrefix: prefix,
                inputValue: '',
                inputPlaceholder: `Введите текст для "${prefix}"...`
            };
        }

        return { 
            response: `Текст: ${text}`, 
            style: 'output-success' 
        };
    }
});

CommandRegistry.register({
    names: ['clear', 'очистить', 'чистка', 'очистити', 'почистити'],
    
    description: 'Clear output',
    category: 'System',
    usage: 'Clear | чистка | почистити',
    
    handler: async (parameters, options = {}) => {
        if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
            return rejectInlineParamsError(parameters.matchedCmd || 'clear', '');
        }
        await saveToCloud('clear', parameters, 'Screen cleared', 'Screen cleared [OK]', 'success');
        return { response: '', style: '', action: 'clear', skipHistorySave: true };
    }
});

CommandRegistry.register({
    names: [
        'reload', 'reload page', 'refresh', 'refresh page', 'reload app', 'hard reload',
        'обновить', 'обновить страницу', 'перезагрузить', 'перезагрузить страницу',
        'оновити', 'оновити сторінку', 'перезавантажити', 'перезавантажити сторінку'
    ],
    
    description: 'Вручную обновить страницу приложения (очистить кэш и перезагрузить)',
    category: 'System',
    usage: 'reload page | reload | refresh | обновить страницу',
    
    handler: async (parameters, options = {}) => {
        if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
            return rejectInlineParamsError(parameters.matchedCmd || 'reload page', '');
        }
        setTimeout(() => {
            if (typeof window.reloadTerminalPage === 'function') {
                window.reloadTerminalPage();
            } else {
                window.location.reload();
            }
        }, 150);
        return { response: '🔄 Обновление страницы и сброс кэша...', style: 'output-info', skipHistorySave: true };
    }
});

CommandRegistry.register({
    names: [
        'repeat last command', 'repeat command', 'repeat last', 'repeat', 'again',
        'повторить последнюю команду', 'повтори последнюю команду', 'повторить команду', 'повторить', 'повтори',
        'повторити останню команду', 'повторити команду', 'повторити'
    ],

    description: 'Повторить последнюю выполненную команду',
    category: 'System',
    usage: 'repeat last command | repeat | повторить',

    handler: async (parameters, options = {}) => {
        if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
            return rejectInlineParamsError(parameters.matchedCmd || 'repeat last command', '');
        }
        const store = window.LastCommandRepeatSync;
        const lastEntry = store && typeof store.getLast === 'function' ? store.getLast() : null;
        if (!lastEntry || !lastEntry.rawText) {
            return {
                response: 'ℹ️ Нет предыдущей команды для повтора.',
                style: 'output-info',
                skipHistorySave: true,
                skipRepeatSave: true
            };
        }

        if (typeof window.processCommand !== 'function') {
            return {
                response: '❌ Обработчик команд не готов.',
                style: 'output-error',
                skipRepeatSave: true
            };
        }

        const replayOpts = {
            fromTwoStepBar: Boolean(lastEntry.options && lastEntry.options.fromTwoStepBar),
            ...(Array.isArray(lastEntry.options && lastEntry.options.pendingSteps)
                ? { pendingSteps: [...lastEntry.options.pendingSteps] }
                : {}),
            ...(lastEntry.options && lastEntry.options.stepPayload !== undefined && lastEntry.options.stepPayload !== null
                ? { stepPayload: lastEntry.options.stepPayload }
                : {}),
            ...(lastEntry.options && lastEntry.options.stepLabel
                ? { stepLabel: lastEntry.options.stepLabel }
                : {}),
            ...(options && options.houseRuntime ? { houseRuntime: options.houseRuntime } : {}),
            ...(options && options.fromHouseUI ? { fromHouseUI: true } : {}),
            isRepeatInvocation: true
        };

        const innerRes = await window.processCommand(lastEntry.rawText, replayOpts);
        const label = lastEntry.displayText || lastEntry.rawText;
        const innerMsg = innerRes && innerRes.response ? innerRes.response : 'Команда выполнена.';
        return {
            response: `🔁 Повтор \`${label}\`:\n${innerMsg}`,
            style: (innerRes && innerRes.style) || 'output-success',
            editedEntity: innerRes ? innerRes.editedEntity : null,
            houseMutation: innerRes ? innerRes.houseMutation : null,
            isHtml: Boolean(innerRes && innerRes.isHtml),
            skipRepeatSave: true
        };
    }
});

