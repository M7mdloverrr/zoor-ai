'use strict';
// ================= rendering helpers =================
marked.setOptions({ gfm: true, breaks: true });
const IC = {
  copy: '<svg viewBox="0 0 24 24"><path d="M8 3h11a2 2 0 012 2v11h-2V5H8zM5 7h10a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V9a2 2 0 012-2zm0 2v10h10V9z"/></svg>',
  speak: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4zm12.5 3a4.5 4.5 0 00-2.5-4v8a4.5 4.5 0 002.5-4zM14 3.2v2.1a7 7 0 010 13.4v2.1a9 9 0 000-17.6z"/></svg>',
  regen: '<svg viewBox="0 0 24 24"><path d="M17.7 6.3A8 8 0 104 12h2a6 6 0 111.8 4.3L10 14H4v6l2.3-2.3A8 8 0 1017.7 6.3z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 00-2.4 1.2l-6.8-3.4a3 3 0 000-1.6l6.8-3.4A3 3 0 1015 7l-6.8 3.4a3 3 0 100 3.2L15 17a3 3 0 103-1z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M6 10a2 2 0 110 4 2 2 0 010-4zm6 0a2 2 0 110 4 2 2 0 010-4zm6 0a2 2 0 110 4 2 2 0 010-4z"/></svg>'
};
function renderMd(src, streaming) {
  let s = String(src || '');
  // collapse <think> blocks
  const thinks = [];
  s = s.replace(/<think>([\s\S]*?)(<\/think>|$)/g, (m, a, end) => { thinks.push({ a, open: !end }); return '' });
  let html = DOMPurify.sanitize(marked.parse(s));
  const th = thinks.map(x => `<details class="think" ${x.open ? 'open' : ''}><summary>${x.open ? t('thinking') : t('thought')}</summary>${esc(x.a).replace(/\n/g, '<br>')}</details>`).join('');
  return th + html + (streaming ? '<span class="cursor"></span>' : '');
}
function decorate(el) {
  $$('pre', el).forEach(pre => {
    if (pre.dataset.d) return; pre.dataset.d = 1;
    const code = $('code', pre); if (!code) return;
    const lang = (code.className.match(/language-([\w-]+)/) || [])[1] || '';
    try { if (lang && hljs.getLanguage(lang)) hljs.highlightElement(code); else hljs.highlightElement(code) } catch {}
    const bar = document.createElement('div'); bar.className = 'cbar';
    const runnable = /^(sh|bash|shell|zsh)$/.test(lang) ? 'sh' : /^(html)$/.test(lang) ? 'html' : /^(py|python)$/.test(lang) ? 'py' : /^(js|javascript)$/.test(lang) ? 'js' : '';
    bar.innerHTML = `<span>${esc(lang || 'code')}</span><span>${runnable ? `<button data-a="run">▶ ${t('run')}</button>` : ''}<button data-a="copy">${t('copy')}</button></span>`;
    pre.prepend(bar);
    bar.onclick = ev => {
      const a = ev.target.dataset.a; const txt = code.textContent;
      if (a === 'copy') { N.copy(txt); haptic(); toast(t('copied')) }
      if (a === 'run') runSnippet(runnable, txt);
    };
  });
  $$('a', el).forEach(a => { a.onclick = ev => { ev.preventDefault(); N.openUrl(a.href) } });
}
async function runSnippet(kind, code) {
  if (kind === 'html') { const p = `workspace/scratch/preview.html`; N.fsWrite(p, code); return Pages.preview(N.fsAbs(p), 'HTML') }
  const cmd = kind === 'py' ? `command -v python3 >/dev/null || apk add -q python3; python3 - <<'ZOR_EOF'\n${code}\nZOR_EOF` : kind === 'js' ? `command -v node >/dev/null || apk add -q nodejs; node - <<'ZOR_EOF'\n${code}\nZOR_EOF` : code;
  Pages.terminal(cmd);
}

// ================= state =================
let chat = null, busy = false, attachments = [], forced = null;
const mainEl = $('#msgs'), scroller = $('#scroll');
let stick = true;
scroller.addEventListener('scroll', () => { const d = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight; stick = d < 80; $('#toBottom').classList.toggle('hidden', d < 300) }, { passive: true });
$('#toBottom').onclick = () => { scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }) };
const toEnd = (force) => { if (stick || force) scroller.scrollTop = scroller.scrollHeight };

