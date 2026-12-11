/* 讀句子 — 幼兒廣東話識字 App（離線） */
(function(){
'use strict';
const D = window.APPDATA, C = D.chars;
const $app = document.getElementById('app');
const KEY = 'yyread_v1';
const DAY = 86400000;
const INTERVAL = [0, 1, 2, 4, 7, 14]; // 每個盒子嘅溫習間隔（日）
const STICKERS = ['🦄','🐼','🐰','🦋','🌈','🍓','🐳','🌻','🚀','🐥','🍉','🦊','🐞','🎈','🧸','🐬','🍩','🦁','🐧','🌟'];
const isHan = ch => /[㐀-鿿]/.test(ch);

/* ---------- 儲存 ---------- */
function load(){
  try{ const s = JSON.parse(localStorage.getItem(KEY)); if(s) return Object.assign(blank(), s); }catch(e){}
  return blank();
}
function blank(){ return {name:'小朋友', showJp:false, sents:{}, chars:{}, custom:[], stickers:[], log:[], level:1, pick:{}, batch:{}}; }
const BATCH = 12;
const LEVELS = {1:'入門', 2:'幼稚園高班', 3:'小一', 4:'小二', 0:'自訂'};
const MAXNEW = 6; // 每次最多學幾多個新字
let S = load();
function save(){ try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){} }

function allSents(){
  const b = D.sents.map(s=>({id:s.id, t:s.t, q:s.q, lv:s.lv, audio:s.a, qaudio:s.qa}));
  const c = S.custom.map((s,i)=>({id:'c'+i, t:s.t, q:s.q||'', lv:0, audio:null, qaudio:null}));
  return b.concat(c);
}
function sentById(id){ return allSents().find(s=>s.id===id); }
function levelSents(lv){ return allSents().filter(s=>s.lv===lv); }
function nBatches(lv){ return Math.max(1, Math.ceil(levelSents(lv).length/BATCH)); }
function batchIdx(lv){ return (S.batch[lv]||0) % nBatches(lv); }
function batchSents(lv){ const b = batchIdx(lv); return levelSents(lv).slice(b*BATCH, b*BATCH+BATCH); }
const isDone = s => S.sents[s.id] && S.sents[s.id].stars;
const known = ch => S.chars[ch] && S.chars[ch].box>=3;

/* ---------- 聲音 ---------- */
const AC = new (window.AudioContext || window.webkitAudioContext)();
const bufs = {};
let curSrc = null, playToken = 0;
function unlock(){
  if(AC.state !== 'running') AC.resume();
}
document.addEventListener('touchstart', unlock, {passive:true});
document.addEventListener('pointerdown', unlock);
const packP = {};
function loadPack(n){
  if(!packP[n]) packP[n] = fetch('audio-'+n+'.json').then(r=>{ if(!r.ok) throw new Error('pack'); return r.json(); }).catch(e=>{ delete packP[n]; throw e; });
  return packP[n];
}
async function getBuf(key){
  if(bufs[key]) return bufs[key];
  const pn = D.aidx[key]; if(!pn) throw new Error('no audio '+key);
  const pack = await loadPack(pn);
  if(!pack[key]) throw new Error('no audio '+key);
  const bin = atob(pack[key]); const u8 = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) u8[i] = bin.charCodeAt(i);
  const ab = u8.buffer;
  const b = await new Promise((res,rej)=>AC.decodeAudioData(ab,res,rej));
  bufs[key] = b; return b;
}
function stopAudio(){
  playToken++;
  if(curSrc){ try{curSrc.onended=null; curSrc.stop();}catch(e){} curSrc=null; }
  if(window.speechSynthesis) speechSynthesis.cancel();
}
function playKey(key, token){
  return getBuf(key).then(b=>new Promise(res=>{
    if(token!==playToken) return res();
    unlock();
    const src = AC.createBufferSource(); src.buffer=b; src.connect(AC.destination);
    src.onended = ()=>{ if(curSrc===src) curSrc=null; res(); };
    curSrc = src; src.start(0);
  }));
}
let zhVoice = null;
function pickVoice(){
  if(!window.speechSynthesis) return;
  const vs = speechSynthesis.getVoices();
  zhVoice = vs.find(v=>/zh[-_]HK/i.test(v.lang)) || vs.find(v=>/yue/i.test(v.lang)) || null;
}
if(window.speechSynthesis){ pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function tts(text, token){
  return new Promise(res=>{
    if(!window.speechSynthesis || token!==playToken) return res();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-HK'; if(zhVoice) u.voice = zhVoice; u.rate = 0.8;
    u.onend = res; u.onerror = res;
    speechSynthesis.speak(u);
    setTimeout(res, 1500 + text.length*700);
  });
}
// item: 'p_try' 之類嘅檔案名，或者 {tts:'文字'}
async function play(...items){
  stopAudio(); const token = playToken;
  for(const it of items){
    if(token!==playToken) return;
    try{
      if(typeof it === 'string'){ if(D.aidx[it]) await playKey(it, token); }
      else if(it && it.tts) await tts(it.tts, token);
    }catch(e){ if(typeof it==='string'){ const t=fallbackText(it); if(t) await tts(t, token); } }
  }
}
function fallbackText(key){
  const [k, v] = [key.slice(0,2), key.slice(2)];
  if(k==='c_') return v;
  if(k==='w_' && C[v]) return C[v].w;
  if(k==='h_' && C[v]) return C[v].h;
  if(k==='p_') return D.phr[v];
  return '';
}
const charAudio = ch => C[ch] ? 'c_'+ch : {tts:ch};
const wordAudio = ch => D.aidx['w_'+ch] ? 'w_'+ch : null;
function sentAudio(s){ return s.audio || {tts:s.t}; }
function sentDuration(s){
  if(s.audio && bufs[s.audio]) return bufs[s.audio].duration;
  return s.t.length*0.55;
}
const praise = () => ['p_good1','p_good2','p_good3'][Math.floor(Math.random()*3)];

/* ---------- 小工具 ---------- */
const esc = t => String(t).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function render(html){ stopTimers(); $app.innerHTML = '<div class="screen">'+html+'</div>'; window.scrollTo(0,0); }
let timers = [];
function later(fn, ms){ timers.push(setTimeout(fn, ms)); }
function stopTimers(){ timers.forEach(clearTimeout); timers=[]; }
function toast(t){ const el=document.getElementById('toast'); el.textContent=t; el.style.display='block'; setTimeout(()=>el.style.display='none',1800); }
function confetti(){
  const em = ['⭐','🌟','✨','🎉','💛'];
  for(let i=0;i<16;i++){
    const s=document.createElement('span'); s.className='confetti';
    s.textContent=em[i%em.length]; s.style.left=(Math.random()*100)+'vw'; s.style.animationDelay=(Math.random()*.5)+'s';
    document.body.appendChild(s); setTimeout(()=>s.remove(), 2400);
  }
}
const shuffle = a => { a=a.slice(); for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
function cs(ch){ return S.chars[ch] || (S.chars[ch] = {box:0, due:0, seen:0, right:0, wrong:0}); }
function learnedChars(){ return Object.keys(S.chars).filter(ch=>S.chars[ch].box>=1); }
function dueChars(){ const now=Date.now(); return learnedChars().filter(ch=>S.chars[ch].due<=now).sort((a,b)=>S.chars[a].due-S.chars[b].due); }
function jp(ch){ return (S.showJp && C[ch]) ? '<small>'+C[ch].jp+'</small>' : ''; }
function sentenceTiles(text, opts={}){
  let hi = 0;
  return '<div class="sentence'+([...text].filter(isHan).length>9?' long':'')+'">'+[...text].map((ch)=>{
    if(!isHan(ch)) return '<div class="tile punct">'+esc(ch)+'</div>';
    const i = hi++;
    const cls = ['tile'];
    if(opts.cur===ch) cls.push('cur');
    if(opts.done && opts.done.includes(ch)) cls.push('done');
    return '<div class="'+cls.join(' ')+'" data-i="'+i+'" data-act="say" data-arg="'+esc(ch)+'">'+esc(ch)+jp(ch)+'</div>';
  }).join('')+'</div>';
}
function highlightSentence(s){
  const tiles = [...$app.querySelectorAll('.sentence .tile[data-i]')];
  const n = tiles.length; if(!n) return;
  const run = () => {
    const d = sentDuration(s), step = (d*0.88)/n;
    tiles.forEach((t,i)=>{
      later(()=>{ tiles.forEach(x=>x.classList.remove('lit')); t.classList.add('lit'); }, (0.12 + i*step)*1000);
    });
    later(()=>tiles.forEach(x=>x.classList.remove('lit')), (d+0.2)*1000);
  };
  if(s.audio) getBuf(s.audio).then(run).catch(run); else run();
  play(sentAudio(s));
}

/* ---------- 動作 ---------- */
const A = {};
$app.addEventListener('click', e=>{
  const b = e.target.closest('[data-act]'); if(!b) return;
  unlock();
  const f = A[b.dataset.act]; if(f) f(b.dataset.arg, b);
});
A.say = ch => { const w = wordAudio(ch); play(charAudio(ch)); };
A.home = () => home();

/* ---------- 主頁 ---------- */
function curLevel(){ const l=S.level; return (l===0 && !S.custom.length) ? 1 : l; }
function nextSentId(){
  const list = batchSents(curLevel());
  if(S.pick[curLevel()] && list.some(s=>s.id===S.pick[curLevel()])) return S.pick[curLevel()];
  const n = list.find(s=>!(S.sents[s.id] && S.sents[s.id].stars));
  return (n || list[0]).id;
}
function otherSentId(curId){
  const list = batchSents(curLevel()).filter(s=>s.id!==curId);
  if(!list.length) return curId;
  const fresh = list.filter(s=>!(S.sents[s.id] && S.sents[s.id].stars));
  const pool = fresh.length ? fresh : list;
  return pool[Math.floor(Math.random()*pool.length)].id;
}
A.swapHome = () => {
  const lv = curLevel(), n = nBatches(lv);
  if(n < 2){ toast('呢個難度暫時只有一批句子'); return; }
  let b = batchIdx(lv);
  for(let k=1;k<=n;k++){ const c=(b+k)%n; const list=levelSents(lv).slice(c*BATCH,c*BATCH+BATCH); if(list.some(s=>!isDone(s)) || k===n){ b=c; break; } }
  S.batch[lv] = b; delete S.pick[lv]; save(); home(); play('p_swapall');
};
A.swapLesson = () => { const id = otherSentId(L.s.id); S.pick[curLevel()] = id; save(); A.lesson(id); };
A.level = lv => { S.level = +lv; save(); home(); };
function levelChips(){
  const lvs = [1,2,3,4].concat(S.custom.length? [0]:[]);
  return '<div class="row levels">'+lvs.map(l=>'<button class="btn small '+(l===curLevel()?'':'ghost')+'" data-act="level" data-arg="'+l+'">'+(l? '⭐'.repeat(l)+' ':'✏️ ')+LEVELS[l]+'</button>').join('')+'</div>';
}
function home(){
  stopAudio();
  const due = dueChars().length, learned = learnedChars().length;
  const nextId = nextSentId();
  const items = batchSents(curLevel()).map((s,i)=>{
    const st = (S.sents[s.id]||{}).stars||0;
    return '<div class="mapitem'+(s.id===nextId?' next':'')+'" data-act="lesson" data-arg="'+s.id+'">'+
      '<span class="num">第 '+(batchIdx(curLevel())*BATCH+i+1)+' 句</span>'+esc(s.t)+
      '<span class="stars">'+(st? '⭐'.repeat(Math.min(st,3)) : '☆')+'</span></div>';
  }).join('');
  render(
    '<h1>'+esc(S.name)+'，一齊讀句子！</h1>'+
    '<p class="sub">已經認識 '+learned+' 個字 '+(S.stickers.length? '· 貼紙 '+S.stickers.length+' 張':'')+'</p>'+
    '<div class="row">'+
      (due? '<button class="btn big pink" data-act="review">🔁 先溫習 '+due+' 個字</button>':'')+
      '<button class="btn big" data-act="lesson" data-arg="'+nextId+'">📖 讀：'+esc(sentById(nextId).t)+'</button>'+
    '</div>'+
    '<p class="sub">難度</p>'+levelChips()+
    '<div class="row"><button class="btn sky" data-act="box">💎 我嘅字寶箱</button>'+
    (S.stickers.length? '<button class="btn purple" data-act="stickers">🎁 我嘅貼紙</button>':'')+'</div>'+
    '<div class="row" style="align-items:center"><span class="sub">'+LEVELS[curLevel()]+' · 第 '+(batchIdx(curLevel())+1)+' / '+nBatches(curLevel())+' 批（共 '+levelSents(curLevel()).length+' 句）</span>'+
      (nBatches(curLevel())>1? '<button class="btn sky" data-act="swapHome">🔀 全部換新句子</button>':'')+'</div>'+
    '<div class="map">'+items+'</div>'+
    '<div class="row" style="margin-top:20px"><button class="btn small ghost hold" id="parentBtn">👨‍👩‍👧 家長（按住 2 秒）<span class="fill"></span></button></div>'
  );
  bindHold(document.getElementById('parentBtn'), parent);
}
function bindHold(el, fn){
  let t=null, fill=el.querySelector('.fill');
  const start = e => { e.preventDefault(); fill.style.transition='width 2s linear'; fill.style.width='100%'; t=setTimeout(fn,2000); };
  const end = () => { clearTimeout(t); fill.style.transition='none'; fill.style.width='0'; };
  el.addEventListener('touchstart', start, {passive:false}); el.addEventListener('mousedown', start);
  ['touchend','touchcancel','mouseup','mouseleave'].forEach(ev=>el.addEventListener(ev,end));
}

/* ---------- 學句子 ---------- */
let L = null;
A.lesson = id => {
  const s = sentById(id); if(!s) return home();
  const all = [...new Set([...s.t].filter(isHan))];
  const todo = all.filter(ch=>!known(ch));
  const chars = todo.slice(0, MAXNEW);
  L = {s, chars, all, left: todo.length - chars.length, idx:0, step:'try', miss:{}, knew:{}, tries:0, revealed:false, heard:false};
  readScreen();
};
function readScreen(){
  const s = L.s;
  render(
    '<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button><span class="sub">一齊讀</span><span style="width:84px"></span></div>'+
    '<div class="card">'+sentenceTiles(s.t,{done:L.all.filter(known)})+
      '<div class="row"><button class="btn sky" data-act="playSent">🔊 聽句子</button></div>'+
      (s.q? '<div class="qcard"><span>💬</span><span><b>家長問吓佢：</b>'+esc(s.q)+'</span>'+
        (s.qaudio? '<button class="btn small ghost" data-act="playQ">🔊</button>':'')+'</div>':'')+
    '</div>'+
    '<p class="sub">撳任何一個字都可以聽佢點讀'+(L.all.some(known)? '；綠色嘅字你已經識':'')+'</p>'+
    (L.left? '<p class="sub">呢句字比較多，今次先學 '+L.chars.length+' 個，其餘 '+L.left+' 個下次再學</p>':'')+
    '<div class="row"><button class="btn sky" data-act="swapLesson">🔀 換一句</button>'+
    (L.chars.length? '<button class="btn big ok" data-act="startChars">開始學 '+L.chars.length+' 個字 ➜</button>'
      : '<button class="btn big ok" data-act="toReadAll">全部字都識！自己讀 ➜</button>')+'</div>'
  );
  later(()=>highlightSentence(s), 300);
}
A.playSent = () => highlightSentence(L.s);
A.playQ = () => play(L.s.qaudio);
A.startChars = () => { L.idx=0; startChar(); };
A.toReadAll = () => readAllScreen();

function curCh(){ return L.chars[L.idx]; }
function startChar(){
  const ch = curCh();
  L.step = 'try'; L.tries = 0; L.revealed = false; L.heard = false;
  charScreen(true);
}
function stepDots(){
  const order = ['try','remember','trace','find'];
  const k = order.indexOf(L.step);
  return '<div class="steps">'+order.map((o,i)=>'<i class="'+(i<k?'ok':i===k?'on':'')+'"></i>').join('')+'</div>';
}
function header(noSent){
  if(noSent) return '<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button>'+
    '<span class="sub">第 '+(L.idx+1)+' / '+L.chars.length+' 個字</span>'+stepDots()+'</div>';
  return '<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button>'+
    '<span class="sub">第 '+(L.idx+1)+' / '+L.chars.length+' 個字</span>'+stepDots()+'</div>'+
    '<div class="mini">'+sentenceTiles(L.s.t,{cur:curCh(), done:L.chars.slice(0,L.idx)})+'</div>';
}
function charScreen(first){
  const ch = curCh(), d = C[ch];
  if(L.step==='try'){
    render(header()+
      '<div class="card">'+
        (L.revealed && d?
          '<div class="row" style="align-items:center;gap:40px"><div class="bigchar" style="font-size:min(200px,24vh)">'+esc(ch)+'</div><div class="emoji">'+d.e+'</div></div><div class="word">'+wordHtml(ch)+'</div>'
          : '<div class="bigchar">'+esc(ch)+'</div>')+
        (L.heard && S.showJp && d? '<div class="jp">'+d.jp+'</div>':'')+
        '<div class="prompt">'+(L.heard? '你讀啱咗嗎？' : '你識唔識讀？試吓讀出嚟 🗣️')+'</div>'+
        '<div class="row">'+
          (L.heard?
            '<button class="btn sky" data-act="hear">🔁 再聽</button>'+
            '<button class="btn ok" data-act="knew">⭐ 我讀啱咗！</button>'+
            '<button class="btn" data-act="toRemember">➜ 學吓佢</button>'
          :
            (d && (d.e||d.w) && !L.revealed? '<button class="btn purple" data-act="reveal">💡 俾個提示</button>':'')+
            '<button class="btn sky" data-act="hear">🔊 聽答案</button>')+
        '</div>'+
      '</div>');
    if(first) later(()=>play('p_try'), 250);
  } else if(L.step==='remember'){
    render(header()+
      '<div class="card">'+
        '<div class="row" style="align-items:center;gap:40px"><div class="bigchar" style="font-size:min(200px,24vh)">'+esc(ch)+'</div><div class="emoji">'+d.e+'</div></div>'+
        partsHtml(ch)+
        '<div class="hint">'+esc(d.h)+'</div>'+
        '<div class="word">'+wordHtml(ch)+'</div>'+
        '<div class="row"><button class="btn sky" data-act="hearHint">🔊 再聽</button>'+
        '<button class="btn ok" data-act="toTrace">✍️ 寫一寫 ➜</button></div>'+
      '</div>');
    later(()=>play('p_remember','h_'+ch,'w_'+ch), 250);
  } else if(L.step==='trace'){
    render(header()+
      '<div class="prompt">用手指跟住寫一次 ✍️</div>'+
      '<div class="trace-wrap"><div class="ghost">'+esc(ch)+'</div><canvas id="cv"></canvas></div>'+
      '<div class="row"><button class="btn ghost small" data-act="clearTrace">🧽 擦咗佢</button>'+
      '<button class="btn ok" data-act="toFind">寫好了 ➜</button></div>');
    setupCanvas();
    later(()=>play('p_trace'), 250);
  } else if(L.step==='find'){
    findScreen(ch, L.knew[ch] || (S.chars[ch] && S.chars[ch].box>=1) ? 3 : 2, ok=>{
      if(!ok) L.miss[ch]=true;
      nextChar();
    }, header(true));
  }
}
function wordHtml(ch){
  const d=C[ch]; if(!d) return '';
  return [...d.w].map(c=>c===ch?'<b>'+esc(c)+'</b>':esc(c)).join('');
}
function partsHtml(ch){
  const p = C[ch].parts;
  if(!p || p.length<2) return '';
  return '<div class="parts">'+p.map(x=>'<span class="p">'+esc(x)+'</span>').join('<span class="op">＋</span>')+
    '<span class="op">＝</span><span class="p" style="background:#FFE0B2;color:#E65100">'+esc(ch)+'</span></div>';
}
A.reveal = () => { L.revealed = true; charScreen(false); play('p_hint'); };
A.hear = () => { L.heard = true; charScreen(false); const w=wordAudio(curCh()); play(charAudio(curCh()), ...(w?[w]:[])); };
A.knew = () => {
  const ch = curCh(); L.knew[ch] = true; confetti(); play('p_skip');
  later(nextChar, 1400);
};
A.toRemember = () => { L.step = C[curCh()] ? 'remember' : 'trace'; charScreen(true); };
A.hearHint = () => { const ch=curCh(); play(...['h_'+ch, 'w_'+ch].filter(k=>D.aidx[k])); };
A.toTrace = () => { L.step='trace'; charScreen(true); };
A.toFind = () => { L.step='find'; charScreen(true); };
A.clearTrace = () => { const cv=document.getElementById('cv'); if(cv) cv.getContext('2d').clearRect(0,0,cv.width,cv.height); };

function setupCanvas(){
  const cv = document.getElementById('cv'); const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio||1;
  cv.width = r.width*dpr; cv.height = r.height*dpr;
  const g = cv.getContext('2d'); g.scale(dpr,dpr);
  g.lineCap='round'; g.lineJoin='round'; g.strokeStyle='#E65100'; g.lineWidth=Math.max(14, r.width/28);
  let drawing=false, last=null;
  const pos = e => { const b=cv.getBoundingClientRect(); return {x:e.clientX-b.left, y:e.clientY-b.top}; };
  cv.addEventListener('pointerdown', e=>{ e.preventDefault(); drawing=true; last=pos(e); cv.setPointerCapture(e.pointerId);
    g.beginPath(); g.arc(last.x,last.y,g.lineWidth/2,0,Math.PI*2); g.fillStyle='#E65100'; g.fill(); });
  cv.addEventListener('pointermove', e=>{ if(!drawing) return; const p=pos(e); g.beginPath(); g.moveTo(last.x,last.y); g.lineTo(p.x,p.y); g.stroke(); last=p; });
  const up = ()=>{ drawing=false; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

/* 搵字（提取練習）：答錯唔扣分，第二次錯就直接亮出答案（無錯學習） */
function findScreen(ch, n, done, head){
  const pool = shuffle([...new Set([
    ...(L? L.chars : []), ...learnedChars(), ...Object.keys(C)
  ])].filter(c=>c!==ch));
  const opts = shuffle([ch, ...pool.slice(0, n-1)]);
  let wrong = 0, finished = false;
  render((head||'')+
    '<div class="prompt">搵吓邊個係呢個字 👂</div>'+
    '<button class="btn sky" data-act="findAgain">🔊 再聽</button>'+
    '<div class="choices">'+opts.map(o=>'<div class="choice" data-act="pick" data-arg="'+esc(o)+'">'+esc(o)+'</div>').join('')+'</div>');
  later(()=>play('p_find', charAudio(ch)), 250);
  A.findAgain = () => play(charAudio(ch));
  A.pick = (o, el) => {
    if(finished || el.classList.contains('wrong')) return;
    if(o===ch){
      finished = true; el.classList.add('right'); confetti();
      play(praise());
      later(()=>done(wrong===0), 1700);
    } else {
      wrong++; el.classList.add('wrong');
      if(wrong>=2 || n===2){
        const right = [...$app.querySelectorAll('.choice')].find(x=>x.dataset.arg===ch);
        right.classList.add('show');
        play('p_again', charAudio(ch));
      } else play('p_again', charAudio(ch));
    }
  };
}
function nextChar(){
  L.idx++;
  if(L.idx < L.chars.length) startChar(); else readAllScreen();
}
function readAllScreen(){
  render(
    '<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button><span class="sub">最後一步</span><span style="width:84px"></span></div>'+
    '<div class="card">'+sentenceTiles(L.s.t)+
    '<div class="prompt">而家你自己讀一次成句 🗣️</div>'+
    '<div class="row"><button class="btn sky" data-act="playSent">🔊 聽一次</button>'+
    '<button class="btn big ok" data-act="finish">🎉 我讀完喇！</button></div></div>');
  later(()=>play('p_readall'), 300);
}
A.finish = () => {
  const now = Date.now();
  const rec = S.sents[L.s.id] || (S.sents[L.s.id] = {stars:0, times:0});
  rec.stars = Math.min(3, rec.stars+1); rec.times++;
  let newCount = 0;
  L.chars.forEach(ch=>{
    const c = cs(ch); c.seen++;
    if(L.miss[ch]) c.wrong++; else c.right++;
    if(L.knew[ch]){ if(c.box===0) newCount++; c.box = Math.max(c.box, 3); c.due = now + INTERVAL[c.box]*DAY - 4*3600000; }
    else if(c.box===0){ newCount++; c.box = 1; c.due = now + INTERVAL[1]*DAY - 4*3600000; }
    else if(L.miss[ch]){ c.box = 1; c.due = now + DAY - 4*3600000; }
  });
  const st = STICKERS[Math.floor(Math.random()*STICKERS.length)];
  S.stickers.push(st);
  S.log.push({t:now, id:L.s.id, n:L.chars.length, miss:Object.keys(L.miss).length});
  save();
  render(
    '<div class="celebrate">'+st+'</div>'+
    '<h1>好努力呀！</h1>'+
    '<p class="sub">你今日認真讀咗「'+esc(L.s.t)+'」<br>學咗 '+L.chars.length+' 個字'+(newCount? '，其中 '+newCount+' 個係新字':'')+'</p>'+
    '<div class="row"><button class="btn big" data-act="home">🏠 返主頁</button>'+
    '<button class="btn sky" data-act="lesson" data-arg="'+L.s.id+'">🔁 再讀多次</button></div>');
  confetti(); later(()=>play('p_done'), 300);
};

/* ---------- 溫習（間隔重溫） ---------- */
let R = null;
A.review = () => {
  let list = dueChars();
  if(!list.length){
    const l = learnedChars();
    if(!l.length){ toast('未有學過嘅字，先讀一句句子啦！'); return; }
    list = shuffle(l);
  }
  R = {list:list.slice(0,8), i:0, right:0};
  L = null;
  play('p_review');
  later(reviewItem, 1800);
};
function reviewHead(){
  return '<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button><span class="sub">溫習 '+(R.i+1)+' / '+R.list.length+'</span><span style="width:84px"></span></div>';
}
function reviewItem(){
  if(R.i >= R.list.length) return reviewDone();
  const ch = R.list[R.i];
  if(R.i % 2 === 0){
    findScreen(ch, 3, ok=>reviewResult(ch, ok), reviewHead());
  } else {
    R.heard = false; sayScreen(ch);
  }
}
function sayScreen(ch){
  render(reviewHead()+
    '<div class="card"><div class="bigchar">'+esc(ch)+'</div>'+
    '<div class="prompt">'+(R.heard? '你頭先讀啱咗嗎？':'你記得點讀嗎？試吓讀出嚟 🗣️')+'</div>'+
    '<div class="row">'+(R.heard?
      '<button class="btn sky" data-act="rHear">🔁 再聽</button>'+
      '<button class="btn ok" data-act="rYes">⭐ 我讀啱咗</button>'+
      '<button class="btn purple" data-act="rNo">🤔 未記得</button>'
      : '<button class="btn sky" data-act="rHear">🔊 聽答案</button>')+
    '</div></div>');
  if(!R.heard) later(()=>play('p_try'), 250);
  A.rHear = () => { R.heard = true; sayScreen(ch); play(charAudio(ch)); };
  A.rYes = () => { confetti(); play(praise()); later(()=>reviewResult(ch, true), 1500); };
  A.rNo = () => {
    // 唔扣分：即刻再睇一次記憶小秘密
    const d = C[ch];
    if(!d) return reviewResult(ch, false);
    render(reviewHead()+'<div class="card"><div class="row" style="align-items:center;gap:40px"><div class="bigchar" style="font-size:min(200px,24vh)">'+esc(ch)+'</div><div class="emoji">'+d.e+'</div></div>'+
      partsHtml(ch)+'<div class="hint">'+esc(d.h)+'</div><div class="word">'+wordHtml(ch)+'</div>'+
      '<button class="btn ok" data-act="rNext">記住咗 ➜</button></div>');
    play('c_'+ch, 'h_'+ch);
    A.rNext = () => reviewResult(ch, false);
  };
}
function reviewResult(ch, ok){
  const c = cs(ch), now = Date.now();
  c.seen++;
  if(ok){ c.right++; c.box = Math.min(5, c.box+1); }
  else { c.wrong++; c.box = 1; }
  c.due = now + INTERVAL[c.box]*DAY - 4*3600000;
  if(ok) R.right++;
  save(); R.i++; reviewItem();
}
function reviewDone(){
  S.log.push({t:Date.now(), review:R.list.length, right:R.right}); save();
  render('<div class="celebrate">🌈</div><h1>溫習完成！</h1>'+
    '<p class="sub">你溫咗 '+R.list.length+' 個字，每個都好認真咁諗過。</p>'+
    '<div class="row"><button class="btn big" data-act="home">🏠 返主頁</button></div>');
  confetti(); later(()=>play('p_good2'), 300);
}

/* ---------- 字寶箱 / 貼紙 ---------- */
A.box = () => {
  const l = learnedChars();
  render('<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button><span class="sub">我嘅字寶箱</span><span style="width:84px"></span></div>'+
    '<h2>你已經認識 '+l.length+' 個字 💎</h2>'+
    '<p class="sub">撳一個字聽吓佢點讀；顏色愈綠，代表記得愈熟</p>'+
    (l.length? '<div class="box">'+l.map(ch=>'<div class="tile lv'+S.chars[ch].box+'" data-act="boxSay" data-arg="'+esc(ch)+'">'+esc(ch)+jp(ch)+'</div>').join('')+'</div>'
      : '<p class="sub">讀完第一句句子，啲字就會走入嚟㗎！</p>'));
};
A.boxSay = ch => { const w=wordAudio(ch); play(charAudio(ch), ...(w?[w]:[])); };
A.stickers = () => {
  render('<div class="topbar"><button class="btn small ghost" data-act="home">🏠</button><span class="sub">我嘅貼紙</span><span style="width:84px"></span></div>'+
    '<h2>每讀完一句就有一張 🎁</h2><div class="card stickers">'+S.stickers.join(' ')+'</div>');
};

/* ---------- 家長 ---------- */
function parent(){
  stopAudio();
  const rows = Object.keys(S.chars).filter(ch=>S.chars[ch].seen).map(ch=>{
    const c=S.chars[ch]; const days=Math.max(0,Math.ceil((c.due-Date.now())/DAY));
    return '<tr><td style="font-size:30px;font-family:var(--hanzi)">'+esc(ch)+'</td><td>'+(C[ch]?C[ch].jp:'')+'</td><td>熟練度 '+c.box+'/5</td><td>✓'+c.right+' ✗'+c.wrong+'</td><td>'+(days? days+' 日後溫':'今日要溫')+'</td></tr>';
  }).join('');
  const recent = S.log.slice(-10).reverse().map(l=>{
    const d=new Date(l.t); const ds=(d.getMonth()+1)+'/'+d.getDate()+' '+d.getHours()+':'+String(d.getMinutes()).padStart(2,'0');
    return '<tr><td>'+ds+'</td><td>'+(l.review!==undefined? '溫習 '+l.review+' 字，第一次答啱 '+l.right : '讀句子 '+esc((sentById(l.id)||{}).t||l.id)+'，'+l.n+' 字，要再諗嘅 '+l.miss)+'</td></tr>';
  }).join('');
  render('<div class="topbar"><button class="btn small ghost" data-act="home">🏠 返主頁</button><span class="sub">家長設定</span><span style="width:84px"></span></div>'+
  '<div class="card parent">'+
    '<label>小朋友名稱（只存喺呢部 iPad）</label><input id="pName" value="'+esc(S.name)+'">'+
    '<label><input type="checkbox" id="pJp" style="width:auto" '+(S.showJp?'checked':'')+'> 顯示粵拼（家長參考用）</label>'+
    '<div class="row" style="justify-content:flex-start"><button class="btn small" data-act="pSave">儲存</button>'+
    '<button class="btn small sky" data-act="pVoice">測試系統廣東話聲（自訂句子用）</button></div>'+
    '<p id="voiceInfo"></p>'+
    '<label>最近紀錄</label><table>'+(recent||'<tr><td>未有紀錄</td></tr>')+'</table>'+
    '<label>每個字嘅進度</label><table>'+(rows||'<tr><td>未有紀錄</td></tr>')+'</table>'+
    '<label>加自訂句子（例如學校書本嘅句子；會用 iPad 系統聲音讀）</label>'+
    '<input id="cText" placeholder="例如：我喜歡畫畫。"><input id="cQ" placeholder="（可選）問小朋友嘅問題" style="margin-top:8px">'+
    '<div class="row" style="justify-content:flex-start;margin-top:8px"><button class="btn small ok" data-act="cAdd">加入</button></div>'+
    S.custom.map((c,i)=>'<div>'+esc(c.t)+' <button class="btn small ghost" data-act="cDel" data-arg="'+i+'">刪除</button></div>').join('')+
    '<label>佢已經識嘅字（一撳就標記成「已識」，之後學句子會自動跳過）</label>'+
    '<div class="row" style="justify-content:flex-start">'+[1,2,3,4].map(l=>'<button class="btn small ghost" data-act="markLv" data-arg="'+l+'">'+LEVELS[l]+'（'+Object.values(C).filter(c=>c.lv===l).length+' 字）</button>').join('')+'</div>'+
    '<label>或者逐個字打入（例如：天地人你我他）</label><input id="knownTxt"><div class="row" style="justify-content:flex-start;margin-top:8px"><button class="btn small ok" data-act="markTxt">標記已識</button></div>'+
    '<label>備份 / 還原進度</label>'+
    '<div class="row" style="justify-content:flex-start"><button class="btn small sky" data-act="pExport">複製備份碼</button>'+
    '<button class="btn small purple" data-act="pImport">貼上還原</button>'+
    '<button class="btn small pink" data-act="pReset">清除全部進度</button></div>'+
    '<textarea id="pData" rows="3" placeholder="備份碼"></textarea>'+
    '<p style="color:#8D6E63">建議用法：每次 5 至 10 分鐘、一句句子就夠，佢仲有興趣嗰陣就停。溫習會按「隔 1、2、4、7、14 日」自動安排。</p>'+
  '</div>');
}
function markKnown(list){
  const now = Date.now(); let n=0;
  list.forEach(ch=>{ if(!isHan(ch)) return; const c = cs(ch); if(c.box<4){ c.box = 4; c.due = now + INTERVAL[4]*DAY; n++; } });
  save(); toast('已標記 '+n+' 個字'); parent();
}
A.markLv = lv => { if(confirm('將「'+LEVELS[lv]+'」全部字標記做已識？')) markKnown(Object.keys(C).filter(ch=>C[ch].lv===+lv)); };
A.markTxt = () => markKnown([...new Set([...document.getElementById('knownTxt').value])]);
A.pSave = () => { S.name = document.getElementById('pName').value.trim() || '小朋友'; S.showJp = document.getElementById('pJp').checked; save(); toast('已儲存'); };
A.pVoice = () => {
  pickVoice();
  const info = document.getElementById('voiceInfo');
  info.textContent = zhVoice ? '搵到廣東話聲：'+zhVoice.name+'（'+zhVoice.lang+'）' : '搵唔到廣東話（zh-HK）系統聲；自訂句子可能會用普通話或者冇聲。內置 12 句唔受影響。';
  stopAudio(); const t=playToken; tts('我哋一齊讀句子', t);
};
A.cAdd = () => {
  const t = document.getElementById('cText').value.trim(), q = document.getElementById('cQ').value.trim();
  if(![...t].some(isHan)){ toast('請輸入中文句子'); return; }
  S.custom.push({t, q}); save(); parent(); toast('已加入');
};
A.cDel = i => { if(confirm('刪除呢句？')){ S.custom.splice(+i,1); save(); parent(); } };
A.pExport = () => {
  const s = JSON.stringify(S); const ta = document.getElementById('pData'); ta.value = s;
  ta.select(); try{ navigator.clipboard.writeText(s).then(()=>toast('已複製，可以貼去備忘錄保存')); }catch(e){ document.execCommand('copy'); toast('已複製'); }
};
A.pImport = () => {
  try{ const v = JSON.parse(document.getElementById('pData').value); if(!v || !v.chars) throw 0; S = Object.assign(blank(), v); save(); toast('已還原'); parent(); }
  catch(e){ toast('備份碼唔啱，請再貼一次'); }
};
A.pReset = () => { if(confirm('真係清除全部學習進度？（冇得還原）')){ const n=S.name; S=blank(); S.name=n; save(); parent(); toast('已清除'); } };

/* ---------- 開始 ---------- */
if('serviceWorker' in navigator && location.protocol==='https:'){
  navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
}
// 預先載入常用提示聲
['p_try','p_find','p_again','p_good1','p_good2','p_good3'].forEach(k=>getBuf(k).catch(()=>{}));
home();
})();
