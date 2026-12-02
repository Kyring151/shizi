/* ==========================================================================
   识字 App · 交互逻辑
   流程：听 → 写（描红）→ 选（8 选 1）→ 找（句子里挑字）
   奖励：每累计学会 10 个字，随机掉落一张 IP 贴纸，收进贴纸本
   ========================================================================== */

/* ---------- 主题配置 ----------
   皮肤负责界面配色，贴纸负责收集。两者共用同一批素材：
   app/assets/art/{ip}/sticker-NN.png
*/
/* 错误收集：手机上不方便开控制台，出问题至少能从 window.__errors 看到原因。 */
window.__errors = [];
window.addEventListener('error', e => {
  window.__errors.push((e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0));
});

/* 全局取元素。必须放在最外层：bindStepper() 这类独立函数也在用它。 */
const $ = id => document.getElementById(id);

const THEMES = {
  ice:    { name: '冰雪 · 艾莎',   emoji: '❄️', cast: '⛄', pal: ['#5BA9D9', '#BFE6F9', '#A78BD4'] },
  sea:    { name: '海底 · 菠萝屋', emoji: '🍍', cast: '🐟', pal: ['#3FBEB8', '#FFE873', '#FF9F4A'] },
  zoo:    { name: '动物城',        emoji: '🦊', cast: '🐰', pal: ['#E8863C', '#FFD9A8', '#4FA88B'] },
  minion: { name: '小黄人',        emoji: '🍌', cast: '👀', pal: ['#FFE14D', '#3D5A98', '#FFC93C'] },
  pastel: { name: '三丽鸥',        emoji: '🎀', cast: '🐱', pal: ['#F0819F', '#FFDDEB', '#7ECFE6'] },
  pony:   { name: '小马宝莉',      emoji: '🦄', cast: '🌈', pal: ['#9463D4', '#FFA6D2', '#E6D5FF'] },
  pop:    { name: '泡泡玛特',      emoji: '🧸', cast: '🎁', pal: ['#E27A8E', '#FFE4CE', '#F0B54E'] },
  chick:  { name: '萌鸡小队',      emoji: '🐤', cast: '🐥', pal: ['#6FB43C', '#D8F2BE', '#FFC53D'] },
  ultra:  { name: '奥特曼',        emoji: '⚡', cast: '🤖', pal: ['#2F5FA8', '#CFDCF2', '#E24B4B'] },
};

const ART_BASE = 'assets/art/';
const TOTAL = CHARS.length;
const DAILY_MIN = 1, DAILY_MAX = 99;

/* ---------- 贴纸数据 ----------
   window.STICKERS     每张贴纸：{ id, ip, f, r }
   window.STICKER_IPS  每个 IP：{ key, name, emoji }
   由 tools/build_art.py 生成，改动素材后重跑即可。
*/
const STICKERS = window.STICKERS || [];
const STICKER_IPS = window.STICKER_IPS || [];
const STICKER_BY_ID = {};
STICKERS.forEach(s => { STICKER_BY_ID[s.id] = s; });

/** 皮肤装饰用：theme -> 该 IP 的文件名列表 */
const ART = {};
STICKER_IPS.forEach(ip => { ART[ip.key] = []; });
STICKERS.forEach(s => { (ART[s.ip] = ART[s.ip] || []).push(s.f); });

const ipOf = key => STICKER_IPS.find(i => i.key === key) || { key, name: key, emoji: '🎁' };
const stickerUrl = s => `${ART_BASE}${s.ip}/${s.f}`;
const PER_STICKER = 10;      // 每学多少个字掉一张

/* ---------- 存档 ---------- */
const SAVE_KEY = 'hanzi.save.v3';
let state = {
  learned: [],        // 已学字 id
  mastered: [],       // 已掌握字 id：从"已学"里挑出来，在强化记忆里一次选对过
  learnedTotal: 0,    // 累计学会的字数（只增不减，贴纸按它发）
  stickers: [],       // 已解锁贴纸 id
  theme: 'ice',
  daily: 3,
  streak: { n: 0, last: '' },   // 连续打卡：n 天数，last 最后一次打卡的日期
  wrong: {},                    // 错字本：字 id -> 踩坑次数
  mode: 'new',                  // 'new' 学新字 / 'wrong' 复习错字 / 'master' 强化记忆
};
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) state = Object.assign(state, JSON.parse(raw));
} catch (e) {}

// 从 v2 迁移：老存档有 learned / theme / daily。
// 贴纸从没发过，所以 learnedTotal 直接按已学字数补算，让老用户的存量一次兑现。
try {
  if (!state.learnedTotal) {
    const old = JSON.parse(localStorage.getItem('hanzi.save.v2') || 'null');
    if (old && Array.isArray(old.learned)) {
      state.learned = state.learned.length ? state.learned : old.learned;
      state.theme = state.theme || old.theme || 'ice';
      state.daily = state.daily || old.daily || 3;
      state.learnedTotal = state.learned.length;
      save();
    }
  }
} catch (e) {}

if (state.charIds !== CHARS.length) {
  const valid = new Set(CHARS.map(c => c.id));
  state.learned = state.learned.filter(id => valid.has(id));
  state.charIds = CHARS.length;
  save();
}
state.daily = Math.min(DAILY_MAX, Math.max(DAILY_MIN, state.daily || 3));
if (!Array.isArray(state.stickers)) state.stickers = [];
if (!Array.isArray(state.mastered)) state.mastered = [];
if (!state.streak || typeof state.streak !== 'object') state.streak = { n: 0, last: '' };
if (!state.wrong || typeof state.wrong !== 'object' || Array.isArray(state.wrong)) state.wrong = {};
if (!['wrong', 'master'].includes(state.mode)) state.mode = 'new';

const dayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayShift = n => { const d = new Date(); d.setDate(d.getDate() + n); return dayStr(d); };

const wrongIds = () => Object.keys(state.wrong || {});
/** 第 3、4 关选错一次就进错字本。同一个字反复错只累加次数，不重复占位。 */
function addWrong(id) {
  if (!id) return;
  state.wrong[id] = (state.wrong[id] || 0) + 1;
  // 又错了就不算掌握：从已掌握里摘出去，等再练一遍
  state.mastered = state.mastered.filter(x => x !== id);
  save();
}
/** 从错字本里复习答对了才出库。学新字时答对不算——那个字本来就不该在库里 */
function clearWrong(id) {
  if (state.wrong && state.wrong[id]) { delete state.wrong[id]; save(); }
}
/** 强化记忆里一次选对才算掌握。答错过的这次先不计，留给错题本 */
function addMaster(id) {
  if (!id) return;
  if (!state.mastered.includes(id)) { state.mastered.push(id); save(); }
}
const masteredSet = () => new Set(state.mastered || []);

/** 强化记忆的池子：学过、还没掌握、也不在错题本里。
 *  错题本里的字要先走第二关复习掉，复习完才回到这里排队——这就是"第二关在前、第三关在后"。 */
function masterPool() {
  const learned = learnedSet();
  const mastered = masteredSet();
  return CHARS.filter(c => learned.has(c.id) && !mastered.has(c.id) && !state.wrong[c.id]);
}

/** 连续打卡：今天第一次学完才 +1。昨天的能接上就累加，断了从 1 重新数 */
let streakPopPending = false;
function bumpStreak() {
  const t = dayStr();
  if (state.streak.last === t) return;
  state.streak.n = state.streak.last === dayShift(-1) ? (state.streak.n || 0) + 1 : 1;
  state.streak.last = t;
  save();
  // 打卡那一下的弹跳留到回首页再播——完成页看不到这枚火苗
  streakPopPending = true;
}

/** 火苗点亮时弹一下，把视线拽过去 */
function popStreak(el) {
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 700);
}

/** 火苗：今天学过是亮的；昨天也没学，连续天数就断了，显示 0 */
const WEEK_CN = ['一', '二', '三', '四', '五', '六', '日'];

/** 从某个日期字符串前后挪 n 天 */
function shiftDay(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(y, m - 1, d);
  t.setDate(t.getDate() + n);
  return dayStr(t);
}

function renderStreak() {
  const el = document.getElementById('streak');
  if (!el) return;
  const doneToday = state.streak.last === dayStr();
  const broken = state.streak.last && state.streak.last !== dayStr() && state.streak.last !== dayShift(-1);
  if (broken && state.streak.n) { state.streak.n = 0; save(); }
  const n = doneToday || !broken ? (state.streak.n || 0) : 0;
  document.getElementById('streakNum').textContent = n;
  el.classList.toggle('on', doneToday);

  // 一周七天：固定周一到周日（自然周），不是"最近七天"滚动。
  // 滚动窗口会让人看到"周三在最前面"这种莫名其妙的排列，一周从周一排才符合直觉。
  const week = document.getElementById('streakWeek');
  if (week) {
    if (week.children.length !== 7) week.innerHTML = '<span></span>'.repeat(7);
    // 连续区间 = [last-(n-1), last]，先摊成日期集合，再逐格判断
    const hits = new Set();
    if (state.streak.last && n > 0) {
      for (let i = 0; i < n; i++) hits.add(shiftDay(state.streak.last, -i));
    }
    const todayStr = dayStr();
    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));   // 周一为 0
    [...week.children].forEach((cell, i) => {
      const d = new Date(monday); d.setDate(monday.getDate() + i);
      const ds = dayStr(d);
      cell.textContent = WEEK_CN[i];
      cell.classList.toggle('on', hits.has(ds));
      cell.classList.toggle('today', ds === todayStr);
      cell.classList.toggle('future', ds > todayStr);   // 还没到的那几天淡着显示
    });
  }

  if (streakPopPending && doneToday) { streakPopPending = false; popStreak(el); }
}