// ================= message views =================
function userEl(m) {
  const d = document.createElement('div'); d.className = 'msg user'; d.dataset.id = m.id;
  let h = '';
  if (m.images?.length) h += `<div class="uimgs">${m.images.map(p => `<img src="${p.startsWith('data:') ? p : 'file://' + N.fsAbs(p)}">`).join('')}</div>`;
  if (m.files?.length) h += m.files.map(f => `<div class="fchip">📄 ${esc(f.name)}</div>`).join('');
  h += `<div class="bubble" dir="auto">${esc(m.text)}</div>`;
  d.innerHTML = h;
  longPress(d.querySelector('.bubble'), () => sheet([
    { i: '⧉', l: t('copy'), f: () => { N.copy(m.text); toast(t('copied')) } },
    { i: '✎', l: t('edit'), f: () => editUser(m) }
  ]));
  return d;
}
function aiShell(m) {
  const d = document.createElement('div'); d.className = 'msg ai'; d.dataset.id = m.id;
  d.innerHTML = `<div class="av"><img src="icon.png" alt=""></div><div class="body"><div class="segs"></div><div class="acts"></div></div>`;
  return d;
}
function cardEl(c) {
  const d = document.createElement('div'); d.className = 'card';
  const abs = c.path ? 'file://' + N.fsAbs(c.path) : '';
  if (c.type === 'image') {
    d.innerHTML = `<div class="media"><img src="${abs}"></div><div class="cb" style="padding-top:12px"><button class="btn" data-a="save">⤓ ${t('saveGallery')}</button><button class="btn" data-a="vid">🎬 ${t('makeVideo')}</button><button class="btn" data-a="share">${t('share')}</button></div>`;
    $('img', d).onload = () => toEnd();
    $('img', d).onclick = () => Pages.viewMedia(c.path);
  } else if (c.type === 'video') {
    d.innerHTML = `<div class="media"><video src="${abs}" controls playsinline loop autoplay muted></video></div><div class="cb" style="padding-top:12px"><button class="btn" data-a="save">⤓ ${t('saveGallery')}</button><small style="color:var(--tx3);font-size:12px">${esc(c.note || t('videoNote'))}</small></div>`;
  } else if (c.type === 'site') {
    const meta = jparse(N.fsRead(`workspace/sites/${c.slug}/zor.json`), {});
    const url = c.url || meta.url;
    d.innerHTML = `<div class="ch"><div class="logo-mini" style="width:36px;height:36px;border-radius:10px;display:grid;place-items:center"></div><b>${esc(c.slug)}<br><small>${t('site')} · index.html</small></b></div>
      ${url ? `<div class="livelink" data-a="open">● ${esc(url)}</div>` : ''}
      <div class="cb" style="padding-top:12px"><button class="btn prim" data-a="pv">${t('preview')}</button><button class="btn" data-a="dep">${url ? '↻ ' : '🚀 '}${t('deploy')}</button>${meta.repo ? '<button class="btn" data-a="repo">GitHub</button>' : ''}<button class="btn" data-a="files">${t('files')}</button></div>`;
    d.update = r => { if (r && r.url) { c.url = r.url; const n = cardEl(c); d.replaceWith(n); saveChat() } };
  }
  d.onclick = async ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; haptic();
    if (a === 'save') { const ok = N.saveToGallery(c.path, c.type === 'video' ? 'video/mp4' : 'image/jpeg'); toast(ok ? t('savedGallery') : t('failed')) }
    if (a === 'share') N.share(c.prompt || '', N.fsAbs(c.path));
    if (a === 'vid') send(c.prompt || t('makeVideo'), [], { forced: 'video', image: c.path })
    if (a === 'pv') Pages.preview(N.fsAbs(`workspace/sites/${c.slug}/index.html`), c.slug);
    if (a === 'open') N.openUrl(c.url || jparse(N.fsRead(`workspace/sites/${c.slug}/zor.json`), {}).url);
    if (a === 'repo') N.openUrl(jparse(N.fsRead(`workspace/sites/${c.slug}/zor.json`), {}).repo);
    if (a === 'files') Pages.files(`workspace/sites/${c.slug}`);
    if (a === 'dep') {
      ev.target.disabled = true; ev.target.textContent = t('deploying');
      try { const r = await deployProject(c.slug); if (r.queued) toast(t('needOnline'), 4000); else { d.update(r) } }
      catch (e) { toast(e.message, 4000); if (/GitHub or Vercel|GitHub oder Vercel|GitHub أو Vercel/.test(e.message)) Pages.integrations() }
      ev.target.disabled = false;
    }
  };
  return d;
}
const TOOL_ICON = { web_search: '🔎', open_url: '🌐', wikipedia: '📚', weather: '⛅', currency: '💱', calculator: '🧮', clock: '🕒', remember: '🧠', forget: '🧠', write_file: '📝', read_file: '📄', list_files: '📁', run_linux: '›_', generate_image: '🎨', generate_video: '🎬', build_website: '🧱', deploy_project: '🚀', deploy: '🚀', github: '🐙', phone: '📱' };
function stepEl(s) {
  const d = document.createElement('div'); d.className = 'step' + (s.st === 'ok' ? ' ok' : s.st === 'bad' ? ' bad' : '');
  d.innerHTML = `<div class="sp"></div><details><summary>${TOOL_ICON[s.name] || '⚙'} <span class="sl">${esc(s.label || s.name)}</span></summary>${s.out ? `<pre>${esc(String(s.out).slice(0, 3000))}</pre>` : ''}</details><div class="bar" style="width:46px;margin:0;${s.p ? '' : 'display:none'}"><i style="width:${(s.p || 0) * 100}%"></i></div>`;
  return d;
}
function renderAi(m, el) {
  const box = $('.segs', el); box.innerHTML = '';
  for (const s of m.segs) {
    if (s.k === 'text') { const x = document.createElement('div'); x.className = 'md'; x.dir = 'auto'; x.innerHTML = renderMd(s.t); decorate(x); box.append(x) }
    else if (s.k === 'step') box.append(stepEl(s));
    else if (s.k === 'card') box.append(cardEl(s.c));
    else if (s.k === 'err') { const x = document.createElement('div'); x.className = 'err'; x.textContent = '⚠ ' + s.t; box.append(x) }
  }
  finishActs(m, el);
}
function finishActs(m, el) {
  el.classList.add('fin');
  const acts = $('.acts', el);
  const meta = m.meta ? `${(m.meta.ms / 1000).toFixed(1)}s · ${m.meta.cps || 0} ${t('tokS')} · ${esc(m.meta.model || '')}` : '';
  acts.innerHTML = `<button data-a="copy">${IC.copy}</button><button data-a="speak">${IC.speak}</button><button data-a="regen">${IC.regen}</button><button data-a="share">${IC.share}</button><span class="meta">${meta}</span>`;
  acts.onclick = ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; haptic();
    const txt = m.segs.filter(s => s.k === 'text').map(s => s.t.replace(/<think>[\s\S]*?<\/think>/g, '')).join('\n\n').trim();
    if (a === 'copy') { N.copy(txt); toast(t('copied')) }
    if (a === 'speak') Voice.speakText(txt);
    if (a === 'share') N.share(txt, null);
    if (a === 'regen') regenerate(m);
  };
  if (m.fups?.length) {
    const f = document.createElement('div'); f.className = 'fups';
    f.innerHTML = m.fups.map(x => `<button class="fup">${esc(x)}</button>`).join('');
    f.onclick = ev => { const b = ev.target.closest('.fup'); if (b) { $('#input').value = b.textContent; sendFromInput() } };
    $('.body', el).append(f);
  }
}
function noticeEl(m) { const d = document.createElement('div'); d.className = 'notice'; d.textContent = m.text; return d }

