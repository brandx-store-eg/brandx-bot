'use strict';
// BRAND X assistant demo: a public chat page that answers with the same system prompt,
// the same live catalog and the same Gemini call the Instagram DM bot uses.
// Nothing here talks to Meta/Instagram: no Graph API call, no DM send, no app change.
const crypto = require('crypto');

const SESSION_TTL = 3 * 3600e3;
const MAX_TURNS = 8;
const MAX_MSG = 500;
const RATE_WINDOW = 10 * 60e3;
const RATE_LIMIT = 25;        // per visitor per window
const GLOBAL_WINDOW = 60 * 60e3;
const GLOBAL_LIMIT = 400;     // whole demo per hour, keeps the free Gemini quota safe

const sessions = new Map();   // sid -> { history, last, greeted, times }
let globalTimes = [];

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function getSession(sid) {
  const now = Date.now();
  let s = sessions.get(sid);
  if (!s || now - s.last > SESSION_TTL) {
    s = { history: [], last: now, greeted: false, times: [] };
    sessions.set(sid, s);
  }
  s.last = now;
  return s;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.last > SESSION_TTL) sessions.delete(k);
  globalTimes = globalTimes.filter(t => now - t < GLOBAL_WINDOW);
}, 600e3).unref();

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex',
  });
  res.end(body);
}

function sendHtml(res, html) {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex',
  });
  res.end(html);
}

function fallbackText() {
  return 'معلش حصلت مشكلة عندي دلوقتي. جرب تبعت الرسالة تاني بعد لحظة.';
}

async function handleChat(req, res, deps) {
  const chunks = [];
  let size = 0;
  req.on('data', d => { size += d.length; if (size > 8e3) req.destroy(); else chunks.push(d); });
  req.on('end', async () => {
    let payload = {};
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (_) { return sendJson(res, 400, { error: 'bad' }); }
    const message = typeof payload.message === 'string' ? payload.message.trim() : '';
    if (!message) return sendJson(res, 400, { error: 'empty' });
    if (message.length > MAX_MSG) return sendJson(res, 400, { error: 'long' });

    const now = Date.now();
    globalTimes = globalTimes.filter(t => now - t < GLOBAL_WINDOW);
    if (globalTimes.length >= GLOBAL_LIMIT) return sendJson(res, 429, { error: 'busy' });
    globalTimes.push(now);

    let sid = typeof payload.sid === 'string' && /^[a-f0-9]{8,40}$/i.test(payload.sid) ? payload.sid : crypto.randomBytes(12).toString('hex');
    const s = getSession(sid);
    s.times = s.times.filter(t => now - t < RATE_WINDOW);
    if (s.times.length >= RATE_LIMIT) return sendJson(res, 429, { error: 'rate' });
    s.times.push(now);

    s.history.push({ role: 'user', text: message.slice(0, 1000) });
    s.history = s.history.slice(-MAX_TURNS);
    while (s.history.length && s.history[0].role !== 'user') s.history.shift();

    let answer;
    try {
      answer = await deps.askGemini(s.history);
    } catch (e) {
      console.error('demo gemini error: ' + e.message);
      s.history.pop();
      return sendJson(res, 200, { reply: fallbackText(), sid });
    }
    s.history.push({ role: 'model', text: answer });

    const disclosure = process.env.BOT_DISCLOSURE || '';
    const out = (!s.greeted && disclosure) ? disclosure + '\n\n' + answer : answer;
    s.greeted = true;
    return sendJson(res, 200, { reply: out, sid });
  });
}

function handle(req, res, u, deps) {
  const p = u.pathname;
  if (p === '/demo' || p === '/demo/') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return sendHtml(res, page());
  }
  if (p === '/demo/api/chat') {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    return handleChat(req, res, deps).catch(e => {
      console.error('demo handler: ' + e.message);
      try { sendJson(res, 500, { error: 'fail' }); } catch (_) {}
    });
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
}

