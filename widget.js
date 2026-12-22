// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: orange; icon-glyph: check-square;
// 📅 금일 체크리스트 위젯 (Scriptable 1.8.5 이상 · iOS 17 이상)
// 비밀번호는 이 코드에 적지 않아요. ▶ 로 한 번 실행하면 물어보고 이 아이폰의 키체인에만 저장해요.
const API = 'https://script.google.com/macros/s/AKfycbwsuyHhqjNXSUV3cqhV5UGpHW_CPZaMVxw5dhRRvTHFGHKprbdnp5yylkgCxSy3xreqFA/exec';
const APP = 'https://mhjang1998-code.github.io/briefing/';
const KEY = 'briefing_app_key';
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), 'briefing_today.json');      // 마지막으로 받은 목록
const PEND = fm.joinPath(fm.documentsDirectory(), 'briefing_pending.json');     // 아직 서버에 못 보낸 체크
const read = (p, d) => { try { return fm.fileExists(p) ? JSON.parse(fm.readString(p)) : d; } catch (e) { return d; } };
const write = (p, o) => fm.writeString(p, JSON.stringify(o));
const C = (l, d) => Color.dynamic(new Color(l), new Color(d));
const INK = C('#1c1c1e', '#f2f2f7'), SUB = C('#6b6b70', '#a1a1a6'), BG = C('#ffffff', '#1c1c1e'), ACC = C('#c2570c', '#fb923c'), RED = C('#c81e1e', '#ff7b72'), OK = C('#15803d', '#4ade80');

async function api(fn, args) {
  const r = new Request(API);
  r.method = 'POST'; r.timeoutInterval = 20;
  r.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
  r.body = JSON.stringify({ key: Keychain.get(KEY), action: 'ui', fn, args });
  const t = await r.loadString();
  if (!t.trim().startsWith('{')) throw new Error('서버 응답 오류');
  const d = JSON.parse(t);
  if (!d.ok) { const e = new Error(d.error || '오류'); e.server = true; throw e; }
  return d.data;
}
const setDone = (list, k, v) => { if (list) list.items.forEach(x => { if (x.k === k) x.done = v; }); };

// 못 보낸 체크를 먼저 보내고, 최신 목록을 받는다. 실패하면 마지막 목록 + 내 체크를 그대로 보여 준다.
async function sync() {
  let list = null, err = '';
  try {
    for (const k of Object.keys(read(PEND, {}))) {
      const v = read(PEND, {})[k]; if (v === undefined) continue;
      try { list = await api('uiTodayDone', [k, v]); }
      catch (e) { if (!/지워진/.test(e.message)) throw e; }
      const now = read(PEND, {}); if (now[k] === v) { delete now[k]; write(PEND, now); }
    }
    if (!list) list = await api('uiToday', []);
  } catch (e) {
    err = e.message || '연결 오류'; list = null;
    if (/올바르지 않/.test(err)) { Keychain.remove(KEY); err = 'key'; }      // 틀린 비밀번호로 계속 두드려 잠기지 않게
    else if (/알 수 없는 fn/.test(err)) err = 'old';
  }
  if (list) { list.at = Date.now(); const p = read(PEND, {}); Object.keys(p).forEach(k => setDone(list, k, p[k])); write(CACHE, list); }
  return { list: list || read(CACHE, null), err };
}

function base() { const w = new ListWidget(); w.backgroundColor = BG; w.url = APP; return w; }
function message(a, b) {
  const w = base(), t = w.addText(a); t.font = Font.semiboldSystemFont(14); t.textColor = INK;
  w.addSpacer(4); const s = w.addText(b); s.font = Font.systemFont(12); s.textColor = SUB; return w;
}
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const hm = ms => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