function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) {}
}
const learnedSet = () => new Set(state.learned);
const pctOf = () => TOTAL ? Math.round(state.learned.length / TOTAL * 100) : 0;

/* ---------- 音频 ---------- */
const audio = new Audio();
audio.preload = 'auto';
let queue = [], seqOn = false, currentSpeaker = null;

const pathOf = (kind, id) => `audio/${kind}/${id}.mp3`;

function playOne(kind, id, speakerEl) {
  seqOn = false; queue = [];
  if (speakerEl) {
    document.querySelectorAll('.speaker.playing').forEach(e => e.classList.remove('playing'));
    speakerEl.classList.add('playing');
    currentSpeaker = speakerEl;
    audio.onended = () => { speakerEl.classList.remove('playing'); audio.onended = null; };
  }
  audio.src = pathOf(kind, id);
  audio.play().catch(() => {});
}

function playSeq(list, speakerEl) {
  seqOn = true;
  queue = list.slice();
  if (speakerEl) {
    document.querySelectorAll('.speaker.playing').forEach(e => e.classList.remove('playing'));
    speakerEl.classList.add('playing');
    currentSpeaker = speakerEl;
  }
  step();
  function step() {
    if (!seqOn || !queue.length) {
      seqOn = false;
      if (currentSpeaker) currentSpeaker.classList.remove('playing');
      return;
    }
    const item = queue.shift();
    audio.src = typeof item === 'string' ? item : pathOf(item[0], item[1]);
    audio.play().catch(() => {});
    audio.onended = () => { if (seqOn) setTimeout(step, 180); };
  }
}

const uiCache = {};
window.UI_PHRASES.forEach(p => { uiCache[p.id] = p; });
const sayUI = (id, el) => { if (uiCache[id]) playOne('ui', id, el); };
const sayUIseq = (ids, el) => playSeq(ids.map(id => ['ui', id]), el);

const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const shuffle = a => a.slice().sort(() => Math.random() - 0.5);
const RIGHT_IDS = ['right_01','right_02','right_03','right_04','right_05','right_06','right_07','right_08'];
const WRONG_IDS = ['wrong_01','wrong_02','wrong_03','wrong_04','wrong_05'];

/* ---------- 屏幕切换 ---------- */
const SCREENS = ['s-home','s-teach','s-write','s-quiz','s-find','s-master','s-done','s-repo','s-lib'];
function go(id) {
  SCREENS.forEach(s => {
    const el = document.getElementById(s);
    el.classList.toggle('on', s === id);
    el.classList.remove('enter');
  });
  const el = document.getElementById(id);
  void el.offsetWidth;
  el.classList.add('enter');
  audio.pause(); seqOn = false; queue = [];
}

/* ---------- 主题 & 装饰贴纸 ---------- */
function applyTheme(key) {
  state.theme = key;
  document.documentElement.dataset.theme = key;
  save();
  buildDecor();
  mountStickers(key);
  document.getElementById('avatar').textContent = (THEMES[key] || {}).cast || '🐰';
}

/** 装饰贴纸挂载。素材不够时逐级降级到 emoji，界面不会开天窗。 */
function mountStickers(key) {
  document.querySelectorAll('.sticker, .sticker-emoji').forEach(e => e.remove());
  const list = ART[key] || [];
  const t = THEMES[key] || { emoji: '✨', cast: '🐰' };
  const url = i => `${ART_BASE}${key}/${list[i % Math.max(1, list.length)]}`;

  const addImg = (hostId, src, cls) => {
    const host = document.getElementById(hostId);
    if (!host) return;
    const im = document.createElement('img');
    im.className = cls; im.src = src; im.alt = ''; im.draggable = false;
    host.appendChild(im);
  };
  const addEmoji = (hostId, ch, cls) => {
    const host = document.getElementById(hostId);
    if (!host) return;
    const d = document.createElement('div');
    d.className = 'sticker-emoji ' + cls;
    d.textContent = ch;
    host.appendChild(d);
  };

  if (list.length >= 2) {
    addImg('hero', url(0), 'sticker sticker-hero-l');
    addImg('hero', url(1), 'sticker sticker-hero-r');
  } else if (list.length === 1) {
    addImg('hero', url(0), 'sticker sticker-hero-l');
    addEmoji('hero', t.emoji, 'sticker-emoji sticker-hero-r');
  } else {
    addEmoji('hero', t.cast, 'sticker-emoji sticker-hero-l');
    addEmoji('hero', t.emoji, 'sticker-emoji sticker-hero-r');
  }

  // 四个环节各用不同的一张，孩子能看出"换了个人陪"
  ['guide1','guide2','guide3','guide4','guideM'].forEach((id, i) => {
    if (list.length > 2 + i) addImg(id, url(2 + i), 'sticker sticker-guide');
    else addEmoji(id, i % 2 ? t.emoji : t.cast, 'sticker-emoji sticker-guide');
  });

  if (list.length >= 3) addImg('doneWrap', url(Math.min(list.length - 1, 3)), 'sticker sticker-done');
  else addEmoji('doneWrap', t.emoji, 'sticker-emoji sticker-done');

  if (list.length >= 4) addImg('etymCard', url(4), 'sticker sticker-corner');
}

function buildDecor() {
  const st = document.getElementById('stage');
  st.querySelectorAll('.float-deco').forEach(e => e.remove());
  for (let i = 0; i < 9; i++) {
    const d = document.createElement('div');
    d.className = 'float-deco';
    const size = 10 + Math.random() * 46;
    d.style.width = d.style.height = size + 'px';
    d.style.left = (Math.random() * 96) + '%';
    d.style.top = (Math.random() * 92) + '%';
    d.style.setProperty('--dx', (Math.random() * 40 - 20) + 'px');
    d.style.setProperty('--dy', (Math.random() * 40 - 20) + 'px');
    d.style.animation = `drift ${9 + Math.random() * 9}s ease-in-out ${-Math.random() * 8}s infinite`;
    st.appendChild(d);
  }
}

/* ---------- 选字 ---------- */
const GROUP_SIZE = 10;

function currentGroupIndex() {
  const learned = learnedSet();
  const last = GROUPS.length;
  for (let g = 1; g <= last; g++) {
    if (CHARS.some(c => c.g === g && !learned.has(c.id))) return g;
  }
  return last;
}

/** 每日待学字：当前组内随机 → 不够再取后面的组 → 最后补前面漏掉的字。
 *  全局随机会抽出「山 + 舔 + 鸭」这种毫无关联的组合，记忆没有钩子。 */
function pickToday(count) {
  // 勾了「复习错字」就只从错字本出题，一个生字都不掺
  if (state.mode === 'wrong') {
    const pool = CHARS.filter(c => state.wrong[c.id]);
    return shuffle(pool).slice(0, Math.max(0, Math.min(count, pool.length)));
  }
  // 勾了「强化记忆」只从已学未掌握里出
  if (state.mode === 'master') {
    const pool = masterPool();
    return shuffle(pool).slice(0, Math.max(0, Math.min(count, pool.length)));
  }
  const learned = learnedSet();
  const pool = shuffle(CHARS.filter(c => !learned.has(c.id)));
  const g = currentGroupIndex();
  const inG = pool.filter(c => c.g === g);
  const later = pool.filter(c => c.g > g);
  const earlier = pool.filter(c => c.g < g);
  return [...inG, ...later, ...earlier].slice(0, count);
}

let today = [];

function renderHome() {
  state.daily = Math.min(DAILY_MAX, Math.max(DAILY_MIN, state.daily));
  today = pickToday(state.daily);

  const wrongN = wrongIds().length;
  const poolN = masterPool().length;
  const reviewing = state.mode === 'wrong';
  const mastering = state.mode === 'master';
  document.getElementById('heroLabel').textContent = reviewing
    ? (today.length ? `今天复习 ${today.length} 个错字` : '错字本是空的')
    : mastering
      ? (today.length ? `今天强化 ${today.length} 个字` : '学过的都掌握啦')
      : (today.length ? `今天有 ${today.length} 个新朋友` : '全都学完啦');

  const chip = document.getElementById('srcChip');
  chip.classList.toggle('on', reviewing);
  chip.classList.toggle('empty', !wrongN);
  document.getElementById('srcCount').textContent = wrongN;

  const mchip = document.getElementById('masterChip');
  mchip.classList.toggle('on', mastering);
  mchip.classList.toggle('empty', !poolN);
  document.getElementById('masterCount').textContent = poolN;

  document.getElementById('btnStart').disabled = !today.length;
  renderStreak();
  document.getElementById('dailyNum').textContent = state.daily;
  document.getElementById('dailyMinus').disabled = state.daily <= DAILY_MIN;
  document.getElementById('dailyPlus').disabled = state.daily >= DAILY_MAX;

  const p = pctOf();
  document.getElementById('homeProg').style.width = p + '%';
  document.getElementById('homePct').textContent = p + '%';
  document.getElementById('homeCnt').textContent = `${state.learned.length} / ${TOTAL}`;

  renderStrip();
}

