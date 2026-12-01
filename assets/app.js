/* ==========================================================================
   识字 App 原型 · 交互逻辑
   流程：听 → 读（录音回放）→ 写 → 选
   ========================================================================== */

/* ---------- 主题配置 ----------
   art 目录：app/assets/art/{key}/sticker-NN.png（300px 透明 PNG）
   贴纸有三个明确职责，不是随便贴：
     1. 陪同角色 .guide —— 每屏右上角，全程在场，孩子知道"有人陪着"
     2. 首页主视觉 —— 左右两个大角色
     3. 完成页庆祝 + 书脊 + 字源卡角贴
*/
/* 错误收集：手机上不方便开控制台，出问题至少能从 window.__errors 看到原因。
   注意：DOMContentLoaded 之前的脚本错误抓不到，但足以定位初始化阶段的问题。 */
window.__errors = [];
window.addEventListener('error', e => {
  window.__errors.push((e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0));
});

/* 全局取元素。必须放在最外层：
   bindStepper() 这类独立函数也在用它，之前 $ 只是 bind() 里的局部 const，
   导致 bindStepper 抛 ReferenceError，把 bind() 后半段（主题按钮、描红画布）全废掉。 */
const $ = id => document.getElementById(id);

const THEMES = {
  ice:    { name: '冰雪 · 艾莎',   emoji: '❄️', cast: '⛄', pal: ['#5BA9D9', '#BFE6F9', '#A78BD4'] },
  sea:    { name: '海底 · 菠萝屋', emoji: '🍍', cast: '🐟', pal: ['#3FBEB8', '#FFE873', '#FF9F4A'] },
  zoo:    { name: '动物城',        emoji: '🦊', cast: '🐰', pal: ['#E8863C', '#FFD9A8', '#4FA88B'] },
  minion: { name: '小黄人',        emoji: '🍌', cast: '👀', pal: ['#FFE14D', '#3D5A98', '#FFC93C'] },
  pastel: { name: '三丽鸥 · 泡泡玛特', emoji: '🎀', cast: '🐱', pal: ['#F0819F', '#FFDDEB', '#7ECFE6'] },
  pony:   { name: '小马宝莉',      emoji: '🦄', cast: '🌈', pal: ['#9463D4', '#FFA6D2', '#E6D5FF'] },
};

const ART_BASE = 'assets/art/';
const TOTAL = CHARS.length;              // 总字数，进度分母
// 上限只是防手滑，不做事先限制。一天想学几个由家长定，长按 −/＋ 可以快速调到任意数
const DAILY_MIN = 1, DAILY_MAX = 99;

/* ---------- 存档 ---------- */
const SAVE_KEY = 'hanzi.save.v2';
let state = {
  learned: [],      // 已学字 id（含摸底时标记"已会"的，二者不区分，都算进度）
  stars: 0,
  theme: 'ice',
  daily: 3,         // 今天练几个，家长可调
  books: [],        // 已读完的小书编号，书架上会盖章
};
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) state = Object.assign(state, JSON.parse(raw));
} catch (e) {}
// 老存档迁移
try {
  const old = localStorage.getItem('hanzi.save.v1');
  if (old && !state.learned.length) {
    const o = JSON.parse(old);
    state.learned = o.learned || [];
    state.stars = o.stars || 0;
    state.theme = o.theme || 'ice';
  }
} catch (e) {}
state.daily = Math.min(DAILY_MAX, Math.max(DAILY_MIN, state.daily || 3));

/* 字库从 100 扩到 1000 时 id 从拼音改成了 Unicode 码位，
   旧存档里的 id 已经不指向任何字，不清掉会让进度百分比虚高。
   只清 id，星星和主题保留。 */
if (state.charIds !== CHARS.length) {
  const valid = new Set(CHARS.map(c => c.id));
  const before = state.learned.length;
  state.learned = state.learned.filter(id => valid.has(id));
  state.charIds = CHARS.length;
  if (state.learned.length !== before) save();
}