function page() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0a0a0a">
<title>BRAND X — مساعد المتجر (نسخة تجريبية)</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&family=Anton&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#f2f2ee;color:#0a0a0a;font-family:Cairo,"Segoe UI",Tahoma,Arial,sans-serif;display:flex;flex-direction:column;height:100vh;height:100dvh;overflow:hidden;-webkit-font-smoothing:antialiased}
.top{flex:0 0 auto;position:sticky;top:0;z-index:5;background:#0a0a0a;color:#fff;display:flex;align-items:center;gap:9px;padding:13px 16px;padding-top:calc(13px + env(safe-area-inset-top))}
.brand{font-family:Anton,Cairo,Impact,"Arial Narrow",sans-serif;font-size:21px;letter-spacing:.6px;line-height:1}
.brand .x{color:#d4ff2a}
.sub{font-size:11.5px;color:#b9b9b2;line-height:1}
.badge{margin-inline-start:auto;font-size:10.5px;font-weight:700;color:#0a0a0a;background:#d4ff2a;border-radius:999px;padding:5px 10px;white-space:nowrap}
.note{flex:0 0 auto;font-size:11.5px;line-height:1.75;color:#55554f;background:#e8e8e0;border-bottom:1px solid #dcdcd2;padding:9px 16px}
.chat{flex:1 1 auto;min-height:0;overflow-y:auto;padding:16px 14px 6px;display:flex;flex-direction:column;gap:10px}
.row{display:flex;gap:8px;align-items:flex-end;max-width:100%}
.row.bot{justify-content:flex-start}
.row.user{justify-content:flex-end}
.avatar{flex:0 0 auto;width:26px;height:26px;border-radius:50%;background:#0a0a0a;color:#d4ff2a;font-family:Anton,Cairo,sans-serif;font-size:13px;display:flex;align-items:center;justify-content:center;margin-bottom:2px}
.bubble{max-width:79%;padding:10px 13px;border-radius:16px;font-size:14.5px;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere}
.row.bot .bubble{background:#fff;border:1px solid #e3e3d9;border-top-right-radius:5px}
.row.user .bubble{background:#0a0a0a;color:#fff;border-top-left-radius:5px}
.bubble a{color:#0a0a0a;font-weight:700;text-decoration:underline;text-decoration-color:#d4ff2a;text-decoration-thickness:2px;text-underline-offset:3px}
.row.user .bubble a{color:#fff}
.typing{display:inline-flex;gap:4px;align-items:center;height:20px}
.typing i{width:6px;height:6px;border-radius:50%;background:#a3a39a;animation:bl 1.2s infinite}
.typing i:nth-child(2){animation-delay:.18s}
.typing i:nth-child(3){animation-delay:.36s}
@keyframes bl{0%,80%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-2px)}}
.chips{flex:0 0 auto;display:flex;gap:8px;overflow-x:auto;padding:8px 14px 2px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;font-family:inherit;font-size:12.5px;background:#fff;border:1px solid #dcdcd2;color:#0a0a0a;border-radius:999px;padding:8px 14px;cursor:pointer}
.chip:active{background:#d4ff2a;border-color:#d4ff2a}
.composer{flex:0 0 auto;position:relative;display:flex;gap:8px;align-items:center;padding:10px 14px;padding-bottom:calc(10px + env(safe-area-inset-bottom));background:#f2f2ee;border-top:1px solid #e1e1d7}
.composer input{flex:1 1 auto;min-width:0;font-family:inherit;font-size:15px;color:#0a0a0a;padding:13px 15px;border-radius:14px;border:1px solid #d8d8ce;background:#fff;outline:none}
.composer input:focus{border-color:#0a0a0a}
.composer button{flex:0 0 auto;width:48px;height:48px;border-radius:14px;border:0;background:#0a0a0a;color:#d4ff2a;font-size:19px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}
.composer button:disabled{opacity:.45}
.notice{flex:0 0 auto;font-size:10.5px;line-height:1.7;color:#7a7a72;padding:2px 16px 6px;background:#f2f2ee;text-align:center}
.foot{flex:0 0 auto;font-size:10.5px;color:#8a8a82;text-align:center;padding:0 16px 8px;background:#f2f2ee}
</style>
</head>
<body>
<header class="top">
  <div class="brand">BRAND <span class="x">X</span></div>
  <div class="sub">مساعد المتجر</div>
  <span class="badge">نسخة تجريبية</span>
</header>
<div class="note">دي نسخة تجريبية بتوضح شكل مساعد BRAND X وإزاي هيرد على عملاء إنستجرام. بيقرأ نفس المنتجات والأسعار والمخزون الحقيقي، ومش متوصل بإنستجرام.</div>
<main class="chat" id="chat">
  <div class="row bot"><div class="avatar">X</div><div class="bubble">أهلاً بيك في BRAND X 👋\nاسألني عن أي قطعة أو سعر أو مقاس، أو قولّي لو عايز تطلب.</div></div>
</main>
<div class="chips" id="chips">
  <button type="button" class="chip" data-q="عندكم إيه؟">عندكم إيه؟</button>
  <button type="button" class="chip" data-q="الهودي بكام؟">الهودي بكام؟</button>
  <button type="button" class="chip" data-q="مقاس L متوفر؟">مقاس L متوفر؟</button>
  <button type="button" class="chip" data-q="عايز أطلب">عايز أطلب</button>
</div>
<div class="notice">للتجربة فقط: ماتكتبش اسم أو رقم تليفون أو عنوان حقيقي. الرسايل بتتبعت لـ Gemini من Google عشان تتولد الردود.</div>
<form class="composer" id="form">
  <input id="input" type="text" autocomplete="off" enterkeyhint="send" maxlength="500" placeholder="اكتب رسالتك...">
  <button id="send" type="submit" aria-label="إرسال">&#10148;</button>
</form>
<div class="foot">BRAND X — تجربة مساعد المتجر</div>
<script>
(function () {
  var chat = document.getElementById('chat');
  var form = document.getElementById('form');
  var input = document.getElementById('input');
  var send = document.getElementById('send');
  var chips = document.getElementById('chips');
  var sid = null;
  var busy = false;

  function linkify(text) {
    var frag = document.createDocumentFragment();
    var re = /(https?:\\/\\/[^\\s]+)/g;
    var last = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      var a = document.createElement('a');
      a.href = m[1];
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = m[1];
      frag.appendChild(a);
      last = m.index + m[1].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }

  function bottom() {
    chat.scrollTop = chat.scrollHeight;
  }

  function addMsg(who, text) {
    var row = document.createElement('div');
    row.className = 'row ' + who;
    if (who === 'bot') {
      var av = document.createElement('div');
      av.className = 'avatar';
      av.textContent = 'X';
      row.appendChild(av);
    }
    var b = document.createElement('div');
    b.className = 'bubble';
    if (who === 'bot' && text.indexOf('http') !== -1) b.appendChild(linkify(text));
    else b.textContent = text;
    row.appendChild(b);
    chat.appendChild(row);
    bottom();
  }

  function showTyping() {
    var row = document.createElement('div');
    row.className = 'row bot';
    row.id = 'typing';
    var av = document.createElement('div');
    av.className = 'avatar';
    av.textContent = 'X';
    var b = document.createElement('div');
    b.className = 'bubble';
    b.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    row.appendChild(av);
    row.appendChild(b);
    chat.appendChild(row);
    bottom();
  }

  function hideTyping() {
    var t = document.getElementById('typing');
    if (t && t.parentNode) t.parentNode.removeChild(t);
  }

  function fail() {
    addMsg('bot', 'معلش حصلت مشكلة عندي دلوقتي. جرب تاني بعد لحظة.');
  }

  function ask(text) {
    if (busy || !text) return;
    busy = true;
    send.disabled = true;
    addMsg('user', text);
    showTyping();
    var body = { message: text };
    if (sid) body.sid = sid;
    fetch('/demo/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; }).catch(function () { return { ok: false, j: {} }; });
    }).then(function (res) {
      hideTyping();
      var j = res.j || {};
      if (j.sid) sid = j.sid;
      if (res.ok && j.reply) addMsg('bot', j.reply);
      else if (j.error === 'rate') addMsg('bot', 'معلش، بعتّ رسائل كتير في وقت قصير. استنى دقيقة وجرب تاني.');
      else if (j.error === 'busy') addMsg('bot', 'المساعد مشغول دلوقتي. جرب تاني بعد شوية.');
      else if (j.error === 'long') addMsg('bot', 'الرسالة طويلة شوية. اختصرها وجرب تاني.');
      else fail();
    }).catch(function () {
      hideTyping();
      fail();
    }).then(function () {
      busy = false;
      send.disabled = false;
      if (window.matchMedia && window.matchMedia('(min-width: 640px)').matches) input.focus();
      bottom();
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = input.value.trim();
    if (!v) return;
    input.value = '';
    ask(v);
  });

  chips.addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== chips && !(el.className && String(el.className).indexOf('chip') !== -1)) el = el.parentNode;
    if (!el || el === chips) return;
    ask(el.getAttribute('data-q') || el.textContent);
  });

  window.addEventListener('resize', bottom);
  window.addEventListener('load', bottom);
  bottom();
})();
</script>
</body>
</html>`;
}

module.exports = { handle };