function liveView(m, el) {
  const box = $('.segs', el);
  let seg = null, segEl = null, shown = 0, target = '', raf = 0, lastLen = 0, lastRender = 0;
  const ensureSeg = () => {
    if (!seg) { seg = { k: 'text', t: '' }; m.segs.push(seg); segEl = document.createElement('div'); segEl.className = 'md'; segEl.dir = 'auto'; box.append(segEl); shown = 0 }
  };
  const dots = document.createElement('div'); dots.className = 'typing-dots'; dots.innerHTML = '<i></i><i></i><i></i>'; box.append(dots);
  const rmDots = () => dots.remove();
  const frame = () => {
    raf = 0; if (!seg) return;
    const diff = target.length - shown;
    if (diff > 0) {
      const sp = S.typing === 'instant' ? diff : S.typing === 'smooth' ? Math.max(1, Math.ceil(diff / 14)) : Math.max(3, Math.ceil(diff / 5));
      shown = Math.min(target.length, shown + sp);
    }
    const now = performance.now();
    if (shown !== lastLen && (now - lastRender > 33 || shown === target.length)) {
      lastLen = shown; lastRender = now;
      segEl.innerHTML = renderMd(target.slice(0, shown), true);
      if (S.hapticStream) haptic('tick');
      toEnd();
    }
    if (shown < target.length) raf = requestAnimationFrame(frame);
  };
  const v = {
    stream(all, toolPending) { rmDots(); ensureSeg(); target = all; seg.t = all; if (Assist.ask && !Voice.on) try { N.assistReply(all, false) } catch {} if (Voice.on && m.segs.filter(x => x.k === 'text').length === 1) { Voice.feed(all, false); $('#vText').textContent = all.replace(/```[\s\S]*?(```|$)/g, ' ').slice(-220) } if (!raf) raf = requestAnimationFrame(frame); if (toolPending) v.status(t('working')) },
    commitText(txt, r) {
      rmDots();
      txt = (txt || '').trim();
      if (!txt) { if (seg && !seg.t.trim()) { m.segs.splice(m.segs.indexOf(seg), 1); segEl.remove() } seg = null; return }
      ensureSeg(); seg.t = txt; target = txt; shown = txt.length;
      cancelAnimationFrame(raf); raf = 0;
      segEl.innerHTML = renderMd(txt, false); decorate(segEl); toEnd();
      seg = null;
    },
    text(s) { v.newSegment(); v.commitText(s) },
    newSegment() { if (seg) v.commitText(seg.t); seg = null; box.append(dots) },
    status(s) { const st = $('.stline', box) || Object.assign(document.createElement('div'), { className: 'stline', style: 'font-size:13px;color:var(--tx3)' }); st.textContent = s; if (s) box.append(st); else st.remove() },
    step(name, label) {
      rmDots(); if (seg) v.commitText(seg.t);
      const s = { k: 'step', name, label: label ? `${name.replace(/_/g, ' ')} · ${String(label).slice(0, 60)}` : name.replace(/_/g, ' '), st: 'run' };
      m.segs.push(s); let e = stepEl(s); box.append(e); toEnd(); haptic();
      const re = () => { const n = stepEl(s); e.replaceWith(n); e = n };
      const l0 = s.label;
      return { ok(out) { s.st = 'ok'; s.label = l0; if (out) s.out = out; s.p = 0; re(); haptic('success') }, fail(err) { s.st = 'bad'; s.out = err; s.p = 0; re(); haptic('error') }, progress(p) { s.p = p; const b = $('.bar', e); if (b) { b.style.display = ''; $('i', b).style.width = (p * 100) + '%' } }, label(l) { s.label = l; const x = $('.sl', e); if (x) x.textContent = l } };
    },
    card(c) { rmDots(); if (seg) v.commitText(seg.t); const s = { k: 'card', c }; m.segs.push(s); const e = cardEl(c); box.append(e); toEnd(); return e },
    error(msg) { rmDots(); m.segs.push({ k: 'err', t: msg }); const x = document.createElement('div'); x.className = 'err'; x.textContent = '⚠ ' + msg; box.append(x); toEnd() },
    askPerm(tool, args) {
      return new Promise(res => {
        rmDots();
        const d = document.createElement('div'); d.className = 'perm';
        d.innerHTML = `<p>${t('askPerm')} <b>${TOOL_ICON[tool.name] || ''} ${esc(tool.name.replace(/_/g, ' '))}</b><br><small style="color:var(--tx2)">${esc(JSON.stringify(args).slice(0, 200))}</small></p><div class="cb" style="display:flex;gap:8px"><button class="btn acc" data-v="1">${t('allow')}</button><button class="btn" data-v="2">${t('permAllow')} · ∞</button><button class="btn red" data-v="0">${t('deny')}</button></div>`;
        box.append(d); toEnd(true); haptic('warn');
        d.onclick = ev => { const b = ev.target.closest('[data-v]'); if (!b) return; const val = b.dataset.v; if (val === '2') { S.perms[tool.g] = 'allow'; saveS() } d.remove(); res(val !== '0') };
      });
    },
    finish() { rmDots(); if (seg) v.commitText(seg.t); v.status('') }
  };
  return v;
}

// ================= chat lifecycle =================
function newChat(project) { chat = Chats.create(); if (project) chat.project = project; renderChat(); closeSide(); $('#input').focus() }
function openChat(id) { const c = Chats.load(id); if (!c) return; chat = c; renderChat(); closeSide() }
function saveChat() { if (chat && chat.messages.length) { Chats.save(chat); renderChatList() } }
function renderChat() {
  mainEl.innerHTML = '';
  if (!chat.messages.length) return renderHero();
  for (const m of chat.messages) {
    if (m.role === 'user') mainEl.append(userEl(m));
    else if (m.role === 'ai') { const el = aiShell(m); mainEl.append(el); renderAi(m, el) }
    else if (m.role === 'note') mainEl.append(noticeEl(m));
  }
  requestAnimationFrame(() => toEnd(true));
  renderChatList();
}
function renderHero() {
  const sug = [['🧱', 'sugSite', 'sugSiteP'], ['🎨', 'sugImg', 'sugImgP'], ['🎬', 'sugVid', 'sugVidP'], ['💻', 'sugCode', 'sugCodeP'], ['›_', 'sugLinux', 'sugLinuxP'], ['🗓', 'sugPlan', 'sugPlanP']];
  const m = curLocal();
  mainEl.innerHTML = `<div class="hero"><div class="logo"></div><h1>${t('greeting')}</h1>
    ${!m ? `<button class="btn" id="heroModel">⤓ ${t('getModel')} <small style="color:var(--tx2)">· ${t('offline')}</small></button>` : ''}
    <div class="sugs">${sug.map(s => `<button class="sug" data-p="${esc(t(s[2]))}"><span class="e">${s[0]}</span><b>${t(s[1])}</b>${esc(t(s[2]))}</button>`).join('')}</div></div>`;
  $$('.sug', mainEl).forEach(b => b.onclick = () => { haptic(); $('#input').value = b.dataset.p; autoGrow(); sendFromInput() });
  $('#heroModel') && ($('#heroModel').onclick = () => Pages.models());
}
async function continueInNewChat(old, summary) {
  saveChat();
  const c = Chats.create();
  c.summary = summary; c.parent = old.id; if (old.project) c.project = old.project; c.memo = { text: summary, upto: 0 }; c.title = (old.title || '').replace(/ \(\d+\)$/, '') + ' (' + ((old.gen || 1) + 1) + ')'; c.gen = (old.gen || 1) + 1;
  c.messages.push({ id: uid('n'), role: 'note', text: `${t('summarized')} · ${t('contFrom')} "${old.title || ''}"` });
  // carry over the pending user message display
  const lastUser = [...old.messages].reverse().find(m => m.role === 'user');
  if (lastUser) { old.messages.splice(old.messages.indexOf(lastUser), 1); const lastAi = old.messages[old.messages.length - 1]; if (lastAi && lastAi.role === 'ai' && !lastAi.segs.length) old.messages.pop(); Chats.save(old); c.messages.push(lastUser) }
  chat = c; renderChat();
  const aiM = { id: uid('a'), role: 'ai', segs: [] }; c.messages.push(aiM);
  const el = aiShell(aiM); mainEl.append(el); curView = liveView(aiM, el); curAi = aiM;
  return c;
}
let curView = null, curAi = null;

