#!/usr/bin/env python3
"""앱(index.html)과 서버(server/Code.gs)로 아티팩트용 파일 3개를 만든다: python3 artifact/build.py <나갈 폴더>
화면·기능을 고칠 때는 index.html / Code.gs 만 고치고 이 스크립트를 다시 돌리면 된다."""
import re, sys, os, shutil
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here); out = sys.argv[1]; os.makedirs(out, exist_ok=True)
rd = lambda *p: open(os.path.join(root, *p), encoding='utf8').read()
gs, h = rd('server', 'Code.gs'), rd('index.html')
def one(a, b, n=1):
    global h
    assert h.count(a) == n, (h.count(a), a[:80]); h = h.replace(a, b)
def rx(p, b, n=1):
    global h
    h, k = re.subn(p, lambda m: b, h, flags=re.S); assert k == n, (k, p[:80])

# ── 서버 코드: 그대로 싣고, 구글에서만 되는 부분만 바꿔 끼운다
server = '''/* 자동으로 만든 파일: server/Code.gs + 아래 바꿔 끼우기 (artifact/build.py) */
window.CHECKLIST_SERVER = function (ENV) {
const { SpreadsheetApp, Utilities, PropertiesService, CacheService, LockService, ScriptApp, Logger } = ENV;
''' + gs + '''
/* ── 아티팩트에서 바꿔 끼우는 부분 ── */
function checkKey_() {}
function ensureSetup_() {}
function calSync_() { return ''; }
function calApply_(id) { const r = findBy_('schedules', 'id', id); if (r && r.gcalId && !r.recurring) ENV.cal({ gcalId: r.gcalId, title: String(r.title), date: String(r.date), time: String(r.time || ''), done: !!r.done }); }
function calDelete_(r) { if (!r || !r.gcalId) return; if (r.recurring) throw new Error('반복 일정은 구글 캘린더에서 지워 주세요.'); ENV.cal({ gcalId: r.gcalId, del: true }); }
function fireRoutine_() { return { ok: true }; }
function append_(name, objs) {   // 새 줄은 비어 있는 줄에 쓴다(시트 끝을 늘릴 수 없으므로)
  const sh = sheetOf_(name); let at = 1;
  objs.forEach(o => { at = sh.firstFree(at); const row = rowFrom_(name, sh, o); sh.getRange(at, 1, 1, row.length).setValues([row]); });
  invalidate_(name);
}
function addPhoto(key, postId, fileId, order, thumb) { gPost_(postId); append_('gphotos', [{ id: newId_('gp'), postId, fileId, order: +order || 0, thumb, createdAt: nowIso_() }]); return { ok: true }; }
const reset = () => { [RC_, HC_].forEach(o => Object.keys(o).forEach(k => delete o[k])); };
const read = (store, name) => { const v = store[name] || [[]], s = SCHEMA[name]; return v.slice(1).map(r => { const o = {}; s.cols.forEach(([f, l]) => { const i = v[0].indexOf(l); o[f] = i < 0 ? '' : r[i]; }); return o; }).filter(o => String(o[s.key] || '') !== ''); };
return { SCHEMA, reset, read, fns: Object.assign({ addPhoto }, UI_FUNCS) };
};
'''
open(os.path.join(out, 'server.js'), 'w', encoding='utf8').write(server)
shutil.copy(os.path.join(here, 'bridge.js'), os.path.join(out, 'bridge.js'))