/** 两个来源按钮都只管一件事：切模式。再点一次回到学新字。 */
function toggleMode(m) {
  state.mode = state.mode === m ? 'new' : m;
  save();
  renderHome();
}

/* ---------- 贴纸图按需要加载 ----------
   贴纸本是 100 张一起铺出来的。以前给每一格直接写 src，等于一进去就并发拉
   100 张图（3-7MB），iPad 上要等十几秒，没下完的格子就是一片白——包括本该
   显示黑色剪影的那些。现在进视口 360px 才真正赋值 src，一屏通常只拉十几张。
*/
let lazyObs = null;

function paintImg(im) {
  const src = im.dataset.src;
  if (!src) return;
  const cell = im.parentElement;
  delete im.dataset.src;
  im.addEventListener('load', () => cell && cell.classList.add('ready'));
  im.addEventListener('error', () => {
    if (cell) cell.classList.add('broken');
    im.remove();
  });
  im.src = src;
}

function observeLazy(root) {
  const list = [...root.querySelectorAll('img[data-src]')];
  if (!list.length) return;
  if (!('IntersectionObserver' in window)) { list.forEach(paintImg); return; }
  if (!lazyObs) {
    lazyObs = new IntersectionObserver((entries, obs) => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        paintImg(en.target);
        obs.unobserve(en.target);
      });
    }, { rootMargin: '360px 0px' });
  }
  list.forEach(im => lazyObs.observe(im));
}

/** 首页贴纸条：已拿到的全部排出来（新的在前），后面接几个空位。
 *  贴纸多了就横着滑，滑到哪看到哪——她攒满一屏的时候会自己来回翻。 */
function renderStrip() {
  const row = document.getElementById('stickerRow');
  row.innerHTML = '';

  const owned = state.stickers.map(id => STICKER_BY_ID[id]).filter(Boolean);
  const left = PER_STICKER - (state.learnedTotal % PER_STICKER || 0) || PER_STICKER;
  document.getElementById('stripSub').textContent = owned.length
    ? `已集 ${owned.length} / ${STICKERS.length} 张 · 再学 ${left} 个字多一张`
    : `每学会 ${PER_STICKER} 个字，掉一张贴纸`;

  // 最新的排在前面。最多铺 30 张——100 张全铺出来是 15MB 图，iPad 上滑起来会卡。
  // 不挂 loading="lazy"：横向滚动容器里它经常不触发，卡片就空着（之前那格空白就是这原因）。
  const MAX_SHOWN = 30;
  const newest = owned.slice().reverse();
  const shown = newest.slice(0, MAX_SHOWN);
  shown.forEach(s => {
    const d = document.createElement('div');
    d.className = 'stick-card r-' + s.r;
    const im = document.createElement('img');
    im.alt = '';
    im.draggable = false;
    im.decoding = 'async';
    im.dataset.src = stickerUrl(s);
    d.appendChild(im);
    row.appendChild(d);
  });

  if (newest.length > shown.length) {
    const d = document.createElement('div');
    d.className = 'stick-card empty';
    d.textContent = `+${newest.length - shown.length}`;
    row.appendChild(d);
  } else {
    // 空位不必铺满：有货就只留 4 个，让她一眼看到"后面还有"
    const ghost = owned.length ? 4 : 6;
    for (let i = 0; i < ghost; i++) {
      const d = document.createElement('div');
      d.className = 'stick-card empty';
      d.textContent = '?';
      row.appendChild(d);
    }
  }

  observeLazy(row);
  row.scrollLeft = 0;
  bindStripDrag();
  requestAnimationFrame(() => updateStripEdge());
  document.getElementById('stickerStrip').onclick = openRepo;
}

/** 右边还有货就加渐隐，滑到底就去掉，让"能滑"这件事自己显形 */
function updateStripEdge() {
  const row = document.getElementById('stickerRow');
  if (!row) return;
  const more = row.scrollWidth - row.scrollLeft - row.clientWidth > 6;
  row.classList.toggle('more', more);
}

/** 桌面端用鼠标也能拖。触屏走原生滚动，不拦。
 *  拖完松手会补一个 click，得吞掉，否则一拖就跳进贴纸本。 */
function bindStripDrag() {
  const row = document.getElementById('stickerRow');
  if (row.dataset.dragBound) return;
  row.dataset.dragBound = '1';
  let down = false, startX = 0, startLeft = 0, moved = 0;

  row.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    down = true; moved = 0;
    startX = e.clientX; startLeft = row.scrollLeft;
  });
  row.addEventListener('pointermove', e => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 6) { moved = Math.abs(dx); row.classList.add('dragging'); }
    row.scrollLeft = startLeft - dx;
  });
  const end = () => { down = false; row.classList.remove('dragging'); };
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => row.addEventListener(ev, end));

  row.addEventListener('scroll', () => { requestAnimationFrame(updateStripEdge); }, { passive: true });
  window.addEventListener('resize', () => { requestAnimationFrame(updateStripEdge); });

  row.addEventListener('click', e => {
    if (moved > 8) { e.stopPropagation(); e.preventDefault(); moved = 0; }
  }, true);
}

/** 点一下 ±1，按住不动就连续加减。家长想从 3 调到 30，点 27 次会烦。
 *  单击只走这一条路——之前 bind() 里还另绑了一个 onclick，一次点击触发两次，
 *  点 + 会一次跳两个数。 */
function bindStepper() {
  const step = d => {
    const v = Math.min(DAILY_MAX, Math.max(DAILY_MIN, state.daily + d));
    if (v === state.daily) return;
    state.daily = v; save(); renderHome();
  };
  let delay = null, repeat = null;
  const stop = () => { clearTimeout(delay); clearInterval(repeat); delay = repeat = null; };
  [['dailyMinus', -1], ['dailyPlus', 1]].forEach(([id, d]) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();          // 别让它冒泡到 hero，加数字不该开始学习
      stop();
      step(d);
      delay = setTimeout(() => { repeat = setInterval(() => step(d), 90); }, 480);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev =>
      el.addEventListener(ev, stop));
  });
  // 手指在按钮外松开时收不到 pointerup，兜一层，避免一直跳
  window.addEventListener('pointerup', stop);
  window.addEventListener('blur', stop);
}

/* ---------- 学习会话 ---------- */
let sess = { chars: [], idx: 0, wrong: 0 };

function startSession() {
  const list = today.length ? today : pickToday(state.daily);
  if (!list.length) return;
  sess = { chars: list, idx: 0, wrong: 0, mode: state.mode, firstMiss: false };
  // 第三关是独立题型：只听音选字，不走听→写→选→找那四步
  if (state.mode === 'master') return goMaster();
  goTeach();
}

/** 环节进度条：反映"这次学完几个字"，不是"走到第几步"。
 *  5 条 bar（四个环节 + 强化记忆）每次一起更新。只更新当前那条的话，
 *  它得从 0 长到当前进度，看上去就是每进一个环节箭头往前跳一格；
 *  全同步成同一个值，才等于"只有换下一个字时才动"。
 */
function updateProgress(dotsId, step, total) {
  const pct = total ? (step / total) * 100 : 0;
  ['p1', 'p2', 'p3', 'p4', 'pm'].forEach(id => {
    const bar = document.getElementById(id);
    if (bar) bar.style.width = pct + '%';
  });

  const box = document.getElementById(dotsId);
  box.innerHTML = '';
  for (let i = 0; i < total; i++) {
    const d = document.createElement('div');
    d.className = 'step-dot' + (i < step ? ' done' : i === step ? ' on' : '');
    box.appendChild(d);
  }
}

/* ---- 第 1 步：听 ---- */
function goTeach() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  go('s-teach');
  updateProgress('dots1', sess.idx, sess.chars.length);

  document.getElementById('bigChar').textContent = c.ch;
  document.getElementById('bigPinyin').textContent = c.py;
  document.getElementById('bigWord').textContent = c.w;
  document.getElementById('etymText').textContent = c.h || '';
  const pic = document.getElementById('etymPic');
  const emo = charEmoji(c);
  pic.textContent = emo;
  pic.hidden = !emo;

  // 趁"听"这一步把笔顺数据先拉下来，等她点到写字页就是现成的，不用等
  loadStrokes(c.id);

  setTimeout(() => playSeq([['teach', c.id]], document.getElementById('teachSpeak')), 340);
}

/* 每个字配一个能一眼认出的图示。key 是字库 id（Unicode 码位）。
 * 之前用拼音做 key，字库调序后全部对不上，整张字源卡退化成占位方块。 */