// ================= sending =================
function setBusy(b) { busy = b; try { N.bgWork && N.bgWork(b, t('bgWork'), t('bgDone')) } catch {} $('#sendBtn').classList.toggle('busy', b); updateSendBtn(); N.keepScreen(b) }
function updateSendBtn() { $('#sendBtn').classList.toggle('has', !busy && ($('#input').value.trim().length > 0 || attachments.length > 0)) }
function autoGrow() { const i = $('#input'); i.style.height = 'auto'; i.style.height = Math.min(180, i.scrollHeight) + 'px'; updateSendBtn() }

async function sendFromInput() {
  const inp = $('#input');
  const text = inp.value.trim();
  if (busy) return;
  if (!text && !attachments.length) return;
  inp.value = ''; autoGrow();
  const atts = attachments; attachments = []; renderAttach();
  await send(text, atts);
}
async function send(text, atts = [], opts = {}) {
  if (!chat) chat = Chats.create();
  if (!chat.messages.length) mainEl.innerHTML = '';
  haptic('send');
  const imgs = atts.filter(a => a.kind === 'image');
  const files = atts.filter(a => a.kind !== 'image');
  let modelText = text;
  for (const f of files) modelText += f.kind === 'text' ? `\n\n[File ${f.name}]\n\`\`\`\n${f.text.slice(0, 30000)}\n\`\`\`` : `\n\n[Attached file saved at workspace/uploads/${f.name} (${fmtBytes(f.size)})]`;
  const um = { id: uid('u'), role: 'user', text, images: imgs.map(i => i.path), files: files.map(f => ({ name: f.name, path: f.path })), ctxStart: (chat.ctx || []).length };
  chat.messages.push(um);
  mainEl.append(userEl(um)); toEnd(true);
  const aiM = { id: uid('a'), role: 'ai', segs: [] };
  chat.messages.push(aiM);
  const el = aiShell(aiM); mainEl.append(el); toEnd(true);
  curView = liveView(aiM, el); curAi = aiM;
  setBusy(true);
  const t0 = performance.now();
  let res = null;
  const mode = opts.forced || forced; setForced(null);
  const ep0 = stopEpoch;
  try {
    if (mode === 'image') { chat.ctx = chat.ctx || []; await toolImage({ prompt: await enPrompt(text) }, curView); chat.ctx.push({ role: 'user', text }, { role: 'assistant', text: '[image generated]' }) }
    else if (mode === 'video') { chat.ctx = chat.ctx || []; await toolVideo({ prompt: await enPrompt(text), image: opts.image || (imgs[0] && imgs[0].path) }, curView); chat.ctx.push({ role: 'user', text }, { role: 'assistant', text: '[video generated]' }) }
    else if (mode === 'site') { chat.ctx = chat.ctx || []; const r = jparse((await buildWebsite({ prompt: text, deploy: deployIntent(text) }, curView)).split('\n')[0], {}); if (r.url) curView.text('✅ ' + r.url); chat.ctx.push({ role: 'user', text }, { role: 'assistant', text: '[website built] ' + (r.url || '') }) }
    else if (mode === 'search') res = await agentTurn(chat, `${modelText}\n\n(Use web_search first.)`, imgs.map(i => i.b64), curView);
    else res = await agentTurn(chat, modelText, imgs.map(i => i.b64), curView);
  } catch (e0) {
    let e = e0;
    if (ep0 !== stopEpoch) e = null;
    else if (!mode && performance.now() - t0 < 30000 && !/download|حمّل|Lade|token|GitHub|Vercel/i.test(e.message || '')) {
      try { curView.status(t('fixing')); await sleep(1200); chat.ctx = (chat.ctx || []).slice(0, um.ctxStart); res = await agentTurn(chat, modelText, imgs.map(i => i.b64), curView); e = null }
      catch (e2) { e = e2 }
      try { curView.status('') } catch {}
    }
    if (e) {
    curView.error(e.message || t('errGeneric'));
    if (/download|حمّل|Lade/.test(e.message)) setTimeout(() => Pages.models(), 600);
    }
  }
  const v = curView, m = curAi, c = chat;
  v.finish();
  const chars = m.segs.filter(s => s.k === 'text').reduce((n, s) => n + s.t.length, 0);
  const ms = performance.now() - t0;
  const e = res && res.engine;
  m.meta = { ms, cps: Math.round(chars / Math.max(.1, (ms - (res?.last?.first > 0 ? res.last.first : 0)) / 1000)), model: engineLabel(e) };
  setBusy(false);
  if (!c.title && S.autoTitle) c.title = await autoTitle(c, e);
  else if (!c.title) c.title = text.slice(0, 40);
  if (S.followups && e && e.type === 'cloud' && !opts.voice) m.fups = await followUps(c, e);
  const el2 = mainEl.querySelector(`[data-id="${m.id}"]`); if (el2) finishActs(m, el2);
  Chats.save(c); renderChatList();
  updateMemo(c, e);
  haptic('done');
  if (S.voice.autoSpeak && !opts.voice) Voice.speakText(m.segs.filter(s => s.k === 'text').map(s => s.t).join('\n'));
  return m;
}
async function enPrompt(text) {
  // turn a request (any language) into a strong English image prompt; fall back to raw text
  const e = pickEngine();
  if (!e || (e.type === 'cloud' && e.prov.id === 'zor')) return text;
  try { const r = await quick('Rewrite the user request as one vivid, detailed English image-generation prompt (subject, style, lighting, composition). Output only the prompt.', text, e); return r.split('\n')[0].slice(0, 600) || text } catch { return text }
}
function regenerate(m) {
  if (busy) return;
  const i = chat.messages.indexOf(m); const u = chat.messages[i - 1];
  if (!u || u.role !== 'user') return;
  chat.messages.splice(i - 1); chat.ctx = (chat.ctx || []).slice(0, u.ctxStart);
  renderChat(); send(u.text, (u.images || []).map(p => ({ kind: 'image', path: p, b64: N.fsReadB64(p) })));
}
function editUser(m) {
  if (busy) return;
  const i = chat.messages.indexOf(m);
  chat.messages.splice(i); chat.ctx = (chat.ctx || []).slice(0, m.ctxStart);
  renderChat(); $('#input').value = m.text; autoGrow(); $('#input').focus();
}

