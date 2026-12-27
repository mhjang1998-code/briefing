/**
 * 아침 브리핑 앱 — Google Sheets + Apps Script 웹앱
 * - 시트: 대시보드 / 브리핑 / 메모 / 댓글 / 일정 / 할일 / 지표 / 설정 / 항목 / 씨앗
 * - doGet  : ?k=<키>            → 아이폰·PC용 앱 화면
 *            ?api=pull&key=<키> → 매일 루틴이 읽는 JSON
 * - doPost : {key, action:"push"|"import", ...} → 매일 루틴이 쓰는 JSON
 * - 메모·브리핑 "확인" 표시: 확인시각(seenAt) 이후 Claude 댓글이 달리거나(브리핑은 재작성 포함) 하면 다시 미확인.
 * - 항목: 브리핑을 주제별 카드로 쪼갠 것. [확인]하면 "오늘"에서 빠지고 "관리"의 카테고리(금융·부동산…)로 쌓인다.
 */
const TZ = 'Asia/Seoul';

const SECTIONS = [
  ['sec_indicators', '관심 지표'], ['sec_schedule', '일정'], ['sec_todo', '할 일'],
  ['sec_tracking', '고정 추적'], ['sec_decisions', '결정사항'], ['sec_analysis', '분석'],
  ['sec_thoughts', '생각·용어'], ['sec_replies', '댓글 답변'], ['sec_etc', '기타'],
  ['sec_questions', '되묻는 질문'],
];

const SCHEMA = {
  briefs: { sheet: '브리핑', key: 'date', bools: ['pinned'], cols: [
    ['date', '날짜'], ['header', '헤더'], ...SECTIONS,
    ['memoCount', '메모수'], ['commentCount', '댓글수'], ['pinned', '고정'], ['createdAt', '작성시각'], ['seenAt', '확인시각']] },
  memos: { sheet: '메모', key: 'id', bools: ['pinned', 'mpin', 'hidden', 'study'], cols: [
    ['id', 'id'], ['day', '날짜'], ['text', '내용'], ['status', '상태'], ['category', '카테고리'],
    ['pinned', '고정'], ['createdAt', '작성시각'], ['updatedAt', '수정시각'], ['sentAt', '처리시각'], ['source', '출처'],
    ['seenAt', '확인시각'], ['domain', '관리'], ['folder', '폴더'], ['mpin', '관리고정'], ['hidden', '숨김'], ['sort', '관리순서'], ['study', '공부']] },
  items: { sheet: '항목', key: 'id', bools: ['pinned', 'mpin', 'hidden', 'study'], cols: [
    ['id', 'id'], ['date', '날짜'], ['section', '섹션'], ['title', '제목'], ['body', '내용'], ['domain', '관리'],
    ['createdAt', '작성시각'], ['seenAt', '확인시각'], ['pinned', '고정'], ['memoIds', '메모id'],
    ['folder', '폴더'], ['mpin', '관리고정'], ['hidden', '숨김'], ['sort', '관리순서'], ['study', '공부']] },
  comments: { sheet: '댓글', key: 'id', bools: ['seen'], cols: [
    ['id', 'id'], ['targetType', '대상'], ['targetId', '대상id'], ['by', '작성자'], ['text', '내용'],
    ['createdAt', '작성시각'], ['seen', '확인']] },
  schedules: { sheet: '일정', key: 'id', bools: ['done', 'recurring'], cols: [
    ['id', 'id'], ['title', '제목'], ['date', '날짜'], ['time', '시간'], ['done', '완료'], ['source', '출처'],
    ['memoId', '메모id'], ['note', '비고'], ['createdAt', '작성시각'], ['gcalId', '구글캘린더id'], ['recurring', '반복'], ['doneAt', '완료시각']] },
  todos: { sheet: '할일', key: 'id', bools: ['done'], cols: [
    ['id', 'id'], ['text', '내용'], ['done', '완료'], ['source', '출처'], ['memoId', '메모id'],
    ['createdAt', '작성시각'], ['doneAt', '완료시각']] },
  watchlist: { sheet: '지표', key: 'symbol', bools: [], cols: [
    ['order', '순서'], ['label', '이름'], ['symbol', '심볼'], ['enabled', '포함'], ['prompt', '프롬프트'], ['price', '현재가'],
    ['d1', '전일비'], ['d5', '5일'], ['comment', '코멘트'], ['updatedAt', '갱신시각']] },
  seeds: { sheet: '씨앗', key: 'id', bools: [], cols: [
    ['id', 'id'], ['date', '날짜'], ['name', '영역'], ['count', '개수'], ['updatedAt', '수정시각']] },
  // 📷 갤러리: 게시물(날짜·영역·댓글 JSON) + 사진(드라이브 파일 id·작은 미리보기). 사용자 전용(루틴 pull 에 안 나감)
  gallery: { sheet: '갤러리', key: 'id', bools: [], cols: [
    ['id', 'id'], ['date', '날짜'], ['area', '영역'], ['comments', '댓글'], ['createdAt', '작성시각'], ['updatedAt', '수정시각']] },
  gphotos: { sheet: '갤러리사진', key: 'id', bools: [], cols: [
    ['id', 'id'], ['postId', '게시물id'], ['fileId', '파일id'], ['order', '순서'], ['thumb', '미리보기'], ['createdAt', '작성시각']] },
  settings: { sheet: '설정', key: 'key', bools: [], cols: [['key', '키'], ['value', '값']] },
};

const CATEGORIES = ['일정', '할 일', '분석', '결정', '생각', '기타'];
const DEFAULT_DOMAINS = ['금융', '부동산', '인사이트', '전공', '사업', '기타'];
const TABS = ['today', 'memo', 'plan', 'history', 'watch', 'manage'];
const SCHEMA_VERSION = 'v11';
const CAL_PAST = 35, CAL_FUTURE = 120;   // 구글 캘린더와 맞추는 기간(일)
const DEFAULT_SEEDS = ['전공', '영어', '금융', '부동산', '연애', '통제'];
const SEED_MAX = 3;
// 화면에서 직접 고칠 수 있는 칸 (앞으로 화면 기능을 늘려도 서버를 다시 붙여넣지 않도록 넓게 둔다)
const EDITABLE = {
  memos: ['text', 'day', 'category', 'domain', 'folder', 'mpin', 'hidden', 'sort', 'pinned', 'seenAt', 'status', 'study'],
  items: ['section', 'title', 'body', 'domain', 'folder', 'mpin', 'hidden', 'sort', 'pinned', 'seenAt', 'memoIds', 'date', 'study'],
  schedules: ['title', 'date', 'time', 'done', 'note'],
  todos: ['text', 'done'],
};

/* 한 번의 실행 안에서 같은 시트를 여러 번 읽지 않도록 캐시 (쓰기 때마다 비움) */
const RC_ = {}, HC_ = {};
function invalidate_(name) { delete RC_[name]; }

/* ───────────── 공통 유틸 ───────────── */

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function nowIso_() { return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function newId_(prefix) { return (prefix || '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16); }
function apiKey_() {
  const k = PropertiesService.getScriptProperties().getProperty('API_KEY');
  return k || (typeof INSTALL_KEY !== 'undefined' ? INSTALL_KEY : '');
}
/** 설치 스크립트로 배포한 경우 첫 접속 때 시트 구성·이관을 자동으로 한다. */
function ensureSetup_() {
  if (ss_().getSheetByName('설정') && PropertiesService.getScriptProperties().getProperty('API_KEY')) {
    const cache = CacheService.getScriptCache();
    if (cache.get('schema') === SCHEMA_VERSION) return;
    ensureSheet_('items'); ensureSheet_('seeds'); ensureSheet_('gallery'); ensureSheet_('gphotos'); ensureColumns_('watchlist'); ensureColumns_('memos'); ensureColumns_('briefs'); ensureColumns_('items'); ensureColumns_('schedules');
    migrateStudy_();
    cache.put('schema', SCHEMA_VERSION, 21600);
    return;
  }
  withLock_(() => {
    if (ss_().getSheetByName('설정') && PropertiesService.getScriptProperties().getProperty('API_KEY')) return;
    setup();
  });
}
/* 인증: 긴 인증 키 또는 사용자가 정한 앱 비밀번호(해시로만 저장). 비밀번호 오답이 몰리면 10분간 비밀번호만 막는다 */
function pinHash_(pin) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'brief-pin:' + String(pin), Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
/** v9 한 번: 예전 「관리」에서 내가 손댄 것(폴더·고정·순서·직접 쓴 정리)을 「공부」로 표시 */
function migrateStudy_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('studyMigrated')) return;
  withLockIf_(() => {
    ['memos', 'items'].forEach(name => readAll_(name).forEach(o => {
      const mine = o.folder || o.mpin || (o.sort !== '' && o.sort != null) || (name === 'memos' && o.status === 'note');
      if (mine && !o.study) patchRow_(name, o._row, { study: true });
    }));
  });
  props.setProperty('studyMigrated', '1');
}
function checkKey_(k) {
  const key = apiKey_();
  k = String(k || '');
  if (key && k === key) return;
  const h = PropertiesService.getScriptProperties().getProperty('APP_PIN_HASH');
  const cache = CacheService.getScriptCache(), fails = +(cache.get('pinFails') || 0);
  if (h && k && fails < 20 && pinHash_(k) === h) return;
  if (h && k) cache.put('pinFails', String(fails + 1), 600);
  throw new Error(fails >= 20 ? '비밀번호를 여러 번 틀려서 10분 동안 잠겼어요.' : '비밀번호(인증 키)가 올바르지 않습니다.');
}
function setPin_(pin) {
  pin = String(pin || '').trim();
  if (pin.length < 6 || /\s/.test(pin)) throw new Error('비밀번호는 띄어쓰기 없이 6자 이상으로 정해 주세요.');
  PropertiesService.getScriptProperties().setProperty('APP_PIN_HASH', pinHash_(pin));
  CacheService.getScriptCache().remove('pinFails');
}
/** 앱 ⚙️ 에서 비밀번호 정하기·바꾸기 (현재 키나 비밀번호로 로그인한 상태여야 함) */
function uiSetPin(key, pin) { checkKey_(key); setPin_(pin); return { ok: true }; }
/** 시트 메뉴 「브리핑 앱 → 앱 비밀번호 정하기」 */
function promptPin() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('앱 비밀번호 정하기', '새 컴퓨터·폰에서 앱을 열 때 넣을 비밀번호 (띄어쓰기 없이 6자 이상)', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  try { setPin_(r.getResponseText()); ui.alert('저장했어요. 앱 연결 화면에 이 비밀번호를 넣으면 돼요.'); }
  catch (e) { ui.alert(e.message); }
}
function toBool_(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1; }

function cellToValue_(v, field) {
  if (v instanceof Date) {
    if (field === 'time') return Utilities.formatDate(v, TZ, 'HH:mm');
    if (field === 'date' || field === 'day') return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
    return v.toISOString();
  }
  return v;
}

/** 스키마에 새로 추가된 시트가 없으면 머리글만 넣어 만든다. */
function ensureSheet_(name) {
  const s = SCHEMA[name];
  if (ss_().getSheetByName(s.sheet)) return;
  const sh = ss_().insertSheet(s.sheet);
  const labels = s.cols.map(c => c[1]);
  sh.getRange(1, 1, 1, labels.length).setValues([labels]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), labels.length).setNumberFormat('@');
}