function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) {}
}
const learnedSet = () => new Set(state.learned);
const pctOf = () => TOTAL ? Math.round(state.learned.length / TOTAL * 100) : 0;

/* ---------- 音频 ----------
   全部为预生成本地 mp3，不依赖网络 TTS。单例 + 队列，避免叠音。
*/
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
const SCREENS = ['s-home','s-teach','s-speak','s-write','s-quiz','s-done','s-book','s-lib'];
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
  stopRecIfNeeded();
}

/* ---------- 主题 & 贴纸 ---------- */
const ART = window.ART || {};

function applyTheme(key) {
  state.theme = key;
  document.documentElement.dataset.theme = key;
  save();
  buildDecor();
  mountStickers(key);
  document.getElementById('avatar').textContent = THEMES[key].cast;
}

/** 贴纸挂载。300px 原图只在 ≤240px 槽位使用，不放大。
 *  图不够时逐级降级到 emoji，界面不会开天窗。
 */
function mountStickers(key) {
  document.querySelectorAll('.sticker, .sticker-emoji').forEach(e => e.remove());
  const list = ART[key] || [];
  const t = THEMES[key];
  const url = i => `${ART_BASE}${key}/${list[i]}`;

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

  // 首页：一大一小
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

  // 陪同角色：四个环节各用不同的一张，孩子能看出"换了个人陪"
  ['guide1','guide2','guide3','guide4'].forEach((id, i) => {
    if (list.length > 2 + i) addImg(id, url(2 + i), 'sticker sticker-guide');
    else addEmoji(id, i % 2 ? t.emoji : t.cast, 'sticker-emoji sticker-guide');
  });

  // 完成页庆祝
  if (list.length >= 3) addImg('doneWrap', url(Math.min(list.length - 1, 3)), 'sticker sticker-done');
  else addEmoji('doneWrap', t.emoji, 'sticker-emoji sticker-done');

  // 字源卡角贴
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
 *  为什么不是全局纯随机：全局随机会抽出「山 + 舔 + 鸭」这种毫无关联的组合，
 *  记忆没有钩子。组内随机既保证顺序不固定，又让同一天学的字属于同一个主题。
 */
function pickToday(count) {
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

  document.getElementById('heroLabel').textContent =
    today.length ? `今天有 ${today.length} 个新朋友` : '全都学完啦';
  document.getElementById('dailyNum').textContent = state.daily;
  document.getElementById('dailyMinus').disabled = state.daily <= DAILY_MIN;
  document.getElementById('dailyPlus').disabled = state.daily >= DAILY_MAX;

  // 进度
  const p = pctOf();
  document.getElementById('homeProg').style.width = p + '%';
  document.getElementById('homePct').textContent = p + '%';
  document.getElementById('homeCnt').textContent = `${state.learned.length} / ${TOTAL}`;

  // 书架：1000 字共 100 本，一次只显示 8 本，窗口跟着进度移动，
  // 否则横排 100 张卡片，她永远滑不到自己刚解锁的那一本。
  const row = document.getElementById('shelfRow');
  row.innerHTML = '';
  const learned = state.learned.length;
  const unlocked = BOOK_LIST.filter(b => learned >= b.need).length;
  const start = Math.max(0, unlocked - 4);
  const shown = BOOK_LIST.slice(start, start + 8);

  document.getElementById('shelfSub').textContent =
    `第 ${unlocked} / ${BOOK_LIST.length} 本已解锁 · 每学 10 个字开一本`;

  shown.forEach((b, i) => {
    const d = document.createElement('div');
    const on = learned >= b.need;
    d.className = 'book' + (on ? '' : ' locked');
    if (on) {
      const c = BOOK_COLORS[(b.n - 1) % BOOK_COLORS.length];
      d.style.background = `linear-gradient(150deg, ${c[0]}, ${c[1]})`;
      const si = ART[state.theme] || [];
      const st = si.length
        ? `<img class="book-sticker" src="${ART_BASE}${state.theme}/${si[(b.n + 1) % si.length]}" alt="" draggable="false">`
        : '';
      const done = state.books.includes(b.n) ? '<div class="book-done">⭐</div>' : '';
      d.innerHTML = `${st}${done}<div class="book-no">第 ${b.n} 本</div>` +
                    `<div class="book-title">${b.name}</div>`;
      d.onclick = () => openBook(b);
    } else {
      // 锁住的卡片要说清楚"差多少"，否则孩子只知道打不开，不知道怎么办。
      // 她还不识字，所以点一下会有语音告诉她。
      d.innerHTML = `<div class="lock-icon">🔒</div><div class="lock-need">还差 ${b.need - learned}</div>`;
      d.onclick = () => {
        d.classList.add('shake');
        setTimeout(() => d.classList.remove('shake'), 420);
        sayUI('book_09', d);
      };
    }
    row.appendChild(d);
  });
}

/** 点一下 ±1，按住不动就连续加减。
 *  家长想从 3 调到 30，点 27 次会烦，按住两秒就到位了。 */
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
      step(d);
      delay = setTimeout(() => { repeat = setInterval(() => step(d), 80); }, 480);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev =>
      el.addEventListener(ev, stop));
  });
}