// ================= attachments & forced modes =================
function renderAttach() {
  const r = $('#attachRow'); r.classList.toggle('hidden', !attachments.length);
  r.innerHTML = attachments.map((a, i) => `<div class="att">${a.kind === 'image' ? `<img src="data:image/jpeg;base64,${a.b64}">` : `<div class="fchip">📄 ${esc(a.name)}</div>`}<button data-i="${i}">✕</button></div>`).join('');
  r.onclick = ev => { const b = ev.target.closest('button'); if (b) { attachments.splice(+b.dataset.i, 1); renderAttach() } };
  updateSendBtn();
}
Z.listen('pick', o => { (o.files || []).forEach(f => attachments.push(f)); renderAttach() });
const Assist = { on: false, ask: false, ui(s, x = '') { if (Assist.on) try { N.assistUi(s, x) } catch {} } };
Z.listen('assist', async o => {
  if (o.mode === 'voice') { Pages.closeAll(); if (!Voice.on) { newChat(); Assist.on = true; await Voice.open() } else { Assist.on = true; if (Voice.phase === 'idle') Voice.listen(); else Assist.ui(Voice.phase) } }
  else if (o.mode === 'tap') { if (Voice.on) { if (Voice.phase === 'listening' && !Voice.said()) Voice.listen(); else $('#vMic')?.click() } }
  else if (o.mode === 'expand') { Assist.on = false }
  else if (o.mode === 'avsize') { S.avSize = Math.round(+o.k * 100) / 100; saveS() }
  else if (o.mode === 'close') { Assist.on = false; if (Voice.on) Voice.close() }
  else if (o.mode === 'bubbleOff') { S.bubble = false; saveS() }
  else if (o.mode === 'avatar') { S.avatar = o.id; saveS() }
  else if (o.mode === 'askclose') { if (Assist.ask) stopGen(); Assist.ask = false }
  else if (o.mode === 'ask') {
    if (Voice.on) Voice.close();
    if (!Assist.askChat || chat?.id !== Assist.askChat) { newChat(); Assist.askChat = chat?.id }
    Assist.ask = true;
    const b64 = o.b64 || (o.path ? N.fsReadB64(o.path) || '' : '');
    const atts = b64 ? [{ kind: 'image', name: 'screen.jpg', mime: 'image/jpeg', b64, path: o.path }] : [];
    let m = null; try { m = await send(o.text || t('asQ'), atts) } catch {}
    const full = m ? m.segs.filter(x => x.k === 'text').map(x => x.t).join('\n').trim() : '';
    try { N.assistReply(full || t('voiceErr'), true) } catch {}
    Assist.ask = false;
  }
});
Z.listen('share', o => { if (o.bubble) { Pages.closeAll(); if (o.bubble === 'voice') { if (!Voice.on) Voice.open() } else { newChat(); setTimeout(() => $('#input').focus(), 300) } return } if (o.text) { $('#input').value = o.text; autoGrow() } if (o.file) { attachments.push(o.file); renderAttach() } });
const MODES = { image: ['🎨', 'sugImg'], video: ['🎬', 'sugVid'], site: ['🧱', 'site'], search: ['🔎', 'permWeb'] };
function setForced(k) {
  forced = k;
  $('#toolChips').innerHTML = k ? `<button class="tchip on">${MODES[k][0]} ${t(MODES[k][1])} ✕</button>` : '';
  $('#toolChips').onclick = () => setForced(null);
}
function plusMenu() {
  sheet([
    { i: '🖼', l: t('photo'), f: () => N.pick('image/*') },
    { i: '📄', l: t('file'), f: () => N.pick('*/*') },
    { h: t('tools') },
    { i: '🎨', l: t('sugImg'), f: () => setForced('image') },
    { i: '🎬', l: t('sugVid'), f: () => setForced('video') },
    { i: '🧱', l: t('sugSite'), f: () => setForced('site') },
    { i: '🔎', l: t('permWeb'), f: () => setForced('search') },
    { i: '›_', l: t('terminal'), f: () => Pages.terminal() }
  ]);
}