const CHAR_EMOJI = {
  u4eba:'🧍', u53e3:'👄', u624b:'✋', u76ee:'👁️', u8033:'👂', u5934:'🧑', u7259:'🦷', u811a:'🦶',
  u5fc3:'❤️', u5927:'🙆', u7238:'👨', u5988:'👩', u5bb6:'🏠', u95e8:'🚪', u7a97:'🪟', u5e8a:'🛏️',
  u5973:'👧', u7537:'👦', u597d:'🤗', u5c0f:'🤏', u7c73:'🍚', u996d:'🍚', u6c34:'💧', u679c:'🍎',
  u83dc:'🥬', u9c7c:'🐟', u8089:'🥩', u86cb:'🥚', u5403:'😋', u559d:'🥤', u732b:'🐱', u72d7:'🐶',
  u9e1f:'🐦', u866b:'🐛', u9a6c:'🐴', u725b:'🐮', u7f8a:'🐑', u9e21:'🐔', u98de:'🕊️', u8dd1:'🏃',
  u65e5:'☀️', u6708:'🌙', u661f:'⭐', u4e91:'☁️', u96e8:'🌧️', u98ce:'💨', u96ea:'❄️', u5929:'🌤️',
  u706b:'🔥', u5149:'✨', u82b1:'🌸', u8349:'🌿', u6811:'🌳', u6728:'🪵', u53f6:'🍃', u571f:'🟫',
  u77f3:'🪨', u7530:'🌾', u5c71:'⛰️', u751f:'🌱', u8d70:'🚶', u770b:'👀', u542c:'👂', u8bf4:'💬',
  u7b11:'😄', u54ed:'😭', u7761:'😴', u8d77:'🌅', u5750:'🪑', u7ad9:'🧍', u7ea2:'🔴', u9ec4:'🟡',
  u767d:'⚪', u9ed1:'⚫', u4e0a:'⬆️', u4e0b:'⬇️', u91cc:'📦', u5916:'🌍', u4e2d:'🎯', u534a:'✂️',
  u6765:'👋', u53bb:'🚪', u7ed9:'🎁', u62ff:'🤲', u5f00:'🔓', u5173:'🔒', u627e:'🔍', u73a9:'⚽',
  u60f3:'💭', u8981:'🙏', u4e00:'1️⃣', u4e8c:'2️⃣', u4e09:'3️⃣', u591a:'➕', u5c11:'➖', u4e2a:'🔢',
  u7247:'🍂', u6761:'🐟', u5168:'👨‍👩‍👧', u6211:'🙋',
};
/** 没有配图就返回空串，界面上把图片区整个收起来，别留一个方块 */
const charEmoji = c => CHAR_EMOJI[c.id] || '';

/* ---- 第 2 步：写 ---- */
let canvas, ctx, drawing = false, inkLen = 0, lastPt = null;

/* ---------- 逐笔引导 ----------
   数据来自 hanzi-writer-data（国标笔顺，1024 网格），每个字一个 json，学到才拉。
   底字、已完成笔画、当前笔引导全部用同一套笔画画出来，所以引导线和她要描的字
   严丝合缝——不会出现"楷体底字 + 骨架引导"错开半笔的情况。

   节奏上不看时间，看她抬手：一次 pointerdown→up 算一笔，抬手时判定。
   判不过不报错、不打叉，就把这一笔的引导留在原地等她再描一次。
   5 岁对"你错了"特别敏感，错一两次就不想碰这一步了。
*/
const STROKE_BASE = 'assets/stroke/';
const strokeCache = new Map();
let wg = { id: '', data: null, step: 0, trail: [], ready: false };

async function loadStrokes(id) {
  if (strokeCache.has(id)) return strokeCache.get(id);
  try {
    const r = await fetch(`${STROKE_BASE}${id}.json`, { cache: 'force-cache' });
    if (!r.ok) throw new Error('no data');
    const d = await r.json();
    if (!d || !Array.isArray(d.s) || !Array.isArray(d.m)) throw new Error('bad data');
    strokeCache.set(id, d);
    return d;
  } catch (e) {
    strokeCache.set(id, null);   // 记下来别再试，免得每换个字都打一次 404
    return null;
  }
}

function resetGuide(c) {
  wg = { id: c.id, data: null, step: 0, trail: [], ready: false, failed: false, tries: 0 };
  paintGuide(c);
  loadStrokes(c.id).then(d => {
    if (wg.id !== c.id) return;    // 这期间她已经翻到下一个字了
    wg.data = d;
    wg.ready = !!d;
    wg.failed = !d;
    paintGuide(c);
  });
}

/** 这个字的笔画是不是都描完了。"写好了"按钮看它决定能不能点。
 *  拿不到笔顺数据就放行——不能因为一次网络失败把她锁死在写字页。 */
function writeReady() {
  if (!wg.ready || !wg.data) return true;
  return wg.step >= wg.data.s.length;
}

/** 按钮跟着笔画进度走：没写完是灰的，上面写"还差 N 笔"。 */
function updateWriteBtn() {
  const btn = $('writeNext');
  if (!btn) return;
  const total = (wg.ready && wg.data) ? wg.data.s.length : 0;
  const ok = writeReady();
  btn.classList.toggle('locked', !ok);
  const label = btn.querySelector('span');
  if (label) label.textContent = ok ? '写好了' : `还差 ${Math.max(0, total - wg.step)} 笔`;
}

/** 画三层：全部笔画的淡底 → 已完成的 → 当前这一笔（含起笔点和走向线）
 *
 *  字体底字（gridChar）只在拿不到笔顺数据时才出来。加载中什么都不显示——
 *  先给一个大号楷体、几十毫秒后换成骨架字，那一下跳变很扎眼，
 *  而且两个孩子字形不一样大，看着就像"两个字叠在一起"。 */
function paintGuide(c) {
  const svg = $('gridSvg'), ghost = $('gridChar');
  if (!svg || !ghost) return;
  try {
    if (wg.failed) {
      svg.style.display = 'none';
      ghost.hidden = false;
      ghost.textContent = (c && c.ch) || '';
      return;
    }
    ghost.hidden = true;
    if (!wg.ready || !wg.data) { svg.style.display = 'none'; return; }
    svg.style.display = '';
    drawGuide();
  } finally {
    updateWriteBtn();       // 不管走哪个分支，"写好了"按钮都得跟着更新
  }
}

function drawGuide() {
  const d = wg.data;
  const seg = (from, to, cls) => {
    let s = '';
    for (let i = from; i < to; i++) s += `<path class="${cls}" d="${d.s[i]}"/>`;
    return s;
  };
  $('gBase').innerHTML = seg(0, d.s.length, 'sg-base');
  $('gDone').innerHTML = seg(0, Math.min(wg.step, d.s.length), 'sg-done');

  if (wg.step >= d.s.length) { $('gNow').innerHTML = ''; return; }
  const med = d.m[wg.step] || [];
  const pts = med.map(p => `${p[0]},${p[1]}`).join(' ');
  // 起笔点两层：外层光环往外扩，里层实心点。比单个圆点更抓眼，也提示"这里开始"
  const dot = med[0]
    ? `<circle class="sg-halo" cx="${med[0][0]}" cy="${med[0][1]}" r="16"/>`
      + `<circle class="sg-dot" cx="${med[0][0]}" cy="${med[0][1]}" r="17"/>`
    : '';
  // pathLength=100 让虚线段长度不依赖真实路径长度，dashoffset 动画就能从起点跑到终点
  $('gNow').innerHTML =
    `<path class="sg-now" d="${d.s[wg.step]}"/>`
    + (pts ? `<polyline class="sg-flow" pathLength="100" points="${pts}"/>` : '')
    + dot;
}

/** 判定这一笔。参数按 1024 网格给，宽容度按"方向大致对、长度大致够"设。
 *  起点卡最严（笔顺错多半错在起笔），终点次之，长度最松。
 *  注意 y 要翻：数据是 y 轴向上的，她画的是屏幕坐标（y 向下）。 */
function judgeStroke(trail) {
  if (!wg.ready || !wg.data) return true;          // 没数据就放行，别挡着她写
  if (wg.step >= wg.data.m.length) return true;
  if (!trail || trail.length < 2) return false;

  const box = canvas.clientWidth || 1;
  const k = 1024 / box;
  const toData = p => ({ x: p.x * k, y: 900 - p.y * k });
  const med = wg.data.m[wg.step];
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

  const p0 = toData(trail[0]);
  const p1 = toData(trail[trail.length - 1]);

  let len = 0;
  for (let i = 1; i < trail.length; i++) {
    len += dist(trail[i - 1].x, trail[i - 1].y, trail[i].x, trail[i].y);
  }
  len *= k;

  let stdLen = 0;
  for (let i = 1; i < med.length; i++) {
    stdLen += dist(med[i - 1][0], med[i - 1][1], med[i][0], med[i][1]);
  }
  stdLen = Math.max(stdLen, 40);      // 点、提这种极短的笔给个下限，别要求她手抖着画

  const dStart = dist(p0.x, p0.y, med[0][0], med[0][1]);
  const last = med[med.length - 1];
  const dEnd = dist(p1.x, p1.y, last[0], last[1]);

  return dStart <= 1024 * 0.19 && dEnd <= 1024 * 0.27 && len >= stdLen * 0.45;
}

/** 兜底：同一笔画到第 3 次还没过，就只要求起笔落在这一笔附近，方向和长度都不问了。
 *  再拖到第 5 次还没对，只要她真的动了手（画出了长度），这一笔就放过去。
 *  这一步是必须写完才能继续的，所以她不能被一笔锁死——锁住她就直接不玩了。
 *  但每一笔都得有她自己的动作，不是点一下就自动算完。 */