function draw(list, err, fam) {
  const open = list.items.filter(x => !x.done), all = open.concat(list.items.filter(x => x.done));
  const doneN = all.length - open.length, count = `${doneN}/${all.length}`;
  if (/^accessory/.test(fam)) return lock(open, doneN, all.length, fam);
  const w = base(), small = fam === 'small', rows = fam === 'large' ? 11 : fam === 'extraLargePortrait' ? 18 : 4;
  w.setPadding(12, 12, 10, 12);
  const h = w.addStack(); h.centerAlignContent(); h.size = new Size(0, 20);
  const d = new Date(list.today + 'T00:00:00'), t = h.addText(small ? '오늘' : `오늘 ${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`);
  t.font = Font.boldSystemFont(14); t.textColor = ACC; t.lineLimit = 1;
  h.addSpacer();
  if (err) { const e = h.addText(small ? '⚠︎ ' : `⚠︎ ${hm(list.at || Date.now())} 기준  `); e.font = Font.systemFont(11); e.textColor = SUB; e.lineLimit = 1; }
  const more = Math.max(0, open.length - rows), n = h.addText(count + (more && !small ? ` · ${more}개 더` : '')); n.font = Font.semiboldSystemFont(13); n.textColor = INK; n.lineLimit = 1;
  h.addSpacer(6);
  const rf = h.addStack(); rf.size = new Size(22, 20); rf.centerAlignContent();
  icon(rf, 'arrow.clockwise', 12, SUB); if (rf.setAction) rf.setAction('새로고침', { id: 'refresh' });
  w.addSpacer(2);
  if (!all.length) { w.addSpacer(); const x = w.addText('오늘 할 일이 없어요'); x.font = Font.systemFont(13); x.textColor = SUB; w.addSpacer(); return w; }
  all.slice(0, rows).forEach(x => row(w, x, list.today, small));
  w.addSpacer();
  return w;
}
function icon(st, name, size, color) { const s = SFSymbol.named(name); s.applyFont(Font.systemFont(size)); const i = st.addImage(s.image); i.imageSize = new Size(size, size); i.tintColor = color; return i; }
function row(w, x, today, small) {
  const r = w.addStack(); r.centerAlignContent(); r.size = new Size(0, 25);
  const c = r.addStack(); c.centerAlignContent(); c.size = new Size(30, 25);           // 동그라미 둘레까지 눌리게 넓게
  icon(c, x.done ? 'checkmark.circle.fill' : 'circle', 18, x.done ? OK : SUB); c.addSpacer();
  if (c.setAction) c.setAction(`${x.title} ${x.done ? '완료 취소' : '완료'}`, { id: `done|${x.done ? 0 : 1}|${x.k}` });
  const t = r.addText((x.pin && !x.done ? '📌' : '') + (x.depth && !small ? '└ ' : '') + x.title);
  t.font = Font.systemFont(14); t.textColor = x.done ? SUB : INK; t.lineLimit = 1; if (x.done) t.textOpacity = 0.6;
  r.addSpacer();
  const late = !x.done && x.date && x.date < today ? days(x.date, today) : 0;
  const tag = late ? `${late}일 지남` : x.date === today && x.time ? x.time : x.date > today ? `D-${days(today, x.date)}` : '';
  if (tag && !small) { const b = r.addStack(); b.size = new Size(50, 25); b.centerAlignContent(); b.addSpacer(); const g = b.addText(tag); g.font = Font.mediumSystemFont(11); g.textColor = late ? RED : SUB; g.lineLimit = 1; }
}
function lock(open, doneN, total, fam) {
  const w = new ListWidget(); w.url = APP;
  const add = (s, f) => { const t = w.addText(s); t.font = f; t.lineLimit = 1; return t; };
  if (fam === 'accessoryInline') { add(open.length ? `${open.length}개 남음 · ${open[0].title}` : '오늘 할 일 끝', Font.systemFont(12)); return w; }
  if (fam === 'accessoryCircular') { w.addAccessoryWidgetBackground = true; add('오늘', Font.systemFont(10)).centerAlignText(); add(`${doneN}/${total}`, Font.boldSystemFont(16)).centerAlignText(); return w; }
  add(`오늘 ${doneN}/${total}`, Font.boldSystemFont(13));
  if (!open.length) add(total ? '모두 끝냈어요' : '할 일이 없어요', Font.systemFont(13));
  open.slice(0, 2).forEach(x => add('○ ' + x.title, Font.systemFont(13)));
  return w;
}