/** 스키마에 새로 추가된 열이 시트에 없으면 맨 끝에 붙인다. */
function ensureColumns_(name) {
  const sh = ss_().getSheetByName(SCHEMA[name].sheet);
  if (!sh) return;
  const header = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  SCHEMA[name].cols.forEach(([, label]) => {
    if (header.indexOf(label) < 0) {
      const col = sh.getLastColumn() + 1;
      sh.getRange(1, col).setValue(label).setFontWeight('bold').setBackground('#eef2f7');
      sh.getRange(2, col, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
      header.push(label);
      delete HC_[name];
    }
  });
}

function sheetOf_(name) {
  const s = SCHEMA[name];
  const sh = ss_().getSheetByName(s.sheet);
  if (!sh) throw new Error('시트가 없습니다: ' + s.sheet + ' (메뉴 > 브리핑 앱 > 초기 설정 실행)');
  return sh;
}

/** 헤더 이름으로 열을 찾으므로 사용자가 시트에서 열 순서를 바꿔도 동작한다. */
function colMap_(name, sh) {
  if (HC_[name]) return HC_[name];
  const s = SCHEMA[name];
  const header = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  const map = {};
  s.cols.forEach(([field, label]) => {
    const i = header.indexOf(label);
    if (i >= 0) map[field] = i;
  });
  return (HC_[name] = { map, width: header.length });
}

function readAll_(name) {
  if (RC_[name]) return RC_[name].map(o => Object.assign({}, o));
  const s = SCHEMA[name];
  const sh = sheetOf_(name);
  const { map } = colMap_(name, sh);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  const out = [];
  values.forEach((row, i) => {
    const o = { _row: i + 2 };
    Object.keys(map).forEach(f => {
      let v = cellToValue_(row[map[f]], f);
      if (s.bools.indexOf(f) >= 0) v = toBool_(v);
      else if (v === null || v === undefined) v = '';
      o[f] = v;
    });
    if (String(o[s.key] || '') !== '') out.push(o);
  });
  RC_[name] = out;
  return out.map(o => Object.assign({}, o));
}

function rowFrom_(name, sh, obj, base) {
  const { map, width } = colMap_(name, sh);
  const row = base ? base.slice() : new Array(width).fill('');
  Object.keys(obj).forEach(f => {
    if (f in map && f !== '_row') row[map[f]] = obj[f] === undefined || obj[f] === null ? '' : obj[f];
  });
  return row;
}

function append_(name, objs) {
  if (!objs.length) return;
  const sh = sheetOf_(name);
  const rows = objs.map(o => rowFrom_(name, sh, o));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  invalidate_(name);
}

function patchRow_(name, rowNum, patch) {
  const sh = sheetOf_(name);
  const width = sh.getLastColumn();
  const base = sh.getRange(rowNum, 1, 1, width).getValues()[0];
  sh.getRange(rowNum, 1, 1, width).setValues([rowFrom_(name, sh, patch, base)]);
  invalidate_(name);
}

function findBy_(name, field, value) {
  return readAll_(name).find(o => String(o[field]) === String(value)) || null;
}

function upsert_(name, obj) {
  const k = SCHEMA[name].key;
  const found = findBy_(name, k, obj[k]);
  if (found) patchRow_(name, found._row, obj); else append_(name, [obj]);
}

function deleteBy_(name, field, value) {
  const sh = sheetOf_(name);
  readAll_(name).filter(o => String(o[field]) === String(value))
    .map(o => o._row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
  invalidate_(name);
}

function strip_(o) { const c = Object.assign({}, o); delete c._row; return c; }

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function domains_() {
  const v = getSetting_('관리카테고리');
  const list = v ? v.split(',').map(x => x.trim()).filter(Boolean) : [];
  return list.length ? list : DEFAULT_DOMAINS.slice();
}
function jsonSetting_(k, dflt) { try { const v = getSetting_(k); return v ? JSON.parse(v) : dflt; } catch (e) { return dflt; } }
function tabs_() {
  const t = jsonSetting_('탭설정', {});
  const order = (t.order || []).filter(x => TABS.indexOf(x) >= 0);
  TABS.forEach(x => { if (order.indexOf(x) < 0) order.push(x); });
  return { order, hidden: (t.hidden || []).filter(x => TABS.indexOf(x) >= 0) };
}
function folders_() { return jsonSetting_('관리폴더', {}); }
function seedList_() { const l = jsonSetting_('씨앗목록', null); return Array.isArray(l) && l.length ? l : DEFAULT_SEEDS.slice(); }
function seeds_() { return readAll_('seeds').map(x => ({ date: String(x.date), name: String(x.name), count: Math.max(0, Math.min(SEED_MAX, +x.count || 0)) })).filter(x => x.count); }
function getSetting_(k) { const r = findBy_('settings', 'key', k); return r ? String(r.value) : ''; }
function setSetting_(k, v) { upsert_('settings', { key: k, value: v }); }

/* ───────────── 초기 설정 ───────────── */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('브리핑 앱')
    .addItem('초기 설정 (시트 만들기·키 발급)', 'setup')
    .addItem('앱 비밀번호 정하기', 'promptPin')
    .addItem('⚡ 지금 브리핑 연결(토큰)', 'promptRoutineToken')
    .addItem('앱 주소·키 다시 보기', 'showKey')
    .addToUi();
}

function setup() {
  const ss = ss_();
  Object.keys(SCHEMA).forEach(name => {
    const s = SCHEMA[name];
    let sh = ss.getSheetByName(s.sheet);
    if (!sh) sh = ss.insertSheet(s.sheet);
    if (sh.getLastRow() === 0) {
      const labels = s.cols.map(c => c[1]);
      sh.getRange(1, 1, 1, labels.length).setValues([labels]).setFontWeight('bold').setBackground('#eef2f7');
      sh.setFrozenRows(1);
      const body = n => sh.getRange(2, n, sh.getMaxRows() - 1, 1);
      s.cols.forEach(([f], i) => {
        if (s.bools.indexOf(f) >= 0) {
          body(i + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
        } else if (['order', 'price', 'd1', 'd5', 'memoCount', 'commentCount'].indexOf(f) < 0) {
          body(i + 1).setNumberFormat('@');
        }
      });
      sh.getRange(2, 1, sh.getMaxRows() - 1, labels.length).setVerticalAlignment('top');
      sh.getRange(1, 1, sh.getMaxRows(), labels.length).setWrap(true);
    }
  });
  const briefSh = ss.getSheetByName('브리핑');
  briefSh.setColumnWidths(3, SECTIONS.length, 280);
  ss.getSheetByName('메모').setColumnWidth(3, 360);
  ss.getSheetByName('일정').setColumnWidth(2, 260);
  ss.getSheetByName('할일').setColumnWidth(2, 320);

  if (!getSetting_('지표공통프롬프트')) setSetting_('지표공통프롬프트', '');

  if (typeof MIGRATION !== 'undefined' && !getSetting_('이관완료')) {
    importData_(MIGRATION);
    setSetting_('이관완료', nowIso_());
  }
  buildDashboard_();

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_KEY')) props.setProperty('API_KEY',
    typeof INSTALL_KEY !== 'undefined' ? INSTALL_KEY : Utilities.getUuid().replace(/-/g, ''));
  const blank = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);
  showKey();
}

function showKey() {
  const key = apiKey_();
  const url = ScriptApp.getService().getUrl();
  const msg = '인증 키: ' + key + '\n\n' +
    (url ? '앱 주소(아이폰 홈 화면·PC 즐겨찾기에 추가): ' + url + '?k=' + key
         : '아직 웹 앱으로 배포되지 않았습니다. 배포 > 새 배포 > 웹 앱 후 이 메뉴를 다시 열어 주세요.');
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* 편집기에서 실행 시 로그로만 */ }
}

function buildDashboard_() {
  const ss = ss_();
  let sh = ss.getSheetByName('대시보드');
  if (!sh) sh = ss.insertSheet('대시보드', 0);
  sh.clear();
  const cells = [
    ['A1', '📋 아침 브리핑 대시보드'],
    ['A3', '최근 브리핑'], ['B3', '=IFERROR(INDEX(SORT(FILTER(브리핑!A2:B, 브리핑!A2:A<>""), 1, FALSE), 1, 1), "")'],
    ['C3', '=IFERROR(INDEX(SORT(FILTER(브리핑!A2:B, 브리핑!A2:A<>""), 1, FALSE), 1, 2), "")'],
    ['A4', '처리 대기 메모'], ['B4', '=COUNTIF(메모!D2:D, "new")'],
    ['A5', '새 댓글'], ['B5', '=COUNTIFS(댓글!D2:D, "user", 댓글!G2:G, FALSE)'],
    ['A6', '미완료 일정'], ['B6', '=COUNTIFS(일정!B2:B, "<>", 일정!E2:E, FALSE)'],
    ['A7', '미완료 할 일'], ['B7', '=COUNTIFS(할일!B2:B, "<>", 할일!C2:C, FALSE)'],
    ['A9', '관심 지표'],
    ['A10', '=IFERROR(SORT(FILTER({지표!A2:A, 지표!B2:B, 지표!E2:E, 지표!F2:F, 지표!G2:G}, 지표!B2:B<>""), 1, TRUE), "지표 없음")'],
    ['G9', '다가오는 일정'],
    ['G10', '=IFERROR(SORT(FILTER({일정!C2:C, 일정!D2:D, 일정!B2:B}, 일정!B2:B<>"", 일정!E2:E=FALSE), 1, TRUE), "일정 없음")'],
    ['G22', '할 일'],
    ['G23', '=IFERROR(FILTER(할일!B2:B, 할일!B2:B<>"", 할일!C2:C=FALSE), "할 일 없음")'],
    ['A22', '오늘의 되묻는 질문'],
    ['A23', '=IFERROR(INDEX(SORT(FILTER(브리핑!A2:L, 브리핑!A2:A<>""), 1, FALSE), 1, 12), "")'],
  ];
  cells.forEach(([a1, v]) => {
    const r = sh.getRange(a1);
    if (String(v).charAt(0) === '=') r.setFormula(v); else r.setValue(v);
  });
  sh.getRange('A1').setFontSize(16).setFontWeight('bold');
  ['A3:A7', 'A9', 'G9', 'G22', 'A22'].forEach(a => sh.getRange(a).setFontWeight('bold'));
  sh.getRange('A23:E23').merge().setWrap(true).setVerticalAlignment('top');
  sh.setRowHeight(23, 120);
  sh.setColumnWidth(1, 120); sh.setColumnWidth(9, 280);
}

