// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: check-square;
// 📅 금일 체크리스트 위젯 (Scriptable 1.8.5 이상 · iOS 17 이상)
// 비밀번호는 이 코드에 적지 않아요. ▶ 로 한 번 실행하면 물어보고 이 아이폰의 키체인에만 저장해요.
const API = 'https://script.google.com/macros/s/AKfycbwsuyHhqjNXSUV3cqhV5UGpHW_CPZaMVxw5dhRRvTHFGHKprbdnp5yylkgCxSy3xreqFA/exec';
const APP = 'https://mhjang1998-code.github.io/briefing/';
const KEY = 'briefing_app_key';
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), 'briefing_today.json');      // 마지막으로 받은 목록
const SAID = fm.joinPath(fm.documentsDirectory(), 'briefing_said.json');          // 말했지만 아직 서버에 못 보낸 것
const HINT = fm.joinPath(fm.documentsDirectory(), 'briefing_hint.json');
const TALK = 'shortcuts://run-shortcut?name=' + encodeURIComponent('Claude 음성');   // 단축어 「Claude 음성」 → Claude 앱 음성 대화
const voiceUrl = () => { const u = URLScheme.forRunningScript(); return u + (u.includes('?') ? '&' : '?') + 'voice=1'; };
const PEND = fm.joinPath(fm.documentsDirectory(), 'briefing_pending.json');     // 아직 서버에 못 보낸 체크
const read = (p, d) => { try { return fm.fileExists(p) ? JSON.parse(fm.readString(p)) : d; } catch (e) { return d; } };
const write = (p, o) => fm.writeString(p, JSON.stringify(o));
const C = (l, d) => Color.dynamic(new Color(l), new Color(d));
const INK = C('#1c1c1e', '#f2f2f7'), SUB = C('#6b6b70', '#a1a1a6'), BG = C('#ffffff', '#1c1c1e'), RED = C('#c81e1e', '#ff7b72');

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
// 말한 내용 보내기: 보낸 것만 하나씩 지운다
async function sendSaid() {
  let r = null;
  while (read(SAID, []).length) { const t = read(SAID, [])[0]; r = await api('uiVoice', [t]); write(SAID, read(SAID, []).slice(1)); }
  return r;
}
async function sync() {
  let list = null, err = '';
  try {
    try { await sendSaid(); } catch (e) { if (/올바르지 않/.test(e.message)) throw e; }   // 말 보내기가 막혀도 목록은 보여 준다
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

const BLUE = C('#0071e3', '#4da3ff');
const text = (st, s, font, color) => { const t = st.addText(s); t.font = font; t.textColor = color; t.lineLimit = 1; return t; };
function head(w, list, err, label, value) {
  const h = w.addStack(); h.centerAlignContent(); h.size = new Size(0, 20);
  text(h, label, Font.boldSystemFont(15), BLUE); h.addSpacer();
  if (err) text(h, `${hm(list.at || Date.now())} 기준  `, Font.systemFont(11), SUB);
  if (value) text(h, value, Font.semiboldSystemFont(14), INK);
  h.addSpacer(4);
  const rf = h.addStack(); rf.size = new Size(26, 20); rf.centerAlignContent(); rf.addSpacer();
  icon(rf, 'arrow.clockwise', 12, SUB); if (rf.setAction) rf.setAction('새로고침', { id: 'refresh' });
}
// 아래쪽 버튼 두 개: 말로 추가(Claude가 일정으로 정리) · Claude와 바로 음성 대화
function bar(w) {
  const b = w.addStack(); b.spacing = 8; b.size = new Size(0, 32);
  [['mic.fill', '말로 추가', voiceUrl(), true], ['waveform', 'Claude와 대화', TALK, false]].forEach(([ic, name, url, main]) => {
    const x = b.addStack(); x.centerAlignContent(); x.cornerRadius = 11; x.url = url; x.size = new Size(0, 32);
    x.backgroundColor = main ? new Color('#0071e3') : C('#f2f2f7', '#2c2c2e');
    const col = main ? Color.white() : INK; x.addSpacer(); icon(x, ic, 13, col); x.addSpacer(5);
    text(x, name, Font.semiboldSystemFont(13), col); x.addSpacer();
  });
}
// 세로 특대형(iOS 27 · 홈 화면 한 페이지): 위는 마이크, 아래는 체크리스트
const XL = 'extraLargePortrait';
function xlRows() { const h = Device.screenSize().height, H = h < 700 ? 500 : h < 830 ? 535 : h < 900 ? 550 : 590; return Math.floor((H - 134) / 30); }   // 화면 크기별 위젯 높이에 맞춘 줄 수
function drawXL(w, list, err, open, gone, label) {
  w.setPadding(14, 16, 12, 16);
  const b = w.addStack(); b.spacing = 8; b.size = new Size(0, 54);
  const m = b.addStack(); m.centerAlignContent(); m.size = new Size(0, 54); m.cornerRadius = 17; m.backgroundColor = new Color('#0071e3'); m.url = voiceUrl();
  m.addSpacer(); icon(m, 'mic.fill', 22, Color.white()); m.addSpacer(8); text(m, '말로 추가', Font.semiboldSystemFont(18), Color.white()); m.addSpacer();
  const t = b.addStack(); t.centerAlignContent(); t.size = new Size(64, 54); t.cornerRadius = 17; t.backgroundColor = C('#f2f2f7', '#2c2c2e'); t.url = TALK;   // Claude와 바로 음성 대화
  t.addSpacer(); icon(t, 'waveform', 22, BLUE); t.addSpacer();
  w.addSpacer(12); head(w, list, err, label, gone ? `${gone}개 완료` : ''); w.addSpacer(4);
  const rows = xlRows();
  if (!open.length) { w.addSpacer(); text(w, gone ? '오늘 할 일을 모두 끝냈어요' : '오늘 할 일이 없어요', Font.systemFont(16), SUB); }
  open.slice(0, rows).forEach(x => row(w, x, list.today, false, true));
  if (open.length > rows) text(w, `${open.length - rows}개 더 있어요`, Font.systemFont(13), SUB);
  w.addSpacer(); return w;
}
// 작은 위젯을 마이크 버튼 하나로 쓰기: 위젯 편집 → Parameter 에 「음성」
function micWidget() {
  const w = new ListWidget(); w.backgroundColor = new Color('#0071e3'); w.url = voiceUrl();
  w.addSpacer(); const r = w.addStack(); r.addSpacer(); icon(r, 'mic.fill', 44, Color.white()); r.addSpacer();
  w.addSpacer(10); const t = w.addStack(); t.addSpacer(); text(t, '말로 추가', Font.semiboldSystemFont(16), Color.white()); t.addSpacer(); w.addSpacer(); return w;
}
function draw(list, err, fam) {
  const open = list.items.filter(x => !x.done), all = open, gone = list.doneToday || 0, n = list.counts || {};   // 끝낸 일은 목록에서 바로 사라진다
  if (/^accessory/.test(fam)) return lock(open, gone, open.length + gone, fam);
  const w = base(), d = new Date(list.today + 'T00:00:00'), day = `${d.getMonth() + 1}/${d.getDate()} ${'일월화수목금토'[d.getDay()]}`;
  if (fam === XL) return drawXL(w, list, err, open, gone, `오늘 ${day}`);
  w.setPadding(12, 14, 11, 14);
  if (fam === 'small') {                                             // 남은 개수 + 다음 할 일 하나(바로 체크)
    head(w, list, '', '오늘', ''); w.addSpacer(2);
    text(w, String(open.length), Font.boldSystemFont(40), INK); w.addSpacer();
    if (open.length) row(w, open[0], list.today, true); else text(w, gone ? '모두 끝냈어요' : '할 일이 없어요', Font.systemFont(14), SUB);
    text(w, n.tmr ? `내일 ${n.tmr}개` : ' ', Font.systemFont(12), SUB); return w;
  }
  const big = fam !== 'medium', rows = fam === 'large' ? 7 : fam === 'medium' ? 3 : 13, more = open.length - rows;
  if (big && list.counts) {                                          // 앱처럼 칸 4개: 누르면 그 목록이 열림
    const g = w.addStack(); g.spacing = 7;
    [['오늘', open.length, 'today'], ['내일', n.tmr, 'tmr'], ['이번 주', n.week, 'week'], ['지난 일', n.late, 'late']].forEach(([name, v, id], i) => {
      const t = g.addStack(); t.layoutVertically(); t.cornerRadius = 13; t.setPadding(7, 9, 7, 4); t.url = `${APP}?go=${id}`;
      t.backgroundColor = i ? C('#f2f2f7', '#2c2c2e') : new Color('#0071e3');
      text(t, String(v || 0), Font.boldSystemFont(20), i ? (id === 'late' && v ? RED : INK) : Color.white());
      const b = t.addStack(); text(b, name, Font.mediumSystemFont(11), i ? SUB : Color.white()); b.addSpacer();
    });
    w.addSpacer(9);
  }
  head(w, list, err, `오늘 ${day}`, gone ? `${gone}개 완료` : ''); w.addSpacer(2);
  if (!all.length) { w.addSpacer(); text(w, gone ? '오늘 할 일을 모두 끝냈어요' : '오늘 할 일이 없어요', Font.systemFont(14), SUB); w.addSpacer(); bar(w); return w; }
  all.slice(0, rows).forEach(x => row(w, x, list.today, false));
  if (big && more > 0) text(w, `${more}개 더 있어요`, Font.systemFont(12), SUB);
  w.addSpacer(); bar(w); return w;
}
function icon(st, name, size, color) { const s = SFSymbol.named(name); s.applyFont(Font.systemFont(size)); const i = st.addImage(s.image); i.imageSize = new Size(size, size); i.tintColor = color; return i; }
function row(w, x, today, small, xl) {
  const h = xl ? 30 : 25, r = w.addStack(); r.centerAlignContent(); r.size = new Size(0, h);
  const c = r.addStack(); c.centerAlignContent(); c.size = new Size(xl ? 34 : 30, h);           // 동그라미 둘레까지 눌리게 넓게
  icon(c, x.done ? 'checkmark.circle.fill' : 'circle', xl ? 21 : 18, x.done ? BLUE : SUB); c.addSpacer();
  if (c.setAction) c.setAction(`${x.title} ${x.done ? '완료 취소' : '완료'}`, { id: `done|${x.done ? 0 : 1}|${x.k}` });
  if (x.star) { icon(r, 'star.fill', 11, C('#f08c00', '#ffb340')); r.addSpacer(4); }   // 말로 추가했고 아직 확인 안 한 일
  const t = r.addText((x.depth && !small ? '└ ' : '') + x.title);
  t.font = Font.systemFont(xl ? 16 : 14); t.textColor = x.done ? SUB : INK; t.lineLimit = 1; if (x.done) t.textOpacity = 0.6;
  r.addSpacer();
  const late = !x.done && x.date && x.date < today ? days(x.date, today) : 0;
  const tag = late ? `${late}일 지남` : x.date === today && x.time ? x.time : x.date > today ? `D-${days(today, x.date)}` : '';
  if (tag && !small) { const b = r.addStack(); b.size = new Size(xl ? 58 : 50, h); b.centerAlignContent(); b.addSpacer(); const g = b.addText(tag); g.font = Font.mediumSystemFont(xl ? 13 : 11); g.textColor = late ? RED : SUB; g.lineLimit = 1; }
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

// 앱에서: 받아쓰기 → 서버(메모) → Claude가 정리. 인터넷이 없으면 담아 뒀다가 다음에 보낸다
async function speak() {
  let typed = '';
  for (;;) {
    if (!read(HINT, 0)) {                                                               // 받아쓰기 화면은 까맣게 비어 있어서 처음 한 번은 알려 준다
      const h = new Alert(); h.title = '말로 추가'; h.message = '까만 화면이 나오면 바로 말하세요. 예: 내일 오후 세 시 치과\n글자가 보이면 오른쪽 위 Done 을 누르세요.'; h.addAction('말하기'); h.addCancelAction('닫기');
      if (await h.presentAlert() === -1) return; write(HINT, 1);
    }
    let said = typed; typed = ''; if (!said) try { said = String(await Dictation.start('ko-KR') || '').trim(); } catch (e) { said = ''; }
    if (!said) {                                                                        // 못 들었을 때 그냥 닫지 않고 글로 적을 수 있게
      const n = new Alert(); n.title = '들린 말이 없어요'; n.message = '여기에 적거나, 키보드의 마이크로 말해도 돼요.\n계속 안 들리면 아이폰 설정 → 앱 → Scriptable 에서 마이크와 음성 인식을 켜 주세요.';
      n.addTextField('내일 오후 세 시 치과', ''); n.addAction('보내기'); n.addAction('다시 말하기'); n.addCancelAction('닫기');
      const k = await n.presentAlert(); if (k === -1) return;
      if (k === 0) typed = String(n.textFieldValue(0) || '').trim(); continue;
    }
    write(SAID, read(SAID, []).concat([said]));
    let msg; try { const r = await sendSaid();
      msg = r && r.fired ? 'Claude가 정리하고 있어요. 1~3분 뒤 별표와 함께 체크리스트에 나타나요.' : '저장했어요. ' + (r && r.needToken ? '바로 정리하려면 앱 설정에서 「지금 브리핑 연결」이 필요해요.' : '늦어도 내일 아침에는 정리돼요.'); }
    catch (e) { msg = /올바르지 않/.test(e.message) ? '비밀번호가 바뀌었어요. 이 스크립트를 다시 실행해 넣어 주세요. 말한 내용은 담아 뒀어요.'
      : /알 수 없는 fn/.test(e.message) ? '서버 코드를 새 버전으로 배포해 주세요. 말한 내용은 담아 뒀어요.' : '지금은 보내지 못해서 담아 뒀어요. 연결되면 자동으로 보내요.'; }
    const a = new Alert(); a.title = `“${said.length > 90 ? said.slice(0, 90) + '…' : said}”`; a.message = msg; a.addAction('더 말하기'); a.addAction('앱에서 보기'); a.addCancelAction('닫기');
    const i = await a.presentAlert(); if (i === 1) Safari.open(APP); if (i !== 0) return;
  }
}

async function askKey() {
  for (;;) {
    const a = new Alert(); a.title = '앱 비밀번호'; a.message = '체크리스트 앱에 넣는 비밀번호예요. 이 아이폰의 키체인에만 저장해요.';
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
  const mic = /^(음성|voice)$/i.test(String(args.widgetParameter || '').trim()) && config.widgetFamily === 'small';
  let w; try { w = mic ? micWidget() : await build(config.widgetFamily || 'medium', args.widgetAction); } catch (e) { w = message('위젯 오류', String(e.message || e)); }
  Script.setWidget(w);
} else if (Keychain.contains(KEY) || await askKey()) {
  if ((args.queryParameters || {}).voice) await speak(); else {
  const a = new Alert(); a.title = '금일 체크리스트 위젯'; a.message = '연결됐어요. 홈 화면에 Scriptable 위젯을 추가하고 이 스크립트를 골라 주세요.';
  ['말로 추가', '특대형 미리보기', '중간 크기 미리보기', '큰 크기 미리보기', '체크리스트 앱 열기', '비밀번호 다시 넣기'].forEach(x => a.addAction(x)); a.addCancelAction('닫기');
  const i = await a.presentSheet();
  if (i === 0) await speak();
  if (i === 1) {
    const w = await build(XL);
    if (w.presentExtraLargePortrait) await w.presentExtraLargePortrait();
    else { const n = new Alert(); n.title = '특대형을 쓸 수 없어요'; n.message = 'iOS 27 이상과 최신 Scriptable이 필요해요.'; n.addCancelAction('닫기'); await n.presentAlert(); }
  }
  if (i === 2) await (await build('medium')).presentMedium();
  if (i === 3) await (await build('large')).presentLarge();
  if (i === 4) Safari.open(APP);
  if (i === 5) { Keychain.remove(KEY); await askKey(); }
  }
}
Script.complete();