/* ---------- 学习会话 ---------- */
let sess = { chars: [], idx: 0, wrong: 0 };

function startSession() {
  const list = today.length ? today : pickToday(state.daily);
  if (!list.length) return;
  sess = { chars: list, idx: 0, wrong: 0 };
  goTeach();
}

/** 环节进度条：step 是"今天第几个字"，total 是今天的字数 */
function updateProgress(barId, dotsId, step, total) {
  document.getElementById(barId).style.width = (step / total) * 100 + '%';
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
  updateProgress('p1', 'dots1', sess.idx, sess.chars.length);

  document.getElementById('bigChar').textContent = c.ch;
  document.getElementById('bigPinyin').textContent = c.py;
  document.getElementById('bigWord').textContent = c.w;
  document.getElementById('etymText').textContent = c.h || '';
  // 没配图的字只留口诀，不占一块空白
  const pic = document.getElementById('etymPic');
  const emo = charEmoji(c);
  pic.textContent = emo;
  pic.hidden = !emo;

  setTimeout(() => playSeq([['teach', c.id]], document.getElementById('teachSpeak')), 340);
}

/* 每个字配一个能一眼认出的图示。key 是字库 id（Unicode 码位），
 * 之前用拼音做 key，字库为了编小书调过顺序后全部对不上，
 * 结果整张字源卡都退化成占位方块。加字要补这里就在 build 之后跑 tools/lint_emoji.py。*/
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

/* ---- 第 2 步：读（录音 + 回放对比） ---- */
let micStream = null, micState = null;     // null=未检测 true/false
let recorder = null, chunks = [], recTimer = null, recUrl = null, recPlaying = false, recSuppress = false;
const recAudio = new Audio();
recAudio.preload = 'auto';

async function ensureMic() {
  if (micState !== null) return micState;
  // 非安全上下文（http 局域网 IP）浏览器直接不给麦克风，提前判断，别让她点了没反应
  if (!window.isSecureContext || !navigator.mediaDevices || !window.MediaRecorder) {
    micState = false; return false;
  }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micState = true;
  } catch (e) {
    micState = false;
  }
  return micState;
}

function goSpeak() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  go('s-speak');
  updateProgress('p2', 'dots2', sess.idx, sess.chars.length);

  document.getElementById('speakChar').textContent = c.ch;
  document.getElementById('speakPy').textContent = c.py;
  setMicIdle('点一下话筒，念给我听');
  setTimeout(() => playSeq([['char', c.id]], document.getElementById('speakReplay')), 340);
}

function setMicIdle(hint) {
  const btn = document.getElementById('micBtn');
  btn.classList.remove('rec', 'play');
  document.getElementById('micIco').textContent = '🎤';
  document.getElementById('micHint').textContent = hint;
}

function setMicRec() {
  const btn = document.getElementById('micBtn');
  btn.classList.add('rec');
  document.getElementById('micIco').textContent = '⏺';
  document.getElementById('micHint').textContent = '我在听……';
}