// ================= sheet / long press =================
function sheet(items, title) {
  const b = $('#sheetBody');
  b.innerHTML = (title ? `<div class="sheet-h">${esc(title)}</div>` : '') + items.map((x, i) => x.h ? `<div class="sheet-h">${esc(x.h)}</div>` : x.html ? x.html : `<div class="opt" data-i="${i}">${x.i ? `<div class="oi">${x.i}</div>` : ''}<div class="lbl">${esc(x.l)}${x.s ? `<small>${esc(x.s)}</small>` : ''}</div>${x.on ? '<span class="ck">✓</span>' : ''}${x.r || ''}</div>`).join('');
  $('#sheet').classList.remove('hidden');
  b.onclick = ev => { const o = ev.target.closest('.opt[data-i]'); if (!o) return; const it = items[+o.dataset.i]; haptic(); if (!it.keep) closeSheet(); it.f && it.f(o) };
}
function closeSheet() { $('#sheet').classList.add('hidden') }
$('#sheet').onclick = ev => { if (ev.target.id === 'sheet') closeSheet() };
function longPress(el, f) {
  let tm; el.addEventListener('touchstart', () => { tm = setTimeout(() => { haptic('long'); f() }, 480) }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(e => el.addEventListener(e, () => clearTimeout(tm), { passive: true }));
  el.addEventListener('contextmenu', ev => { ev.preventDefault(); f() });
}

// ================= sidebar =================
function openSide() { renderChatList(); document.body.classList.add('side-open'); haptic() }
function closeSide() { document.body.classList.remove('side-open') }
function renderChatList() {
  const q = ($('#q').value || '').toLowerCase();
  const list = Chats.index.filter(c => !q || (c.title || '').toLowerCase().includes(q)).sort((a, b) => b.updated - a.updated);
  const day = 864e5, now = new Date(); const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const g = { pinned: [], today: [], yesterday: [], week: [], older: [] };
  list.forEach(c => (c.pinned ? g.pinned : c.updated >= t0 ? g.today : c.updated >= t0 - day ? g.yesterday : c.updated >= t0 - 7 * day ? g.week : g.older).push(c));
  $('#chatList').innerHTML = Object.entries(g).filter(([, v]) => v.length).map(([k, v]) => `<div class="grp">${t(k)}</div>` + v.map(c => `<div class="chat-item ${chat && chat.id === c.id ? 'on' : ''}" data-id="${c.id}"><span>${c.pinned ? '📌 ' : ''}${esc(c.title || '…')}</span></div>`).join('')).join('');
  $$('.chat-item').forEach(el => {
    el.onclick = () => { haptic(); openChat(el.dataset.id) };
    longPress(el, () => chatMenu(el.dataset.id));
  });
  $('#meName').textContent = S.name || t('appName');
  $('#meAv').textContent = (S.name || 'D')[0].toUpperCase();
  const m = curLocal(); $('#meSub').textContent = m ? m.name : t('cloud');
}
function chatMenu(id) {
  const meta = Chats.index.find(c => c.id === id);
  sheet([
    { i: '✎', l: t('rename'), f: () => { const n = prompt(t('rename'), meta.title || ''); if (n != null) { const c = Chats.load(id); c.title = n; c.pinned = meta.pinned; Chats.save(c); if (chat && chat.id === id) chat.title = n; renderChatList() } } },
    { i: '📌', l: meta.pinned ? t('unpin') : t('pin'), f: () => { const c = Chats.load(id); c.pinned = !meta.pinned; Chats.save(c); renderChatList() } },
    { i: '⇪', l: t('share'), f: () => { const c = Chats.load(id); N.share(c.messages.map(m => m.role === 'user' ? '👤 ' + m.text : m.role === 'ai' ? '🤖 ' + m.segs.filter(s => s.k === 'text').map(s => s.t).join('\n') : '').join('\n\n'), null) } },
    { i: '🗑', l: t('del'), f: () => { Chats.remove(id); if (chat && chat.id === id) newChat(); renderChatList() } }
  ], meta.title);
}

// ================= model chip =================
function refreshChip() {
  const e = pickEngine();
  $('#modelName').textContent = engineLabel(e);
  $('#brand').textContent = t('appName');
  const on = isOnline();
  $('#netDot').className = 'dot ' + (e && e.type === 'local' ? 'local' : on ? 'on' : '');
}
function modelMenu() {
  const items = [{ html: `<div style="display:flex;justify-content:center;margin:4px 0 8px"><div class="seg" id="engSeg">${['auto', 'local', 'cloud'].map(k => `<button data-k="${k}" class="${S.engine === k ? 'on' : ''}">${t(k === 'auto' ? 'engAuto' : k === 'local' ? 'local' : 'cloud')}</button>`).join('')}</div></div>` }, { h: t('localModel') }];
  const dl = downloadedModels();
  dl.forEach(m => items.push({ i: '◈', l: m.name, s: `${fmtBytes(m.size)} · ${m.org}${m.vision ? ' · ' + t('vision') : ''}`, on: curLocal()?.id === m.id && S.engine !== 'cloud', f: () => { S.localModel = m.id; if (S.engine === 'cloud') S.engine = 'auto'; saveS(); refreshChip(); loadLocal(m).then(() => toast(t('loaded'))).catch(e => toast(e.message)) } }));
  items.push({ i: '⤓', l: dl.length ? t('models') : t('getModel'), s: dl.length ? '' : t('noModel'), f: () => Pages.models() });
  items.push({ h: t('cloud') + (isOnline() ? '' : ' · ' + t('offline')) });
  PROVIDERS.filter(provReady).forEach(p => (p.custom ? [K.customModel || 'model'] : (K['models_' + p.id] || p.models)).slice(0, 8).forEach(mod => items.push({ i: '☁', l: p.id === 'zor' ? t('zorCloud') : mod.split('/').pop(), s: p.name, on: S.engine === 'cloud' && S.cloud.provider === p.id && S.cloud.model === mod, f: () => { S.cloud = { provider: p.id, model: mod }; S.engine = 'cloud'; saveS(); refreshChip() } })));
  items.push({ i: '＋', l: t('providers'), f: () => Pages.integrations() });
  sheet(items);
  $('#engSeg').onclick = ev => { const b = ev.target.closest('button'); if (!b) return; S.engine = b.dataset.k; saveS(); refreshChip(); modelMenu() };
}

// ================= voice =================
const Voice = {
  on: false, phase: 'idle', buf: '', spoken: 0,
  voiceFor(text) { if (/[\u0600-\u06FF]/.test(text)) return S.voice.ar; return S.lang === 'de' ? S.voice.de : S.voice.en },
  speakText(txt) { N.ttsStop(); ttsCfg(); const clean = txt.replace(/```[\s\S]*?```/g, ' ').replace(/<think>[\s\S]*?<\/think>/g, ''); splitSentences(clean).forEach(s => N.ttsSpeak(uid('t'), s, Voice.voiceFor(s), S.voice.rate | 0, S.voice.engine)) },
  async open() {
    if (!N.micPermission()) { await new Promise(r => { const f = o => { Z.handlers.perm = Z.handlers.perm.filter(x => x !== f); r(o.granted) }; Z.listen('perm', f) }); if (!N.micPermission()) return toast('🎙 ✕') }
    Voice.on = true; $('#voiceUI').classList.remove('hidden'); $('#vModel').textContent = engineLabel(pickEngine()); N.keepScreen(true); Voice.listen();
  },
  close() { if (Assist.on) { Assist.on = false; try { N.assistUi('closed', '') } catch {} } Voice.on = false; N.sttStop(); N.ttsStop(); stopGen(); $('#voiceUI').classList.add('hidden'); N.keepScreen(false); Voice.set('idle') },
  set(p) { Voice.phase = p; Assist.ui(p); const u = $('#voiceUI'); u.classList.toggle('speaking', p === 'speaking'); u.classList.toggle('thinking', p === 'thinking'); $('#vState').textContent = { listening: t('listening'), thinking: t('thinking'), speaking: t('speaking'), idle: t('tapToTalk') }[p] || '' },
  acc: '', cur: '', tm: 0,
  listen() { if (!Voice.on) return; N.ttsStop(); clearTimeout(Voice.tm); Voice.acc = Voice.cur = ''; Voice.set('listening'); $('#vText').textContent = ''; clearTimeout(Voice.bt); Voice.bt = setTimeout(() => { if (Voice.on && Voice.phase === 'listening' && !Voice.said()) Assist.ui('mood:bored') }, 20000); Voice.mic() },
  mic() { Voice.rdy = 0; N.sttStart(sttLang(), !isOnline()); clearTimeout(Voice.wd); Voice.wd = setTimeout(() => { if (Voice.on && Voice.phase === 'listening' && !Voice.rdy) Voice.mic() }, 2500) },
  said() { return (Voice.acc + ' ' + Voice.cur).replace(/\s+/g, ' ').trim() },
  // answer only after a real pause; the mic keeps listening so the user can continue
  arm() {
    clearTimeout(Voice.tm);
    const words = Voice.said().split(' ').filter(Boolean).length;
    Voice.tm = setTimeout(() => { if (!Voice.on || Voice.phase !== 'listening') return; const txt = Voice.said(); if (!txt) return; Voice.acc = Voice.cur = ''; N.sttStop(); Voice.heard(txt) }, words < 3 ? 800 : 450);
  },
  async heard(text) {
    if (!text.trim()) return Voice.listen();
    clearTimeout(Voice.bt); const md = moodOf(text); if (md) Assist.ui('mood:' + md);
    Voice.set('thinking'); $('#vText').textContent = text;
    Voice.buf = ''; Voice.spoken = 0; Voice.pendingSpeech = 0;
    let m = null;
    try { m = await send(text, [], { voice: true }) } catch {}
    let full = m ? m.segs.filter(s => s.k === 'text').map(s => s.t).join('\n') : '';
    if (!full.trim() && (!m || m.segs.some(s => s.k === 'err'))) full = t('voiceErr');
    Voice.feed(full, true);
    if (!Voice.pendingSpeech && Voice.on) Voice.listen();
  },
  feed(all, end) {
    if (!Voice.on) return;
    const clean = all.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
    const rest = clean.slice(Voice.spoken);
    const parts = end ? splitSentences(rest).map(s => ({ s, raw: 0 })) : splitSentences(rest, true, Voice.spoken ? 40 : 12);
    if (end) Voice.spoken = clean.length;
    if (!end && !Voice.spoken && !parts.length && rest.length > 45) { const i = Math.max(rest.lastIndexOf('،'), rest.lastIndexOf(','), rest.lastIndexOf('؛'), rest.lastIndexOf(';')); if (i > 20) parts.push({ s: rest.slice(0, i + 1).trim(), raw: i + 1 }) }
    for (const p of parts) { Voice.spoken += p.raw; if (p.s.trim()) { Voice.pendingSpeech++; ttsCfg(); N.ttsSpeak(uid('t'), p.s, Voice.voiceFor(p.s), S.voice.rate | 0, S.voice.engine) } }
  }
};
const MOODS = [
  ['angry', /(غبي|حمار|اهبل|أهبل|تافه|سخيف|اخرس|إخرس|اسكت|كلب|حقير|فاشل|زفت|بكرهك|stupid|idiot|dumb|shut up|useless|hate you|dumm|blöd|halt die klappe|nutzlos)/i],
  ['shy', /(شاطر|ذكي|حلو|رائع|جميل|ممتاز|بحبك|احبك|أحبك|عبقري|برافو|كيوت|يعطيك العافية|good job|smart|genius|love you|awesome|amazing|cute|clever|brilliant|well done|toll|klug|süß|liebe dich|genial|gut gemacht)/i],
  ['sad', /(حزين|زعلان|مكتئب|تعبان|مات|توفي|وفاة|مريض|sad|depressed|died|lonely|sick|traurig|gestorben|einsam|krank)/i],
  ['happy', /(شكرا|شكراً|يسلمو|ههه|نكتة|مبروك|thank|haha|lol|joke|congrat|danke|witz|glückwunsch)/i],
  ['surprised', /(واو|معقول|مستحيل|wow|no way|omg|really\?|krass|wirklich\?)/i]
];
const moodOf = s => (MOODS.find(([, r]) => r.test(s)) || [])[0] || '';
function splitSentences(text, keepTail = false, minFirst = 40) {
  const out = []; const re = /[^.!?؟。\n]+[.!?؟。\n]+|[^.!?؟。\n]+$/g; let m; const arr = [];
  while ((m = re.exec(text))) arr.push(m[0]);
  if (keepTail && arr.length && !/[.!?؟。\n]\s*$/.test(arr[arr.length - 1])) arr.pop();
  // merge very short pieces for natural prosody
  let acc = '';
  for (const s of arr) { acc += s; if (acc.trim().length > (out.length || !keepTail ? 40 : minFirst) || /\n/.test(s)) { out.push(acc); acc = '' } }
  if (acc && (!keepTail)) out.push(acc);
  if (!keepTail) return out.map(s => s.trim()).filter(Boolean);
  return out.map(s => ({ s: s.trim(), raw: s.length }));
}
Z.listen('stt', o => {
  if (o.type === 'ready' || o.type === 'begin' || o.type === 'partial') Voice.rdy = 1;
  if (o.type === 'partial') { if (Voice.on) { if (Voice.phase !== 'listening') return; clearTimeout(Voice.tm); Voice.cur = o.text; $('#vText').textContent = Voice.said() } else if (dictating) { $('#input').value = dictBase + o.text; autoGrow() } }
  else if (o.type === 'begin') { if (Voice.on) clearTimeout(Voice.tm) }
  else if (o.type === 'final') { if (Voice.on) { if (Voice.phase !== 'listening') return; Voice.acc = (Voice.acc + ' ' + o.text).trim(); Voice.cur = ''; $('#vText').textContent = Voice.said(); Voice.arm(); Voice.mic() } else if (dictating) { $('#input').value = dictBase + o.text; autoGrow(); stopDictate() } }
  else if (o.type === 'rms' && Voice.on) $('#orb').style.transform = `scale(${1 + Math.max(0, Math.min(10, o.v)) / 40})`;
  else if (o.type === 'error') { if (Voice.on) { if (Voice.phase !== 'listening') return; if (Voice.cur) { Voice.acc = Voice.said(); Voice.cur = '' } if (Voice.acc) Voice.arm(); setTimeout(() => Voice.on && Voice.phase === 'listening' && Voice.mic(), o.code === 8 ? 700 : 250) } else stopDictate() }
});
Z.listen('tts', o => {
  if (!Voice.on) return;
  if (o.type === 'start') Voice.set('speaking');
  if (o.type === 'end') Voice.pendingSpeech = Math.max(0, Voice.pendingSpeech - 1);
  if (o.type === 'idle' && !busy && Voice.phase === 'speaking') Voice.listen();
});
$('#vClose').onclick = $('#vEnd').onclick = () => Voice.close();
$('#vMic').onclick = $('#orb').onclick = () => { haptic(); if (Voice.phase === 'listening') { const txt = Voice.said(); clearTimeout(Voice.tm); Voice.acc = Voice.cur = ''; N.sttStop(); if (txt) Voice.heard(txt); else Voice.set('idle') } else { stopGen(); Voice.listen() } };
let dictating = false, dictBase = '';
function startDictate() { if (!N.micPermission()) return; dictating = true; dictBase = $('#input').value ? $('#input').value + ' ' : ''; $('#micBtn').classList.add('rec'); N.sttStart(sttLang(), !isOnline()) }
const sttLang = () => ({ ar: 'ar-JO', en: 'en-US', de: 'de-DE' }[S.lang] || 'en-US');
function stopDictate() { dictating = false; $('#micBtn').classList.remove('rec'); N.sttStop() }

// ================= theme =================
function applyTheme() {
  document.body.classList.toggle('amoled', S.theme === 'amoled');
  document.body.classList.toggle('light', S.theme === 'light');
  document.documentElement.style.setProperty('--acc', S.accent);
  document.documentElement.style.setProperty('--fs', S.font + 'px');
  const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#212121';
  try { N.setBars(bg, S.theme === 'light') } catch {}
}

// ================= wiring =================
const UI = window.UI = {
  status: s => curView && curView.status(s), refreshChip, continueInNewChat, currentView: () => curView,
};
$('#menuBtn').onclick = openSide;
$('#scrim').onclick = closeSide;
$('#newBtn').onclick = $('#sideNew').onclick = () => { haptic(); newChat() };
$('#modelChip').onclick = () => { haptic(); modelMenu() };
$('#plusBtn').onclick = () => { haptic(); plusMenu() };
$('#q').oninput = renderChatList;
$('#input').addEventListener('input', autoGrow);
const sendTap = () => {
  haptic();
  if (busy) { stopGen(); return }
  if ($('#input').value.trim() || attachments.length) sendFromInput(); else Voice.open();
};
$('#sendBtn').onclick = sendTap;
$('#sendBtn').addEventListener('mousedown', e => e.preventDefault());
$('#sendBtn').addEventListener('touchend', e => { e.preventDefault(); sendTap() });
$('#micBtn').onclick = () => { haptic(); dictating ? stopDictate() : startDictate() };
$$('[data-go]').forEach(a => a.onclick = () => { haptic(); closeSide(); const g = a.dataset.go; if (g === 'newchat') newChat(); else Pages[g]() });
Z.back = () => {
  if (!$('#voiceUI').classList.contains('hidden')) { Voice.close(); return true }
  if (!$('#sheet').classList.contains('hidden')) { closeSheet(); return true }
  if (!$('#page').classList.contains('hidden')) { Pages.back(); return true }
  if (document.body.classList.contains('side-open')) { closeSide(); return true }
  if (Date.now() - (Z.lastBack || 0) < 2000) return false;
  Z.lastBack = Date.now(); toast(t('pressAgain'), 2000); return true;
};
// swipe to open sidebar
(() => { let x0 = null, y0 = 0; document.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY }, { passive: true });
  document.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0, dy = Math.abs(e.changedTouches[0].clientY - y0); const rtl = document.documentElement.dir === 'rtl'; const open = document.body.classList.contains('side-open');
    if (dy < 60 && Math.abs(dx) > 70 && $('#page').classList.contains('hidden')) { if (!open && (rtl ? dx < 0 : dx > 0) && (rtl ? x0 > innerWidth - 60 : x0 < 60)) openSide(); else if (open && (rtl ? dx > 0 : dx < 0)) closeSide() } x0 = null }, { passive: true }) })();

