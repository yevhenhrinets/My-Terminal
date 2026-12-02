// commands/fs.js — команды локальной файловой системы Android / PWA (OPFS), все параметры строго в 2 этапа

(function() {
    function cleanArgString(str) {
        if (!str) return '';
        let s = String(str).trim();
        s = s.replace(/^["']|["']$/g, '');
        return s;
    }

    // 1. Команда cd / change directory (строго в 2 этапа)
    CommandRegistry.register({
        names: [
            'cd', 'chdir',
            'change directory', 'change directory to',
            'перейти в папку', 'сменить директорию'
        ],
        description: 'Переход в директорию (строго в 2 этапа: cd -> путь)',
        category: 'FileSystem',
        usage: 'cd -> <путь | .. | ~>',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'cd').trim().toLowerCase();
            let raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (raw) {
                    return rejectInlineParamsError(matchedCmd, '..');
                }
                return {
                    response: `📁 Переход в директорию (\`${matchedCmd}\`): введите путь или имя папки (напр: \`..\`, \`~\`, \`Test1\`) и нажмите Enter (или ✕ для отмены).`,
                    style: 'output-info',
                    commandPrefix: matchedCmd,
                    inputValue: '',
                    inputPlaceholder: 'Путь или имя папки (напр: Test1, .., ~)...'
                };
            }

            if (raw.toLowerCase().startsWith('to ')) {
                raw = raw.slice(3).trim();
            } else if (raw.toLowerCase().startsWith('в ')) {
                raw = raw.slice(2).trim();
            }

            const targetPath = cleanArgString(raw) || '~';

            try {
                const res = await window.LocalFS.cd(targetPath);
                return {
                    response: `📁 Текущая директория: ${res.path}`,
                    style: 'output-success'
                };
            } catch (err) {
                return {
                    response: `❌ ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 2. Команда ls / list / directories / dir / vdir
    CommandRegistry.register({
        names: [
            'ls', 'list', 'directories', 'directories list', 'show directories', 'directories tree', 'dir', 'vdir',
            'list directory', 'list folder',
            'список файлов', 'папки', 'файлы', 'содержимое'
        ],
        description: 'Просмотр содержимого текущей директории',
        category: 'FileSystem',
        usage: 'ls | dir | list directory',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
            if (!(options && options.fromTwoStepBar) && raw) {
                return rejectInlineParamsError(parameters.matchedCmd || 'ls', '');
            }

            try {
                const data = await window.LocalFS.list();
                const pathStr = data.path || '/';
                const totalFolders = data.folders.length;
                const totalFiles = data.files.length;

                let lines = [`📂 Директория: ${pathStr}\n`];

                if (totalFolders === 0 && totalFiles === 0) {
                    lines.push('  (директория пуста)');
                } else {
                    if (totalFolders > 0) {
                        lines.push(`📁 Папки (${totalFolders}):`);
                        data.folders.forEach(f => {
                            lines.push(`  📁 ${f.name}/`);
                        });
                    }

                    if (totalFiles > 0) {
                        if (totalFolders > 0) lines.push('');
                        lines.push(`📄 Файлы (${totalFiles}):`);
                        data.files.forEach(f => {
                            const sizeKb = (f.size / 1024).toFixed(1);
                            lines.push(`  📄 ${f.name} (${sizeKb} KB)`);
                        });
                    }
                }

                lines.push(`\n📊 Всего: ${totalFolders} папок, ${totalFiles} файлов.`);
                lines.push(`💡 Подсказки (все параметры на 2-м этапе):`);
                lines.push(`  • Создать папку: create directory ➔ имя`);
                lines.push(`  • Перейти: cd ➔ имя / .. / ~`);
                lines.push(`  • Найти папку: find directory ➔ запрос`);
                lines.push(`  • Скачать zip: fs export`);

                return {
                    response: lines.join('\n'),
                    style: 'output-info'
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка чтения директории: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 3. Команда pwd / cwd
    CommandRegistry.register({
        names: ['pwd', 'cwd', 'путь'],
        description: 'Показать текущий рабочий путь в хранилище',
        category: 'FileSystem',
        usage: 'pwd',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
            if (!(options && options.fromTwoStepBar) && raw) {
                return rejectInlineParamsError(parameters.matchedCmd || 'pwd', '');
            }

            const status = window.LocalFS.getStatus();
            return {
                response: `📍 Текущий путь: ${status.path}\n💾 Хранилище: ${status.storageType}`,
                style: 'output-info'
            };
        }
    });

    // 4. Команда create directory / mkdir (строго в 2 этапа)
    CommandRegistry.register({
        names: [
            'create directory', 'create a directory', 'create the directory', 'mkdir',
            'add directory', 'add a directory', 'make directory', 'make a directory',
            'add folder', 'create folder', 'create a folder', 'create the folder', 'make folder',
            'создать папку', 'добавить папку', 'новая папка'
        ],
        description: 'Создание новой папки (строго в 2 этапа)',
        category: 'FileSystem',
        usage: 'create directory -> <название>',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();
            const folderName = cleanArgString(raw);
            const prefix = (parameters && parameters.matchedCmd) ? parameters.matchedCmd : 'create directory';

            if (folderName && !(options && options.fromTwoStepBar)) {
                return rejectInlineParamsError(prefix, 'Test1');
            }

            if (!folderName) {
                return {
                    response: '📁 Создание папки: введите название новой папки (или путь a/b/c) и нажмите Enter (или ✕ для отмены).',
                    style: 'output-info',
                    commandPrefix: prefix,
                    inputValue: '',
                    inputPlaceholder: 'Название новой папки (например: Test1 или org/proj)...'
                };
            }

            try {
                const res = await window.LocalFS.mkdir(folderName);
                return {
                    response: `🟢 Папка "${res.name}" успешно создана!\n📂 Путь: ${res.path}\n💡 Для перехода: \`cd\` ➔ \`${res.name}\``,
                    style: 'output-success',
                    undoAction: {
                        type: 'local_fs_trash',
                        name: res.name,
                        description: `создание папки ${res.name}`
                    }
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка создания папки: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 5. Команда del directory / rmdir (строго в 2 этапа)
    CommandRegistry.register({
        names: [
            'del directory', 'delete directory', 'remove directory', 'rmdir',
            'del folder', 'delete folder', 'remove folder',
            'удалить папку', 'удалить директорию'
        ],
        description: 'Удаление папки (строго в 2 этапа)',
        category: 'FileSystem',
        usage: 'del directory -> <название>',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'del directory').trim().toLowerCase();
            let raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (raw) {
                    return rejectInlineParamsError(matchedCmd, 'Test1');
                }
                return {
                    response: `🗑️ Удаление папки (\`${matchedCmd}\`): введите название папки и нажмите Enter (или ✕ для отмены).`,
                    style: 'output-info',
                    commandPrefix: matchedCmd,
                    inputValue: '',
                    inputPlaceholder: 'Название папки для удаления (напр: Test1)...'
                };
            }

            const confirmed = raw.includes('--yes') || raw.includes('-y');
            raw = raw.replace(/--yes|-y/g, '').trim();
            const folderName = cleanArgString(raw);

            if (!folderName) {
                return {
                    response: '❌ Укажите название папки для удаления.',
                    style: 'output-error'
                };
            }

            try {
                const res = await window.LocalFS.trash(folderName, confirmed);
                if (res.cancelled) {
                    return { response: `Операция отменена. Папка "${res.name}" сохранена.`, style: 'output-info' };
                }

                return {
                    response: `🗑️ Папка "${res.name}" удалена (перемещена в корзину).\n💡 Для восстановления: \`undel directory\` ➔ \`${res.name}\``,
                    style: 'output-success',
                    undoAction: {
                        type: 'local_fs_restore_trash',
                        name: res.name,
                        description: `удаление папки ${res.name}`
                    }
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка удаления папки: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 6. Команда undel directory / restore directory (строго в 2 этапа)
    CommandRegistry.register({
        names: [
            'undel directory', 'restore directory',
            'undel folder', 'restore folder',
            'undel', 'восстановить папку'
        ],
        description: 'Восстановление папки из корзины (строго в 2 этапа)',
        category: 'FileSystem',
        usage: 'undel directory -> <название>',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'undel directory').trim().toLowerCase();
            const raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (raw) {
                    return rejectInlineParamsError(matchedCmd, 'Test1');
                }
                return {
                    response: `♻️ Восстановление папки (\`${matchedCmd}\`): введите название папки и нажмите Enter (или ✕ для отмены).`,
                    style: 'output-info',
                    commandPrefix: matchedCmd,
                    inputValue: '',
                    inputPlaceholder: 'Название папки для восстановления (напр: Test1)...'
                };
            }

            const folderName = cleanArgString(raw);
            if (!folderName) {
                return {
                    response: '❌ Укажите название папки для восстановления.',
                    style: 'output-error'
                };
            }

            try {
                const res = await window.LocalFS.restore(folderName);
                return {
                    response: `🟢 Папка "${res.name}" успешно восстановлена в текущую директорию!`,
                    style: 'output-success',
                    undoAction: {
                        type: 'local_fs_trash',
                        name: res.name,
                        description: `восстановление папки ${res.name}`
                    }
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка восстановления: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 6.9. Строгий запрет неясного `rename` без указания сущности (house / directory)
    CommandRegistry.register({
        names: ['rename', 'переименовать', 'переименуй', 'перейменувати'],
        description: 'Уточните объект переименования: rename house или rename directory',
        category: 'FileSystem',
        usage: 'rename house <старый> to <новый> | rename directory <старая> to <новая>',
        handler: async () => {
            return {
                response: '⚠️ Укажите объект переименования:\n• Переименовать дом: `rename house` (или `rename house Дом 1 to Чапаева`)\n• Переименовать папку: `rename directory` (или `rename directory Папка 1 to Папка 2`)',
                style: 'output-error'
            };
        }
    });

    // 7. Команда edit directory / rename directory (строго папки LocalFS: 1 строка или пошагово)
    CommandRegistry.register({
        names: [
            'edit directory', 'rename directory',
            'edit folder', 'rename folder',
            'переименовать папку', 'перейменувати папку'
        ],
        description: 'Переименование папки LocalFS: rename directory Папка 1 to Папка 2 (или пошагово)',
        category: 'FileSystem',
        usage: 'rename directory Папка 1 to Папка 2',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'rename directory').trim().toLowerCase();
            const raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            const executeDirRename = async (oldNameInput, newNameInput) => {
                const oldName = cleanArgString(oldNameInput);
                const newName = cleanArgString(newNameInput);
                if (!oldName || !newName) {
                    return {
                        response: '❌ Укажите старое и новое название папки (например: `rename directory Папка 1 to Папка 2`).',
                        style: 'output-error'
                    };
                }
                try {
                    const res = await window.LocalFS.rename(oldName, newName);
                    return {
                        response: `✏️ Папка "${res.oldName}" успешно переименована в "${res.newName}"!`,
                        style: 'output-success',
                        undoAction: {
                            type: 'local_fs_rename',
                            oldName: res.oldName,
                            newName: res.newName,
                            description: `переименование папки ${res.oldName} → ${res.newName}`
                        }
                    };
                } catch (err) {
                    return {
                        response: `❌ Ошибка переименования папки: ${err.message}`,
                        style: 'output-error'
                    };
                }
            };

            if (!(options && options.fromTwoStepBar)) {
                if (raw) {
                    const sepMatch = raw.match(/^(.*?)\s+(?:to|->|→|=>|в|на)\s+(.+)$/i);
                    if (sepMatch) {
                        return await executeDirRename(sepMatch[1], sepMatch[2]);
                    }
                    if (parameters && parameters.args && parameters.args.length >= 2) {
                        return await executeDirRename(parameters.args[0], parameters.args.slice(1).join(' '));
                    }
                    return {
                        response: `⚠️ Формат: \`${matchedCmd} <старое имя> to <новое имя>\` (например: \`rename directory Папка 1 to Папка 2\`).`,
                        style: 'output-error'
                    };
                }
                return {
                    response: `✏️ Переименование папки (\`${matchedCmd}\`, Шаг 1/2): введите текущее название папки (или \`<старое имя> to <новое имя>\`) и нажмите Enter.`,
                    style: 'output-info',
                    commandSteps: [matchedCmd],
                    nextStepLabel: 'directory',
                    inputValue: '',
                    inputPlaceholder: 'directory: текущее название папки (напр: Папка 1)...'
                };
            }

            const steps = Array.isArray(options.pendingSteps) && options.pendingSteps.length > 0
                ? options.pendingSteps
                : [matchedCmd];
            const payload = String(options.stepPayload !== undefined ? options.stepPayload : raw).trim();
            const baseCmd = steps[0] || matchedCmd;

            if (steps.length === 1) {
                const inlineSep = payload.match(/^(.*?)\s+(?:to|->|→|=>|в|на)\s+(.+)$/i);
                if (inlineSep) {
                    return await executeDirRename(inlineSep[1], inlineSep[2]);
                }
                const oldName = cleanArgString(payload.replace(/^(?:directory|folder|папка)\s+/i, '').trim());
                if (!oldName) {
                    return {
                        response: '⚠️ Введите текущее название папки (например: `Папка 1`).',
                        style: 'output-error',
                        commandSteps: [baseCmd],
                        nextStepLabel: 'directory',
                        inputValue: '',
                        inputPlaceholder: 'directory: текущее название папки...'
                    };
                }
                return {
                    response: `📁 Папка: "${oldName}" ➔ парсер добавил \`to\`.\n✏️ Шаг 2/2: введите новое название папки (например: \`Папка 2\`).`,
                    style: 'output-info',
                    commandSteps: [baseCmd, oldName, 'to'],
                    nextStepLabel: 'new name',
                    inputValue: '',
                    inputPlaceholder: 'new name: новое название папки (напр: Папка 2)...'
                };
            }

            if (steps.length === 2) {
                const lower = payload.toLowerCase();
                if (['to', 'в', 'на', '->'].includes(lower)) {
                    return {
                        response: '✏️ Введите новое название папки (например: `Папка 2`).',
                        style: 'output-info',
                        commandSteps: [baseCmd, steps[1], 'to'],
                        nextStepLabel: 'new name',
                        inputValue: '',
                        inputPlaceholder: 'new name: новое название папки (напр: Папка 2)...'
                    };
                }
                const stripped = payload.replace(/^(?:to|в|на)\s+/i, '').trim();
                return await executeDirRename(steps[1], stripped || payload);
            }

            const newNameClean = payload.replace(/^(?:to|в|на|new name:?)\s+/i, '').trim() || payload;
            return await executeDirRename(steps[1], newNameClean);
        }
    });

    // 8. Команда find directory / search directory (строго в 2 этапа)
    CommandRegistry.register({
        names: [
            'find directory', 'find the directory', 'find a directory',
            'find folder', 'find the folder', 'find a folder',
            'search directory', 'search the directory', 'search a directory',
            'search folder', 'search the folder',
            'найти папку', 'поиск папки', 'найти директорию'
        ],
        description: 'Поиск папки по началу названия или фрагменту (строго в 2 этапа)',
        category: 'FileSystem',
        usage: 'find directory -> <запрос>',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const matchedCmd = String((parameters && parameters.matchedCmd) || 'find directory').trim().toLowerCase();
            const raw = (parameters && parameters.raw_args ? String(parameters.raw_args) : '').trim();

            if (!(options && options.fromTwoStepBar)) {
                if (raw) {
                    return rejectInlineParamsError(matchedCmd, 'Test');
                }
                return {
                    response: `🔍 Поиск папки (\`${matchedCmd}\`): введите поисковый запрос и нажмите Enter (или ✕ для отмены).`,
                    style: 'output-info',
                    commandPrefix: matchedCmd,
                    inputValue: '',
                    inputPlaceholder: 'Название или начало названия папки...'
                };
            }

            const query = cleanArgString(raw);
            if (!query) {
                return {
                    response: '❌ Укажите поисковый запрос.',
                    style: 'output-error'
                };
            }

            try {
                const results = await window.LocalFS.search(query);

                if (results.length === 0) {
                    return {
                        response: `🔍 Поиск по запросу "${query}":\n❌ Папок, начинающихся или содержащих "${query}", не найдено.`,
                        style: 'output-info'
                    };
                }

                const lines = [`🔍 Найдено совпадений: ${results.length} (запрос: "${query}"):\n`];
                results.forEach((r, idx) => {
                    const badge = r.isPrefixMatch ? '⭐ [Начинается с]' : '🔎 [Содержит]';
                    lines.push(`${idx + 1}. 📁 ${r.name} ${badge}`);
                    lines.push(`   📍 Путь: ${r.path}`);
                    lines.push(`   👉 Перейти: \`cd\` ➔ \`${r.path}\`\n`);
                });

                return {
                    response: lines.join('\n').trim(),
                    style: 'output-success'
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка поиска: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 9.1. fs export
    CommandRegistry.register({
        names: [
            'fs export', 'export zip',
            'export file system', 'download all files', 'save project',
            'скачать zip', 'экспорт zip'
        ],
        description: 'Экспорт всей текущей директории и подпапок в .ZIP архив',
        category: 'FileSystem',
        usage: 'fs export | export file system | download all files | save project',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }
            if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
                return rejectInlineParamsError(parameters.matchedCmd || 'fs export', '');
            }
            try {
                const zipRes = await window.LocalFS.exportZip();
                return {
                    response: `📦 Архив "${zipRes.filename}" (${zipRes.size}) успешно сгенерирован и подготовлен к скачиванию!\n<a href="${zipRes.downloadUrl}" download="${zipRes.filename}" style="color:#38bdf8;text-decoration:underline;font-weight:600;">📥 Нажмите здесь, если скачивание не началось автоматически</a>\n\n💡 Теперь вы можете открыть Google Диск и просто закинуть скачанный .zip файл в любую папку — 100% бесплатно и без привязки карт!`,
                    style: 'output-success',
                    isHtml: true
                };
            } catch (e) {
                return {
                    response: `❌ Ошибка экспорта архива: ${e.message}`,
                    style: 'output-error'
                };
            }
        }
    });

    // 9.2. fs pick
    CommandRegistry.register({
        names: ['fs pick', 'pick directory', 'выбрать папку'],
        description: 'Выбрать реальную системную папку на устройстве (File System Access API)',
        category: 'FileSystem',
        usage: 'fs pick | pick directory',

        handler: async (parameters, options = {}) => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }
            if (!(options && options.fromTwoStepBar) && parameters && parameters.raw_args && parameters.raw_args.trim()) {
                return rejectInlineParamsError(parameters.matchedCmd || 'fs pick', '');
            }
            try {
                const pickRes = await window.LocalFS.pick();
                if (pickRes.cancelled) {
                    return { response: 'Выбор папки отменен.', style: 'output-info' };
                }
                return {
                    response: `📁 Папка устройства "${pickRes.name}" успешно подключена!\n📍 Текущий путь: ${pickRes.path}\nВведите \`ls\` для просмотра содержимого.`,
                    style: 'output-success'
                };
            } catch (e) {
                return {
                    response: `ℹ️ ${e.message}`,
                    style: 'output-info'
                };
            }
        }
    });

    // 9.3. fs status
    CommandRegistry.register({
        names: ['fs status', 'статус хранилища'],
        description: 'Показать статус локального файлового хранилища',
        category: 'FileSystem',
        usage: 'fs status',

        handler: async () => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }
            const st = window.LocalFS.getStatus();
            return {
                response: `📍 Путь: ${st.path}\n💾 Тип хранилища: ${st.storageType}\n📱 Платформа: Android PWA (Origin Private File System)\n💰 Стоимость: 0$ (полностью бесплатно)`,
                style: 'output-info'
            };
        }
    });

    // 9.4. Общая справка fs
    CommandRegistry.register({
        names: ['fs', 'файлы', 'файловая система'],
        description: 'Локальное файловое хранилище Android / Браузера (OPFS, ZIP-экспорт)',
        category: 'FileSystem',
        usage: 'fs | fs export | fs pick | fs status',

        handler: async () => {
            if (!window.LocalFS) {
                return { response: '❌ Файловая система LocalFS не инициализирована.', style: 'output-error' };
            }

            const st = window.LocalFS.getStatus();
            return {
                response: `📁 Локальная файловая система (Android / PWA)\n` +
                          `──────────────────────────────────────────────\n` +
                          `📍 Текущий путь: ${st.path}\n` +
                          `💾 Хранилище: ${st.storageType}\n\n` +
                          `📌 Доступные команды (все параметры вводятся на 2-м этапе):\n` +
                          `  • ls | list | directories | dir | vdir — просмотр текущей папки\n` +
                          `  • cd | change directory ➔ путь — переход по папкам\n` +
                          `  • create directory ➔ имя — создание папки\n` +
                          `  • find directory ➔ запрос — поиск папки\n` +
                          `  • edit directory | rename directory ➔ старое to новое — переименование\n` +
                          `  • del directory ➔ имя — удаление папки (в корзину)\n` +
                          `  • undel directory ➔ имя — восстановление удаленной папки\n` +
                          `  • fs export | Save project | Download all files — скачать в .ZIP архив\n` +
                          `  • fs pick — выбрать реальную папку на устройстве\n` +
                          `  • pwd — показать текущий рабочий каталог\n` +
                          `──────────────────────────────────────────────\n` +
                          `💡 100% бесплатно, работает оффлайн на Android без биллинга и карт.`,
                style: 'output-info'
            };
        }
    });

    // 10. Команда скачивания полного кода проекта
    CommandRegistry.register({
        names: [
            'download project', 'downoad project', 'download code', 'export project',
            'скачать код', 'скачать проект', 'код',
            'cloudflare zip', 'cloudflare export', 'cloudflare'
        ],
        description: 'Скачивание полного архива проекта (.ZIP) для бесплатного размещения на Cloudflare Pages',
        category: 'FileSystem',
        usage: 'download project | скачать код',

        handler: async () => {
            if (typeof window.downloadCloudflareProjectZip !== 'function') {
                return { response: '❌ Модуль экспорта ZIP не готов. Обновите страницу.', style: 'output-error' };
            }

            try {
                const res = await window.downloadCloudflareProjectZip();
                return {
                    response: `📦 Полный архив проекта "${res.filename}" (${res.fileCount} файлов, ${res.size}) успешно собран!\n<a href="${res.downloadUrl}" download="${res.filename}" style="color:#38bdf8;text-decoration:underline;font-weight:600;">📥 Скачать ${res.filename} вручную (если браузер заблокировал автоскачивание)</a>\n\n` +
                              `🚀 Как разместить на Cloudflare Pages за 1 минуту:\n` +
                              `  1. Зайдите в https://dash.cloudflare.com/ (Workers & Pages).\n` +
                              `  2. Нажмите "Create application" ➔ вкладка "Pages" ➔ "Upload assets".\n` +
                              `  3. Введите название проекта (например, terminal) и перетащите скачанный ZIP-файл.\n` +
                              `  4. Нажмите "Deploy site" — готово! У вас будет свой вечный бесплатный сайт https://<имя>.pages.dev с PWA и оффлайн-режимом.`,
                    style: 'output-success',
                    isHtml: true
                };
            } catch (err) {
                return {
                    response: `❌ Ошибка создания архива проекта: ${err.message}`,
                    style: 'output-error'
                };
            }
        }
    });
})();
