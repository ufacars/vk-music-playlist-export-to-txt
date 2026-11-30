(async function vkMyAudioExport() {
    'use strict';

    const LOG = (...a) => console.log('%c[VK Export]', 'color:#07f;font-weight:bold', ...a);
    const ERR = (...a) => console.error('%c[VK Export]', 'color:#f00;font-weight:bold', ...a);
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    /* --- раскодировка HTML-сущностей (&#39; &quot; &amp; и т.п.) --- */
    const entityBox = document.createElement('textarea');
    function unescapeHtml(s) {
        if (!s || s.indexOf('&') < 0) return s;
        entityBox.innerHTML = s;
        return entityBox.value;
    }
    const clean = s => unescapeHtml(s || '').replace(/\s+/g, ' ').trim();

    /* --- owner_id из адреса страницы vk.ru/audiosXXXXX --- */
    let ownerId = (location.href.match(/audios(-?\d+)/) || [])[1];
    if (!ownerId && window.vk && window.vk.id) ownerId = String(window.vk.id);
    if (!ownerId) ownerId = prompt('Введите ваш ID (число из адреса vk.ru/audiosXXXX):', '');
    if (!ownerId) { ERR('Не определён owner_id.'); return; }
    LOG('owner_id:', ownerId);

    const collected = new Map();
    let meta = {};

    /* --- 1. Распознавание трека в разных форматах ответа --- */
    function stripDuration(t) { return clean(t).replace(/\s*\d+:\d{2}\s*$/, '').trim(); }

    function looksLikeAudio(s) {
        return Array.isArray(s) && s.length > 4 &&
            (typeof s[0] === 'number' || /^\d+$/.test(String(s[0]))) &&
            typeof s[3] === 'string' && typeof s[4] === 'string';
    }
    function fromArray(s) {
        const title = stripDuration(s[3]);
        const artist = clean(s[4]);
        if (!title) return null;
        return { key: `${s[1]}_${s[0]}`, artist: artist || 'Неизвестный', title };
    }
    function fromObject(o) {
        const title = stripDuration(o.title);
        const artist = clean(o.artist || o.performer ||
            (Array.isArray(o.main_artists) ? o.main_artists.map(a => a.name).join(', ') : ''));
        if (!title || !artist) return null;
        const key = `${o.owner_id}_${o.id !== undefined ? o.id : o.audio_id}`;
        return { key, artist: artist || 'Неизвестный', title };
    }

    function deepWalk(node) {
        if (Array.isArray(node)) {
            if (node.length && node.every(looksLikeAudio)) {
                for (const s of node) { const t = fromArray(s); if (t) collected.set(t.key, t); }
                return;
            }
            for (const x of node) deepWalk(x);
            return;
        }
        if (node && typeof node === 'object') {
            if (node.hasMore !== undefined) meta.hasMore = node.hasMore;
            if (node.nextOffset !== undefined) meta.nextOffset = node.nextOffset;
            const t = fromObject(node);
            if (t) collected.set(t.key, t);
            for (const k of Object.keys(node)) deepWalk(node[k]);
        }
    }

    /* --- 2. Запрос порции треков ---
       ВАЖНО: al_audio.php отдаёт ответ в windows-1251, поэтому читаем
       его как массив байтов и декодируем вручную, иначе кириллица
       превращается в «» (это и ломало русский текст в прошлом файле). */
    async function loadSection(offset) {
        const body = new URLSearchParams({
            al: '1',
            act: 'load_section',
            claim: '0',
            type: 'playlist',
            owner_id: ownerId,
            playlist_id: '-1',
            access_hash: '',
            offset: String(offset),
        });
        const r = await fetch(location.origin + '/al_audio.php', {
            method: 'POST',
            body,
            credentials: 'include',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const buf = await r.arrayBuffer();
        const text = new TextDecoder('windows-1251').decode(buf);

        const start = text.indexOf('{');
        if (start < 0) return { ok: false, gained: 0 };
        let j;
        try { j = JSON.parse(text.slice(start)); }
        catch (e) { return { ok: false, gained: 0, snippet: text.slice(start, start + 150) }; }

        meta = {};
        const before = collected.size;
        deepWalk(j);
        return { ok: true, gained: collected.size - before };
    }

    /* --- 3. Постраничная загрузка всей библиотеки --- */
    let offset = 0, guard = 0;
    while (guard < 200) {
        guard++;
        const res = await loadSection(offset);
        if (!res.ok) {
            ERR('Ответ API не разобрался. Начало ответа:', res.snippet || '(пусто)',
                '\nПришлите этот фрагмент — поправлю разбор.');
            break;
        }
        LOG(`Запрос offset=${offset}: +${res.gained} треков, всего ${collected.size}`);
        if (res.gained === 0) break;
        if (meta.nextOffset !== undefined) {
            if (meta.nextOffset === offset) break;
            offset = meta.nextOffset;
        } else {
            offset += res.gained;
        }
        if (meta.hasMore === false) break;
        await sleep(400);
    }

    /* --- 4. Сохранение в файл (UTF-8, теперь с корректной кириллицей) --- */
    const tracks = [...collected.values()];
    if (!tracks.length) {
        ERR('API не вернул треков. Проверьте, что вы залогинены на vk.ru и что страница музыки открыта.');
        return;
    }

    const lines = tracks.map((t, i) => `${i + 1}. ${t.artist} — ${t.title}`);
    const text = `Мои звукозаписи VK\n${'='.repeat(20)}\n\n${lines.join('\n')}\n\nВсего: ${tracks.length}\n`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vk_my_audio_${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);

    LOG('Первые треки:', lines.slice(0, 3).join(' | '));
    LOG('Последние треки:', lines.slice(-3).join(' | '));
    LOG(`✅ Готово: ${tracks.length} треков сохранено в .txt`);
})();