/* ───────────── 웹 진입점 ───────────── */

function doGet(e) {
  const p = (e && e.parameter) || {};
  ensureSetup_();
  if (p.api) {
    try {
      checkKey_(p.key);
      if (p.api === 'pull') return json_(apiPull_());
      throw new Error('알 수 없는 api: ' + p.api);
    } catch (err) { return json_({ ok: false, error: String(err.message || err) }); }
  }
  if (!apiKey_() || p.k !== apiKey_()) {  // 옛 Apps Script 화면은 긴 키로만
    return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:24px">앱 주소 끝에 ?k=인증키 를 붙여서 여세요.</p>')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  const t = HtmlService.createTemplateFromFile('Index');
  t.key = p.k;
  return t.evaluate().setTitle('아침 브리핑')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function doPost(e) {
  try {
    ensureSetup_();
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkKey_(body.key);
    if (body.action === 'push') return json_(withLock_(() => apiPush_(body)));
    if (body.action === 'ui') return json_(uiDispatch_(body));
    if (body.action === 'import') return json_(withLock_(() => ({ ok: true, counts: importData_(body) })));
    throw new Error('알 수 없는 action: ' + body.action);
  } catch (err) { return json_({ ok: false, error: String(err.message || err) }); }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ───────────── 루틴용 API ───────────── */

function commentsIndex_() {
  const idx = {};
  readAll_('comments').forEach(c => {
    const k = c.targetType + ':' + c.targetId;
    (idx[k] = idx[k] || []).push(strip_(c));
  });
  Object.keys(idx).forEach(k => idx[k].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))));
  return idx;
}

function attach_(type, o, idx) {
  const id = type === 'brief' ? o.date : o.id;
  const comments = idx[type + ':' + id] || [];
  return Object.assign(strip_(o), {
    comments, hasNewComment: comments.some(c => c.by === 'user' && !c.seen),
  });
}