async function startRec() {
  const c = sess.chars[sess.idx];
  if (!c) return;

  const ok = await ensureMic();
  if (!ok) {
    // 降级：没有麦克风就变成"跟读"，播两遍让她跟着说，流程照走不卡住
    setMicIdle('这里没有话筒，跟着大声念两遍');
    playSeq([['char', c.id], ['char', c.id]], document.getElementById('speakReplay'));
    return;
  }

  chunks = [];
  try {
    // iOS 只支持 mp4 容器，不能硬写 webm
    const mime = ['audio/mp4', 'audio/webm', 'audio/aac', ''].find(m =>
      !m || (window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m))) || '';
    recorder = mime ? new MediaRecorder(micStream, { mimeType: mime }) : new MediaRecorder(micStream);
  } catch (e) {
    setMicIdle('录音打不开，跟着我念一遍');
    playSeq([['char', c.id], ['char', c.id]], document.getElementById('speakReplay'));
    return;
  }

  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    clearTimeout(recTimer);
    if (recUrl) URL.revokeObjectURL(recUrl);
    const blob = new Blob(chunks, { type: chunks[0] ? chunks[0].type : 'audio/mp4' });
    recUrl = URL.createObjectURL(blob);
    playBack();
  };

  recorder.start();
  setMicRec();
  // 4 秒自动停，5 岁的孩子会忘记点停止
  recTimer = setTimeout(() => stopRec(), 4000);
}

function stopRec() {
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
  }
}

function stopRecIfNeeded() {
  clearTimeout(recTimer);
  if (recorder && recorder.state === 'recording') {
    // 离开页面时停录，但要抑制"录完自动回放"，否则会跳到别的页还在播她的声音
    recSuppress = true;
    try { recorder.stop(); } catch (e) {}
  }
  if (recPlaying) { recAudio.pause(); recPlaying = false; }
}

function playBack() {
  if (recSuppress) { recSuppress = false; return; }
  const btn = document.getElementById('micBtn');
  btn.classList.remove('rec');
  btn.classList.add('play');
  document.getElementById('micIco').textContent = '👂';
  document.getElementById('micHint').textContent = '这是你刚才念的';
  recAudio.src = recUrl;
  recPlaying = true;
  recAudio.onended = () => {
    recPlaying = false;
    // 回放完立刻播标准音，形成"她念的 → 应该念的"对比
    const c = sess.chars[sess.idx];
    if (c) {
      document.getElementById('micHint').textContent = '再听一遍，是这样念的';
      playSeq([['char', c.id]], document.getElementById('speakReplay'));
      setTimeout(() => setMicIdle('再读一次，或者点下一步'), 1200);
    }
  };
  recAudio.play().catch(() => { setMicIdle('再读一次，或者点下一步'); });
}

/* ---- 第 3 步：写 ---- */
let canvas, ctx, drawing = false, inkLen = 0, lastPt = null;

function goWrite() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  go('s-write');
  updateProgress('p3', 'dots3', sess.idx, sess.chars.length);
  document.getElementById('gridChar').textContent = c.ch;
  // 等动画走完再定尺寸：切换动画是 scale(.965)->1，动画中间量尺寸会偏小
  requestAnimationFrame(() => { resetCanvas(); setTimeout(sizeCanvas, 380); });
  setTimeout(() => sayUI('write_01', document.getElementById('writeSpeak')), 320);
}

/* ---------- 描红画布 ----------
   三件事决定了它能不能在手机上写：
   1) 只绑 mousedown/mousemove 时，手机完全没有鼠标事件，看着就是"点了没反应"。
      现在统一走 Pointer Events（手指、笔、鼠标同一套），不支持时退回 touch/mouse。
   2) 位图尺寸必须按布局尺寸（clientWidth）算。getBoundingClientRect 会带上屏幕切换
      那 0.34 秒的缩放动画，取到的值偏小，笔迹和手指位置就会错开。
   3) 落笔先画一个点。只连线段的话，手指点一下什么都不出现，孩子会以为坏了。
*/