let wasOnline = isOnline();
setInterval(() => { const o = isOnline(); if (o !== wasOnline) { wasOnline = o; refreshChip(); toast(o ? t('online') : t('offline')); if (o) flushPendingDeploys() } }, 4000);

const syncBubble = ask => { try { N.assistLabels(JSON.stringify({ hint: t('asHint'), ph: t('asPh'), pick: t('asPick'), avatar: S.avatar || 'bridge', avSize: +S.avSize || 1 })) } catch {} try { const r = N.bubble && N.bubble(!!S.bubble, !!ask); if (r === 'perm' && ask) toast(t('bubblePerm')); if (r === 'x' && S.bubble) { S.bubble = false; saveS() } } catch {} };
syncBubble(false);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshChip(); syncBubble(false) } });

function boot() {
  if (!S.lang) { const l = info().lang; S.lang = ['ar', 'de', 'en'].includes(l) ? l : 'en'; saveS() }
  applyLang(); applyTheme();
  chat = Chats.create(); renderChat(); refreshChip();
  if (KV.get('llmLoading', 0)) { KV.set('llmLoading', 0); S.llmSafe = Math.min(3, (S.llmSafe | 0) + 1); saveS(); setTimeout(() => toast(t('llmCrash'), 7000), 1500) }
  const ex = N.lastExit && N.lastExit();
  if (ex) { KV.set('lastCrash', ex); setTimeout(() => sheet([{ html: `<pre style="white-space:pre-wrap;font-size:11px;max-height:40vh;overflow:auto;padding:0 16px">${esc(ex)}</pre>` }, { i: '⧉', l: t('copy'), f: () => { N.copy(ex); toast(t('copied')) } }], t('crashTitle')), 1200) }
  N.ready();
  if (!S.onboarded) Pages.onboard();
  else if (S.autoUpd) setTimeout(() => Pages.checkUpdate(true), 4000);
  flushPendingDeploys();
  const lm = curLocal();
  if (lm && (S.engine === 'local' || !isOnline())) setTimeout(() => loadLocal(lm, false, true).catch(() => {}), 2500);
}