function watchlist_() {
  return readAll_('watchlist').map(w => Object.assign(strip_(w), { enabled: !(w.enabled === false || w.enabled === 'FALSE') }))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

function apiPull_() {
  calSync_(true);
  const idx = commentsIndex_();
  const memos = readAll_('memos').map(m => attach_('memo', m, idx));
  const briefs = readAll_('briefs').map(b => attach_('brief', b, idx))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return {
    ok: true,
    today: today_(),
    newMemos: memos.filter(isNewMemo_),
    memosWithNewComments: memos.filter(m => m.hasNewComment),
    pinnedMemos: memos.filter(m => m.pinned),
    briefsWithNewComments: briefs.filter(b => b.hasNewComment),
    pinnedBriefs: briefs.filter(b => b.pinned),
    recentBriefs: briefs.slice(0, 3),
    schedules: readAll_('schedules').filter(s => !s.done).map(strip_)
      .sort((a, b) => String(a.date).localeCompare(String(b.date))),
    todos: readAll_('todos').filter(t => !t.done).map(strip_),
    watchlist: { items: watchlist_().filter(w => w.enabled), prompt: getSetting_('지표공통프롬프트'),
      all: watchlist_(), updatedAt: getSetting_('지표수정시각') },
    domains: domains_(),
    itemsWithNewComments: readAll_('items').map(i => attach_('item', i, idx)).filter(i => i.hasNewComment),
    memosNoDomain: memos.filter(m => !m.domain).slice(0, 50).map(m => ({ id: m.id, day: m.day, text: m.text })),
    pinnedItems: readAll_('items').map(i => attach_('item', i, idx)).filter(i => i.pinned),
    checklist: jsonSetting_(UI_SETTINGS.checklist, null),
    seedList: seedList_(),
    seedsRecent: seeds_().filter(x => x.date >= Utilities.formatDate(new Date(Date.now() - 14 * 864e5), TZ, 'yyyy-MM-dd'))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** 지표 목록 통째 교체. enabled는 기존 값을 심볼 기준으로 유지 */
function replaceWatchlist_(items, prompt, updatedAt) {
  const old = {};
  readAll_('watchlist').forEach(w => { old[w.symbol] = w; });
  const sh = sheetOf_('watchlist');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent(); invalidate_('watchlist');
  append_('watchlist', (items || []).filter(it => it && it.symbol).map((it, i) => {
    const o = old[it.symbol] || {};
    const en = it.enabled !== undefined ? it.enabled !== false : !(o.enabled === false || o.enabled === 'FALSE');
    return { order: i + 1, label: it.label || it.symbol, symbol: it.symbol, prompt: it.prompt || '', enabled: en,
      price: o.price || '', d1: o.d1 || '', d5: o.d5 || '', comment: o.comment || '', updatedAt: o.updatedAt || '' };
  }));
  setSetting_('지표공통프롬프트', prompt || '');
  setSetting_('지표수정시각', updatedAt || nowIso_());
}

/**
 * body = {
 *   brief: {date, header, sections:{sec_indicators:"…", …}, memoCount, commentCount},
 *   indicators: [{symbol, price, d1, d5, comment}],
 *   schedules: [{title, date, time, memoId, note}],
 *   todos: [{text, memoId}],
 *   memoUpdates: [{id, status, category}],
 *   comments: [{targetType:"memo"|"brief", targetId, text}],
 *   seenCommentIds: ["…"]
 * }
 */
function apiPush_(body) {
  const now = nowIso_();
  const counts = { brief: 0, indicators: 0, schedules: 0, todos: 0, memos: 0, comments: 0, seen: 0 };

  if (body.brief && body.brief.date) {
    const b = body.brief, row = { date: b.date, header: b.header || '', createdAt: now,
      memoCount: b.memoCount || 0, commentCount: b.commentCount || 0 };
    SECTIONS.forEach(([f]) => { row[f] = (b.sections && b.sections[f]) || ''; });
    const found = findBy_('briefs', 'date', b.date);
    if (found && body.append) {
      // 수시 브리핑: 아침 브리핑은 두고, 현황 섹션은 새 값으로·나머지는 뒤에 덧붙인다
      const DAILY = ['sec_indicators', 'sec_schedule', 'sec_todo', 'sec_tracking'], p = {};
      SECTIONS.forEach(([f]) => {
        const v = (b.sections && b.sections[f]) || ''; if (!v) return;
        p[f] = DAILY.indexOf(f) >= 0 || !found[f] ? v : String(found[f]) + '\n\n▸ ' + Utilities.formatDate(new Date(), TZ, 'HH:mm') + ' 추가\n' + v;
      });
      if (Object.keys(p).length) patchRow_('briefs', found._row, p);
    } else if (found) patchRow_('briefs', found._row, row);
    else append_('briefs', [Object.assign(row, { pinned: false })]);
    counts.brief = 1;
  }

  if (body.watchlist && body.watchlist.items) {
    replaceWatchlist_(body.watchlist.items, body.watchlist.prompt, body.watchlist.updatedAt);
    counts.watchlist = body.watchlist.items.length;
  }

  if (body.indicators && body.indicators.length) {
    const wl = readAll_('watchlist');
    body.indicators.forEach(ind => {
      const r = wl.find(w => w.symbol === ind.symbol);
      if (!r) return;
      patchRow_('watchlist', r._row, { price: ind.price == null ? '' : ind.price, d1: ind.d1 == null ? '' : ind.d1,
        d5: ind.d5 == null ? '' : ind.d5, comment: ind.comment || '', updatedAt: now });
      counts.indicators++;
    });
  }

  if (body.schedules && body.schedules.length) {
    const open = readAll_('schedules');
    const add = body.schedules.filter(s => s.title && s.date &&
      !open.some(o => o.title === s.title && o.date === s.date))
      .map(s => ({ id: s.id || newId_('s'), title: s.title, date: s.date, time: s.time || '', done: false,
        source: 'claude', memoId: s.memoId || '', note: s.note || '', createdAt: now }));
    append_('schedules', add); counts.schedules = add.length;
    if (add.length) calSync_(true);
  }

  if (body.todos && body.todos.length) {
    const cur = readAll_('todos');
    const add = body.todos.filter(t => t.text && !cur.some(c => !c.done && c.text === t.text))
      .map(t => ({ id: t.id || newId_('t'), text: t.text, done: false, source: 'claude',
        memoId: t.memoId || '', createdAt: now, doneAt: '' }));
    append_('todos', add); counts.todos = add.length;
  }

  if (body.edits && body.edits.length) {
    counts.edits = 0;
    body.edits.forEach(e => {
      const k = String(e.k || ''), isS = k.indexOf('s:') === 0, name = isS ? 'schedules' : 'todos', o = findBy_(name, 'id', k.slice(2));
      if (!o || o.done || o.recurring) return;                       // 없는 일·끝난 일·반복 일정은 건드리지 않는다
      const p = { memoId: e.memoId || o.memoId };
      if (e.title) p[isS ? 'title' : 'text'] = String(e.title);
      if (isS && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) p.date = e.date;
      if (isS && (e.time === '' || /^\d{2}:\d{2}$/.test(e.time || ''))) p.time = e.time;
      patchRow_(name, o._row, p); if (isS) calApply_(o.id);
      if (e.done === true) doneCore_(k, true);
      counts.edits++;
    });
  }

  if (body.memoUpdates && body.memoUpdates.length) {
    const memos = readAll_('memos'), doms = domains_();
    body.memoUpdates.forEach(u => {
      const m = memos.find(x => x.id === u.id);
      if (!m) return;
      const patch = {};
      if (u.status) { patch.status = u.status; patch.sentAt = now; }
      if (u.category && !m.category && CATEGORIES.indexOf(u.category) >= 0) patch.category = u.category;
      if (u.domain && !m.domain && doms.indexOf(u.domain) >= 0) patch.domain = u.domain;
      if (Object.keys(patch).length) { patchRow_('memos', m._row, patch); counts.memos++; }
    });
  }

  // 브리핑 항목: 같은 날짜로 다시 보내면 아직 확인·댓글 없는 항목만 새것으로 바꾼다
  if (body.items && body.items.length && body.brief && body.brief.date) {
    const date = body.brief.date, doms = domains_(), cmt = commentsIndex_();
    const sh = sheetOf_('items');
    if (!body.append) readAll_('items').filter(i => i.date === date && !i.seenAt && !(cmt['item:' + i.id] || []).length)
      .map(i => i._row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
    invalidate_('items');
    const add = body.items.filter(it => it && (it.title || it.body)).map(it => ({
      id: newId_('i'), date, section: it.section || '', title: it.title || '', body: it.body || '',
      domain: doms.indexOf(it.domain) >= 0 ? it.domain : '기타', createdAt: now, seenAt: '', pinned: false,
      memoIds: (Array.isArray(it.memoIds) ? it.memoIds : String(it.memoIds || '').split(',')).map(x => String(x).trim()).filter(Boolean).join(',') }));
    append_('items', add); counts.items = add.length;
  }

  if (body.comments && body.comments.length) {
    const add = body.comments.filter(c => c.text && c.targetId)
      .map(c => ({ id: newId_('c'), targetType: ['brief', 'item'].indexOf(c.targetType) >= 0 ? c.targetType : 'memo',
        targetId: c.targetId, by: 'claude', text: c.text, createdAt: now, seen: true }));
    append_('comments', add); counts.comments = add.length;
  }

  if (body.seenCommentIds && body.seenCommentIds.length) {
    const ids = body.seenCommentIds.map(String);
    readAll_('comments').filter(c => ids.indexOf(String(c.id)) >= 0 && !c.seen)
      .forEach(c => { patchRow_('comments', c._row, { seen: true }); counts.seen++; });
  }

  return { ok: true, counts };
}

/** 기존 메모장 데이터 등을 id 기준으로 병합(upsert) */
function importData_(d) {
  const counts = {};
  const plan = [['memos', d.memos], ['comments', d.comments], ['schedules', d.schedules],
    ['todos', d.todos], ['briefs', d.briefs], ['watchlist', d.watchlist], ['items', d.items]];
  plan.forEach(([name, rows]) => {
    if (!rows || !rows.length) return;
    const k = SCHEMA[name].key;
    const existing = {};
    if (name === 'items') ensureSheet_('items');
    readAll_(name).forEach(o => { existing[String(o[k])] = o._row; });
    const fresh = [];
    rows.forEach(r => {
      if (existing[String(r[k])]) patchRow_(name, existing[String(r[k])], r); else fresh.push(r);
    });
    append_(name, fresh);
    counts[name] = rows.length;
  });
  if (d.watchlistPrompt !== undefined) setSetting_('지표공통프롬프트', d.watchlistPrompt || '');
  return counts;
}

/* ───────────── 앱 화면용 함수 (google.script.run 또는 외부 앱의 POST action:"ui") ───────────── */

const UI_FUNCS = { uiSaveUiSetting, uiRunBrief, uiVoice, uiVoiceTake, uiSetRoutineToken, uiSetPin, uiSetSeed, uiSaveSeedList, uiRenameSeed, uiLoad, uiAddMemo, uiEditMemo, uiDeleteMemo, uiTogglePin, uiAddComment, uiDeleteComment,
  uiSetSeen, uiSetDomain, uiSaveDomains, uiSetEntry, uiSetEntries, uiDeleteItem, uiSaveTabs, uiSaveFolders, uiRenameFolder, uiDeleteFolder, uiSaveSchedule, uiSetDone, uiToday, uiTodayDone, uiDelete, uiAddTodo, uiSaveWatchlist, uiSearch, uiQuotes,
  uiGallery, uiGalleryAdd, uiGalleryPhoto, uiGalleryImage, uiGalleryEdit, uiGalleryComment, uiGalleryDelComment, uiGalleryDeletePhoto, uiGalleryDelete };

function uiDispatch_(body) {
  const fn = UI_FUNCS[body.fn];
  if (!fn) throw new Error('알 수 없는 fn: ' + body.fn);
  return { ok: true, data: fn.apply(null, [body.key].concat(body.args || [])) };
}

/* ───────────── 구글 캘린더 (기본 캘린더와 양방향) ─────────────
 * - 캘린더 일정은 '일정' 시트에 구글캘린더id 와 함께 비춰 둔다(source=gcal). 캘린더에서 바꾸거나 지우면 다음 동기화 때 반영.
 * - 앱·메모에서 생긴 일정(오늘 이후, 미완료)은 캘린더에 만들어 연결한다.
 * - 완료(✓): 캘린더 제목 앞에 "✓ ". 반복 일정은 시리즈 전체가 바뀔 수 있어 앱에서만 완료 표시한다. */
function cal_() { return CalendarApp.getDefaultCalendar(); }
function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function evKey_(ev) { return ev.isRecurringEvent() ? ev.getId() + '@' + ymd_(ev.isAllDayEvent() ? ev.getAllDayStartDate() : ev.getStartTime()) : ev.getId(); }
function evFields_(ev) {
  const t = String(ev.getTitle() || ''), all = ev.isAllDayEvent(), st = all ? ev.getAllDayStartDate() : ev.getStartTime();
  return { title: t.replace(/^✓\s*/, '') || '(제목 없음)', date: ymd_(st), time: all ? '' : Utilities.formatDate(st, TZ, 'HH:mm'),
    done: /^✓/.test(t), recurring: ev.isRecurringEvent() };
}
function withLockIf_(fn) { return LockService.getScriptLock().hasLock() ? fn() : withLock_(fn); }
/** force=false 면 1분에 한 번만. 실패하면 오류 문구를 돌려준다(권한 미승인 등) */
function calSync_(force) {
  const cache = CacheService.getScriptCache();
  if (!force && cache.get('calSync')) return cache.get('calErr') || '';
  let err = '';
  try {
    withLockIf_(() => {
      const cal = cal_(), now = Date.now(), today = today_();
      const from = new Date(now - CAL_PAST * 864e5), to = new Date(now + CAL_FUTURE * 864e5), fromS = ymd_(from), toS = ymd_(to);
      const byKey = {}; cal.getEvents(from, to).forEach(ev => { byKey[evKey_(ev)] = ev; });
      const rows = readAll_('schedules'), linked = {}, del = [];
      rows.forEach(r => {
        if (!r.gcalId) return;
        let ev = byKey[r.gcalId];
        if (!ev && !r.recurring) {  // 기간 밖으로 옮겼는지 확인(기간 안인데 목록에 없으면 지워진 것)
          try { const a = cal.getEventById(r.gcalId); if (a) { const f = evFields_(a); if (f.date < fromS || f.date > toS) ev = a; } } catch (e) {}
        }
        if (!ev) { if (r.recurring || (String(r.date) >= fromS && String(r.date) <= toS)) del.push(r._row); return; }
        linked[r.gcalId] = 1;
        const f = evFields_(ev), p = {};
        ['title', 'date', 'time'].forEach(k => { if (String(r[k]) !== String(f[k])) p[k] = f[k]; });
        if (!f.recurring && r.done !== f.done) p.done = f.done;
        if (r.recurring !== f.recurring) p.recurring = f.recurring;
        if (Object.keys(p).length) patchRow_('schedules', r._row, p);
      });
      // 캘린더에만 있는 일정 → 같은 제목·날짜의 앱 일정이 있으면 연결, 없으면 새로 들인다
      const add = [];
      Object.keys(byKey).forEach(k => {
        if (linked[k]) return;
        const f = evFields_(byKey[k]);
        const twin = rows.find(r => !r.gcalId && r.title === f.title && String(r.date) === f.date && del.indexOf(r._row) < 0);
        if (twin) { twin.gcalId = k; patchRow_('schedules', twin._row, { gcalId: k, time: twin.time || f.time, recurring: f.recurring }); return; }
        add.push({ id: newId_('s'), title: f.title, date: f.date, time: f.time, done: f.done, source: 'gcal', memoId: '', note: '',
          createdAt: nowIso_(), gcalId: k, recurring: f.recurring });
      });
      // 앱·메모에서 생긴 일정 → 캘린더에 만든다(오늘 이후, 미완료)
      rows.forEach(r => {
        if (r.gcalId || r.done || del.indexOf(r._row) >= 0 || String(r.date) < today || String(r.date) > toS) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date))) return;
        const ev = r.time
          ? cal.createEvent(r.title, Utilities.parseDate(r.date + ' ' + r.time, TZ, 'yyyy-MM-dd HH:mm'),
              new Date(+Utilities.parseDate(r.date + ' ' + r.time, TZ, 'yyyy-MM-dd HH:mm') + 3600e3), { description: '아침 브리핑 앱에서 추가' + (r.note ? ' · ' + r.note : '') })
          : cal.createAllDayEvent(r.title, Utilities.parseDate(r.date + ' 12:00', TZ, 'yyyy-MM-dd HH:mm'), { description: '아침 브리핑 앱에서 추가' + (r.note ? ' · ' + r.note : '') });
        patchRow_('schedules', r._row, { gcalId: ev.getId() });
      });
      if (add.length) append_('schedules', add);
      const sh = sheetOf_('schedules'); del.sort((a, b) => b - a).forEach(n => sh.deleteRow(n)); if (del.length) invalidate_('schedules');
    });
  } catch (e) { err = String(e && e.message || e); }
  cache.put('calSync', '1', 60); cache.put('calErr', err, 60);
  return err;
}
/** 앱에서 고친 일정을 캘린더에 반영 (반복 일정은 제외) */
function calApply_(id) {
  const r = findBy_('schedules', 'id', id);
  if (!r || !r.gcalId || r.recurring) return;
  try {
    const ev = cal_().getEventById(r.gcalId); if (!ev) return;
    const t = (r.done ? '✓ ' : '') + r.title; if (ev.getTitle() !== t) ev.setTitle(t);
    if (r.time) {
      const st = Utilities.parseDate(r.date + ' ' + r.time, TZ, 'yyyy-MM-dd HH:mm');
      const dur = ev.isAllDayEvent() ? 3600e3 : (+ev.getEndTime() - +ev.getStartTime());
      if (ev.isAllDayEvent() || +ev.getStartTime() !== +st) ev.setTime(st, new Date(+st + dur));
    } else if (!ev.isAllDayEvent() || ymd_(ev.getAllDayStartDate()) !== String(r.date)) {
      ev.setAllDayDate(Utilities.parseDate(r.date + ' 12:00', TZ, 'yyyy-MM-dd HH:mm'));
    }
  } catch (e) { Logger.log('calApply_ ' + e); }
}
function calDelete_(r) {
  if (!r || !r.gcalId) return;
  if (r.recurring) throw new Error('반복 일정은 구글 캘린더에서 지워 주세요.');
  try { const ev = cal_().getEventById(r.gcalId); if (ev) ev.deleteEvent(); } catch (e) { Logger.log('calDelete_ ' + e); }
}
function noRecurEdit_(id, patch) {
  const r = findBy_('schedules', 'id', id);
  if (r && r.recurring && ['title', 'date', 'time'].some(k => k in patch)) throw new Error('반복 일정은 구글 캘린더에서 고쳐 주세요.');
}

/* 화면 설정(JSON) 저장: 체크리스트 칸 구성 등. 이름은 정해진 것만, 크기 제한 */
const UI_SETTINGS = { checklist: '체크리스트' };
function uiSettings_() { const o = {}; Object.keys(UI_SETTINGS).forEach(k => { o[k] = jsonSetting_(UI_SETTINGS[k], null); }); return o; }
function uiSaveUiSetting(key, name, value) {
  checkKey_(key);
  if (!UI_SETTINGS[name]) throw new Error('알 수 없는 설정: ' + name);
  const v = JSON.stringify(value == null ? null : value);
  if (v.length > 40000) throw new Error('설정이 너무 커요.');
  withLock_(() => setSetting_(UI_SETTINGS[name], v));
  return { ok: true, uiset: uiSettings_() };
}

/* ⚡ 지금 브리핑: 앱 버튼 → 아침 브리핑 루틴을 바로 실행(수시 모드). 루틴 API 토큰은 스크립트 속성에만 저장 */
const ROUTINE_ID = 'trig_019kHHwFVAua9dpSuPEXLgMW';
function setRoutineToken_(t) {
  t = String(t || '').trim();
  const m = t.match(/routines\/(trig_[A-Za-z0-9]+)\/fire/);
  const props = PropertiesService.getScriptProperties();
  if (m) { props.setProperty('ROUTINE_ID', m[1]); return '주소를 저장했어요. 이제 토큰도 넣어 주세요.'; }
  if (!/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(t)) throw new Error('토큰 형식이 아니에요 (sk-ant-… 로 시작).');
  props.setProperty('ROUTINE_TOKEN', t);
  return '저장했어요. 앱의 ⚡ 버튼으로 바로 브리핑할 수 있어요.';
}
function uiSetRoutineToken(key, t) { checkKey_(key); return { ok: true, message: setRoutineToken_(t) }; }
function promptRoutineToken() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('⚡ 지금 브리핑 연결', 'claude.ai 루틴 「일일 브리핑」 → 편집 → API 트리거에서 만든 토큰(sk-ant-…)을 붙여 넣으세요', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  try { ui.alert(setRoutineToken_(r.getResponseText())); } catch (e) { ui.alert(e.message); }
}
function uiRunBrief(key) {
  checkKey_(key);
  const cache = CacheService.getScriptCache();
  if (cache.get('runBrief')) return { ok: false, error: '방금 실행했어요. 몇 분 뒤 ↻ 로 확인해 주세요.' };
  const r = fireRoutine_('mode=ondemand'); if (r.ok) cache.put('runBrief', '1', 300);
  return r;
}
/** 루틴을 바로 실행. text 는 정해진 두 가지(mode=ondemand / mode=voice)만 쓴다 */
function fireRoutine_(text) {
  const props = PropertiesService.getScriptProperties(), tok = props.getProperty('ROUTINE_TOKEN');
  if (!tok) return { ok: false, needToken: true };
  const id = props.getProperty('ROUTINE_ID') || ROUTINE_ID;
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/claude_code/routines/' + id + '/fire', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok, 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ text }) });
  const code = res.getResponseCode();
  if (code >= 200 && code < 300) return { ok: true };
  if (code === 429) return { ok: false, error: '지금은 Claude를 더 부를 수 없어요. 잠시 뒤 다시 시도해 주세요.' };
  if (code === 401 || code === 403) return { ok: false, needToken: true, error: '토큰이 맞지 않아요. 다시 넣어 주세요.' };
  return { ok: false, error: '실행 실패 (' + code + ') ' + res.getContentText().slice(0, 120) };
}

/* 🎤 말로 추가: 받아쓴 글을 source=voice 메모로 남기고 루틴을 음성 모드로 부른다. text 가 비면 다시 부르기만.
 * 루틴이 만든 일정·할 일에는 memoId 가 붙어서 앱·위젯이 별표로 보여 준다(확인하면 체크리스트 설정 vok 에 기록) */
function uiVoice(key, text) {
  checkKey_(key);
  text = String(text || '').trim().slice(0, 4000);
  const now = nowIso_(); let id = '';
  if (text) withLock_(() => {
    // 응답이 늦어 다시 보낸 같은 말은 새로 만들지 않는다(30분)
    const same = readAll_('memos').find(m => m.source === 'voice' && m.text === text && Date.now() - Date.parse(m.createdAt) < 1800e3);
    if (same) { id = same.id; return; }
    id = newId_('m'); append_('memos', [{ id, day: today_(), text, status: 'new', folder: '', category: '', pinned: false, createdAt: now,
    source: 'voice', seenAt: now, domain: '', study: false }]);
  });
  let r; try { r = fireRoutine_('mode=voice'); } catch (e) { r = { ok: false, error: '지금은 Claude를 부르지 못했어요.' }; }
  return { id, fired: !!r.ok, needToken: !!r.needToken, error: r.error || '' };
}
/** 처리 중이던 것이 10분 넘게 멈췄으면 다시 새 메모로 본다 */
function isNewMemo_(m) { return m.status === 'new' || (m.status === 'working' && !(Date.now() - Date.parse(m.sentAt) < 600e3)); }
/** 루틴이 음성 메모를 가져간다. 거의 동시에 두 번 불려도 같은 메모를 두 번 정리하지 않게 가져가는 순간 표시한다 */
function uiVoiceTake(key) {
  checkKey_(key);
  const voice = [];
  withLock_(() => readAll_('memos').filter(m => m.source === 'voice' && isNewMemo_(m)).forEach(m => {
    patchRow_('memos', m._row, { status: 'working', sentAt: nowIso_() }); voice.push({ id: m.id, day: m.day, text: m.text, createdAt: m.createdAt });
  }));
  if (!voice.length) return { today: today_(), voice };
  const L = jsonSetting_(UI_SETTINGS.checklist, null) || {};
  return { today: today_(), voice, projects: (L.projects || []).filter(p => !p.done).map(p => p.name),
    open: readAll_('schedules').filter(o => !o.done).map(o => ({ k: 's:' + o.id, title: o.title, date: o.date, time: o.time }))
      .concat(readAll_('todos').filter(o => !o.done).map(o => ({ k: 't:' + o.id, title: o.text, date: '', time: '' }))) };
}

/* 🌱 씨앗: 날짜·영역마다 0~SEED_MAX 개. 0이면 행을 지운다. 빠른 응답을 위해 씨앗만 돌려준다 */
function uiSetSeed(key, date, name, count) {
  checkKey_(key);
  date = String(date || ''); name = String(name || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) throw new Error('날짜·영역을 확인해 주세요.');
  const n = Math.max(0, Math.min(SEED_MAX, Math.round(+count || 0))), id = date + '|' + name;
  withLock_(() => { if (n) upsert_('seeds', { id, date, name, count: n, updatedAt: nowIso_() }); else deleteBy_('seeds', 'id', id); });
  return { seeds: seeds_(), seedList: seedList_() };
}
function uiSaveSeedList(key, list) {
  checkKey_(key);
  const clean = (list || []).map(x => String(x).trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 20);
  if (!clean.length) throw new Error('영역이 하나는 있어야 해요.');
  withLock_(() => setSetting_('씨앗목록', JSON.stringify(clean)));
  return { seeds: seeds_(), seedList: seedList_() };
}
function uiRenameSeed(key, from, to) {
  checkKey_(key);
  from = String(from || '').trim(); to = String(to || '').trim();
  if (!from || !to || from === to) return { seeds: seeds_(), seedList: seedList_() };
  withLock_(() => {
    const l = seedList_(); if (l.indexOf(to) >= 0) throw new Error('이미 있는 이름이에요.');
    setSetting_('씨앗목록', JSON.stringify(l.map(x => x === from ? to : x)));
    readAll_('seeds').filter(r => String(r.name) === from)
      .forEach(r => patchRow_('seeds', r._row, { id: String(r.date) + '|' + to, name: to }));
  });
  return { seeds: seeds_(), seedList: seedList_() };
}

function uiLoad(key) {
  checkKey_(key);
  const calError = calSync_(false);
  const idx = commentsIndex_();
  const briefs = readAll_('briefs').map(b => attach_('brief', b, idx))
    .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 90);
  const memos = readAll_('memos').map(m => attach_('memo', m, idx))
    .sort((a, b) => String(b.day).localeCompare(String(a.day)) || String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 300);
  const schedules = readAll_('schedules').map(strip_)
    .sort((a, b) => (String(a.date) + a.time).localeCompare(String(b.date) + b.time));
  const todos = readAll_('todos').map(strip_)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const items = readAll_('items').map(i => attach_('item', i, idx))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, 800);
  return { today: today_(), sections: SECTIONS, categories: CATEGORIES, domains: domains_(), tabs: tabs_(), folders: folders_(),
    briefs, memos, items, schedules, todos, calError, uiset: uiSettings_(), galleryDates: galleryDates_(), scriptId: ScriptApp.getScriptId(), seeds: seeds_(), seedList: seedList_(), seedMax: SEED_MAX,
    watchlist: { items: watchlist_(), prompt: getSetting_('지표공통프롬프트') } };
}