function applyBrush() {
  if (!ctx) return;
  const c = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
  ctx.strokeStyle = c || '#5BA9D9';
  ctx.fillStyle = ctx.strokeStyle;
  // 线宽跟着画布大小走：手机 100px 的画布上用 16px 的笔太粗，一画就糊成一片
  ctx.lineWidth = Math.max(8, Math.min(18, (canvas.clientWidth || 320) * 0.05));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function sizeCanvas() {
  if (!canvas) canvas = document.getElementById('writeCanvas');
  if (!canvas) return;
  const w = canvas.clientWidth || canvas.parentElement.clientWidth || 0;
  const h = canvas.clientHeight || canvas.parentElement.clientHeight || 0;
  if (!w || !h) return;                       // 还没排好版，等下一帧再试
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const bw = Math.round(w * ratio), bh = Math.round(h * ratio);
  if (canvas.width === bw && canvas.height === bh) return;   // 尺寸没变就别重建，会清空笔迹
  canvas.width = bw;
  canvas.height = bh;
  ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);  // setTransform 而不是 scale，避免重复叠加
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
  // rect 含 CSS transform 缩放，用 clientWidth 反推比例才准
  const sx = (canvas.clientWidth && r.width) ? r.width / canvas.clientWidth : 1;
  const sy = (canvas.clientHeight && r.height) ? r.height / canvas.clientHeight : 1;
  return { x: (e.clientX - r.left) / (sx || 1), y: (e.clientY - r.top) / (sy || 1) };
}

function strokeStart(e) {
  if (!ctx || !canvas.width) { sizeCanvas(); if (!ctx) return; }
  drawing = true;
  applyBrush();
  lastPt = ptOf(e);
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
  }
  lastPt = p;
}

function strokeEnd() { drawing = false; lastPt = null; }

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

  // 尺寸变化（转屏、分屏、浏览器工具栏收起）都要重新对位，否则笔迹会错开
  if (window.ResizeObserver) {
    let t = null;
    new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(sizeCanvas, 60);
    }).observe(canvas);
  }
}

/* ---- 第 4 步：选 ---- */
function goQuiz() {
  const c = sess.chars[sess.idx];
  if (!c) return goDone();
  sess.wrong = 0;
  go('s-quiz');
  updateProgress('p4', 'dots4', sess.idx, sess.chars.length);

  const opts = buildOptions(c);
  const box = document.getElementById('options');
  box.innerHTML = '';
  opts.forEach(o => {
    const b = document.createElement('button');
    b.className = 'opt';
    b.textContent = o.ch;
    b.onclick = () => onPick(b, o, c);
    box.appendChild(b);
  });

  // 题干只给拼音，绝不出现目标字本身。
  // 这是"听音选字"题，题干写出「山」的话，她认识这个字之后对形状就能选，考不出音→形映射。
  // 她不认拼音，所以拼音等于加密：既不泄题，家长又能看出这题在考什么。
  document.getElementById('quizText').innerHTML =
    `听一听，哪个念 <b class="q-py">${c.py}</b>？`;

  setTimeout(() => {
    playSeq([['ui','ask_03'], ['char', c.id]], document.getElementById('quizSpeak'));
  }, 300);
}

function buildOptions(target) {
  const learned = learnedSet();
  const pool = CHARS.filter(c => c.id !== target.id);
  // 干扰项优先用她已经学过的字：三个生字里挑不出答案只能靠猜，
  // 用已学字才是真的在考"音 → 形"的区分。学过的字不够再退回同组、最后全局。
  const lvLearned = pool.filter(c => learned.has(c.id) && c.g === target.g);
  const lvLearnedOther = pool.filter(c => learned.has(c.id));
  const lvSame = pool.filter(c => c.g === target.g);
  const picked = [];
  const take = (arr, n) => {
    for (const c of shuffle(arr)) {
      if (picked.length >= 3) break;
      if (picked.some(x => x.id === c.id)) continue;
      picked.push(c);
    }
  };
  take(lvLearned, 3);
  take(lvLearnedOther, 3);
  take(lvSame, 3);
  take(pool, 3);
  return shuffle([target, ...picked.slice(0, 3)]);
}