function nearStroke(trail) {
  if (!wg.ready || !wg.data) return true;
  if (!trail || trail.length < 2) return false;
  const box = canvas.clientWidth || 1;
  const k = 1024 / box;
  const p = { x: trail[0].x * k, y: 900 - trail[0].y * k };
  const med = wg.data.m[wg.step] || [];
  if (med.some(m => Math.hypot(p.x - m[0], p.y - m[1]) <= 1024 * 0.34)) return true;
  if ((wg.tries || 0) >= 5) {
    let len = 0;
    for (let i = 1; i < trail.length; i++) {
      len += Math.hypot(trail[i].x - trail[i - 1].x, trail[i].y - trail[i - 1].y);
    }
    return len * k >= 1024 * 0.06;
  }
  return false;
}

/** 这一笔画合了：记一笔，亮下一笔。全画完就说一句"描得真好" */
function acceptStroke() {
  wg.step++;
  wg.trail = [];
  wg.tries = 0;
  paintGuide(sess.chars[sess.idx]);
  if (wg.ready && wg.step >= wg.data.s.length) {
    sayUIseq([pick(['write_04'])], $('writeSpeak'));
  }
}

function goWrite() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  go('s-write');
  updateProgress('dots2', sess.idx, sess.chars.length);
  resetGuide(c);
  requestAnimationFrame(() => { resetCanvas(); setTimeout(sizeCanvas, 380); });
  setTimeout(() => sayUI('write_01', document.getElementById('writeSpeak')), 320);
}

/* ---------- 描红画布 ----------
   三件事决定了它能不能在手机上写：
   1) 只绑 mousedown/mousemove 时，手机完全没有鼠标事件，看着就是"点了没反应"。
      统一走 Pointer Events，不支持时退回 touch/mouse。
   2) 位图尺寸按布局尺寸（clientWidth）算。getBoundingClientRect 会带上屏幕切换
      那 0.34 秒的缩放动画，取到的值偏小，笔迹和手指位置就会错开。
   3) 落笔先画一个点。只连线段的话，手指点一下什么都不出现，孩子会以为坏了。
*/
function applyBrush() {
  if (!ctx) return;
  const c = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
  ctx.strokeStyle = c || '#5BA9D9';
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = Math.max(8, Math.min(18, (canvas.clientWidth || 320) * 0.05));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function sizeCanvas() {
  if (!canvas) canvas = document.getElementById('writeCanvas');
  if (!canvas) return;
  const w = canvas.clientWidth || canvas.parentElement.clientWidth || 0;
  const h = canvas.clientHeight || canvas.parentElement.clientHeight || 0;
  if (!w || !h) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const bw = Math.round(w * ratio), bh = Math.round(h * ratio);
  if (canvas.width === bw && canvas.height === bh) return;
  canvas.width = bw;
  canvas.height = bh;
  ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  applyBrush();
}

function resetCanvas() {
  canvas = document.getElementById('writeCanvas');
  inkLen = 0;
  lastPt = null;
  drawing = false;
  sizeCanvas();
  if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
  applyBrush();
}

function ptOf(e) {
  const r = canvas.getBoundingClientRect();
  const sx = (canvas.clientWidth && r.width) ? r.width / canvas.clientWidth : 1;
  const sy = (canvas.clientHeight && r.height) ? r.height / canvas.clientHeight : 1;
  return { x: (e.clientX - r.left) / (sx || 1), y: (e.clientY - r.top) / (sy || 1) };
}

function strokeStart(e) {
  if (!ctx || !canvas.width) { sizeCanvas(); if (!ctx) return; }
  drawing = true;
  applyBrush();
  lastPt = ptOf(e);
  wg.trail = [lastPt];
  ctx.beginPath();
  ctx.arc(lastPt.x, lastPt.y, ctx.lineWidth / 2, 0, Math.PI * 2);
  ctx.fill();
  if (e.pointerId !== undefined && canvas.setPointerCapture) {
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  }
}

function strokeMove(e) {
  if (!drawing || !ctx) return;
  const p = ptOf(e);
  if (lastPt) {
    inkLen += Math.hypot(p.x - lastPt.x, p.y - lastPt.y);
    ctx.beginPath();
    ctx.moveTo(lastPt.x, lastPt.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    // 采样别太密：判定只用得上起终点和总长，堆几万个点没意义
    const t = wg.trail;
    const lp = t[t.length - 1];
    if (!lp || Math.hypot(p.x - lp.x, p.y - lp.y) > 2) t.push(p);
  }
  lastPt = p;
}

function strokeEnd() {
  if (!drawing) return;
  drawing = false;
  lastPt = null;
  // 抬手就是"这一笔画完了"。画合了就亮下一笔，画歪了引导留在原地等她再来
  if (wg.trail.length) {
    let ok = judgeStroke(wg.trail);
    if (!ok) {
      wg.tries = (wg.tries || 0) + 1;
      if (wg.tries >= 3) ok = nearStroke(wg.trail);   // 第三次起放宽，别把她卡死
    }
    if (ok) wg.tries = 0;
    wg.trail = [];
    if (ok) acceptStroke();
  }
}

function bindCanvas() {
  canvas = document.getElementById('writeCanvas');
  if (!canvas) return;
  const hasPointer = 'onpointerdown' in window;
  const start = e => { e.preventDefault(); strokeStart(e); };
  const moveH = e => { if (!drawing) return; e.preventDefault(); strokeMove(e); };
  const endH = () => strokeEnd();

  if (hasPointer) {
    canvas.addEventListener('pointerdown', start, { passive: false });
    canvas.addEventListener('pointermove', moveH, { passive: false });
    canvas.addEventListener('pointerup', endH);
    canvas.addEventListener('pointercancel', endH);
    canvas.addEventListener('pointerleave', endH);
  } else {
    ['mousedown', 'touchstart'].forEach(ev => canvas.addEventListener(ev, start, { passive: false }));
    ['mousemove', 'touchmove'].forEach(ev => canvas.addEventListener(ev, moveH, { passive: false }));
    ['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach(ev => canvas.addEventListener(ev, endH));
  }

  if (window.ResizeObserver) {
    let t = null;
    new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(sizeCanvas, 60);
    }).observe(canvas);
  }
}

/* ---- 第 3 步：选（8 选 1） ---- */
function goQuiz() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  sess.wrong = 0;
  go('s-quiz');
  updateProgress('dots3', sess.idx, sess.chars.length);

  const opts = buildOptions(c, 8);
  const box = document.getElementById('options');
  box.innerHTML = '';
  opts.forEach(o => {
    const b = document.createElement('button');
    b.className = 'opt';
    b.textContent = o.ch;
    b.onclick = () => onPick(b, o, c);
    box.appendChild(b);
  });

  // 题干只给拼音，绝不出现目标字本身，否则认识形状之后就能选，考不出音→形。
  document.getElementById('quizText').innerHTML =
    `听一听，哪个念 <b class="q-py">${c.py}</b>？`;

  setTimeout(() => {
    playSeq([['ui','ask_03'], ['char', c.id]], document.getElementById('quizSpeak'));
  }, 300);
}

/** 干扰项：同音字第一优先，其次是她学过的字、同组字，最后全局。
 *  同音字优先是有意的——光看拼音选不出来，必须真的分辨字形，
 *  否则她只要"扫一眼哪个眼熟"就能过，这个环节就白走了。
 *  用生字当干扰项的话三个都陌生，只能靠猜，也考不出区分度。
 *  count 含目标字，8 就是"八选一"。 */
function buildOptions(target, count) {
  const need = count - 1;
  const learned = learnedSet();
  const pool = CHARS.filter(c => c.id !== target.id);
  const sameSound = pool.filter(c => c.py && c.py === target.py);
  const lvLearned = pool.filter(c => learned.has(c.id) && c.g === target.g);
  const lvLearnedOther = pool.filter(c => learned.has(c.id));
  const lvSame = pool.filter(c => c.g === target.g);
  const picked = [];
  const take = arr => {
    for (const c of shuffle(arr)) {
      if (picked.length >= need) break;
      if (picked.some(x => x.id === c.id)) continue;
      picked.push(c);
    }
  };
  take(sameSound);
  take(lvLearned);
  take(lvLearnedOther);
  take(lvSame);
  take(pool);
  return shuffle([target, ...picked.slice(0, need)]);
}

function onPick(btn, opt, target) {
  if (btn.dataset.locked) return;

  if (opt.id === target.id) {
    btn.dataset.locked = '1';
    btn.classList.add('correct');
    if (sess.mode === 'wrong') clearWrong(target.id);
    sayUIseq([pick(RIGHT_IDS)], document.getElementById('quizSpeak'));
    document.querySelectorAll('.opt').forEach(b => { if (b !== btn) b.classList.add('dim'); });
    setTimeout(goFind, 1150);
  } else {
    sess.wrong++;
    addWrong(target.id);
    btn.classList.add('wrong');
    setTimeout(() => btn.classList.remove('wrong'), 450);
    if (sess.wrong >= 2) {
      playSeq([['ui','wrong_06'], ['teach', target.id]], document.getElementById('quizSpeak'));
      document.querySelectorAll('.opt').forEach(b => {
        if (b.textContent === target.ch) {
          b.classList.add('correct');
          b.dataset.locked = '1';
          b.onclick = () => { if (!b.dataset.gone) { b.dataset.gone = '1'; goFind(); } };
        }
      });
    } else {
      sayUIseq([pick(WRONG_IDS)], document.getElementById('quizSpeak'));
    }
  }
}