/** analyze=false 면 "관리 노트"(status=note)로 저장해 아침 분석에서 빠진다 */
function uiAddMemo(key, text, category, domain, analyze, folder, study) {
  checkKey_(key);
  text = String(text || '').trim();
  if (!text) throw new Error('내용이 비어 있습니다.');
  const now = nowIso_();
  // 직접 쓴 메모는 쓰는 순간 본 것으로 둔다. Claude 답글이 달리면 다시 미확인이 된다.
  withLock_(() => append_('memos', [{ id: newId_('m'), day: today_(), text, status: analyze === false ? 'note' : 'new', folder: folder || '',
    category: CATEGORIES.indexOf(category) >= 0 ? category : '', pinned: false, createdAt: now, source: 'app', seenAt: now,
    domain: domains_().indexOf(domain) >= 0 ? domain : '', study: !!study }]));
  return uiLoad(key);
}

function uiEditMemo(key, id, text, category, day, domain) {
  checkKey_(key);
  withLock_(() => {
    const m = findBy_('memos', 'id', id);
    if (!m) throw new Error('메모를 찾을 수 없습니다.');
    const patch = { updatedAt: nowIso_() };
    if (text !== null && text !== undefined) {
      const t = String(text).trim();
      if (t && t !== String(m.text)) { patch.text = t; patch.status = 'new'; } // 내용이 바뀌면 다음 브리핑에서 다시 정리
    }
    if (category !== null && category !== undefined) patch.category = CATEGORIES.indexOf(category) >= 0 ? category : '';
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) patch.day = day;
    if (domain !== null && domain !== undefined) patch.domain = domains_().indexOf(domain) >= 0 ? domain : '';
    patchRow_('memos', m._row, patch);
  });
  return uiLoad(key);
}