function onPick(btn, opt, target) {
  if (btn.dataset.locked) return;

  if (opt.id === target.id) {
    btn.dataset.locked = '1';
    btn.classList.add('correct');
    sayUIseq([pick(RIGHT_IDS)], document.getElementById('quizSpeak'));
    document.querySelectorAll('.opt').forEach(b => { if (b !== btn) b.classList.add('dim'); });
    setTimeout(nextChar, 1150);
  } else {
    sess.wrong++;
    btn.classList.add('wrong');
    setTimeout(() => btn.classList.remove('wrong'), 450);
    if (sess.wrong >= 2) {
      // 错两次直接给答案，不做无限试错——卡住三次以上她会开始讨厌这一步
      playSeq([['ui','wrong_06'], ['teach', target.id]], document.getElementById('quizSpeak'));
      document.querySelectorAll('.opt').forEach(b => {
        if (b.textContent === target.ch) {
          b.classList.add('correct');
          b.dataset.locked = '1';
          b.onclick = nextChar;
        }
      });
    } else {
      sayUIseq([pick(WRONG_IDS)], document.getElementById('quizSpeak'));
    }
  }
}

function nextChar() {
  sess.idx++;
  if (sess.idx >= sess.chars.length) goDone();
  else goTeach();
}

/* ---- 完成 ---- */
function goDone() {
  go('s-done');
  const n = sess.chars.length;
  document.getElementById('doneSub').textContent = `你学会了 ${n} 个字`;

  // 记账（先去重，再算进度）
  let added = 0;
  sess.chars.forEach(c => {
    if (!state.learned.includes(c.id)) { state.learned.push(c.id); state.stars += 1; added++; }
  });
  save();

  const p = pctOf();
  document.getElementById('doneProg').innerHTML =
    `总进度 <b>${p}%</b> · ${state.learned.length} / ${TOTAL} 个字`;

  const stars = document.querySelectorAll('.done-star');
  stars.forEach((s, i) => {
    s.classList.remove('on');
    setTimeout(() => s.classList.add('on'), 260 + i * 260);
  });
  setTimeout(() => playSeq([['ui','end_01'], ['ui','end_05']], null), 200);
  setTimeout(confetti, 300);
}