async function build(fam, act) {
  if (!Keychain.contains(KEY)) return message('비밀번호가 필요해요', 'Scriptable 앱에서 이 스크립트를 한 번 실행해 주세요');
  const m = act && /^done\|([01])\|(.+)$/.exec(act.id || '');
  if (m) {                                                                              // 체크: 먼저 기기에 적어 두고 서버로
    const p = read(PEND, {}); p[m[2]] = m[1] === '1'; write(PEND, p);
    const c0 = read(CACHE, null); setDone(c0, m[2], m[1] === '1'); if (c0) write(CACHE, c0);
  }
  const c = read(CACHE, null), fresh = !act && c && Date.now() - (c.at || 0) < 45e3 && !Object.keys(read(PEND, {})).length;
  const { list, err } = fresh ? { list: c, err: '' } : await sync();
  if (err === 'key') return message('비밀번호가 바뀌었어요', 'Scriptable 앱에서 다시 실행해 넣어 주세요');
  if (err === 'old') return message('서버 업데이트 필요', '서버 코드를 새 버전으로 배포해 주세요');
  if (!list) return message('연결하지 못했어요', err + ' · 잠시 뒤 자동으로 다시 시도해요');
  const w = draw(list, err, fam);
  w.refreshAfterDate = new Date(Date.now() + (err ? 5 : 15) * 60e3);
  return w;
}

async function askKey() {
  for (;;) {
    const a = new Alert(); a.title = '앱 비밀번호'; a.message = '브리핑 앱에 넣는 비밀번호예요. 이 아이폰의 키체인에만 저장해요.';
    a.addSecureTextField('비밀번호', ''); a.addAction('연결'); a.addCancelAction('취소');
    if (await a.presentAlert() === -1) return false;
    const v = a.textFieldValue(0).trim(); if (!v) continue;
    Keychain.set(KEY, v);
    const { err } = await sync(); if (!err) return true;
    if (err !== 'key' && err !== 'old' && Keychain.contains(KEY)) Keychain.remove(KEY);   // 'old' 는 비밀번호는 맞은 것
    const b = new Alert(); b.title = '연결하지 못했어요';
    b.message = err === 'key' ? '비밀번호가 맞지 않아요.' : err === 'old' ? '서버 코드를 새 버전으로 먼저 배포해 주세요.' : err;
    b.addAction('다시'); b.addCancelAction('닫기'); if (await b.presentAlert() === -1) return false;
  }
}

if (config.runsInWidget) {
  let w; try { w = await build(config.widgetFamily || 'medium', args.widgetAction); } catch (e) { w = message('위젯 오류', String(e.message || e)); }
  Script.setWidget(w);
} else if (Keychain.contains(KEY) || await askKey()) {
  const a = new Alert(); a.title = '금일 체크리스트 위젯'; a.message = '연결됐어요. 홈 화면에 Scriptable 위젯을 추가하고 이 스크립트를 골라 주세요.';
  ['중간 크기 미리보기', '큰 크기 미리보기', '브리핑 앱 열기', '비밀번호 다시 넣기'].forEach(x => a.addAction(x)); a.addCancelAction('닫기');
  const i = await a.presentSheet();
  if (i === 0) await (await build('medium')).presentMedium();
  if (i === 1) await (await build('large')).presentLarge();
  if (i === 2) Safari.open(APP);
  if (i === 3) { Keychain.remove(KEY); await askKey(); }
}
Script.complete();