function uiDeleteMemo(key, id) {
  checkKey_(key);
  withLock_(() => {
    deleteBy_('memos', 'id', id);
    readAll_('comments').filter(c => c.targetType === 'memo' && c.targetId === id)
      .map(c => c._row).sort((a, b) => b - a).forEach(r => sheetOf_('comments').deleteRow(r));
    invalidate_('comments');
  });
  return uiLoad(key);
}

function uiTogglePin(key, type, id) {
  checkKey_(key);
  withLock_(() => {
    const name = type === 'brief' ? 'briefs' : 'memos';
    const o = findBy_(name, type === 'brief' ? 'date' : 'id', id);
    if (o) patchRow_(name, o._row, { pinned: !o.pinned });
  });
  return uiLoad(key);
}

function uiAddComment(key, type, id, text) {
  checkKey_(key);
  text = String(text || '').trim();
  if (!text) throw new Error('댓글이 비어 있습니다.');
  withLock_(() => append_('comments', [{ id: newId_('c'), targetType: ['brief', 'item'].indexOf(type) >= 0 ? type : 'memo',
    targetId: id, by: 'user', text, createdAt: nowIso_(), seen: false }]));
  return uiLoad(key);
}

function uiDeleteComment(key, id) {
  checkKey_(key);
  withLock_(() => deleteBy_('comments', 'id', id));
  return uiLoad(key);
}

/** 확인 표시: type = "memo" | "brief", ids = 메모 id 또는 브리핑 날짜 목록, seen = false 이면 미확인으로 되돌림 */
function uiSetSeen(key, type, ids, seen) {
  checkKey_(key);
  const name = type === 'brief' ? 'briefs' : type === 'item' ? 'items' : 'memos', k = type === 'brief' ? 'date' : 'id';
  ids = (Array.isArray(ids) ? ids : [ids]).map(String);
  withLock_(() => {
    const at = seen === false ? '' : nowIso_();
    readAll_(name).filter(o => ids.indexOf(String(o[k])) >= 0)
      .forEach(o => patchRow_(name, o._row, { seenAt: at }));
  });
  return uiLoad(key);
}

/** 관리 카테고리 지정: type = "item" | "memo" */
function uiSetDomain(key, type, id, domain) {
  checkKey_(key);
  const name = type === 'item' ? 'items' : 'memos';
  withLock_(() => {
    const o = findBy_(name, 'id', id);
    if (o) patchRow_(name, o._row, { domain: domains_().indexOf(domain) >= 0 ? domain : '' });
  });
  return uiLoad(key);
}

/** 관리 화면용 필드 변경: type = "item" | "memo", patch 에서 domain/folder/mpin/hidden 만 받는다 */
function cleanPatch_(name, patch) {
  const p = {}, allow = EDITABLE[name] || [], bools = SCHEMA[name].bools;
  Object.keys(patch || {}).forEach(f => {
    if (allow.indexOf(f) < 0) return;
    let v = patch[f];
    if (bools.indexOf(f) >= 0 || f === 'done') v = !!v;
    else if (f === 'domain') v = domains_().indexOf(v) >= 0 ? v : '';
    else if (f === 'memoIds') v = (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean)
      .filter((x, i, a) => a.indexOf(x) === i).join(',');
    else if (f === 'sort') v = (v === '' || v === null || v === undefined || isNaN(Number(v))) ? '' : Number(v);
    else v = v === null || v === undefined ? '' : String(v);
    p[f] = v;
  });
  return p;
}
const TYPE_SHEET = { item: 'items', memo: 'memos', schedule: 'schedules', todo: 'todos' };

function uiSetEntry(key, type, id, patch) {
  checkKey_(key);
  const name = TYPE_SHEET[type] || 'memos', p = cleanPatch_(name, patch);
  withLock_(() => { const o = findBy_(name, 'id', id); if (o && Object.keys(p).length) {
    if (name === 'schedules') noRecurEdit_(id, p);
    patchRow_(name, o._row, p); if (name === 'schedules') calApply_(id); } });
  return uiLoad(key);
}

/** 여러 개를 한 번에: list = [{type, id, patch}] (답변 붙이기·떼기, 순서 저장 등) */
function uiSetEntries(key, list) {
  checkKey_(key);
  withLock_(() => (list || []).slice(0, 300).forEach(x => {
    const name = TYPE_SHEET[x.type] || 'memos', p = cleanPatch_(name, x.patch);
    const o = findBy_(name, 'id', x.id); if (o && Object.keys(p).length) { patchRow_(name, o._row, p); if (name === 'schedules') calApply_(x.id); }
  }));
  return uiLoad(key);
}

function uiDeleteItem(key, id) {
  checkKey_(key);
  withLock_(() => {
    deleteBy_('items', 'id', id);
    readAll_('comments').filter(c => c.targetType === 'item' && c.targetId === id)
      .map(c => c._row).sort((a, b) => b - a).forEach(r => sheetOf_('comments').deleteRow(r));
    invalidate_('comments');
  });
  return uiLoad(key);
}

/** 탭 순서·숨김 저장 (폰·PC 공통) */
function uiSaveTabs(key, cfg) {
  checkKey_(key);
  const order = (cfg && cfg.order || []).filter(x => TABS.indexOf(x) >= 0);
  TABS.forEach(x => { if (order.indexOf(x) < 0) order.push(x); });
  const hidden = (cfg && cfg.hidden || []).filter(x => TABS.indexOf(x) >= 0);
  if (hidden.length >= TABS.length) throw new Error('탭이 하나는 보여야 해요.');
  withLock_(() => setSetting_('탭설정', JSON.stringify({ order, hidden })));
  return uiLoad(key);
}

/** 카테고리 안의 폴더 목록 저장 */
function uiSaveFolders(key, domain, list) {
  checkKey_(key);
  const clean = (list || []).map(x => String(x).trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 30);
  withLock_(() => { const f = folders_(); f[domain] = clean; setSetting_('관리폴더', JSON.stringify(f)); });
  return uiLoad(key);
}

function uiRenameFolder(key, domain, from, to) {
  checkKey_(key);
  to = String(to || '').trim();
  if (!to) throw new Error('폴더 이름을 적어 주세요.');
  withLock_(() => {
    const f = folders_(); f[domain] = (f[domain] || []).map(x => x === from ? to : x); setSetting_('관리폴더', JSON.stringify(f));
    ['memos', 'items'].forEach(n => readAll_(n).filter(o => o.domain === domain && o.folder === from)
      .forEach(o => patchRow_(n, o._row, { folder: to })));
  });
  return uiLoad(key);
}

/** 폴더 삭제: 안의 기록은 지우지 않고 "폴더 없음"으로 */
function uiDeleteFolder(key, domain, name) {
  checkKey_(key);
  withLock_(() => {
    const f = folders_(); f[domain] = (f[domain] || []).filter(x => x !== name); setSetting_('관리폴더', JSON.stringify(f));
    ['memos', 'items'].forEach(n => readAll_(n).filter(o => o.domain === domain && o.folder === name)
      .forEach(o => patchRow_(n, o._row, { folder: '' })));
  });
  return uiLoad(key);
}

/** 관리 카테고리 목록 저장 (순서대로) */
function uiSaveDomains(key, list) {
  checkKey_(key);
  const clean = (list || []).map(x => String(x).replace(/,/g, ' ').trim()).filter(Boolean)
    .filter((x, i, a) => a.indexOf(x) === i).slice(0, 20);
  if (!clean.length) throw new Error('카테고리가 하나 이상 있어야 해요.');
  withLock_(() => setSetting_('관리카테고리', clean.join(',')));
  return uiLoad(key);
}

function uiSaveSchedule(key, s) {
  checkKey_(key);
  if (!s || !s.title || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) throw new Error('제목과 날짜를 확인해 주세요.');
  withLock_(() => {
    if (s.id) {
      const o = findBy_('schedules', 'id', s.id);
      if (o) { noRecurEdit_(s.id, s); patchRow_('schedules', o._row, { title: s.title, date: s.date, time: s.time || '' }); calApply_(s.id); return; }
    }
    append_('schedules', [{ id: newId_('s'), title: s.title, date: s.date, time: s.time || '', done: false,
      source: 'user', memoId: '', note: '', createdAt: nowIso_() }]);
    calSync_(true);
  });
  return uiLoad(key);
}

function uiSetDone(key, type, id, done) {
  checkKey_(key);
  withLock_(() => {
    const name = type === 'todo' ? 'todos' : 'schedules';
    const o = findBy_(name, 'id', id);
    if (!o) return;
    const patch = { done: !!done, doneAt: done ? nowIso_() : '' };
    patchRow_(name, o._row, patch);
    if (name === 'schedules') calApply_(id);
  });
  return uiLoad(key);
}