/* ---- 第 4 步：找（句子里挑字） ---- */
/** 这一步考的是"在连续文本里认出这个形状"，和读绘本时干的事一样。
 *  句子来自字库自带的例句，全部 1000 条都含目标字。
 *  句子里会有她没学过的字，这不影响作答——她要找的是形状，不是读懂整句。 */
function goFind() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  sess.wrong = 0;
  go('s-find');
  updateProgress('dots4', sess.idx, sess.chars.length);

  // 字库里的例句字段是 s（编译时压缩过字段名），不是 sentence
  const raw = String(c.s || c.w || c.ch);
  const box = document.getElementById('findSentence');
  box.innerHTML = '';

  // 字数越多字号越小，保证一句话尽量排在一行里
  const hanCount = [...raw].filter(ch => /[\u4e00-\u9fa5]/.test(ch)).length;
  box.style.setProperty('--chars', Math.max(4, hanCount));

  [...raw].forEach(ch => {
    const isHan = /[\u4e00-\u9fa5]/.test(ch);
    if (!isHan) {
      const s = document.createElement('span');
      s.className = 'find-punc';
      s.textContent = ch;
      box.appendChild(s);
      return;
    }
    const b = document.createElement('button');
    b.className = 'find-char';
    b.textContent = ch;
    b.onclick = () => onFindPick(b, ch, c);
    box.appendChild(b);
  });

  document.getElementById('findHint').textContent = `这句话里，哪一个是「${c.ch}」？`;
  // 不给文字提示也没关系：先念这个字，她照形状找
  setTimeout(() => {
    playSeq([['char', c.id], ['ui','find_01']], document.getElementById('findSpeak'));
  }, 320);
}

function onFindPick(btn, ch, target) {
  if (btn.dataset.locked) return;

  if (ch === target.ch) {
    btn.dataset.locked = '1';
    btn.classList.add('correct');
    if (sess.mode === 'wrong') clearWrong(target.id);
    sayUIseq([pick(RIGHT_IDS)], document.getElementById('findSpeak'));
    document.querySelectorAll('.find-char').forEach(b => { if (b !== btn) b.classList.add('dim'); });
    setTimeout(nextChar, 1150);
  } else {
    sess.wrong++;
    addWrong(target.id);
    btn.classList.add('wrong');
    setTimeout(() => btn.classList.remove('wrong'), 450);
    if (sess.wrong >= 2) {
      playSeq([['ui','wrong_06'], ['char', target.id]], document.getElementById('findSpeak'));
      document.querySelectorAll('.find-char').forEach(b => {
        if (b.textContent === target.ch) {
          b.classList.add('correct');
          b.dataset.locked = '1';
          b.onclick = () => { if (!b.dataset.gone) { b.dataset.gone = '1'; nextChar(); } };
        }
      });
    } else {
      sayUIseq([pick(WRONG_IDS)], document.getElementById('findSpeak'));
    }
  }
}

function nextChar() {
  sess.idx++;
  if (sess.idx >= sess.chars.length) goDone();
  else goTeach();
}

/* ---- 第三关：强化记忆 ----
   只听声音，从一堆字里认出来。不给拼音、不给字源、不给句子——
   前两关所有"看得见的拐杖"全部撤掉，考的是"这个音能不能直接唤起这个形"。
   候选项从整个字库随机抽，不管她学没学过。 */
function goMaster() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  sess.firstMiss = false;   // 这一题有没有错过
  sess.miss = 0;
  go('s-master');
  updateProgress('dotsM', sess.idx, sess.chars.length);

  const opts = buildMasterOptions(c, 8);
  const box = document.getElementById('masterOpts');
  box.innerHTML = '';
  opts.forEach(o => {
    const b = document.createElement('button');
    b.className = 'opt';
    b.textContent = o.ch;
    b.onclick = () => onMasterPick(b, o, c);
    box.appendChild(b);
  });

  document.getElementById('masterAsk').textContent = '听一听，是哪个字？';
  setTimeout(() => {
    playSeq([['ui','ask_03'], ['char', c.id]], document.getElementById('masterSpeak'));
  }, 300);
}

/** 干扰项全从字库里随机抽。抽到的多半是她没学过的字，反而好排除——
 *  但这道题本来就不靠排除法，靠的是"听到这个音，脑子里浮不浮得出那个形状"。 */
function buildMasterOptions(target, count) {
  const pool = shuffle(CHARS.filter(c => c.id !== target.id));
  return shuffle([target, ...pool.slice(0, count - 1)]);
}

function onMasterPick(btn, opt, target) {
  if (btn.dataset.locked) return;

  if (opt.id === target.id) {
    btn.dataset.locked = '1';
    btn.classList.add('correct');
    // 一次就选对才算掌握。错过一次的先不算——那个字已经进错题本了，
    // 得回第二关复习干净，重新排到第三关再来
    if (!sess.firstMiss) addMaster(target.id);
    sayUIseq([pick(RIGHT_IDS)], document.getElementById('masterSpeak'));
    document.querySelectorAll('#masterOpts .opt').forEach(b => { if (b !== btn) b.classList.add('dim'); });
    setTimeout(() => { sess.idx++; goMaster(); }, 900);
  } else {
    sess.firstMiss = true;
    sess.miss++;
    addWrong(target.id);          // 第一次点错就入库，之后不管对错都不撤
    btn.classList.add('wrong');
    setTimeout(() => btn.classList.remove('wrong'), 450);
    if (sess.miss >= 2) {
      // 错两次把答案亮出来，让她点一下过去。不挂在这儿，也不下"你错了"的结论
      playSeq([['ui','wrong_06'], ['teach', target.id]], document.getElementById('masterSpeak'));
      document.querySelectorAll('#masterOpts .opt').forEach(b => {
        if (b.textContent === target.ch) {
          b.classList.add('correct');
          b.dataset.locked = '1';
          b.onclick = () => {
            if (b.dataset.gone) return;
            b.dataset.gone = '1';
            sess.idx++; goMaster();
          };
        }
      });
    } else {
      sayUIseq([pick(WRONG_IDS)], document.getElementById('masterSpeak'));
    }
  }
}

/* ---------- 贴纸：发放与贴纸本 ---------- */
/** 按累计学时算应得张数，差额一次补齐。
 *  学 15 个字 = 1 张；下次再 15 个，累计 30 = 3 张，这次补 2 张。 */
function pendingStickers() {
  const due = Math.floor(state.learnedTotal / PER_STICKER);
  return Math.max(0, due - state.stickers.length);
}

function grantStickers(n) {
  const got = [];
  for (let i = 0; i < n; i++) {
    const pool = STICKERS.filter(s => !state.stickers.includes(s.id));
    if (!pool.length) break;
    const s = pick(pool);
    state.stickers.push(s.id);
    got.push(s);
  }
  if (got.length) save();
  return got;
}

/** 撒彩纸。函数名不能叫 confetti —— 页面里有个 id="confetti" 的容器，
 *  同名会变成那个 div，setTimeout 拿到 DOM 元素会报 SyntaxError，
 *  表面看只是"没撒纸"，实际在控制台留了一条错误。 */
function burstConfetti() {
  const box = document.getElementById('confetti');
  const colors = ['#FFC93C','#F0819F','#5BA9D9','#4CC38A','#9463D4','#FF9F4A'];
  for (let i = 0; i < 46; i++) {
    const d = document.createElement('div');
    d.className = 'conf';
    d.style.left = (Math.random() * 100) + 'vw';
    d.style.top = (-10 - Math.random() * 20) + 'vh';
    d.style.background = colors[i % colors.length];
    d.style.animationDuration = (1.8 + Math.random() * 1.6) + 's';
    d.style.animationDelay = (Math.random() * 0.5) + 's';
    d.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
    box.appendChild(d);
    setTimeout(() => d.remove(), 4200);
  }
}

function goDone() {
  go('s-done');
  const n = sess.chars.length;
  document.getElementById('doneTitle').textContent =
    sess.mode === 'master' ? '练完啦' : sess.mode === 'wrong' ? '复习完啦' : '今天学完了';
  document.getElementById('doneSub').textContent =
    sess.mode === 'wrong' ? `复习了 ${n} 个字`
      : sess.mode === 'master' ? `掌握了 ${n} 个字`
        : `你学会了 ${n} 个字`;
  bumpStreak();

  // 记账：先去重，再算进度；累计学时只增不减，贴纸按它发
  let added = 0;
  sess.chars.forEach(c => {
    if (!state.learned.includes(c.id)) { state.learned.push(c.id); added++; }
  });
  state.learnedTotal += added;
  save();

  const p = pctOf();
  document.getElementById('doneProg').innerHTML =
    `总进度 <b>${p}%</b> · ${state.learned.length} / ${TOTAL} 个字`;

  // 掉落只在学新字时结算。复习和强化都不产生新字，也就不该弹礼盒
  const got = sess.mode === 'new' ? grantStickers(pendingStickers()) : [];
  const gift = document.getElementById('doneGift');
  lastGiftCount = got.length;
  // 有掉落时这里什么都不放。贴纸只从礼盒里开出来——
  // 完成页先露一次脸、礼盒里再露一次，等于把同一个惊喜说了两遍。
  if (got.length) {
    gift.innerHTML = '';
  } else if (sess.mode === 'new') {
    const left = PER_STICKER - (state.learnedTotal % PER_STICKER);
    gift.innerHTML = `<div class="gift-tip">再学 ${left} 个字，就有一张新贴纸</div>`;
  } else {
    // 复习和强化都不产生新字，这时候提"再学几个字"没意义
    gift.innerHTML = '';
  }

  const stars = document.querySelectorAll('.done-star');
  stars.forEach((s, i) => {
    s.classList.remove('on');
    setTimeout(() => s.classList.add('on'), 260 + i * 260);
  });
  setTimeout(() => playSeq([['ui','end_01'], ['ui','end_05']], null), 200);
  setTimeout(burstConfetti, 300);

  // 有新贴纸就弹礼盒。留点时间让她先看完三颗星和进度，别一上来就盖住。
  // 她要是等不及先点了回首页，礼盒就不再补弹——贴纸已经入账，去贴纸本里看。
  if (got.length) setTimeout(() => {
    if (document.getElementById('s-done').classList.contains('on')) openGift(got);
  }, 1300);
}

