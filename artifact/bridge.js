/* 체크리스트 아티팩트 연결부: 앱의 서버 호출(callOnce)을 가로채, 같은 서버 코드(server.js = Code.gs)를 이 화면 안에서 돌린다.
   읽기·쓰기는 보는 사람의 구글 시트·캘린더·드라이브 커넥터로 한다. 앱·위젯·아침 브리핑과 같은 시트를 쓰므로 그대로 이어진다. */
const BR = (() => {
  const SID = '1rBpt0chrirrIrYuaREaA-3Omi9Go5wlayPWRe_ejI98', ROUTINE = 'trig_019kHHwFVAua9dpSuPEXLgMW';
  const SH = 'Google Sheets', CAL = 'Google Calendar', DRV = 'Google Drive', CCR = 'Claude Code Remote';
  const HOT = ['memos', 'schedules', 'todos', 'comments', 'settings'], REST = ['briefs', 'items', 'watchlist', 'seeds', 'gallery'];
  const FULL_EVERY = 10 * 60e3;
  let mcp = null, chain = Promise.resolve(), fullAt = 0, wantFull = false, folder = '', folderAsk = null;
  const store = {};              // 시트 이름(schedules…) → 2차원 배열(0번째 줄이 머리글)
  const ready = (async () => { try { mcp = window.claude && window.claude.use ? await window.claude.use('mcp') : null; } catch (e) { mcp = null; } })();

  /* ── 커넥터 ── */
  const WHY = { needs_reauth: s => s + ' 연결이 끊겼어요. claude.ai 설정 → 커넥터에서 다시 연결해 주세요.', server_not_connected: s => s + ' 커넥터를 먼저 연결해 주세요 (claude.ai 설정 → 커넥터).',
    selection_required: s => s + ' 계정을 골라 주세요.', not_in_manifest: s => s + ' 사용을 허용해 주세요.', consent_required: s => s + ' 사용을 허용해 주세요.', approval_required: s => s + ' 사용을 허용해 주세요.',
    blocked_by_policy: s => '여기서는 ' + s + ' 기능을 쓸 수 없어요.', rate_limited: () => '요청이 많아요. 잠시 뒤 다시 해 주세요.' };
  function nice(e, server) { const f = WHY[e && e.code]; const x = new Error(f ? f(server) : e && e.code === 'held_export' && e.message ? e.message : server + ' 연결 오류예요. 잠시 뒤 다시 해 주세요.'); x.code = e && e.code; x.raw = e; return x; }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function tool(server, name, input, read) {
    await ready;
    if (!mcp) throw Object.assign(new Error('이 화면에서는 구글 시트에 연결할 수 없어요. Claude에서 열어 주세요.'), { code: 'no_mcp' });
    for (let n = 0; ; n++) {
      try { const r = await mcp.callTool(server, name, input, read ? { cache: false } : undefined); return r && r.payload; }
      catch (e) { if (read && !n && e && e.retryable) { await wait(Math.min(e.retryAfterMs || 900, 8000)); continue; } throw nice(e, server); }
    }
  }
  async function pool(jobs, n) { const out = []; let i = 0; await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k](); } })); return out; }
  const col = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const rows = p => { const v = p && (p.values || (p.content && p.content.values)); if (!v && !(p && (p.range || p.content))) throw new Error('구글 시트가 알 수 없는 답을 보냈어요.'); return v || []; };

  /* ── 시트 읽기 ── */
  const title = n => SRV.SCHEMA[n].sheet;
  async function pull(names) {
    const got = await pool(names.map(n => async () => {
      try { return rows(await tool(SH, 'get_values', { spreadsheetId: SID, range: title(n) + '!A1:Z' }, true)); }
      catch (e) {
        if (e.code !== 'response_too_large') throw e;                     // 너무 크면 나눠 읽는다
        const out = []; for (let a = 1; a < 20000; a += 150) {
          let part; try { part = rows(await tool(SH, 'get_values', { spreadsheetId: SID, range: `${title(n)}!A${a}:Z${a + 149}` }, true)); } catch (x) { if (a > 1 && x.code === 'tool_error') break; throw x; }
          part.forEach((r, i) => { out[a - 1 + i] = r; });
        }
        for (let i = 0; i < out.length; i++) out[i] = out[i] || []; return out;
      }
    }), 6);
    names.forEach((n, i) => { if (!got[i].length) throw new Error('시트가 비어 있어요: ' + title(n)); const w = got[i][0].length; store[n] = got[i].map(r => { r = r.map(v => v == null ? '' : v); while (r.length < w) r.push(''); return r; }); });
  }

  /* ── 시트 흉내: Code.gs 가 쓰는 만큼만 ── */
  let work = null, touched = null, cal = [];
  const nameOf = t => Object.keys(SRV.SCHEMA).find(n => SRV.SCHEMA[n].sheet === t);
  function sheet(t) {
    const n = nameOf(t); if (!n || !work[n]) return null; const v = work[n], w = v[0].length;
    const dirty = () => { touched.add(n); }, blank = r => r.every(x => x === '');
    return { getLastRow() { let i = v.length; while (i && blank(v[i - 1])) i--; return i; }, getLastColumn: () => w, getMaxRows: () => v.length,
      deleteRow(r) { v[r - 1] = Array(w).fill(''); dirty(); },               // 줄을 당기지 않고 비우기만(다른 기기와 줄 번호가 어긋나지 않게)
      getRange(r, c, nr, nc) { nr = nr || 1; nc = nc || 1; const at = i => { while (v.length < r + i) v.push(Array(w).fill('')); return v[r - 1 + i]; };
        const R = { getValues: () => Array.from({ length: nr }, (_, i) => at(i).slice(c - 1, c - 1 + nc)), setValues(a) { a.forEach((x, i) => x.forEach((y, j) => { at(i)[c - 1 + j] = y; })); dirty(); return R; },
          clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) at(i)[c - 1 + j] = ''; dirty(); return R; } }; return R; },
      firstFree(from) { for (let i = from; i < v.length; i++) if (String(v[i][0]) === '' && v[i].every(x => x === '' || String(x).toUpperCase() === 'FALSE')) return i + 1; return v.length + 1; } };
  }
  const D = new Map();
  const fmt = (tz, o) => { const k = tz + JSON.stringify(o); if (!D.has(k)) D.set(k, new Intl.DateTimeFormat('en-CA', Object.assign({ timeZone: tz, hourCycle: 'h23' }, o))); return D.get(k); };
  const ENV = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: sheet }) },
    Utilities: { formatDate(d, tz, f) { const p = {}; fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).forEach(x => { p[x.type] = x.value; }); return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute); },
      getUuid: () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('') },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {} }) }, CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {}, hasLock: () => true }) }, ScriptApp: { getScriptId: () => '1Rm1fJ8JY0MiXJPbgtQyD9NXJfEmC7TcgQS1540aookOyDH2N5f-OtCY8' }, Logger: { log() {} },
    cal: x => { cal.push(x); },
  };
  const SRV = window.CHECKLIST_SERVER(ENV);

  /* ── 실행: 먼저 연습으로 돌려 어떤 시트를 바꾸는지 알아내고, 그 시트를 새로 읽은 뒤 진짜로 돌려 바뀐 칸만 쓴다 ── */
  const clone = o => { const c = {}; Object.keys(o).forEach(n => { c[n] = o[n].map(r => r.slice()); }); return c; };
  function run(fn, args) { work = clone(store); touched = new Set(); cal = []; SRV.reset(); const data = SRV.fns[fn].apply(null, ['', ...JSON.parse(JSON.stringify(args))]); return { data, names: [...touched], cal, work }; }
  const same = (a, b) => { const s = x => x === true ? 'TRUE' : x === false ? 'FALSE' : String(x == null ? '' : x); const p = s(a), q = s(b); return p === q || (/^(true|false)$/i.test(p) && p.toUpperCase() === q.toUpperCase()); };
  function edits(n, next) {   // 바뀐 칸만, 이어진 칸끼리 묶어서
    const old = store[n], w = next[0].length, out = [];
    for (let i = 1; i < next.length; i++) {
      const o = old[i] || Array(w).fill(''), fresh = String(o[0]) === '' && String(next[i][0]) !== '';
      for (let j = 0; j < w; j++) {
        if (!fresh && same(o[j], next[i][j])) continue; let k = fresh ? w : j + 1; while (k < w && !same(o[k], next[i][k])) k++;
        const v = next[i].slice(j, k), p = out[out.length - 1]; if (p && p.c === j && p.v[0].length === v.length && p.r + p.v.length === i) p.v.push(v); else out.push({ r: i, c: j, v: [v] }); j = k;
      }
    }
    return out.map(x => ({ spreadsheetId: SID, range: `${title(n)}!${col(x.c)}${x.r + 1}:${col(x.c + x.v[0].length - 1)}${x.r + x.v.length}`, values: x.v.map(r => r.map(v => typeof v === 'boolean' || typeof v === 'number' ? v : String(v == null ? '' : v))) }));
  }
  async function mutate(fn, args) {
    const need = (/^uiGallery/.test(fn) ? ['gallery', 'gphotos'] : []).concat(fullAt ? [] : HOT.concat(REST)).filter(n => !store[n]);
    if (need.length) { await pull([...new Set(need)]); if (HOT.concat(REST).every(n => store[n])) fullAt = Date.now(); }
    const dry = run(fn, args); if (!dry.names.length && !dry.cal.length) return dry.data;
    if (dry.names.length) await pull(dry.names);
    const r = run(fn, args), jobs = r.names.flatMap(n => edits(n, r.work[n]).map(e => () => tool(SH, 'update_values', e)));
    try { await pool(jobs, 3); } catch (e) { fullAt = 0; throw e; }        // 일부만 저장됐을 수 있으니 다음에 전부 새로 읽는다
    r.names.forEach(n => { store[n] = r.work[n].map(x => x.map(v => v === true ? 'TRUE' : v === false ? 'FALSE' : v == null ? '' : v)); });
    if (r.cal.length) calendar(r.cal);
    return r.data;
  }
  async function load() {
    const full = wantFull || Date.now() - fullAt > FULL_EVERY; wantFull = false;
    await pull(full ? HOT.concat(REST) : HOT); if (full) fullAt = Date.now();
    return run('uiLoad', []).data;
  }

  /* ── 구글 캘린더: 이미 이어진 일정을 고치거나 지울 때 같이 반영 ── */
  const next = d => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10), plusHour = (d, t) => { const x = new Date(Date.parse(`${d}T${t}:00Z`) + 3600e3).toISOString(); return x.slice(0, 19); };
  async function calendar(list) {
    try {
      for (const x of list) {
        const eventId = String(x.gcalId).replace(/@google\.com$/, '');
        if (x.del) { await tool(CAL, 'delete_event', { eventId, notificationLevel: 'EXTERNAL_ONLY' }); continue; }
        const ev = await tool(CAL, 'get_event', { eventId }, true), st = (ev && ev.start) || {}, all = !!st.date;
        const at = st.dateTime ? new Date(st.dateTime) : null, d0 = all ? st.date : ENV.Utilities.formatDate(at, 'Asia/Seoul', 'yyyy-MM-dd'), t0 = all ? '' : ENV.Utilities.formatDate(at, 'Asia/Seoul', 'HH:mm');
        const p = {}, name = (x.done ? '✓ ' : '') + x.title; if (ev.summary !== name) p.summary = name;
        if (d0 !== x.date || t0 !== x.time) {
          p.timeZone = 'Asia/Seoul';
          if (!x.time) Object.assign(p, { allDay: true, startTime: x.date + 'T00:00:00', endTime: next(x.date) + 'T00:00:00' });
          else { p.startTime = `${x.date}T${x.time}:00`; if (all) Object.assign(p, { allDay: false, endTime: plusHour(x.date, x.time) }); }
        }
        if (Object.keys(p).length) await tool(CAL, 'update_event', Object.assign({ eventId, notificationLevel: 'EXTERNAL_ONLY' }, p));
      }
    } catch (e) { toast('시트에는 저장했지만 구글 캘린더에는 반영하지 못했어요'); }
  }

  /* ── Claude 루틴 부르기(⚡ 지금 브리핑 · 말로 추가) ── */
  let briefAt = 0;
  async function fire(text) { try { await tool(CCR, 'fire_trigger', { trigger_id: ROUTINE, text }); return { ok: true }; } catch (e) { return { ok: false, error: e.code === 'rate_limited' ? e.message : '지금은 Claude를 부르지 못했어요.' }; } }

  /* ── 사진(드라이브) ── */
  function galFolder() { return folderAsk = folderAsk || (async () => { const p = await tool(DRV, 'search_files', { query: "title = '아침 브리핑 갤러리' and mimeType = 'application/vnd.google-apps.folder' and trashed = false", excludeContentSnippets: true }, true);
    const f = ((p && p.files) || [])[0]; if (!f) throw new Error('드라이브에서 갤러리 폴더를 찾지 못했어요.'); return folder = f.id; })().catch(e => { folderAsk = null; throw e; }); }
  const longest = o => { let s = ''; const w = x => { if (typeof x === 'string') { if (x.length > s.length) s = x; } else if (x && typeof x === 'object') Object.values(x).forEach(w); }; w(o); return s; };
  const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  async function photo(args) {
    const [postId, data, thumb, order] = args, parentId = await galFolder(), name = `${postId}_${order || 0}_${Date.now()}.jpg`;
    let content = data; try { const t = await mcp.listTools(DRV); if (t && t.fileArgs) content = { $file: { data: bytes(data), name, type: 'image/jpeg' } }; } catch (e) {}
    if (content === data && data.length > 950000) throw new Error('이 화면에서 올리기에는 사진이 커요. 앱에서 올려 주세요.');
    const f = await tool(DRV, 'create_file', { title: name, base64Content: content, contentMimeType: 'image/jpeg', parentId, disableConversionToGoogleType: true });
    const fileId = f && (f.id || (f.file && f.file.id)); if (!fileId) throw new Error('사진을 저장하지 못했어요.');
    await mutate('addPhoto', [postId, fileId, order, thumb]); return { ok: true };
  }
  const num = s => { s = String(s == null ? '' : s).trim(); if (!s) return null; const n = parseFloat(s.replace(/[^0-9.]/g, '')); return isNaN(n) ? null : /^[▼\-−]/.test(s) ? -n : n; };

  const special = {
    uiLoad: () => load(),
    uiQuotes: async syms => { const m = {}; SRV.read(store, 'watchlist').forEach(w => { m[w.symbol] = w; }); const o = {}; (syms || []).forEach(s => { const w = m[s]; o[s] = w && num(w.price) != null ? { price: num(w.price), d1: num(w.d1), d5: num(w.d5) } : null; }); return o; },
    uiSearch: async () => { throw new Error('종목 검색은 앱에서 해 주세요 (여기서는 주가 사이트에 연결할 수 없어요)'); },
    uiRunBrief: async () => { if (Date.now() - briefAt < 300e3) return { ok: false, error: '방금 실행했어요. 몇 분 뒤 ↻ 로 확인해 주세요.' }; const r = await fire('mode=ondemand'); if (r.ok) briefAt = Date.now(); return r; },
    uiVoice: async text => { const r = await mutate('uiVoice', [text]); const f = await fire('mode=voice'); return { id: r.id, fired: f.ok, needToken: false, error: f.error || '' }; },
    uiGallery: async () => { await pull(['gallery', 'gphotos']); return run('uiGallery', []).data; },
    uiGalleryPhoto: (...a) => photo(a),
    uiGalleryImage: async id => { const x = SRV.read(store, 'gphotos').find(p => p.id === id); if (!x) throw new Error('사진을 찾지 못했어요.'); const s = longest(await tool(DRV, 'download_file_content', { fileId: x.fileId }, true)); if (!/^\/9j\/|^iVBOR/.test(s)) throw new Error('사진을 받지 못했어요.'); return { data: s }; },
  };
  const API = {
    tool, store, ready, dict: null,
    refresh() { wantFull = true; },
    call(fn, args) {
      args = args || []; const solo = fn === 'uiGalleryImage' || fn === 'uiQuotes' || fn === 'uiSearch' || fn === 'uiRunBrief';   // 시트를 안 바꾸는 것은 줄 서지 않는다
      const go = () => special[fn] ? special[fn](...args) : SRV.fns[fn] && !/Pin$|RoutineToken$/.test(fn) ? mutate(fn, args) : Promise.reject(new Error('여기서는 쓸 수 없는 기능이에요.'));
      if (solo) return go(); const p = chain.then(go, go); chain = p.catch(() => {}); return p;
    },
    /* confirm·prompt 대신 쓰는 창(아티팩트에서는 브라우저 기본 창이 막혀 있다) */
    ask(msg, val) {
      return new Promise(res => {
        const d = document.createElement('dialog'), isP = val !== undefined; d.className = 'askbox';
        d.innerHTML = `<form method="dialog"><p></p>${isP ? '<input id="ask-in" type="text" autocomplete="off">' : ''}<div class="form-row"><button type="button" class="btn ghost" id="ask-no">취소</button><button type="submit" class="btn" id="ask-ok">확인</button></div></form>`;
        d.querySelector('p').textContent = msg; const i = d.querySelector('input'); if (i) i.value = val || '';
        let out = isP ? null : false; const end = () => { d.remove(); res(out); };
        d.querySelector('form').onsubmit = e => { e.preventDefault(); out = isP ? i.value : true; d.close(); }; d.querySelector('#ask-no').onclick = () => d.close(); d.onclose = end;
        d.addEventListener('click', e => e.stopPropagation()); d.addEventListener('keydown', e => e.stopPropagation()); document.body.appendChild(d); d.showModal(); (i || d.querySelector('#ask-ok')).focus(); if (i) i.select();
      });
    },
    confirm: m => API.ask(m), prompt: (m, v) => API.ask(m, v || ''),
    /* 말하기: Claude 받아쓰기. 없으면 앱이 키보드 받아쓰기 안내를 보여 준다 */
    async listen() {
      const b = document.getElementById('v-mic'), t = document.getElementById('v-text'), d = API.dict; if (!b || !d) return; if (S.vRec) { S.vRec.stop(); return; }
      let fin = t.value.trim(), offs = []; const lab = b.querySelector('span'), show = x => { if (t.isConnected) t.value = (fin + ' ' + x).trim(); };
      const off = () => { if (!S.vRec) return; S.vRec = null; offs.forEach(f => typeof f === 'function' && f()); if (b.isConnected) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); lab.textContent = '이어서 말하기'; } };
      const stop = () => Promise.resolve(d.stop()).catch(() => {}).then(off); S.vRec = { stop, abort: stop };
      offs = [d.onPartial(({ text }) => show(text)), d.onFinal(({ text }) => { fin = (fin + ' ' + text).trim(); show(''); }), d.onState(({ state }) => { if (state === 'idle') off(); })];
      b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); lab.textContent = '듣고 있어요 · 끝나면 누르기';
      try { await d.start(); } catch (e) { off(); toast(e && e.code === 'not_granted' ? '마이크를 쓸 수 없어요 · 글로 적어 주세요' : '마이크를 허용해 주세요'); }
    },
    async install() { try { const dt = await window.claude.use('desktop'), st = dt && dt.install && await dt.install.state(); if (st === 'available') await dt.install.request(); else toast(st === 'installed' ? '이미 설치돼 있어요' : 'Claude 데스크톱 앱에서 열면 설치할 수 있어요'); } catch (e) { toast('Claude 데스크톱 앱에서 열면 설치할 수 있어요'); } },
  };
  (async () => { try { API.dict = window.claude && window.claude.use ? await window.claude.use('dictation') : null; } catch (e) {} })();
  /* Claude 화면의 밝기 설정(data-theme)을 따른다 */
  const themes = () => { const t = document.documentElement.dataset.theme; for (const s of document.styleSheets) { let rs; try { rs = s.cssRules; } catch (e) { continue; } for (const r of rs) if (r.media && (r._dark || /prefers-color-scheme:\s*dark/.test(r.media.mediaText))) { r._dark = 1; DARK.add(r); } } DARK.forEach(r => { r.media.mediaText = t === 'dark' ? 'all' : t === 'light' ? 'not all' : '(prefers-color-scheme: dark)'; }); document.documentElement.style.colorScheme = t === 'dark' ? 'dark' : t === 'light' ? 'light' : 'light dark'; };
  const DARK = new Set(); themes(); new MutationObserver(themes).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#refresh')) API.refresh(); if (e.target.id === 'desk-install') API.install(); }, true);
  return API;
})();