# ── 화면
rx(r'<meta name="viewport"[^>]*>', '<meta name="viewport" content="width=device-width, initial-scale=1">')
rx(r'<meta name="(?:apple-|mobile-web|theme-color)[^>]*>\n', '', 6)
rx(r'<link rel="(?:apple-touch-icon|icon|manifest)"[^>]*>\n', '', 3)
one('<title>체크리스트</title>', '<title>체크리스트</title>\n<meta name="claude:search" content="오늘 할 일을 체크하는 개인 체크리스트 앱. 일정, 할 일, 프로젝트, 하위 항목, 중요도 4분면, 메모, 완료 기록, 매일 브리핑을 한곳에서 보고 고친다. 구글 시트와 캘린더에 연결되어 저장된다. To-do list, planner, task manager, daily checklist.">')
one('</style>\n</head>', '.askbox{border:0;border-radius:20px;padding:20px;width:min(360px,calc(100vw - 40px));background:var(--card);color:var(--ink)} .askbox::backdrop{background:rgba(0,0,0,.4)} .askbox p{margin:0 0 12px;white-space:pre-wrap;font-size:16px} .askbox input{width:100%;font-size:16px}\n</style>\n</head>')
one("const DEFAULT_API = 'https://script.google.com/macros/s/AKfycbwsuyHhqjNXSUV3cqhV5UGpHW_CPZaMVxw5dhRRvTHFGHKprbdnp5yylkgCxSy3xreqFA/exec';", "const DEFAULT_API = '';")
rx(r'const CONN = \(\(\) => \{.*?\n\}\)\(\);', "const CONN = { url: 'sheet', key: 'connector' };")
rx(r'function showConnect\(msg\)\{.*?\n\}\nconst S = ', """function showConnect(msg){
  $('#view').innerHTML = `<section class="card"><h2>구글 시트에 연결하기</h2><div class="muted" style="margin-bottom:8px">${esc(msg||'')}</div>
    <div class="muted">Google Sheets 사용을 <b>허용</b>하면 앱·위젯과 같은 내용이 보여요.</div>
    <div class="form-row"><button class="btn" id="conn-retry">다시 연결</button></div></section>`;
  $('#conn-retry').onclick = () => { $('#view').innerHTML='<div class="empty">불러오는 중…</div>'; BR.refresh(); callOnce('uiLoad', []).then(d => { S.data=d; render(); voicePoll(); }).catch(e => showConnect(e.message)); };
}
const S = """)
rx(r'async function callOnce\(fn, args\)\{.*?\n\}\nfunction toast', 'async function callOnce(fn, args){ return BR.call(fn, args); }\nfunction toast')
one("showConnect('서버에 연결하지 못했어요 (' + (e && e.message || '오류') + '). ↻로 다시 시도하거나, 키를 다시 넣어 주세요.')", "showConnect(e && e.message || '연결 오류')")
one('async function checkUpdate(){', 'async function checkUpdate(){ return;')
one('const R=!navigator.standalone && (window.SpeechRecognition||window.webkitSpeechRecognition);', 'const R=BR.dict;')
one("function voiceListen(){", "function voiceListen(){ return BR.listen();")
one("const tv = syms.filter(x=>/^TV:/.test(x)), rest = syms.filter(x=>!/^TV:/.test(x));", "const tv = [], rest = syms;")
one("function viewWatch(){ return ", "function viewWatch(){ return '<div class=\"faint\" style=\"margin:0 4px 10px\">아침 브리핑 때 저장된 시세예요. 실시간 시세와 종목 검색은 앱에서 볼 수 있어요.</div>' + ")
rx(r'<h3 style="margin-top:22px">📱 아이폰 앱·위젯</h3>.*?id="conn-reset">이 기기 연결 해제</button></div>', '<h3 style="margin-top:22px">설치</h3><button class="btn ghost" id="desk-install" style="display:block;width:100%">컴퓨터에 앱으로 설치</button><a class="btn ghost" href="https://mhjang1998-code.github.io/briefing/widget.html" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;margin-top:8px">아이폰 앱·위젯 설치 방법</a>')
h = h.replace('(드라이브 휴지통으로 가요)', '(드라이브의 원본 파일은 남아요)').replace('사진은 드라이브 휴지통으로 가요(30일 안에 되살릴 수 있어요).', '드라이브의 원본 사진 파일은 남아요.')
h, n = re.subn(r'(?<![\w.])(confirm|prompt)\(', r'await BR.\1(', h); print('dialogs', n)
h = re.sub(r'(?m)^function (?=[^\n]*await BR\.)', 'async function ', h)
one('\n<script>\n', '\n<script src="server.js"></script>\n<script src="bridge.js"></script>\n<script>\n')
for bad in ['script.google.com/macros', 'brief_key\')', ' alert(']: assert bad not in h.replace("localStorage.removeItem('brief_key')", ''), bad
open(os.path.join(out, 'index.html'), 'w', encoding='utf8').write(h)
js = re.findall(r'<script>\n(.*?)</script>', h, flags=re.S)[-1]; open(os.path.join(out, '.check.js'), 'w', encoding='utf8').write(js)
print({f: os.path.getsize(os.path.join(out, f)) for f in ('index.html', 'server.js', 'bridge.js')})