/* ---------- 礼盒 ----------
   掉落分两幕：先一个盒子，点开才亮贴纸。
   稀有度在数据里本来就有（r: R / SR / SSR，50 / 30 / 20 张），
   但之前只体现在贴纸本的边框颜色上，开箱那一下完全没差别——
   攒到 SSR 和攒到 R 的瞬间长得一样，惊喜就白瞎了。所以这里补上 S / SS / SSS 徽章。 */
const RARITY = {
  R:   { tag: 'S',   cls: 's1' },
  SR:  { tag: 'SS',  cls: 's2' },
  SSR: { tag: 'SSS', cls: 's3' },
};
let giftQueue = [], giftIdx = 0, lastGiftCount = 0;

function openGift(list) {
  giftQueue = list.slice();
  giftIdx = 0;
  showGiftBox();
  document.getElementById('giftSheet').classList.add('on');
  setTimeout(() => sayUI('sticker_01', null), 260);
}

/** 关礼盒。收完在完成页留一行字当回执，免得她以为东西没落袋 */
function closeGift() {
  document.getElementById('giftSheet').classList.remove('on');
  const gift = document.getElementById('doneGift');
  const done = document.getElementById('s-done');
  if (gift && lastGiftCount && done && done.classList.contains('on')) {
    gift.innerHTML = `<div class="gift-tip">已收下 ${lastGiftCount} 张新贴纸</div>`;
  }
  lastGiftCount = 0;
}

/** 第一幕：盒子。每次开下一张都退回这一幕 */
function showGiftBox() {
  document.getElementById('giftTitle').textContent = '有一个礼物盒';
  document.getElementById('giftPanel').classList.remove('reveal');
  document.getElementById('giftCardStage').classList.remove('on');
  document.getElementById('giftBoxStage').classList.add('on');
  document.getElementById('giftShow').innerHTML = '';
}

/** 点盒子：抖一下 → 开 */
function revealGift() {
  const btn = document.getElementById('giftBoxBtn');
  if (btn.classList.contains('shake')) return;
  btn.classList.add('shake');

  const s = giftQueue[giftIdx];
  const ip = ipOf(s.ip);
  const rar = RARITY[s.r] || RARITY.R;

  setTimeout(() => {
    btn.classList.remove('shake');
    document.getElementById('giftTitle').textContent = '得到一张新贴纸';
    document.getElementById('giftBoxStage').classList.remove('on');
    document.getElementById('giftShow').innerHTML = `
      <div class="gift-sticker r-${s.r}">
        <img src="${stickerUrl(s)}" alt="" draggable="false">
        <span class="rar-badge ${rar.cls}">${rar.tag}</span>
      </div>
      <div class="gift-ip">${ip.emoji} ${ip.name}</div>`;
    document.getElementById('giftCardStage').classList.add('on');
    document.getElementById('giftPanel').classList.add('reveal');
    const next = document.getElementById('giftNext');
    next.style.display = giftIdx < giftQueue.length - 1 ? '' : 'none';
    burstConfetti();
  }, 430);
}

function openRepo() {
  go('s-repo');
  renderRepo();
  setTimeout(() => sayUI('repo_01', null), 260);
}

/** 贴纸本：按 IP 分组，解锁的彩色，没解锁的纯黑剪影。
 *  剪影用 filter 压成黑，比盖一层灰更有"还没拿到"的感觉，也不挡住轮廓。 */
/** 贴纸本里点开一张已获得的贴纸：放大看 */
function openStickPreview(id) {
  const s = STICKER_BY_ID[id];
  if (!s) return;
  const ip = ipOf(s.ip);
  document.getElementById('stickBig').className = 'stick-big r-' + s.r;
  document.getElementById('stickBigImg').src = stickerUrl(s);
  document.getElementById('stickCap').textContent = `${ip.emoji} ${ip.name}`;
  document.getElementById('stickSheet').classList.add('on');
}

function renderRepo() {
  const owned = new Set(state.stickers);
  const body = document.getElementById('repoBody');
  let html = '';

  STICKER_IPS.forEach(ip => {
    const list = STICKERS.filter(s => s.ip === ip.key);
    if (!list.length) return;
    const got = list.filter(s => owned.has(s.id)).length;
    html += `<div class="repo-group">
      <div class="repo-head">
        <b>${ip.emoji} ${ip.name}</b>
        <span>${got} / ${list.length}</span>
      </div>
      <div class="repo-grid">`;
    list.forEach(s => {
      const on = owned.has(s.id);
      // 已获得的格子可点：点一下放大看。没获得的点了没反应，别给她"点了没反应"的错觉
      html += `<div class="repo-cell ${on ? 'on r-' + s.r : 'locked'}"${on ? ` data-id="${s.id}"` : ''}>
        <img data-src="${stickerUrl(s)}" alt="" draggable="false" decoding="async">
      </div>`;
    });
    html += `</div></div>`;
  });

  body.innerHTML = html || '<div class="lib-empty">贴纸还在路上</div>';
  observeLazy(body);

  const total = state.stickers.length;
  document.getElementById('repoStat').textContent = `已集 ${total} / ${STICKERS.length}`;
  const left = PER_STICKER - (state.learnedTotal % PER_STICKER);
  document.getElementById('repoSub').textContent =
    total >= STICKERS.length ? '全都集齐啦' : `再学 ${left} 个字，多一张`;
}

/* ---------- 字库（家长用） ---------- */
let libMarkMode = false;
let libFilter = 'all';

function renderLib() {
  const learned = learnedSet();
  const mastered = masteredSet();
  const grid = document.getElementById('libGrid');
  let html = '';
  GROUPS.forEach(g => {
    const all = CHARS.filter(c => c.g === g.id);
    if (!all.length) return;
    let list = all;
    if (libFilter === 'learned')  list = all.filter(c => learned.has(c.id));
    if (libFilter === 'todo')     list = all.filter(c => !learned.has(c.id));
    if (libFilter === 'mastered') list = all.filter(c => mastered.has(c.id));
    if (!list.length) return;
    const done = all.filter(c => learned.has(c.id)).length;
    const mast = all.filter(c => mastered.has(c.id)).length;
    html += `<div class="lib-group"><div class="lib-group-head"><b>${g.id}. ${g.name}</b>`
          + `<span>${done} / ${all.length}${mast ? ` · 掌握 ${mast}` : ''}</span></div><div class="lib-grid">`;
    list.forEach(c => {
      const cls = 'lib-char' + (learned.has(c.id) ? ' learned' : '') + (mastered.has(c.id) ? ' mastered' : '');
      html += `<div class="${cls}" data-id="${c.id}">${c.ch}</div>`;
    });
    html += '</div></div>';
  });
  grid.innerHTML = html || '<div class="lib-empty">这里还没有字</div>';
  updateLibHead();
}

/** 一次委托，管全部 1000 个字。绑 1000 个 onclick 在 iPad 上会卡。 */
function bindLibGrid() {
  document.getElementById('libGrid').addEventListener('click', e => {
    const el = e.target.closest('.lib-char');
    if (!el) return;
    const id = el.dataset.id;
    if (libMarkMode) {
      if (state.learned.includes(id)) {
        state.learned = state.learned.filter(x => x !== id);
        el.classList.remove('learned');
      } else {
        state.learned.push(id);
        el.classList.add('learned');
      }
      save(); updateLibHead();
      renderLib();
    } else {
      playOne('teach', id, null);
    }
  });
}

function updateLibHead() {
  const n = state.learned.length;
  const m = state.mastered.length;
  const names = { all: '全部', learned: '已学', todo: '未学', mastered: '已掌握' };
  document.getElementById('libStat').textContent =
    `已学 ${n} · 掌握 ${m} / ${TOTAL}`;
  document.getElementById('libSub').textContent =
    libMarkMode ? `点字切换「已会 / 未会」· 当前看${names[libFilter]}` : `点字听音 · 当前看${names[libFilter]}`;
  document.querySelectorAll('.lib-tab').forEach(t => t.classList.toggle('on', t.dataset.f === libFilter));
}