/* 📱 아이폰 위젯: 금일 체크리스트만 가볍게. 고르는 규칙은 앱(index.html dayItems·todayTree·childrenOf)과 같아야 한다 */
function todayCtx_(L, T) {
  const S = {}, D = {};
  readAll_('schedules').forEach(o => { S[o.id] = o; }); readAll_('todos').forEach(o => { D[o.id] = o; });
  const item = k => {
    k = String(k); const o = (k.indexOf('s:') === 0 ? S : D)[k.slice(2)]; if (!o) return null;
    return k.indexOf('s:') === 0 ? { k, o, title: String(o.title), date: String(o.date || ''), time: String(o.time || '') }
      : { k, o, title: String(o.text), date: '', time: '' };
  };
  const doneOn = day => ((L.doneLog || {})[day] || []).map(x => x.k);
  const day = (dayState, dt) => {
    const hid = dayState.hidden || [], dn = doneOn(dt), out = [], seen = {}, pins = L.pins || [];
    const push = k => { if (seen[k]) return; const x = item(k); if (!x || (x.o.done && dn.indexOf(k) < 0)) return; seen[k] = 1; out.push(x); };
    (dayState.keys || []).forEach(push);
    Object.keys(S).map(id => S[id]).filter(o => o.date && String(o.date) <= dt && hid.indexOf('s:' + o.id) < 0 && (!o.done || dn.indexOf('s:' + o.id) >= 0))
      .sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99'))).forEach(o => push('s:' + o.id));
    return out.filter(x => pins.indexOf(x.k) >= 0).concat(out.filter(x => pins.indexOf(x.k) < 0));
  };
  return { item, doneOn, day };
}
/** 날짜가 바뀌었으면 어제 못 끝낸 것을 오늘로 넘긴다(앱 ensureDay 와 같음) */
function rollDay_(L, T) {
  if (L.day && L.day.date === T) return;
  const old = L.day, carried = old && old.date ? todayCtx_(L, T).day(old, old.date).filter(x => !x.o.done).map(x => x.k) : [];
  L.day = { date: T, keys: carried.slice(), carried, hidden: [] };
}
function todayList_() {
  const T = today_(), L = jsonSetting_(UI_SETTINGS.checklist, null) || {};
  rollDay_(L, T);
  const spoken = {}, vok = L.vok || []; readAll_('memos').forEach(m => { if (m.source === 'voice') spoken[m.id] = 1; });
  const c = todayCtx_(L, T), P = L.parent || {}, dn = c.doneOn(T), ord = L.day.keys || [], pins = L.pins || [];
  const parentOf = k => { const p = P[k]; if (!p || p === k) return null; const x = c.item(p); return x && !x.o.done ? p : null; };
  const at = k => { const i = ord.indexOf(k); return i < 0 ? 999 : i; };
  const kids = pk => Object.keys(P).filter(k => parentOf(k) === pk).map(c.item).filter(x => x && (!x.o.done || dn.indexOf(x.k) >= 0))
    .sort((a, b) => at(a.k) - at(b.k) || (a.date || '9999').localeCompare(b.date || '9999'));
  const list = c.day(L.day, T), keys = {}; list.forEach(x => { keys[x.k] = 1; });
  const under = k => { let p = parentOf(k), n = 0; while (p && n < 6) { if (keys[p]) return true; p = parentOf(p); n++; } return false; };
  const items = [], shown = {};
  const walk = (x, depth) => {
    if (shown[x.k]) return; shown[x.k] = 1;
    items.push({ k: x.k, title: x.title, date: x.date, time: x.time, done: !!x.o.done, depth, pin: pins.indexOf(x.k) >= 0,
      star: !!(x.o.memoId && spoken[x.o.memoId]) && vok.indexOf(x.k) < 0 });
    if (depth < 3) kids(x.k).forEach(y => walk(y, depth + 1));
  };
  // 기본 순서: 고정 → 오늘 날짜(시간순) → 날짜 없이 넣은 일 → 지난 일(최근 것부터). 앱 orderRoots 와 같아야 한다
  const subToday = k => {   // 하위 항목이 오늘이면 그 일도 오늘 할 일
    let s = ''; const walk2 = a => (a || []).forEach(z => { if (!z.done && z.date === T) { const q = '0' + (z.time || '99'); if (!s || q < s) s = q; } walk2(z.kids); });
    walk2((L.subs || {})[k]); return s;
  };
  const man = !!L.day.manual, own = x => x.o.done ? '9' : x.date !== T && subToday(x.k) ? subToday(x.k) : !x.date || x.date > T ? '1' : x.date === T ? '0' + (x.time || '99') : '2' + (99999999 - (+x.date.replace(/-/g, '')));
  const best = (x, d) => { let s = own(x); if (d < 3) kids(x.k).forEach(c => { const q = best(c, d + 1); if (q < s) s = q; }); return s; };
  list.filter(x => !under(x.k)).map((x, i) => {
    const s = best(x, 0), n = ord.indexOf(x.k) < 0 ? 9999 : ord.indexOf(x.k), g = pins.indexOf(x.k) >= 0 ? 0 : !man ? 1 : n < 9999 ? 2 : s[0] === '0' ? 1 : 3;
    return { x, i, s: man && g === 2 ? '' : s, n, g };
  }).sort((a, b) => a.g - b.g || (a.s < b.s ? -1 : a.s > b.s ? 1 : 0) || a.n - b.n || a.i - b.i).forEach(z => walk(z.x, 0));
  // 칸 숫자(내일·이번 주·지난 일): 앱 화면의 칸과 같은 기준
  const add = n => new Date(Date.parse(T + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const tm = add(1), sun = add((7 - new Date(T + 'T12:00:00Z').getUTCDay()) % 7), counts = { tmr: 0, week: 0, late: 0 };
  readAll_('schedules').forEach(o => {
    const d = String(o.date || ''); if (o.done || !d) return;
    if (d < T) counts.late++; else if (d === T || shown['s:' + o.id]) return;
    else if (d === tm) counts.tmr++; else if (d <= sun) counts.week++;
  });
  let doneToday = dn.filter(k => { const x = c.item(k); return !x || x.o.done; }).length; const subDone = a => (a || []).forEach(z => { if (z.done && z.doneAt === T) doneToday++; subDone(z.kids); });
  Object.keys(L.subs || {}).forEach(k => subDone(L.subs[k]));
  // 끝낸 일은 목록에서 바로 뺀다(기록은 시트와 앱 「완료한 일」에 남음). 오늘 끝낸 개수만 같이 보낸다
  return { today: T, items: items.filter(x => !x.done), doneToday, counts };
}
function uiToday(key) { checkKey_(key); calSync_(false); return todayList_(); }
function uiTodayDone(key, k, done) {
  checkKey_(key); k = String(k || ''); done = !!done;
  withLock_(() => doneCore_(k, done));
  return todayList_();
}
function doneCore_(k, done) {
  const isS = k.indexOf('s:') === 0, name = isS ? 'schedules' : 'todos', id = k.slice(2), o = findBy_(name, 'id', id);
  if (!o) throw new Error('이미 지워진 항목이에요.');
  const T = today_(), L = jsonSetting_(UI_SETTINGS.checklist, null);
  if (L) rollDay_(L, T);           // 완료 표시 전에 넘겨야 방금 체크한 일이 오늘 목록에 남는다
  patchRow_(name, o._row, { done, doneAt: done ? nowIso_() : '' });
  if (L) {
    const a = ((L.doneLog = L.doneLog || {})[T] || []).filter(x => x.k !== k);
    if (done) a.push({ k, t: String(isS ? o.title : o.text).slice(0, 80) });
    if (a.length) L.doneLog[T] = a; else delete L.doneLog[T];
    const row = done ? flowNext_(L, k, String(isS ? o.title : o.text), T) : null;
    const v = JSON.stringify(L); if (v.length <= 40000) { if (row) append_('schedules', [row]); setSetting_(UI_SETTINGS.checklist, v); }
  }
  if (isS) calApply_(id);
}

/** 작업 흐름: 끝낸 일에 다음 업무가 적혀 있으면 새 할 일로 이어 준다(앱 flowGo 와 같은 규칙). 캘린더에는 다음 동기화 때 들어간다 */
function flowNext_(L, k, title, T) {
  const f = (L.flow || {})[k]; if (!f || !(f.n || []).length) return null;
  const st = f.n[0], id = newId_('s'), nk = 's:' + id, date = st.date && st.date > T ? st.date : T;
  L.flow[nk] = { d: (f.d || []).concat([{ t: title.slice(0, 80), on: T }]).slice(-20), n: f.n.slice(1) }; delete L.flow[k];
  if ((L.tags || {})[k]) L.tags[nk] = L.tags[k].slice();
  if ((L.parent || {})[k]) L.parent[nk] = L.parent[k];
  if ((L.pins || []).indexOf(k) >= 0) L.pins.push(nk);
  Object.keys(L.items || {}).forEach(b => { const i = (L.items[b] || []).indexOf(k); if (i >= 0) L.items[b].splice(i + 1, 0, nk); });
  if (L.day && date <= T) { const i = (L.day.keys || []).indexOf(k); if (i >= 0) L.day.keys.splice(i + 1, 0, nk); }
  return { id, title: st.t, date, time: '', done: false, source: 'user', memoId: '', note: '', createdAt: nowIso_() };
}

function uiDelete(key, type, id) {
  checkKey_(key);
  withLock_(() => {
    if (type !== 'todo') calDelete_(findBy_('schedules', 'id', id));
    deleteBy_(type === 'todo' ? 'todos' : 'schedules', 'id', id);
  });
  return uiLoad(key);
}

function uiAddTodo(key, text) {
  checkKey_(key);
  text = String(text || '').trim();
  if (!text) throw new Error('할 일이 비어 있습니다.');
  withLock_(() => append_('todos', [{ id: newId_('t'), text, done: false, source: 'user', memoId: '',
    createdAt: nowIso_(), doneAt: '' }]));
  return uiLoad(key);
}

/** 지표 목록 저장: 순서는 배열 순서. 기존 시세 값은 심볼 기준으로 유지. */
function uiSaveWatchlist(key, items, prompt) {
  checkKey_(key);
  withLock_(() => {
    const old = {};
    readAll_('watchlist').forEach(w => { old[w.symbol] = w; });
    const sh = sheetOf_('watchlist');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent(); invalidate_('watchlist');
    const rows = (items || []).filter(it => it && it.symbol).map((it, i) => {
      const o = old[it.symbol] || {};
      return { order: i + 1, label: it.label || it.symbol, symbol: String(it.symbol).trim(), prompt: it.prompt || '',
        enabled: it.enabled === false ? false : true,
        price: o.price || '', d1: o.d1 || '', d5: o.d5 || '', comment: o.comment || '', updatedAt: o.updatedAt || '' };
    });
    append_('watchlist', rows);
    setSetting_('지표공통프롬프트', prompt || '');
    setSetting_('지표수정시각', nowIso_());
  });
  return uiLoad(key);
}

/* ───────────── 지표: 종목 검색·실시간 시세 ───────────── */

/** 네이버 증권 자동완성으로 종목을 찾아 야후 심볼로 바꿔 준다. (예: 한미 → 한미반도체 042700.KS) */
function uiSearch(key, q) {
  checkKey_(key);
  q = String(q || '').trim();
  if (!q) return [];
  const url = 'https://ac.stock.naver.com/ac?target=stock,index&q=' + encodeURIComponent(q);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (res.getResponseCode() !== 200) return [];
  const items = (JSON.parse(res.getContentText()).items || []);
  const US = ['NASDAQ', 'NYSE', 'AMEX'];
  return items.map(it => {
    let symbol = '';
    if (it.typeCode === 'KOSPI') symbol = it.code + '.KS';
    else if (it.typeCode === 'KOSDAQ') symbol = it.code + '.KQ';
    else if (US.indexOf(it.typeCode) >= 0 || it.nationCode === 'USA') symbol = it.code;
    return symbol ? { label: it.name, symbol, market: it.typeName || it.typeCode } : null;
  }).filter(Boolean).slice(0, 12);
}

/** 야후 파이낸스에서 현재가·전일비·5일 등락을 가져온다. */
/** "TV:거래소:티커" 지표(예: 코스피200 야간선물 TV:KRX:K2I1!)는 트레이딩뷰 시세(20분 지연, 야간장 포함)로 */
function tvQuotes_(syms) {
  const out = {};
  if (!syms.length) return out;
  try {
    const res = UrlFetchApp.fetch('https://scanner.tradingview.com/global/scan', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'User-Agent': 'Mozilla/5.0' }, payload: JSON.stringify({ symbols: { tickers: syms.map(x => x.slice(3)) }, columns: ['close', 'change', 'Perf.W', 'currency'] }) });
    (JSON.parse(res.getContentText()).data || []).forEach(r => {
      out['TV:' + r.s] = { price: r.d[0], d1: r.d[1], d5: r.d[2], currency: r.d[3] || '' };
    });
  } catch (e) { Logger.log('tvQuotes_ ' + e); }
  syms.forEach(x => { if (!(x in out)) out[x] = null; });
  return out;
}