function confetti() {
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

/* ---------- 小书 ---------- */
/* 小书由 data/books.json 生成（app/assets/books.js），代码里不再写死内容。
   第 N 本只允许使用字库前 N*10 个字，这本书她才每个字都认识。 */
const BOOKS = {};
const BOOK_LIST = window.BOOKS_DATA || [];
BOOK_LIST.forEach(b => { BOOKS[b.n] = b; });

/* 书架配色：循环一组柔和渐变，不按书号手写 */
const BOOK_COLORS = [
  ['#5BA9D9', '#7ECFE6'], ['#F0819F', '#FFB3C9'], ['#FFC93C', '#FFE873'],
  ['#4FA88B', '#7ECF9E'], ['#9463D4', '#C79BEA'], ['#F08A4B', '#FFB989'],
  ['#5B8DEF', '#9DC0FF'], ['#D96BA8', '#F5A8CE'],
];

let bookPage = 0, curBook = BOOKS[1], curBookNo = 1;

function openBook(b) {
  // 只有真写了内容的书才打开；没有的不拿第 1 本顶替，会让孩子读到不相干的东西
  if (!BOOKS[b.n]) { sayUI('book_10', null); return; }
  curBook = BOOKS[b.n];
  curBookNo = b.n;
  bookPage = 0;
  document.getElementById('bookName').textContent = curBook.name;
  go('s-book');
  renderPage();
  // 「翻开第一页」之后自动念正文，她不用自己找喇叭
  setTimeout(() => sayUI('book_02', null), 300);
  setTimeout(() => readPage(), 1500);
}

function renderPage() {
  const p = curBook.pages[bookPage];
  document.getElementById('pageIllus').textContent = p.ill;
  const txt = document.getElementById('pageText');
  txt.textContent = p.text;
  txt.classList.toggle('page-end', !!p.end);   // 结束页只有一个星，字号放大

  // 每本书配一个陪读角色，跟着当前主题皮肤走
  const guide = document.getElementById('bookGuide');
  const si = (window.ART || {})[state.theme] || [];
  if (guide) {
    if (si.length) {
      guide.src = `${ART_BASE}${state.theme}/${si[2 % si.length]}`;
      guide.style.display = '';
    } else {
      guide.style.display = 'none';
    }
  }

  const dots = document.getElementById('pageDots');
  dots.innerHTML = '';
  curBook.pages.forEach((_, i) => {
    const d = document.createElement('div');
    d.className = 'page-dot' + (i === bookPage ? ' on' : '');
    dots.appendChild(d);
  });

  document.getElementById('p5').style.width =
    ((bookPage + 1) / curBook.pages.length * 100) + '%';

  document.getElementById('pageNext').querySelector('span').textContent =
    bookPage === curBook.pages.length - 1 ? '读完了' : '下一页';
}

function readPage() {
  const p = curBook.pages[bookPage];
  const sp = document.getElementById('pageSpeak');
  // 结束页只有星星：夸她一句，不念那个符号
  if (p.end) { sayUI('book_04', sp); return; }
  playOne('book', `b${curBookNo}-${bookPage + 1}`, sp);
}

/* ---------- 字库（家长用） ---------- */
let libMarkMode = false;
let libFilter = 'all';   // all | learned | todo

function renderLib() {
  const learned = learnedSet();
  const grid = document.getElementById('libGrid');
  let html = '';
  GROUPS.forEach(g => {
    const all = CHARS.filter(c => c.g === g.id);
    if (!all.length) return;
    let list = all;
    if (libFilter === 'learned') list = all.filter(c => learned.has(c.id));
    if (libFilter === 'todo')    list = all.filter(c => !learned.has(c.id));
    if (!list.length) return;          // 筛选后空的组直接不出现
    const done = all.filter(c => learned.has(c.id)).length;
    html += `<div class="lib-group"><div class="lib-group-head"><b>${g.id}. ${g.name}</b>`
          + `<span>${done} / ${all.length}</span></div><div class="lib-grid">`;
    list.forEach(c => {
      html += `<div class="lib-char${learned.has(c.id) ? ' learned' : ''}" data-id="${c.id}">${c.ch}</div>`;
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
      // 组头计数也要跟着变，重渲染一次最省事
      renderLib();
    } else {
      playOne('teach', id, null);
    }
  });
}

function updateLibHead() {
  const n = state.learned.length;
  const names = { all: '全部', learned: '已学', todo: '未学' };
  document.getElementById('libStat').textContent = `已学 ${n} / ${TOTAL} · ${pctOf()}%`;
  document.getElementById('libSub').textContent =
    libMarkMode ? `点字切换「已会 / 未会」· 当前看${names[libFilter]}` : `点字听音 · 当前看${names[libFilter]}`;
  document.querySelectorAll('.lib-tab').forEach(t => t.classList.toggle('on', t.dataset.f === libFilter));
}

/** 长按「已学 x / 100」1.5 秒清空全部进度，给"推倒重来"留个口子。
 *  不做成按钮，是怕她自己点掉。 */
function bindLibReset() {
  const el = document.getElementById('libStat');
  let t = null;
  const start = () => {
    t = setTimeout(() => {
      if (confirm('清空全部学习进度？（已学记录和星星都会归零）')) {
        state.learned = []; state.stars = 0; save();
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
    if (e.target.id !== 'btnStart' && !e.target.closest('#btnStart') && !e.target.closest('#dailyCtl')) startSession();
  };

  // 每日练习数量
  $('dailyMinus').onclick = e => {
    e.stopPropagation();
    state.daily = Math.max(DAILY_MIN, state.daily - 1); save(); renderHome();
  };
  $('dailyPlus').onclick = e => {
    e.stopPropagation();
    state.daily = Math.min(DAILY_MAX, state.daily + 1); save(); renderHome();
  };

  // 第 1 步
  $('teachBack').onclick = () => { go('s-home'); renderHome(); };
  $('teachNext').onclick = goSpeak;
  $('teachSpeak').onclick = e => playOne('teach', sess.chars[sess.idx].id, e.currentTarget);
  $('bigChar').onclick = e => playOne('char', sess.chars[sess.idx].id, e.currentTarget);
  $('etymCard').onclick = () => playOne('teach', sess.chars[sess.idx].id, null);

  // 第 2 步
  $('speakBack').onclick = goTeach;
  $('speakNext').onclick = goWrite;
  $('speakReplay').onclick = e => playSeq([['char', sess.chars[sess.idx].id]], e.currentTarget);
  $('micBtn').onclick = () => {
    if (recorder && recorder.state === 'recording') { stopRec(); return; }
    if (recPlaying) { recAudio.pause(); recPlaying = false; }
    startRec();
  };
  $('micAgain').onclick = () => { stopRecIfNeeded(); setMicIdle('点一下话筒，念给我听'); startRec(); };

  // 第 3 步
  $('writeBack').onclick = goSpeak;
  $('writeSpeak').onclick = e => playOne('teach', sess.chars[sess.idx].id, e.currentTarget);
  $('writeClear').onclick = resetCanvas;
  $('writeNext').onclick = goQuiz;

  // 第 4 步
  $('quizBack').onclick = goWrite;
  $('quizSpeak').onclick = () => {
    const c = sess.chars[sess.idx];
    playSeq([['ui','ask_03'], ['char', c.id]], $('quizSpeak'));
  };

  // 完成
  $('doneHome').onclick = () => { go('s-home'); renderHome(); };
  $('doneBook').onclick = () => openBook({ n: 1 });

  // 小书
  $('bookBack').onclick = () => { go('s-home'); renderHome(); };
  $('pageSpeak').onclick = readPage;
  $('bookPage').onclick = readPage;
  $('pageNext').onclick = () => {
    if (bookPage >= curBook.pages.length - 1) {
      // 读完这一本：先夸她，再回书架。直接跳走会把语音打断。
      if (!state.books.includes(curBookNo)) {
        state.books.push(curBookNo); save();
      }
      sayUI('book_05', null);
      setTimeout(() => { go('s-home'); renderHome(); }, 2200);
      return;
    }
    bookPage++; renderPage(); setTimeout(readPage, 260);
  };

  // 字库
  bindLibGrid();
  bindStepper();
  $('btnLib').onclick = () => { go('s-lib'); renderLib(); };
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

  // 主题 / 声音
  $('btnTheme').onclick = () => $('themeSheet').classList.add('on');
  $('themeClose').onclick = () => $('themeSheet').classList.remove('on');
  $('btnSound').onclick = () => {
    audio.muted = !audio.muted;
    recAudio.muted = audio.muted;
    $('btnSound').textContent = audio.muted ? '🔇' : '🔊';
  };

  // 主题面板：除了直接绑定，再用委托兜一层。
  // 手机上点不动有两个原因——按钮被挤出屏幕（已改样式），以及绑定没跑到。
  // 委托挂在 document 上，节点被重绘/替换也不会失效。
  document.addEventListener('click', e => {
    const sheet = document.getElementById('themeSheet');
    if (!sheet) return;
    const hit = e.target.closest ? e.target.closest('#btnTheme, [data-close-sheet]') : null;
    if (hit && hit.id === 'btnTheme') { sheet.classList.add('on'); return; }
    if (hit) { sheet.classList.remove('on'); return; }
    if (e.target === sheet) sheet.classList.remove('on');   // 点背板也能关
  }, true);   // 捕获阶段：不怕子节点 stopPropagation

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
  // 之前就是这么静默失败的——界面上点不动，控制台里什么都看不到。
  [['btnStart', '开始'], ['btnLib', '字库'], ['btnTheme', '换肤'],
   ['writeNext', '写好了'], ['micBtn', '话筒']].forEach(([id, label]) => {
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