/** 长按「已学 x / 1000」1.5 秒清空进度。不做成按钮，是怕她自己点掉。 */
function bindLibReset() {
  const el = document.getElementById('libStat');
  let t = null;
  const start = () => {
    t = setTimeout(() => {
      if (confirm('清空全部学习进度和贴纸？')) {
        state.learned = []; state.mastered = []; state.learnedTotal = 0; state.stickers = [];
        state.wrong = {}; state.streak = { n: 0, last: '' }; state.mode = 'new';
        save();
        renderLib();
      }
    }, 1500);
  };
  const cancel = () => { clearTimeout(t); };
  ['mousedown', 'touchstart'].forEach(e => el.addEventListener(e, start, { passive: true }));
  ['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach(e => el.addEventListener(e, cancel));
}

/* ---------- 主题面板 ---------- */
function buildThemePanel() {
  const grid = document.getElementById('themeGrid');
  grid.innerHTML = '';
  Object.entries(THEMES).forEach(([k, t]) => {
    const d = document.createElement('div');
    d.className = 'theme-item' + (k === state.theme ? ' on' : '');
    d.innerHTML = `
      <div class="theme-swatch">
        <i style="background:${t.pal[0]}"></i>
        <i style="background:${t.pal[1]}"></i>
        <i style="background:${t.pal[2]}"></i>
      </div>
      <div class="theme-name">${t.emoji} ${t.name}</div>`;
    d.onclick = () => {
      applyTheme(k);
      document.querySelectorAll('.theme-item').forEach(x => x.classList.remove('on'));
      d.classList.add('on');
      if (document.getElementById('s-home').classList.contains('on')) renderHome();
    };
    grid.appendChild(d);
  });
}

/* ---------- 绑定 ---------- */
function bind() {
  $('btnStart').onclick = startSession;
  $('hero').onclick = e => {
    if (e.target.id !== 'btnStart' && !e.target.closest('#btnStart')
        && !e.target.closest('#dailyCtl') && !e.target.closest('.src-chip')) startSession();
  };

  // 注意：这里不要再给 ± 绑 onclick。bindStepper() 已经用 pointerdown 处理了单击和长按连加，
  // 两边同时绑的话一次点击会走两遍，点一下跳两个数。

  // 出题来源：三个模式互斥，再点一次回到学新字
  $('srcChip').onclick = e => { e.stopPropagation(); toggleMode('wrong'); };
  $('masterChip').onclick = e => { e.stopPropagation(); toggleMode('master'); };

  // 第 1 步
  $('teachBack').onclick = () => { go('s-home'); renderHome(); };
  $('teachNext').onclick = goWrite;
  $('teachSpeak').onclick = e => playOne('teach', sess.chars[sess.idx].id, e.currentTarget);
  $('bigChar').onclick = e => playOne('char', sess.chars[sess.idx].id, e.currentTarget);
  $('etymCard').onclick = () => playOne('teach', sess.chars[sess.idx].id, null);

  // 第 2 步
  $('writeBack').onclick = goTeach;
  $('writeSpeak').onclick = e => playOne('teach', sess.chars[sess.idx].id, e.currentTarget);
  // 「重来」把笔迹和笔顺进度一起清掉，回到第一笔重新引导
  $('writeClear').onclick = () => {
    wg.step = 0;
    wg.trail = [];
    wg.tries = 0;
    resetCanvas();
    paintGuide(sess.chars[sess.idx]);
  };
  // 必须把笔画全描完才能走。没写完点了就抖一下 + 说一句"慢慢来"，不往下走
  $('writeNext').onclick = () => {
    if (!writeReady()) {
      const btn = $('writeNext');
      btn.classList.remove('shake');
      void btn.offsetWidth;
      btn.classList.add('shake');
      setTimeout(() => btn.classList.remove('shake'), 460);
      sayUIseq([pick(['guide_10'])], $('writeSpeak'));   // 慢慢来，不着急
      return;
    }
    goQuiz();
  };

  // 第 3 步
  $('quizBack').onclick = goWrite;
  $('quizSpeak').onclick = () => {
    const c = sess.chars[sess.idx];
    playSeq([['ui','ask_03'], ['char', c.id]], $('quizSpeak'));
  };

  // 第 4 步
  $('findBack').onclick = goQuiz;
  $('findSpeak').onclick = () => {
    const c = sess.chars[sess.idx];
    playSeq([['char', c.id], ['ui','find_01']], $('findSpeak'));
  };

  // 第三关：强化记忆。返回回首页而不是上一步——它不在四环节链上
  $('masterBack').onclick = () => { go('s-home'); renderHome(); };
  $('masterSpeak').onclick = () => {
    const c = sess.chars[sess.idx];
    if (c) playSeq([['ui','ask_03'], ['char', c.id]], $('masterSpeak'));
  };

  // 完成
  $('doneHome').onclick = () => { go('s-home'); renderHome(); };
  $('doneRepo').onclick = openRepo;
  $('giftClose').onclick = closeGift;
  $('giftBoxBtn').onclick = revealGift;
  $('giftNext').onclick = () => { giftIdx++; showGiftBox(); };

  // 贴纸本：顶栏圆钮（窄屏）+ 右侧大牌（宽屏）
  $('repoTopBack').onclick = () => { go('s-home'); renderHome(); };
  $('btnRepo').onclick = openRepo;
  $('btnRepoDock').onclick = openRepo;
  // 点已获得的贴纸放大看
  $('repoBody').addEventListener('click', e => {
    const cell = e.target.closest('.repo-cell.on');
    if (cell && cell.dataset.id) openStickPreview(cell.dataset.id);
  });
  $('stickClose').onclick = () => $('stickSheet').classList.remove('on');

  // 字库
  bindLibGrid();
  bindStepper();
  const openLib = () => { go('s-lib'); renderLib(); };
  $('btnLib').onclick = openLib;
  $('btnLibDock').onclick = openLib;
  $('libBack').onclick = () => { libMarkMode = false; $('libMark').classList.remove('on'); go('s-home'); renderHome(); };
  $('libMark').onclick = () => {
    libMarkMode = !libMarkMode;
    $('libMark').classList.toggle('on', libMarkMode);
    updateLibHead();
  };
  $('libTabs').onclick = e => {
    const b = e.target.closest('.lib-tab');
    if (!b) return;
    libFilter = b.dataset.f;
    renderLib();
  };
  bindLibReset();

  // 主题 / 声音：皮肤主入口在首页右侧，窄屏用顶栏那个兜底
  const openTheme = () => $('themeSheet').classList.add('on');
  $('btnTheme').onclick = openTheme;
  $('btnThemeMini').onclick = openTheme;
  $('themeClose').onclick = () => $('themeSheet').classList.remove('on');
  // 静音状态要同时反映到顶栏圆钮和右侧大牌（斜线 + 压暗，见 css）
  const toggleSound = () => {
    audio.muted = !audio.muted;
    $('btnSound').classList.toggle('off', audio.muted);
    $('btnSoundDock').classList.toggle('off', audio.muted);
  };
  $('btnSound').onclick = toggleSound;
  $('btnSoundDock').onclick = toggleSound;

  // 面板：除了直接绑定，再用委托兜一层。
  // 手机上点不动有两个原因——按钮被挤出屏幕，以及绑定没跑到。
  // 委托挂在 document 上，节点被重绘/替换也不会失效。
  document.addEventListener('click', e => {
    ['themeSheet', 'giftSheet', 'stickSheet'].forEach(id => {
      const sheet = document.getElementById(id);
      if (!sheet || !sheet.classList.contains('on')) return;
      const hit = e.target.closest ? e.target.closest('#btnTheme, [data-close-sheet], .sheet-close') : null;
      if (hit && hit.id === 'btnTheme') return;
      // 礼盒走 closeGift，因为关掉之后还要在完成页补一行回执
      const off = () => (id === 'giftSheet' ? closeGift() : sheet.classList.remove('on'));
      if (e.target === sheet) return off();
      if (hit && hit.classList.contains('sheet-close')) return off();
    });
  }, true);

  // 描红
  bindCanvas();
  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      if ($('s-write').classList.contains('on')) resetCanvas();
    }, 280);
  });
  window.addEventListener('resize', () => {
    if ($('s-write').classList.contains('on')) setTimeout(resetCanvas, 120);
  });

  // 自检：这几个按钮是主流程的命门，任何一个没绑上都说明 bind() 中途断了。
  [['btnStart', '开始'], ['btnRepo', '贴纸本'], ['btnLib', '字库'], ['btnTheme', '衣柜'],
   ['btnThemeMini', '衣柜(窄屏)'], ['btnRepoDock', '贴纸(右侧)'], ['btnLibDock', '字库(右侧)'],
   ['btnSoundDock', '声音(右侧)'], ['writeNext', '写好了'], ['findSpeak', '找字喇叭'],
   ['srcChip', '复习错字'], ['masterChip', '强化记忆'], ['masterBack', '强化页返回'],
   ['masterSpeak', '强化页喇叭']]
    .forEach(([id, label]) => {
    const el = $(id);
    if (!el) window.__errors.push(`缺少元素 ${id}`);
    else if (typeof el.onclick !== 'function') window.__errors.push(`${label}按钮(${id})没有绑定事件`);
  });
}

/* ---------- 启动 ---------- */
applyTheme(state.theme);
buildThemePanel();
bind();
renderHome();