function uiQuotes(key, symbols) {
  checkKey_(key);
  symbols = (symbols || []).filter(Boolean).slice(0, 40);
  if (!symbols.length) return {};
  const tv = tvQuotes_(symbols.filter(x => /^TV:/.test(x)));
  symbols = symbols.filter(x => !/^TV:/.test(x));
  if (!symbols.length) return tv;
  const reqs = symbols.map(sym => ({
    url: 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + '?range=7d&interval=1d',
    muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36' },
  }));
  const out = {};
  UrlFetchApp.fetchAll(reqs).forEach((res, i) => {
    try {
      const r = JSON.parse(res.getContentText()).chart.result[0], m = r.meta;
      const closes = (r.indicators.quote[0].close || []).filter(x => x !== null);
      const p = m.regularMarketPrice, pv = m.chartPreviousClose || m.previousClose || closes[closes.length - 2];
      out[symbols[i]] = { price: p, d1: pv ? (p - pv) / pv * 100 : null, d5: closes[0] ? (p - closes[0]) / closes[0] * 100 : null,
        currency: m.currency || '' };
    } catch (e) { out[symbols[i]] = null; }
  });
  return Object.assign(out, tv);
}

/* ───────────── 📷 갤러리 (사진은 내 구글 드라이브 「아침 브리핑 갤러리」 폴더, 비공개) ───────────── */
function galleryFolder_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('GALLERY_FOLDER');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const f = DriveApp.createFolder('아침 브리핑 갤러리');
  props.setProperty('GALLERY_FOLDER', f.getId());
  return f;
}
function galleryDates_() {
  try { const o = {}; readAll_('gallery').forEach(p => { o[p.date] = (o[p.date] || 0) + 1; }); return o; } catch (e) { return {}; }
}
function gComments_(p) { try { const a = JSON.parse(p.comments || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function gPost_(id) { const p = findBy_('gallery', 'id', id); if (!p) throw new Error('게시물을 찾지 못했어요.'); return p; }
function gSaveComments_(p, list) {
  const v = JSON.stringify(list);
  if (v.length > 45000) throw new Error('댓글이 너무 많아요. 새 게시물로 이어 써 주세요.');
  patchRow_('gallery', p._row, { comments: v, updatedAt: nowIso_() });
}
/** 갤러리 전체(미리보기 포함). 앱이 일정 탭을 열 때만 부른다 */
function uiGallery(key) {
  checkKey_(key);
  const ph = {};
  readAll_('gphotos').forEach(x => { (ph[x.postId] = ph[x.postId] || []).push({ id: x.id, order: +x.order || 0, thumb: String(x.thumb || '') }); });
  const posts = readAll_('gallery').map(p => ({ id: p.id, date: p.date, area: p.area, createdAt: p.createdAt, updatedAt: p.updatedAt,
    comments: gComments_(p), photos: (ph[p.id] || []).sort((a, b) => a.order - b.order) }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
  return { posts, galleryDates: galleryDates_() };
}
/** 새 게시물: {date, area, text} → text 는 첫 댓글. 사진은 uiGalleryPhoto 로 한 장씩 */
function uiGalleryAdd(key, post) {
  checkKey_(key);
  post = post || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(post.date || '')) ? post.date : today_(), now = nowIso_(), id = newId_('g');
  const text = String(post.text || '').trim();
  const comments = text ? [{ id: newId_('gc'), parent: '', text: text.slice(0, 5000), at: now }] : [];
  withLock_(() => append_('gallery', [{ id, date, area: String(post.area || '').slice(0, 30), comments: JSON.stringify(comments), createdAt: now, updatedAt: now }]));
  return { id };
}
function uiGalleryPhoto(key, postId, data, thumb, order) {
  checkKey_(key);
  data = String(data || ''); thumb = String(thumb || '');
  if (!data || data.length > 12000000) throw new Error('사진이 너무 커요.');
  if (thumb.length > 45000) throw new Error('미리보기가 너무 커요.');
  const p = gPost_(postId);
  const blob = Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', p.date + '_' + postId + '_' + (order || 0) + '.jpg');
  const file = galleryFolder_().createFile(blob);
  withLock_(() => append_('gphotos', [{ id: newId_('gp'), postId, fileId: file.getId(), order: +order || 0, thumb, createdAt: nowIso_() }]));
  return { ok: true };
}
/** 크게 보기: 원본(줄인 사진)을 base64 로. 갤러리에 등록된 사진만 */
function uiGalleryImage(key, photoId) {
  checkKey_(key);
  const x = findBy_('gphotos', 'id', photoId);
  if (!x) throw new Error('사진을 찾지 못했어요.');
  return { data: Utilities.base64Encode(DriveApp.getFileById(x.fileId).getBlob().getBytes()) };
}
function uiGalleryEdit(key, postId, patch) {
  checkKey_(key);
  patch = patch || {};
  const q = { updatedAt: nowIso_() };
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(patch.date || ''))) q.date = patch.date;
  if ('area' in patch) q.area = String(patch.area || '').slice(0, 30);
  withLock_(() => patchRow_('gallery', gPost_(postId)._row, q));
  return uiGallery(key);
}
/** 댓글·대댓글: parent 가 있으면 그 댓글의 답글. 저장 시각은 서버가 자동으로 */
function uiGalleryComment(key, postId, text, parent, editId) {
  checkKey_(key);
  text = String(text || '').trim();
  if (!text) throw new Error('내용을 적어 주세요.');
  withLock_(() => {
    const p = gPost_(postId), list = gComments_(p);
    if (editId) { const c = list.find(x => x.id === editId); if (c) { c.text = text.slice(0, 5000); c.editedAt = nowIso_(); } }
    else list.push({ id: newId_('gc'), parent: parent && list.some(x => x.id === parent) ? parent : '', text: text.slice(0, 5000), at: nowIso_() });
    gSaveComments_(p, list);
  });
  return uiGallery(key);
}
function uiGalleryDelComment(key, postId, cid) {
  checkKey_(key);
  withLock_(() => { const p = gPost_(postId); gSaveComments_(p, gComments_(p).filter(x => x.id !== cid && x.parent !== cid)); });
  return uiGallery(key);
}
function uiGalleryDeletePhoto(key, photoId) {
  checkKey_(key);
  withLock_(() => {
    const x = findBy_('gphotos', 'id', photoId);
    if (x) { try { DriveApp.getFileById(x.fileId).setTrashed(true); } catch (e) {} deleteBy_('gphotos', 'id', photoId); }
  });
  return uiGallery(key);
}
/** 게시물 삭제: 사진 파일은 드라이브 휴지통으로(30일 안에 되살릴 수 있음) */
function uiGalleryDelete(key, postId) {
  checkKey_(key);
  withLock_(() => {
    readAll_('gphotos').filter(x => x.postId === postId).forEach(x => { try { DriveApp.getFileById(x.fileId).setTrashed(true); } catch (e) {} });
    deleteBy_('gphotos', 'postId', postId); deleteBy_('gallery', 'id', postId);
  });
  return uiGallery(key);
}

/** 편집기에서 한 번 실행해 "외부 사이트 접속" 권한을 승인하는 용도 (종목 검색·시세에 필요) */
function authorize() {
  Logger.log('구글 캘린더: ' + CalendarApp.getDefaultCalendar().getName() + ' 연결 확인');
  Logger.log('구글 드라이브(갤러리 사진 저장): ' + DriveApp.getRootFolder().getName() + ' 연결 확인');
  const code = UrlFetchApp.fetch('https://ac.stock.naver.com/ac?target=stock&q=' + encodeURIComponent('한미'),
    { muteHttpExceptions: true }).getResponseCode();
  Logger.log('권한 승인 완료 (응답 ' + code + '). 이제 앱에서 종목 검색·시세·구글 캘린더를 쓸 수 있습니다.');
}
