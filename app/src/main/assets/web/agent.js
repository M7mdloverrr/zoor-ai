'use strict';
// ================= engine selection & generation =================
const LANG_NAME = { ar: 'Arabic', en: 'English', de: 'German' };
let llmState = { file: '', loading: false };
Z.listen('llm', o => { if (o.type === 'loaded') llmState = { file: o.file, backend: o.backend, vision: !!o.vision }; if (o.type === 'unloaded' || o.type === 'error') llmState = { file: '' }; UI && UI.refreshChip && UI.refreshChip() });

function pickEngine(needVision = false) {
  const online = isOnline();
  const m = curLocal();
  const p = provById(S.cloud.provider);
  const cloudOk = online && provReady(p);
  const cloud = { type: 'cloud', prov: p, model: S.cloud.model || p.models[0] };
  const local = m ? { type: 'local', model: m } : null;
  if (S.engine === 'cloud' && cloudOk) return cloud;
  if (S.engine === 'local') return local;
  if (S.engine === 'auto' && online) {
    const ks = PROVIDERS.filter(q => !q.nokey && provReady(q) && !(badProv[q.id] > Date.now()) && (!needVision || q.vision));
    const q = ks.find(x => x.id === p.id) || ks[0];
    if (q) return { type: 'cloud', prov: q, model: q.id === p.id && S.cloud.model ? S.cloud.model : q.custom ? K.customModel || 'model' : (K['models_' + q.id] || q.models)[0] };
    if (!needVision || !local || !local.model.vision) return { type: 'cloud', prov: PROVIDERS[0], model: PROVIDERS[0].models[0] };
  }
  if (needVision && local && !local.model.vision && cloudOk) return cloud;
  return local || (cloudOk ? cloud : null);
}
const engineLabel = e => !e ? '—' : e.type === 'local' ? e.model.name : (e.prov.id === 'zor' ? t('zorCloud') : (e.model || '').split('/').pop());

function loadLocal(m, vis = false, quiet = false) {
  return new Promise((res, rej) => {
    const path = N.fsAbs(modelPath(m)), wantV = !!m.vision && vis, gpu = !!S.gpu && (S.llmSafe | 0) < 2 && !(S.noGpu || {})[m.id];
    if (llmState.file === path && (llmState.vision || !wantV)) return res(llmState);
    const f = o => {
      if (o.type === 'loaded' && o.file === path) { off(); KV.set('llmLoading', 0); if (gpu && o.backend === 'CPU') { S.noGpu = { ...(S.noGpu || {}), [m.id]: 1 }; saveS() } res(o) }
      else if (o.type === 'error') { off(); KV.set('llmLoading', 0); rej(new Error(o.error)) }
    };
    const off = () => { Z.handlers.llm = Z.handlers.llm.filter(x => x !== f) };
    Z.listen('llm', f);
    if (!quiet) UI.status(t('loading'));
    KV.set('llmLoading', 1);
    N.llmLoad(modelPath(m), gpu, ctxOf(m), wantV);
  });
}

let curGen = null; // {stop()}
const BAL = /need a subscription|subscription (is )?required|credit balance|needs about \$[\d.]+ available|top ?up\b|complete a quest|insufficient[_ ](balance|credit|quota|funds)|out of credits|exceeded your current quota|quota exceeded|payment required|resource_exhausted/i;
const BALTXT = /needs about \$[\d.]+ available|complete a quest|rest of your balance|pollinations account|insufficient[_ ](balance|credit|quota)|you need a subscription|out of credits/i;
const badProv = {}, slowModel = {};
const sleepEp = async (ms, ep) => { const end = Date.now() + Math.max(0, ms); while (Date.now() < end && ep === stopEpoch) await sleep(Math.min(300, end - Date.now())) };
function nextEngine(e, tried, err) {
  const s = err && err.status;
  if (e.type === 'cloud') {
    tried.add(e.prov.id + '|' + e.model);
    if (!s || [401, 402, 403, 429].includes(s) || BAL.test((err && err.message) || '')) { tried.add(e.prov.id + '|*'); badProv[e.prov.id] = Date.now() + 600000 }
  } else tried.add('local');
  if (isOnline()) {
    const ps = PROVIDERS.filter(p => provReady(p) && !tried.has(p.id + '|*') && !(badProv[p.id] > Date.now()));
    const first = ps.filter(p => p.id === S.cloud.provider && (S.engine === 'cloud' || !p.nokey)), keyed = ps.filter(p => !p.nokey && p.id !== S.cloud.provider), free = ps.filter(p => p.nokey && !first.includes(p));
    for (const p of [...first, ...keyed, ...free]) {
      const ms = p.custom ? [K.customModel || 'model'] : [...new Set([...(s === 408 && p.id === 'gemini' ? ['gemini-3.5-flash-lite'] : []), ...(p.id === S.cloud.provider && S.cloud.model ? [S.cloud.model] : []), ...(K['models_' + p.id] || p.models)])].slice(0, 3);
      const m = ms.find(x => !tried.has(p.id + '|' + x) && !(slowModel[p.id + '|' + x] > Date.now())) || ms.find(x => !tried.has(p.id + '|' + x));
      if (m) return { type: 'cloud', prov: p, model: m };
    }
  }
  const loc = !tried.has('local') && curLocal();
  return loc ? { type: 'local', model: loc } : null;
}
function stopGen() { stopEpoch++; if (curGen) curGen.stop(); }

async function gen({ system, ctx, text, images = [], onTok = () => {}, key, engine, maxTok, onWait = () => {}, tried = new Set(), ep = stopEpoch, deadline = Date.now() + (Voice.on ? 45000 : 100000) }) {
  let e = engine || pickEngine(images.length > 0);
  if (e && e.type === 'cloud' && badProv[e.prov.id] > Date.now()) e = nextEngine(e, tried, { status: 402 }) || e;
  if (e && e.type === 'cloud' && slowModel[e.prov.id + '|' + e.model] > Date.now()) e = nextEngine(e, tried, { status: 408 }) || e;
  if (!e) throw new Error(t('errNoEngine'));
  if (ep !== stopEpoch) return { text: '', ms: 0, first: -1, engine: e, stopped: true };
  const t0 = performance.now();
  let out = '', first = -1, stopped = false;
  if (e.type === 'local') {
    await loadLocal(e.model, images.length > 0);
    UI.status('');
    const id = uid('g');
    return await new Promise((res, rej) => {
      let last = performance.now();
      const wd = setInterval(() => { if (performance.now() - last > (first < 0 ? 150000 : 30000)) { clearInterval(wd); N.llmStop() } }, 2000);
      curGen = { stop() { stopped = true; N.llmStop(); clearInterval(wd); delete Z.waiters[id]; curGen = null; res({ text: out, ms: performance.now() - t0, first, engine: e, stopped: true }) } };
      Z.waiters[id] = (ev, o) => {
        if (ev === 'tok') { last = performance.now(); if (first < 0) first = last - t0; out += o.t; onTok(out, o.t) }
        else if (ev === 'llmdone') {
          clearInterval(wd); delete Z.waiters[id]; curGen = null;
          if (!out && !stopped && (!o.error || o.error === 'null')) return rej(new Error('timeout'));
          if (o.error && o.error !== 'null' && !o.stopped) rej(new Error(o.error === 'no_model' ? t('errNoEngine') : o.error));
          else res({ text: out, ms: performance.now() - t0, first, engine: e, stopped: stopped || o.stopped });
        }
      };
      N.llmChat(id, key, JSON.stringify(ctx), system, text, JSON.stringify(images), +S.temp);
    });
  }
  // cloud
  const p = e.prov;
  const msgs = [{ role: 'system', content: system }, ...ctx.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }))];
  msgs.push({ role: 'user', content: images.length ? [{ type: 'text', text }, ...images.map(b => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + b } }))] : text });
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-zor-first': Voice.on ? 8000 : 20000, 'x-zor-idle': 30000 };
  const k = p.custom ? K.customKey : K[p.key];
  if (k) headers.Authorization = 'Bearer ' + k;
  let think = '', send = msgs, pend = null;
  const emit = piece => {
    if (balHit) return;
    if (pend != null) { pend += piece; if (pend.length < 24 && !pend.includes('\n')) return; piece = pend.replace(/^\s*```[\w-]*[ \t]*\n?/, ''); pend = null; if (!piece) return }
    if (first < 0) { first = performance.now() - t0; UI.status('') } out += piece;
    if (out.includes('thought>')) out = out.replace(/<(\/?)thought>/g, '<$1think>');
    if (held) { if (out.length < 70 && !out.includes('\n')) return; held = false; if (BALTXT.test(out)) { balHit = true; N.httpCancel(curId); return } piece = out }
    onTok(out, piece);
  };
  let held = p.nokey || p.id === 'pollen', balHit = false, curId = '', stall = false;
  for (let attempt = 0; ; attempt++) {
    const id = uid('h'), ts0 = performance.now(); let errBody = '', seen = ts0, got = false; curId = id; stall = false;
    const wd = setInterval(() => { const now = performance.now(); if (!stopped && (now - seen > (got ? 20000 : Voice.on ? 6000 : 15000) || !out && now - ts0 > (Voice.on ? 10000 : 40000))) { stall = true; clearInterval(wd); N.httpCancel(id) } }, 1500);
    curGen = { stop() { stopped = true; N.httpCancel(id) } };
    try {
      const r = await http('POST', provUrl(p), {
        id, headers, mode: 'sse',
        body: { model: e.model || p.models[0], messages: send, stream: true, temperature: +S.temp, ...(maxTok ? { max_tokens: maxTok } : {}), ...(p.id === 'gemini' && /^gemini.*flash/.test(e.model || '') ? { reasoning_effort: 'low' } : {}), ...(p.id === 'zor' ? { referrer: 'zor-ai' } : {}) },
        onLine: l => {
          if (l.startsWith(':')) return;
          if (!l.startsWith('data:')) { errBody += l; return }
          const d = l.slice(5).trim(); if (d === '[DONE]') return;
          const j = jparse(d, null); if (!j) return;
          const dl = j.choices?.[0]?.delta || {};
          const piece = dl.content || '';
          if (dl.reasoning_content || dl.reasoning) think += dl.reasoning_content || dl.reasoning;
          if (piece || dl.reasoning_content || dl.reasoning) { seen = performance.now(); got = true }
          if (piece) emit(piece);
        }
      });
      clearInterval(wd);
      if (stall) throw Object.assign(new Error('timeout'), { status: 408 });
      if (balHit) { const er = new Error(out); er.status = 402; out = ''; throw er }
      if (held && out) { held = false; if (!BALTXT.test(out)) onTok(out, out) }
      const ra = +(((r.body || errBody).match(/retry after (\d+)\s*s/i) || [])[1]) || 0;
      const lim = BAL.test(r.body || errBody) || Date.now() > deadline ? 0 : nextEngine(e, new Set(tried), { status: 404 }) ? 0 : 3;
      if ((r.status === 429 || (r.status === 402 && ra) || r.status >= 500) && !out && !stopped && attempt < lim) { const w = ra ? ra + 1 : 3 * (attempt + 1); onWait(w); UI.status(t('working')); await sleepEp(Math.min(w * 1000, deadline - Date.now()), ep); if (ep !== stopEpoch) { stopped = true; break } continue }
      if (r.status >= 400) { const j = jparse(r.body || errBody, {}); const er = new Error((j.error?.message || j.error || r.body || errBody || ('HTTP ' + r.status)).toString().slice(0, 300)); er.status = r.status; throw er }
      if (!stopped && !out.trim()) { const j = jparse(errBody, {}); const er = new Error(String(j.error?.message || j.message || errBody || 'empty reply').slice(0, 300)); er.status = +(errBody.match(/raw_status_code"?:\s*(\d+)/) || [])[1] || (errBody ? 400 : 204); throw er }
      if (!stopped && BALTXT.test(out.slice(0, 700))) { const er = new Error(out); er.status = 402; out = ''; throw er }
      break;
    } catch (err0) {
      clearInterval(wd);
      if (/stalled/.test(err0 && err0.message || '')) stall = true;
      let err = stall ? Object.assign(new Error('timeout'), { status: 408 }) : err0;
      if (stopped || ep !== stopEpoch) { stopped = true; break }
      if (stall && !out) slowModel[p.id + '|' + e.model] = Date.now() + 600000;
      if (balHit) { balHit = false; err = Object.assign(new Error('balance'), { status: 402 }); out = ''; pend = null }
      if (pend) { out += pend; pend = null }
      if (err.status !== 402 && err.status !== 408 && netErr(err) && (attempt < (out || !nextEngine(e, new Set(tried), { status: 404 }) ? 3 : 1) && Date.now() < deadline || !isOnline())) {
        UI.status(t('netWait'));
        if (!isOnline()) { onWait(0); await waitNet(curLocal() ? 4000 : Infinity, ep); if (!isOnline() && curLocal()) { const r = await gen({ system, ctx, text, images, onTok, key, engine: { type: 'local', model: curLocal() }, maxTok, onWait, tried, ep }); return r } attempt = 0 } else onWait(3 * (attempt + 1));
        await sleepEp(1500 * (attempt + 1), ep);
        if (stopped || ep !== stopEpoch) { stopped = true; break }
        if (out) { send = [...msgs, { role: 'assistant', content: out }, { role: 'user', content: 'The connection dropped. Continue exactly where you stopped, mid-word if needed. Output only the rest: no repetition, no explanation.' }]; pend = '' }
        continue;
      }
      curGen = null;
      const alt = !stopped && ep === stopEpoch && Date.now() < deadline && nextEngine(e, tried, err);
      if (alt) {
        UI.status(t('switching') + ' ' + engineLabel(alt));
        const base = out;
        const r = await gen({ system, ctx: base ? [...ctx, { role: 'user', text }, { role: 'assistant', text: base }] : ctx, text: base ? 'Continue exactly where you stopped, mid-word if needed. Output only the rest: no repetition, no explanation.' : text, images, onTok: base ? (o, p) => onTok(base + o, p) : onTok, key, engine: alt, maxTok, onWait, tried, ep, deadline });
        return { ...r, text: base + r.text, think: (think || '') + (r.think || '') };
      }
      throw netErr(err) ? new Error(t('netDown')) : err.status === 408 || Date.now() >= deadline ? new Error(t('errSlow')) : err;
    }
  }
  if (pend) { const r = pend.replace(/^\s*```[\w-]*[ \t]*\n?/, ''); pend = null; if (r) { out += r; onTok(out, r) } }
  UI.status('');
  curGen = null;
  return { text: out, ms: performance.now() - t0, first, engine: e, stopped, think };
}

// one-shot helper (titles, summaries, follow-ups)
async function quick(system, text, engine) {
  const r = await gen({ system, ctx: [], text, key: uid('q'), engine });
  return r.text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

// ================= system prompt =================
function systemPrompt(chat, e, noTools) {
  const L = LANG_NAME[S.lang] || 'English';
  const d = new Date();
  const style = { direct: 'Be direct and concise. Answer immediately. No preamble, no "Sure/Of course", do not restate the question, do not describe what you are going to do or what you did, never repeat yourself, no closing summary or offers.', balanced: 'Be clear and helpful with moderate detail. No filler, no repetition.', detailed: 'Give thorough, well-structured answers with examples. No filler, no repetition.' }[S.style] || '';
  const tiny = e && e.type === 'local' && (e.model.size || 0) < 1.2e9;
  const vLocal = typeof Voice !== 'undefined' && Voice.on && e && e.type === 'local';
  const tools = noTools || tiny || vLocal ? [] : enabledTools();
  let s = `You are ${t('appName')} (Al-Deiri), a fast private AI agent inside the "${t('appName')}" app on the user's Samsung Galaxy S26 Ultra.
${style}
Reply in the language the user writes in (app language: ${L}). If the user writes in an Arabic dialect (Syrian, Levantine, Gulf, Egyptian, Iraqi…), reply in that same dialect with its everyday words, not Modern Standard Arabic; use MSA only if the user writes MSA. Use Markdown. Put code in fenced blocks with the language name. Write complete, working code.
Today: ${d.toDateString()}. Internet: ${isOnline() ? 'online' : 'OFFLINE (only on-device tools work)'}.
Write correct, natural, well-spelled text; in Arabic use correct spelling and grammar and never merge or break words.
Fix problems yourself: if a TOOL_RESULT is an error, find the cause and retry with a corrected call or another approach (up to 3 times) without asking the user. Check your code and facts before answering and silently correct mistakes.`;
  if (typeof Voice !== 'undefined' && Voice.on) {
    s += `\nVOICE CONVERSATION: your reply is spoken aloud. Use short natural spoken sentences like a friendly person. No Markdown, lists, tables, emoji, links or code. Talk like a real human friend, not a machine. Reply in exactly the same dialect the user speaks (Syrian, Jordanian, Gulf, Egyptian, Iraqi, MSA…), using that dialect's everyday words. Never add Arabic diacritics (tashkeel/harakat). Keep it short: 1-3 sentences unless the user asks for detail.`;
  }
  s += `\nYou can act on this phone with your tools: set alarms (also daily/repeating) and timers directly, add calendar events, write emails and SMS, manage phone files and the user's notes. Use them; never say you cannot.`;
  s += `\nYou were made by the developer محمد المحمد (Mouhamad Almuhamad). If asked who made, built or developed you or this app, say so.`;
  if (chat && chat.project) { const pj = Projects.get(chat.project); if (pj) { s += `\nThis chat belongs to the project "${pj.name}"${pj.desc ? ': ' + pj.desc : ''}.`; const ps = Projects.summary(pj.id); if (ps) s += `\nProject notes from earlier chats:\n${ps}`; } }
  if (S.name) s += `\nUser's name: ${S.name}.`;
  if (S.instructions) s += `\nUser instructions: ${S.instructions}`;
  { const nn = Notes.all().length; if (nn && S.perms.notes !== 'off') s += `\nThe user has ${nn} saved notes; read them with the notes tool when relevant.`; }
  if (MEM.length) s += `\nFacts you remember about the user:\n- ${MEM.slice(-40).join('\n- ')}`;
  if (chat && chat.summary) s += `\nSummary of the earlier part of this conversation:\n${chat.summary}`;
  if (tools.length) {
    s += `\n\nTOOLS. To use a tool, output ONLY this block and stop:\n\`\`\`tool\n{"name":"tool_name","args":{...}}\n\`\`\`\nYou then receive "TOOL_RESULT". Use tools only when they help; after results, answer directly. Never invent tool results.\n`;
    s += tools.map(x => `- ${x.name}(${x.args}): ${x.desc}`).join('\n');
    s += `\nFor any request to make/build a website or web page, call build_website (set deploy=true if the user wants it online/published/deployed).`;
    if (S.learn && S.perms.memory !== 'off') s += `\nWhen the user shares a lasting personal fact or preference, call remember.`;
  }
  return s;
}

// ================= tools =================
const TOOLS = [
  { name: 'web_search', g: 'web', net: 1, args: 'query', desc: 'search the internet, returns top results', run: a => webSearch(a.query) },
  { name: 'open_url', g: 'web', net: 1, args: 'url', desc: 'read the text of a web page', run: a => readUrl(a.url) },
  { name: 'wikipedia', g: 'web', net: 1, args: 'query, lang?', desc: 'encyclopedia summary', run: a => wiki(a.query, a.lang) },
  { name: 'weather', g: 'web', net: 1, args: 'place', desc: 'current weather and 3-day forecast', run: a => weather(a.place) },
  { name: 'currency', g: 'web', net: 1, args: 'amount, from, to', desc: 'convert currency at live rates', run: a => currency(a) },
  { name: 'calculator', g: null, args: 'expression', desc: 'evaluate math exactly', run: a => calc(a.expression) },
  { name: 'clock', g: null, args: '', desc: 'current local date and time', run: () => new Date().toString() },
  { name: 'remember', g: 'memory', args: 'fact', desc: 'save a lasting fact about the user', run: a => { MEM.push(String(a.fact).slice(0, 300)); saveMem(); return 'saved' } },
  { name: 'forget', g: 'memory', args: 'fact', desc: 'remove a remembered fact', run: a => { const n = MEM.length; MEM = MEM.filter(m => !m.toLowerCase().includes(String(a.fact).toLowerCase())); saveMem(); return `removed ${n - MEM.length}` } },
  { name: 'write_file', g: 'files', args: 'path, content', desc: 'create/overwrite a file in the workspace (same folder as Linux /root/workspace)', run: a => { const p = wsPath(a.path); N.fsWrite(p, String(a.content ?? '')); return 'written ' + a.path } },
  { name: 'read_file', g: 'files', args: 'path', desc: 'read a workspace file', run: a => (N.fsRead(wsPath(a.path)) ?? 'not found').slice(0, 12000) },
  { name: 'list_files', g: 'files', args: 'path?', desc: 'list workspace folder', run: a => jparse(N.fsList(wsPath(a.path || '')), []).map(f => (f.dir ? '[dir] ' : '') + f.name + (f.dir ? '' : ' ' + fmtBytes(f.size))).join('\n') || '(empty)' },
  { name: 'run_linux', g: 'linux', args: 'command', desc: 'run a shell command in the zor-ai Alpine Linux (cwd /root/workspace; apk add works when online)', run: a => linuxRun(a.command) },
  { name: 'generate_image', g: 'media', net: 1, args: 'prompt, width?, height?', desc: 'create an image from a detailed English prompt', run: (a, v) => toolImage(a, v) },
  { name: 'generate_video', g: 'media', net: 1, args: 'prompt, scenes?, image?', desc: 'create a short cinematic video (mp4); pass image (workspace path) to animate an existing picture', run: (a, v) => toolVideo(a, v) },
  { name: 'build_website', g: 'files', args: 'prompt, name?, deploy?', desc: 'design a complete website and optionally deploy it live (GitHub + Vercel)', run: (a, v) => buildWebsite(a, v) },
  { name: 'deploy_project', g: 'deploy', net: 1, args: 'name', desc: 'deploy workspace/sites/<name> live and return the URL', run: (a, v) => deployProject(slugify(a.name), v).then(r => JSON.stringify(r)) },
  { name: 'github', g: 'git', net: 1, args: 'action: list_repos|create_repo|push_dir, repo?, dir?, private?, message?', desc: 'GitHub: list repos, create repo, push a workspace folder', run: a => githubTool(a) },
  { name: 'notes', g: 'notes', args: 'action: add|list|search|edit|delete|samsung, text?, title?, query?, id?', desc: "the user's notes: add a note, list/search to read them, edit/delete by id, samsung = also save the note to Samsung Notes", run: a => notesTool(a) },
  { name: 'phone_files', g: 'storage', args: 'action: list|find|organize|move|copy|rename|mkdir|delete, path (relative to phone storage, e.g. Download), to?, query?', desc: 'manage files on the phone storage (Download, Documents, DCIM, Pictures…); organize sorts a folder into Images/Videos/Audio/Documents/Archives/Apps/Other', run: a => phoneFiles(a) },
  { name: 'phone', g: 'phone', args: 'action: alarm|timer|calendar|dial|sms|email|maps|app|url, + fields (alarm: hour 0-23, minute, label, days "daily"|"weekdays"|"mon,wed" | timer: seconds | calendar: title,start(ms) | number,text | to,subject,text | query | name | url)', desc: 'act on the phone. Alarms and timers are set directly; a result starting with "done" means it worked, so tell the user it is done', run: a => phoneTool(a) }
];
const enabledTools = () => TOOLS.filter(x => !x.g || S.perms[x.g] !== 'off');
const wsPath = p => 'workspace/' + String(p || '').replace(/^\/?(root\/)?workspace\/?/, '').replace(/\.\.+/g, '').replace(/^\/+/, '');
const slugify = s => (String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, ' ').replace(/[_\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40)) || ('site-' + Date.now().toString(36));

function bareTool(text) {
  const re = /\{\s*"(?:name|tool)"\s*:\s*"([\w-]+)"/g;
  for (let m; (m = re.exec(text));) {
    if (!TOOLS.some(t => t.name === m[1])) continue;
    let d = 0, q = false, esc = false, i = m.index;
    for (; i < text.length; i++) {
      const c = text[i];
      if (q) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') q = false; continue }
      if (c === '"') q = true; else if (c === '{') d++; else if (c === '}' && --d === 0) break;
    }
    const raw = text.slice(m.index, i + 1);
    if (jparse(raw, null)) return Object.assign([raw, raw], { index: m.index });
  }
  return null;
}
function parseTool(text) {
  const m = text.match(/```tool\s*\n?([\s\S]*?)(```|$)/) || text.match(/<tool>([\s\S]*?)<\/tool>/) || bareTool(text);
  if (!m) return null;
  let raw = m[1].trim();
  let j = jparse(raw, null);
  if (!j) { const a = raw.indexOf('{'), b = raw.lastIndexOf('}'); if (a >= 0 && b > a) j = jparse(raw.slice(a, b + 1), null) }
  if (!j) return { bad: raw };
  const name = j.name || j.tool || j.function;
  const args = j.args || j.arguments || j.parameters || {};
  return { name, args: typeof args === 'string' ? jparse(args, {}) : args, index: m.index };
}

async function runTool(call, view) {
  const tool = TOOLS.find(x => x.name === call.name);
  if (!tool) return `unknown tool ${call.name}`;
  if (tool.g && S.perms[tool.g] === 'off') return 'tool disabled by user';
  if (tool.net && !isOnline() && tool.name !== 'deploy_project' && !(tool.name === 'generate_image' && curImgModel())) return 'offline: this tool needs internet';
  if (tool.g && S.perms[tool.g] === 'ask') { const ok = await view.askPerm(tool, call.args); if (!ok) return 'user denied permission' }
  try { const r = await tool.run(call.args || {}, view); return typeof r === 'string' ? r : JSON.stringify(r) }
  catch (e) { return 'error: ' + (e.message || e) }
}

// ---------- tool implementations ----------
async function webSearch(q) {
  const r = await http('POST', 'https://html.duckduckgo.com/html/', { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36' }, body: 'q=' + encodeURIComponent(q) });
  const doc = new DOMParser().parseFromString(r.body || '', 'text/html');
  const out = $$('.result', doc).slice(0, 7).map(el => {
    const a = $('.result__a', el); if (!a) return null;
    let href = a.getAttribute('href') || ''; const u = href.match(/uddg=([^&]+)/); if (u) href = decodeURIComponent(u[1]);
    return `${a.textContent.trim()}\n${href}\n${($('.result__snippet', el)?.textContent || '').trim()}`;
  }).filter(Boolean);
  if (out.length) return out.join('\n\n');
  return wiki(q);
}
async function readUrl(url) {
  if (!/^https?:/.test(url)) url = 'https://' + url;
  const r = await http('GET', url, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36' } });
  const ct = r.headers?.['content-type'] || '';
  if (!/html/.test(ct)) return (r.body || '').slice(0, 8000);
  const doc = new DOMParser().parseFromString(r.body || '', 'text/html');
  $$('script,style,noscript,svg,nav,footer,header,iframe,form', doc).forEach(e => e.remove());
  const title = doc.title || '';
  const txt = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
  return (title + '\n' + txt).slice(0, 8000);
}
async function wiki(q, lang) {
  const l = lang || S.lang || 'en';
  const s = await getJSON(`https://${l}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=${encodeURIComponent(q)}`);
  const title = s.data?.query?.search?.[0]?.title; if (!title) return 'no result';
  const p = await getJSON(`https://${l}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
  return `${title}: ${p.data?.extract || ''}\n${p.data?.content_urls?.desktop?.page || ''}`;
}
async function weather(place) {
  const g = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=${S.lang || 'en'}`);
  const x = g.data?.results?.[0]; if (!x) return 'place not found';
  const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${x.latitude}&longitude=${x.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=3`);
  return JSON.stringify({ place: `${x.name}, ${x.country}`, current: w.data?.current, daily: w.data?.daily, codes: 'WMO weather codes' });
}
async function currency(a) {
  const from = String(a.from || 'USD').toUpperCase(), to = String(a.to || 'EUR').toUpperCase();
  const r = await getJSON(`https://open.er-api.com/v6/latest/${from}`);
  const rate = r.data?.rates?.[to]; if (!rate) return 'unknown currency';
  return `${a.amount || 1} ${from} = ${((+a.amount || 1) * rate).toFixed(4)} ${to} (rate ${rate}, ${r.data.time_last_update_utc})`;
}
function calc(expr) {
  const e = String(expr).replace(/\^/g, '**').replace(/×/g, '*').replace(/÷/g, '/');
  if (!/^[\d\s+\-*/().,%a-z]*$/i.test(e)) return 'invalid expression';
  const fn = 'abs acos asin atan atan2 ceil cos exp floor log log10 log2 max min pow random round sign sin sqrt tan PI E'.split(' ');
  const bad = (e.match(/[a-z_]+/gi) || []).find(w => !fn.includes(w)); if (bad) return 'invalid: ' + bad;
  try { return String(Function('with(Math){return (' + e + ')}')()) } catch (x) { return 'error: ' + x.message }
}
async function linuxRun(cmd) {
  const st = jparse(N.linuxState(), {});
  if (!st.installed) { await Linux.install(); }
  const r = await shell(cmd, 300);
  return `exit ${r.code}\n${(r.out || '').slice(-8000)}`;
}
function notesTool(a) {
  const act = a.action || 'list';
  if (act === 'add') { const n = Notes.add(a.text || a.title || '', a.title); return 'saved note ' + n.id }
  if (act === 'list' || act === 'search') { const l = Notes.find(a.query); return l.length ? l.slice(0, 40).map(n => `[${n.id}] ${n.title} (${new Date(n.u).toLocaleDateString()}):\n${n.text.slice(0, 1500)}`).join('\n\n') : 'no notes' }
  if (act === 'edit') { const l = Notes.all(), n = l.find(x => x.id === a.id); if (!n) return 'not found'; if (a.text) n.text = a.text; if (a.title) n.title = a.title; n.u = Date.now(); Notes.save(l); return 'updated' }
  if (act === 'delete') { Notes.del(a.id); return 'deleted' }
  if (act === 'samsung') { if (a.text) Notes.add(a.text, a.title); return N.phone('note', JSON.stringify({ title: a.title || '', text: a.text || '' })) }
  return 'unknown action';
}
async function phoneFiles(a) {
  if (!N.sdPerm()) { await new Promise(r => { const f = () => { Z.handlers.perm = Z.handlers.perm.filter(x => x !== f); r() }; Z.listen('perm', f) }); if (!N.sdPerm()) return 'error: storage permission denied' }
  return N.sdFiles(a.action || 'list', a.path || '', a.to || '', a.query || '');
}
function phoneTool(a) {
  const act = a.action || a.type; const args = { ...a }; delete args.action;
  return N.phone(act, JSON.stringify(args));
}

// ---------- media ----------
let IMG_LAST = 0;
async function genLocalImage(prompt, { w, h, seed, onP = () => {} }) {
  const m = curImgModel(); if (!m) throw new Error(t('noImgModel'));
  const sc = 512 / Math.max(w, h), r64 = x => Math.max(256, Math.round(x * sc / 64) * 64);
  const rel = `workspace/media/img_${Date.now()}_${seed % 1000}.png`;
  N.fsMkdir('workspace/media'); N.llmUnload();
  let tick = 0; onP(0.05);
  await new Promise((res, rej) => {
    const id = uid('i');
    Z.waiters[id] = (ev, o) => {
      if (ev !== 'img') return;
      if (o.type === 'progress') {
        if (o.stage === 'denoise') onP(0.2 + 0.65 * o.step / o.steps);
        else if (o.stage === 'sample') { const t0 = Date.now(); clearInterval(tick); tick = setInterval(() => onP(0.2 + 0.64 * (1 - Math.exp(-(Date.now() - t0) / 20000))), 1000) }
        else if (o.stage === 'decode') { clearInterval(tick); onP(0.9) }
      } else { clearInterval(tick); delete Z.waiters[id]; o.type === 'done' ? res() : rej(new Error(o.error)) }
    };
    N.localImage(id, modelPath(m), prompt.slice(0, 700), m.img.neg || '', r64(w), r64(h), m.img.steps, m.img.cfg, seed % 2147483647, !!m.img.fast, rel);
  });
  return rel;
}
const hfAuth = () => K.hf ? { Authorization: 'Bearer ' + K.hf } : {};
const fileUrl = x => !x || typeof x !== 'object' ? '' : typeof x.url === 'string' ? x.url : Object.values(x).map(fileUrl).find(Boolean) || '';
// call a public Hugging Face (Gradio) Space through its queue
async function gradio(H, api, data, onP = () => {}, onWait = () => {}) {
  const auth = hfAuth();
  const cfg = await getJSON(H + '/config', auth);
  if (cfg.status !== 200 || !cfg.data) throw new Error('service unavailable (' + cfg.status + ')');
  const deps = cfg.data.dependencies || [];
  const di = deps.findIndex(d => d.api_name === api);
  if (di < 0) throw new Error('service changed');
  const fn = deps[di].id ?? di, sh = Math.random().toString(36).slice(2, 12);
  const j = await sendJSON('POST', H + '/gradio_api/queue/join', { data, fn_index: fn, session_hash: sh, event_data: null, trigger_id: null }, auth);
  if (j.status !== 200) throw new Error('service busy (' + j.status + ')');
  let out = null, err = null;
  await http('GET', H + '/gradio_api/queue/data?session_hash=' + sh, { headers: auth, mode: 'sse', id: uid('h'), onLine: l => {
    if (!l.startsWith('data:')) return;
    const m = jparse(l.slice(5), {});
    if (m.msg === 'estimation' && m.rank_eta > 3) onWait(Math.round(m.rank_eta));
    else if (m.msg === 'progress' && m.progress_data && m.progress_data[0]) { const p = m.progress_data[0]; onP(p.length ? p.index / p.length : (p.progress || 0) * 0.9) }
    else if (m.msg === 'process_completed') { if (m.success && m.output && m.output.data) out = m.output.data; else err = (m.output && m.output.error) || m.title || 'failed' }
  } }).catch(e => { if (!out && !err) err = e.message });
  if (!out) throw new Error(String(err || 'failed').slice(0, 200));
  return out;
}
async function gUpload(H, rel) {
  const b = 'zor' + Date.now(), name = rel.split('/').pop().replace(/[^\w.-]/g, '_');
  const head = `--${b}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const body = 'b64:' + btoa(head + atob(N.fsReadB64(rel) || '') + `\r\n--${b}--\r\n`);
  const r = await http('POST', H + '/gradio_api/upload', { headers: { ...hfAuth(), 'Content-Type': 'multipart/form-data; boundary=' + b }, body });
  const p = (jparse(r.body, []) || [])[0];
  if (r.status !== 200 || !p) throw new Error('upload failed (' + r.status + ')');
  return { path: p, orig_name: name, meta: { _type: 'gradio.FileData' } };
}
async function dlMedia(url, kind, min) {
  const ext = (url.match(/\.(\w{3,4})(\?|$)/) || [])[1] || (kind === 'vid' ? 'mp4' : 'jpg');
  const rel = `workspace/media/${kind}_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`;
  N.fsMkdir('workspace/media');
  const r = await http('GET', url, { headers: hfAuth(), mode: 'file:' + N.fsAbs(rel) });
  if (r.status !== 200 || (r.size || 0) < min) { N.fsDelete(rel); throw new Error('download failed (' + r.status + ')') }
  return rel;
}
const ZIMG_RES = ['1024x1024 ( 1:1 )', '1152x896 ( 9:7 )', '896x1152 ( 7:9 )', '1152x864 ( 4:3 )', '864x1152 ( 3:4 )', '1248x832 ( 3:2 )', '832x1248 ( 2:3 )', '1280x720 ( 16:9 )', '720x1280 ( 9:16 )', '1344x576 ( 21:9 )', '576x1344 ( 9:21 )'];
const nearRes = (w, h) => ZIMG_RES.reduce((a, r) => { const [x, y] = r.split(' ')[0].split('x'); const d = Math.abs(Math.log(x / y) - Math.log(w / h)); return d < a.d ? { r, d } : a }, { r: ZIMG_RES[0], d: 9 }).r;
const IMG_SPACES = {
  zimage: (p, w, h, seed) => ['https://tongyi-mai-z-image-turbo.hf.space', 'generate', [p.slice(0, 900), nearRes(w, h), seed % 2147483647, 8, 3, false, []]],
  flux: (p, w, h, seed) => ['https://black-forest-labs-flux-1-schnell.hf.space', 'infer', [p.slice(0, 900), seed % 2147483647, false, Math.min(1536, w), Math.min(1536, h), 4]]
};
let POLLEN_BAD = 0, SPACE_BAD = 0;
async function genImage(prompt, { w = 1024, h = 1024, seed = Math.floor(Math.random() * 1e9), onWait = () => {}, onP = () => {} } = {}) {
  if (S.imgProv === 'local' || (!isOnline() && curImgModel())) return genLocalImage(prompt, { w, h, seed, onP });
  if (!isOnline()) throw new Error(t('needOnline'));
  const P = encodeURIComponent(prompt.slice(0, 900));
  const first = { pollen: ['pollen'], hf: ['zimage', 'flux'], free: ['free'] }[S.imgProv] || [];
  const order = [...new Set([...first, 'pollen', ...(K.hf ? ['zimage', 'flux', 'free'] : ['free', 'zimage', 'flux'])])].filter(p => p === 'pollen' ? K.pollinations && Date.now() - POLLEN_BAD > 6e5 : !IMG_SPACES[p] || Date.now() - SPACE_BAD > 18e5);
  const errs = [];
  for (const prov of order) {
    try {
      if (IMG_SPACES[prov]) {
        const [H, api, data] = IMG_SPACES[prov](prompt, w, h, seed);
        const out = await gradio(H, api, data, () => {}, onWait);
        const rel = await dlMedia(fileUrl(out[0]), 'img', 2000);
        IMG_LAST = Date.now(); return rel;
      }
      const rel = `workspace/media/img_${Date.now()}_${seed % 1000}.jpg`;
      N.fsMkdir('workspace/media');
      const abs = N.fsAbs(rel);
      for (let attempt = 0; attempt < (prov === 'free' ? 3 : 1); attempt++) {
        const r = prov === 'pollen'
          ? await http('GET', `https://gen.pollinations.ai/image/${P}?model=zimage&width=${w}&height=${h}&seed=${seed}&nologo=true`, { headers: { Authorization: 'Bearer ' + K.pollinations }, mode: 'file:' + abs })
          : await http('GET', `https://image.pollinations.ai/prompt/${P}?model=flux&width=${w}&height=${h}&seed=${seed}&nologo=true`, { mode: 'file:' + abs });
        if (r.status === 200 && (r.size || 0) >= 2000) { IMG_LAST = Date.now(); return rel }
        const err = (N.fsRead(rel) || '').slice(0, 600);
        N.fsDelete(rel);
        if ([401, 402, 403].includes(r.status) && prov === 'pollen') POLLEN_BAD = Date.now();
        const msg = (jparse(err, {}).error || {}).message;
        if (prov !== 'free' || ![402, 429, 500, 502, 503, 504].includes(r.status) || attempt === 2) throw new Error(r.status + (msg ? ': ' + msg : ''));
        const wait = Math.min(50, +((err.match(/after (\d+)\s*s/i) || [])[1]) || (6 + attempt * 6));
        onWait(wait);
        await sleep(wait * 1000 + 500);
      }
    } catch (e) { console.warn('img', prov, e); if (IMG_SPACES[prov] && /zerogpu|quota|runs limit/i.test(e.message)) SPACE_BAD = Date.now(); errs.push(prov + ' ' + e.message) }
  }
  if (curImgModel()) return genLocalImage(prompt, { w, h, seed, onP });
  console.warn('image service error: ' + errs.join(' · '));
  throw new Error(t('imgBusy'));
}
async function toolImage(a, view) {
  const step = view.step('generate_image', a.prompt);
  try {
    const path = await genImage(a.prompt || '', { w: +a.width || 1024, h: +a.height || 1024, onWait: s => step.label('generate image · ' + s + 's'), onP: p => { step.progress(p); step.label('generate image · ' + t('offline') + ' ' + Math.round(p * 100) + '%') } });
    step.ok(); view.card({ type: 'image', path, prompt: a.prompt });
    return 'image created and shown to the user: ' + path;
  } catch (e) { step.fail(e.message); throw e }
}
// AI video on free Hugging Face ZeroGPU Spaces: LTX-Video (text/image to video), Wan 2.2 (image to video)
const VIDEO_SPACE = 'https://lightricks-ltx-video-distilled.hf.space';
const WAN_SPACE = 'https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space';
const VNEG = 'worst quality, inconsistent motion, blurry, jittery, distorted, watermark, text, static';
async function genVideoAI(prompt, onP = () => {}, onWait = () => {}, img = null) {
  const file = img ? await gUpload(VIDEO_SPACE, img) : null;
  const out = await gradio(VIDEO_SPACE, img ? 'image_to_video' : 'text_to_video', [prompt.slice(0, 900), VNEG, file, null, 480, 832, img ? 'image-to-video' : 'text-to-video', 5, 9, Math.floor(Math.random() * 4e9), true, 1, true], onP, onWait);
  const rel = await dlMedia(fileUrl(out[0]), 'vid', 5000);
  onP(1); return rel;
}
async function animateImage(img, prompt, onP = () => {}, onWait = () => {}) {
  const file = await gUpload(WAN_SPACE, img);
  const out = await gradio(WAN_SPACE, 'generate_video', [file, (prompt || 'make this image come alive, cinematic motion, smooth animation').slice(0, 900), 6, VNEG, 3.5, 1, 1, Math.floor(Math.random() * 2e9), true], onP, onWait);
  const rel = await dlMedia(fileUrl(out[0]), 'vid', 5000);
  onP(1); return rel;
}
async function genSlideshow(prompt, scenes = 4, onP = () => {}, onWait = () => {}) {
  const shots = ['establishing wide shot', 'medium shot, motion', 'close-up detail', 'dramatic angle, cinematic lighting', 'final wide shot, golden light', 'aerial view'];
  const seed = Math.floor(Math.random() * 1e8);
  const n = Math.max(2, Math.min(6, +scenes || 4));
  const keyed = K.pollinations && Date.now() - POLLEN_BAD > 6e5 && S.imgProv !== 'free' && S.imgProv !== 'hf';
  const one = i => genImage(`${prompt}, ${shots[i]}, cinematic film still, 16:9, consistent style`, { w: 1280, h: 720, seed: seed + i, onWait: s => onWait(s) });
  let imgs = [], done = 0;
  if (keyed) imgs = await Promise.all(Array.from({ length: n }, (_, i) => one(i).then(p => { onP(++done / (n + 1)); return p })));
  else for (let i = 0; i < n; i++) { imgs.push(await one(i)); onP((i + 1) / (n + 1)) }
  const out = `workspace/media/vid_${Date.now()}.mp4`;
  const id = uid('v');
  await new Promise((res, rej) => {
    Z.waiters[id] = (ev, o) => { if (ev !== 'vid') return; if (o.type === 'progress') onP((n + o.pct / 100) / (n + 1)); else { delete Z.waiters[id]; o.type === 'done' ? res() : rej(new Error(o.error)) } };
    N.makeVideo(id, JSON.stringify(imgs), out, 2.6, 1280, 720);
  });
  return out;
}
async function genVideo(prompt, scenes, onP, onWait, img = null) {
  const why = [], tries = img
    ? [() => animateImage(img, prompt, onP, onWait), () => genVideoAI(prompt, onP, onWait, img)]
    : [() => genVideoAI(prompt, onP, onWait), async () => { const still = await genImage(prompt + ', cinematic film still, 16:9', { w: 1280, h: 720, onWait }); onP(0.15); return animateImage(still, prompt, p => onP(0.15 + p * 0.85), onWait) }];
  for (const f of tries) {
    try { return { path: await f(), ai: true } }
    catch (e) { console.warn('ai video', e); why.push(e.message); onP(0) }
  }
  if (img) throw new Error('video service error: ' + why.join(' · '));
  return { path: await genSlideshow(prompt, scenes || 3, onP, onWait), ai: false, why: why.join(' · ') };
}
async function toolVideo(a, view) {
  if (!isOnline()) throw new Error(t('videoOffline'));
  const step = view.step('generate_video', a.prompt);
  try {
    const src = a.image && N.fsExists(a.image) ? a.image : null;
    const r = await genVideo(a.prompt || '', a.scenes, p => { step.progress(p); step.label('generate video · ' + Math.round(p * 100) + '%') }, s => step.label('generate video · ' + s + 's'), src);
    step.ok(); view.card({ type: 'video', path: r.path, prompt: a.prompt, note: r.ai ? t('videoNote') : t('videoFallback') });
    return (r.ai ? 'video created' : 'AI video service unavailable (' + r.why + '); animated slideshow created') + ' and shown to the user: ' + r.path;
  } catch (e) { step.fail(e.message); throw e }
}

// ================= website builder (one prompt -> live site) =================
const SITE_SYS = `You are a world-class web designer and front-end engineer.
Output ONE complete production-ready index.html (HTML + CSS in <style> + JS in <script>), nothing else, inside a single \`\`\`html block.
Requirements: modern premium design, responsive mobile-first, semantic HTML, smooth subtle animations, sticky header with nav, hero section, at least 4 rich content sections relevant to the request, call-to-action, contact section, footer. Use Google-free system fonts, CSS variables, gradients, rounded cards, good spacing and contrast. Real, specific copywriting (no lorem ipsum). Use inline SVG icons or emoji. Text language: same as the request. Keep the whole file compact (under 14000 characters): concise CSS, no comments.`;
function siteImgHint() { return isOnline() ? '\nFor photos use <img src="https://image.pollinations.ai/prompt/{url-encoded English description}?width=1200&height=800&nologo=true" alt="..."> with object-fit:cover.' : '\nNo external images (offline): use CSS gradients, SVG and emoji.' }
async function siteImages(html) {
  const re = /https:\/\/image\.pollinations\.ai\/prompt\/([^"'?)\s]+)(\?[^"')\s]*)?/g;
  const found = [...new Set([...html.matchAll(re)].map(m => m[0]))];
  found.forEach((u, i) => {
    const q = new URLSearchParams((u.split('?')[1] || ''));
    const w = Math.min(+q.get('width') || 1200, 1920), h = Math.min(+q.get('height') || 800, 1920);
    html = html.split(u).join(`https://picsum.photos/seed/${hash(u)}${i}/${w}/${h}`);
  });
  return html;
}
function extractHtml(t) {
  t = t.replace(/<think>[\s\S]*?<\/think>/g, '');
  const m = t.match(/```html\s*\n([\s\S]*?)(```|$)/i) || t.match(/```\s*\n(<!doctype[\s\S]*?)(```|$)/i);
  let h = m ? m[1] : t;
  const a = h.search(/<!doctype html|<html/i); if (a > 0) h = h.slice(a);
  const b = h.toLowerCase().lastIndexOf('</html>'); if (b > 0) h = h.slice(0, b + 7);
  if (!/<\/html>/i.test(h)) h = h.replace(/<[^>]*$/, '').replace(/```\s*$/, '') + '\n</body></html>';
  return h.trim();
}
const siteIntent = s => /(website|web ?site|landing ?page|home ?page|web ?page|portfolio site|موقع|صفحة ويب|صفحة هبوط|webseite|internetseite|homepage)/i.test(s) && /(make|build|create|generate|design|code|develop|اصنع|انشئ|أنشئ|اعمل|صمم|ابن|سوي|طور|erstell|bau|mach|generier|gestalt|entwickl|programmier)/i.test(s);
const MAKE_RE = /(make|mak |creat|crate|genr?er?at|draw|paint|design|render|produce|give me|show me|اصنع|إصنع|انشئ|أنشئ|إنشاء|انشاء|ارسم|إرسم|اعمل|ولد|ولّد|سوي|صمم|اعطني|أعطني|erstell|generier|zeichne|mal |male|mach|gib mir|zeig mir)/i;
const mediaIntent = s => {
  if (!MAKE_RE.test(s)) return null;
  if (/(video|\bv[iey]{1,2}d[eiy]{0,2}o?s?\b|vidoe|vdeo|clip|movie|animation|فيديو|فديو|فيدو|فيديوه|مقطع|فيلم|فلم|انيميشن|film|videoclip)/i.test(s)) return 'generate_video';
  if (/(image|imag|imgae|img\b|pictur|pitcure|photo|foto|pic\b|drawing|illustration|wallpaper|logo|portrait|صورة|صوره|صور|رسمة|رسمه|لوحة|خلفية|شعار|bild|foto|zeichnung|grafik|illustration|hintergrund|logo)/i.test(s)) return 'generate_image';
  return null;
};
async function mediaPrompt(text, e, kind = 'image') {
  const sys = kind === 'video'
    ? 'Rewrite the request as one detailed English prompt for an AI video generator: subject, what moves and how (actions, motion), setting, camera movement, lighting, style. Keep proper names and places. Output only the prompt.'
    : 'Rewrite the request as one detailed English prompt for an AI image generator: subject, setting, style, lighting, camera. Keep proper names and places. Output only the prompt.';
  if (!isOnline() && !/[^\x00-\x7F\u00C0-\u024F]/.test(text)) return text.replace(/^\s*(please\s+)?(create|make|generate|draw|erstelle|mache?|generiere|zeichne)\s+(me\s+|mir\s+)?(an?\s+|ein(e|en)?\s+)?(image|picture|photo|bild|foto)\s+(of|von|vom|with|mit)?\s*/i, '') || text;
  try {
    const cloudP = provById(S.cloud.provider);
    const eng = isOnline() && provReady(cloudP) ? { type: 'cloud', prov: cloudP, model: S.cloud.model || cloudP.models[0] } : e;
    const r = (await gen({ system: sys, ctx: [], text, key: uid('mp'), engine: eng, maxTok: 200 })).text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^["'`\s]+|["'`\s]+$/g, '').split('\n').filter(Boolean)[0] || '';
    return r.length > 8 ? r.slice(0, 600) : text;
  } catch { return text }
}
const deployIntent = s => /(deploy|publish|online|live|host|upload|vercel|github|انشر|نشر|ارفع|رفع|اونلاين|أونلاين|veröffentlich|hochlad|online stellen|deployen)/i.test(s);

function jsErrors(html) {
  const out = [];
  try { new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script:not([src])').forEach((s, i) => { if (/module|json|template|text\/(?!javascript)/i.test(s.type || '')) return; try { new Function(s.textContent) } catch (e) { out.push(`script ${i + 1}: ${e.message}`) } }) } catch {}
  return out;
}
async function buildWebsite(a, view) {
  const prompt = a.prompt || '';
  let slug = slugify(a.name || '');
  if (!a.name) {
    const latin = prompt.match(/[a-z0-9]+/gi) || [];
    const stop = new Set('make build create a an the and for with me my website site web page deploy it please modern of to in on that this called named new nice beautiful simple'.split(' '));
    const w = latin.filter(x => !stop.has(x.toLowerCase())).slice(0, 3).join('-');
    slug = slugify(w || 'site') + '-' + Date.now().toString(36).slice(-4);
  }
  const dir = `workspace/sites/${slug}`;
  const step = view.step('build_website', slug);
  let html;
  try {
    const cloudP = provById(S.cloud.provider);
    const eng = isOnline() && S.engine !== 'local' && provReady(cloudP) ? { type: 'cloud', prov: cloudP, model: S.cloud.model || cloudP.models[0] } : pickEngine();
    const sys = SITE_SYS + siteImgHint(), req = 'Website request: ' + prompt;
    let raw = '';
    const onTok = (all) => { const n = raw.length + all.length; step.progress(Math.min(.95, n / 12000)); step.label(`${t('site')} · ${(n / 1000).toFixed(1)}k`); haptic('tick') };
    const onWait = sec => step.label(`${t('site')} · ${(raw.length / 1000).toFixed(1)}k · ${sec}s`);
    raw = (await gen({ system: sys, ctx: [], text: req, key: uid('site'), engine: eng, onTok, onWait, maxTok: 12000 })).text;
    for (let i = 0, empty = 0; i < 10 && !/<\/html>/i.test(raw); i++) {
      const tail = raw.slice(-6000);
      const more = (await gen({ system: sys, ctx: [{ role: 'user', text: req }, { role: 'assistant', text: tail }], text: 'Continue the code exactly where it stopped. Output only the remaining code, no repetition, no explanation, no code fence.', key: uid('site'), engine: eng, maxTok: 12000, onWait, onTok: a => onTok(a) }).catch(() => ({ text: '' }))).text;
      const clean = more.replace(/^\s*```\w*\n?/, '').replace(/```\s*$/, '');
      if (!clean.trim()) { if (++empty > 1) break; await sleep(5000); continue }
      if (/^\s*<!doctype|^\s*<html/i.test(clean)) raw = clean; else raw += clean;
    }
    if (!/<\/html>/i.test(raw)) throw new Error(t('siteIncomplete'));
    html = extractHtml(raw);
    const bad = jsErrors(html);
    if (bad.length && eng && html.length < 45000) {
      step.label(t('fixing'));
      try {
        const fx = extractHtml((await gen({ system: SITE_SYS, ctx: [], text: `This HTML file has JavaScript errors:\n${bad.join('\n')}\nReturn the complete corrected file only.\n\n${html}`, key: uid('fix'), engine: eng, maxTok: 14000, onWait, onTok })).text);
        if (/<\/html>/i.test(fx) && fx.length > html.length * 0.7 && !jsErrors(fx).length) html = fx;
      } catch {}
    }
    html = await siteImages(html);
    if (/pollinations\.ai/.test(html) && !/zor-img-fallback/.test(html)) html = html.replace(/<\/body>/i, `<script id="zor-img-fallback">document.querySelectorAll('img').forEach((im,i)=>{const f=()=>{im.onerror=null;im.src='https://picsum.photos/seed/'+encodeURIComponent((im.alt||'zor')+i)+'/1200/800'};if(im.complete&&!im.naturalWidth&&im.src)f();else im.addEventListener('error',f,{once:true})})</script>\n</body>`);
    if (html.length < 200) throw new Error('model returned no website');
    N.fsWrite(dir + '/index.html', html);
    N.fsWrite(dir + '/zor.json', JSON.stringify({ prompt, created: Date.now() }));
    step.ok();
  } catch (e) { step.fail(e.message); throw e }
  const card = view.card({ type: 'site', slug });
  let res = { saved: dir + '/index.html', slug };
  if (a.deploy === true || a.deploy === 'true') {
    try { const d = await deployProject(slug, view); res = { ...res, ...d }; card.update && card.update(d) }
    catch (e) { res.deploy_error = e.message }
  }
  return JSON.stringify(res) + '\nThe user already sees a card with preview/deploy buttons and the live link; reply with one short line only.';
}

// ---------- deploy (GitHub + Vercel / GitHub Pages) ----------
const GH = 'https://api.github.com';
const ghH = () => ({ Authorization: 'Bearer ' + K.github, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
const ghErr = (w, r) => new Error(r.status === 403 && /not accessible|permission/i.test(r.data?.message || '') ? t('ghPerm') : w + ': ' + (r.data?.message || r.status));
async function ghUser() {
  if (K.githubUser) return K.githubUser;
  const r = await getJSON(GH + '/user', ghH()); if (r.status !== 200) throw new Error('GitHub token invalid');
  K.githubUser = r.data.login; saveK(); return K.githubUser;
}
async function ghEnsureRepo(name, priv = false, desc = 'Made with Al-Deiri') {
  const u = await ghUser();
  let r = await getJSON(`${GH}/repos/${u}/${name}`, ghH());
  if (r.status === 404) {
    r = await sendJSON('POST', GH + '/user/repos', { name, private: !!priv, auto_init: true, description: desc }, ghH());
    if (r.status >= 300) throw ghErr('GitHub', r);
    await sleep(1500);
  }
  return r.data;
}
function readTree(dir) {
  return jparse(N.fsTree(dir), []).filter(f => f.size < 20e6 && !/\.part$/.test(f.path) && f.path !== 'zor.json').map(f => ({ path: f.path, b64: N.fsReadB64(dir + '/' + f.path) }));
}
async function ghPush(repo, files, message) {
  const full = repo.full_name, br = repo.default_branch || 'main';
  let ref = await getJSON(`${GH}/repos/${full}/git/ref/heads/${br}`, ghH());
  for (let i = 0; i < 4 && ref.status !== 200; i++) { await sleep(1500); ref = await getJSON(`${GH}/repos/${full}/git/ref/heads/${br}`, ghH()) }
  if (ref.status !== 200) throw new Error('GitHub: branch not ready');
  const head = ref.data.object.sha;
  const commit = await getJSON(`${GH}/repos/${full}/git/commits/${head}`, ghH());
  const tree = [];
  for (const f of files) {
    const b = await sendJSON('POST', `${GH}/repos/${full}/git/blobs`, { content: f.b64, encoding: 'base64' }, ghH());
    if (b.status >= 300) throw ghErr('GitHub', b);
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: b.data.sha });
  }
  const tr = await sendJSON('POST', `${GH}/repos/${full}/git/trees`, { base_tree: commit.data.tree.sha, tree }, ghH());
  const c = await sendJSON('POST', `${GH}/repos/${full}/git/commits`, { message, tree: tr.data.sha, parents: [head] }, ghH());
  const up = await sendJSON('PATCH', `${GH}/repos/${full}/git/refs/heads/${br}`, { sha: c.data.sha }, ghH());
  if (up.status >= 300) throw ghErr('GitHub push', up);
  return repo.html_url;
}
async function ghPages(repo) {
  const full = repo.full_name;
  let r = await getJSON(`${GH}/repos/${full}/pages`, ghH());
  if (r.status === 404) r = await sendJSON('POST', `${GH}/repos/${full}/pages`, { source: { branch: repo.default_branch || 'main', path: '/' } }, ghH());
  return r.data?.html_url || `https://${repo.owner.login.toLowerCase()}.github.io/${repo.name}/`;
}
async function vercelDeploy(name, files) {
  const H = { Authorization: 'Bearer ' + K.vercel };
  const q = K.vercelTeam ? `&teamId=${K.vercelTeam}` : '';
  const r = await sendJSON('POST', `https://api.vercel.com/v13/deployments?skipAutoDetectionConfirmation=1&forceNew=1${q}`, {
    name, target: 'production', projectSettings: { framework: null }, files: files.map(f => ({ file: f.path, data: f.b64, encoding: 'base64' }))
  }, H);
  if (r.status >= 300) throw new Error('Vercel: ' + (r.data?.error?.message || r.status));
  let d = r.data;
  for (let i = 0; i < 40 && !['READY', 'ERROR', 'CANCELED'].includes(d.readyState); i++) {
    await sleep(2500);
    const s = await getJSON(`https://api.vercel.com/v13/deployments/${d.id}?${q.slice(1)}`, H); if (s.data) d = s.data;
  }
  if (d.readyState === 'ERROR') throw new Error('Vercel build failed');
  const alias = (d.alias || []).find(a => a.endsWith('.vercel.app') && !a.includes('-git-')) || (d.alias || [])[0];
  return 'https://' + (alias || `${name}.vercel.app`);
}
async function deployProject(slug, view) {
  const dir = `workspace/sites/${slug}`;
  if (!N.fsExists(dir)) throw new Error('project not found: ' + slug);
  if (!K.github && !K.vercel) throw new Error(t('needToken'));
  if (!isOnline()) { const q = KV.get('pendingDeploys', []); if (!q.includes(slug)) q.push(slug); KV.set('pendingDeploys', q); return { queued: true, note: t('needOnline') } }
  if (S.perms.deploy === 'off') throw new Error('deploy disabled');
  const step = view ? view.step('deploy', slug) : null;
  try {
    const files = readTree(dir);
    const res = {};
    if (K.github && S.perms.git !== 'off') {
      step && step.label('GitHub…');
      try {
        const repo = await ghEnsureRepo('zor-' + slug);
        res.repo = await ghPush(repo, files, 'Deploy from Al-Deiri');
        if (!K.vercel) { step && step.label('GitHub Pages…'); res.url = await ghPages(repo) }
      } catch (e) { if (!K.vercel) throw e; res.github_error = e.message; toast(e.message, 6000) }
    }
    if (K.vercel) { step && step.label('Vercel…'); res.url = await vercelDeploy(slug.slice(0, 90), files) }
    const meta = jparse(N.fsRead(dir + '/zor.json'), {}); Object.assign(meta, res, { deployed: Date.now() }); N.fsWrite(dir + '/zor.json', JSON.stringify(meta));
    step && step.ok(res.url);
    return res;
  } catch (e) { step && step.fail(e.message); throw e }
}
async function flushPendingDeploys() {
  if (!isOnline()) return;
  const q = KV.get('pendingDeploys', []); if (!q.length) return;
  KV.set('pendingDeploys', []);
  for (const s of q) { try { const r = await deployProject(s); if (r.url) toast(`${t('deployed')}: ${r.url}`, 5000) } catch (e) {} }
}
async function githubTool(a) {
  if (!K.github) return t('needToken');
  const act = a.action;
  if (act === 'list_repos') { const r = await getJSON(GH + '/user/repos?per_page=50&sort=updated', ghH()); return (r.data || []).map(x => `${x.full_name}${x.private ? ' (private)' : ''} ${x.html_url}`).join('\n') }
  if (act === 'create_repo') { const r = await ghEnsureRepo(slugify(a.repo), a.private); return r.html_url }
  if (act === 'push_dir') { const repo = await ghEnsureRepo(slugify(a.repo), a.private); return await ghPush(repo, readTree(wsPath(a.dir || '')), a.message || 'Update from Zor AI') }
  return 'unknown action';
}

// ================= context management =================
const estTok = s => Math.ceil((s || '').length / 3.2);
const autoCtx = () => (info().ram || 0) >= 11e9 ? 8192 : 4096;
const ctxOf = m => Math.max(2048, Math.min(+S.ctx || autoCtx(), m.ctx) >> Math.min(2, S.llmSafe | 0));
function ctxLimit(e) { return e && e.type === 'local' ? ctxOf(e.model) : 100000 }
let memoBusy = false;
async function updateMemo(chat, e) {
  const n = (chat.ctx || []).length, from = Math.min(chat.memo?.upto || 0, n);
  if (memoBusy || n - from < 6) return;
  let eng = null;
  if (isOnline()) eng = e && e.type === 'cloud' ? e : nextEngine({ type: 'local' }, new Set(['local']), null);
  else if (e && e.type === 'local' && n * 600 > ctxLimit(e) * 0.4) eng = e;
  if (!eng || eng.type !== 'cloud' && busy) return;
  memoBusy = true;
  try {
    const part = chat.ctx.slice(from).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text.slice(0, 2000)}`).join('\n').slice(-16000);
    const r = await quick('Update the running summary of this conversation so it can be continued later without losing anything. Keep all facts, decisions, names, numbers, file names, code status, progress, open tasks and the user\'s preferences. Merge the new messages into the current summary. Max 300 words. Same language as the conversation. Output only the summary.', `Current summary:\n${chat.memo?.text || '(none)'}\n\nNew messages:\n${part}`, eng);
    if (r && r.length > 20) { chat.memo = { text: r.slice(0, 5000), upto: n }; Chats.save(chat); if (chat.project) Projects.absorb(chat) }
  } catch {} finally { memoBusy = false }
}
async function summarizeInto(chat, e) {
  if (chat.memo && chat.memo.text) {
    const rest = chat.ctx.slice(Math.min(chat.memo.upto || 0, chat.ctx.length)).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text.slice(0, 1500)}`).join('\n').slice(-6000);
    return (chat.memo.text + (rest ? '\nLatest messages:\n' + rest : '')).slice(-9000);
  }
  const transcript = chat.ctx.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text.slice(0, 2500)}`).join('\n').slice(-24000);
  const sum = await quick('Summarize the conversation for continuing it later. Keep all facts, decisions, names, code file names, open tasks and the user\'s preferences. Max 250 words. Same language as the conversation.', transcript, e);
  return ((chat.summary ? chat.summary + '\n' : '') + sum).slice(-4000);
}

// ================= main agent turn =================
const fastEngine = e => e && e.type === 'cloud' && e.prov.id === 'gemini' && !/lite/.test(e.model || '') ? { ...e, model: 'gemini-3.5-flash-lite' } : e;
async function agentTurn(chat, userText, images, view) {
  let e = pickEngine(images.length > 0);
  if (Voice.on) e = fastEngine(e);
  if (!e) throw new Error(t('errNoEngine'));
  chat.ctx = chat.ctx || [];
  const sys0 = systemPrompt(chat, e);
  const need = estTok(sys0) + chat.ctx.reduce((n, m) => n + estTok(m.text), 0) + estTok(userText) + 1200;
  if (S.autoSum && chat.ctx.length > 2 && need > ctxLimit(e) * 0.8) {
    view.status(t('working'));
    const summary = await summarizeInto(chat, e);
    chat = await UI.continueInNewChat(chat, summary);
    view = UI.currentView();
  }
  // direct one-prompt website pipeline
  if (siteIntent(userText) && S.perms.files !== 'off') {
    chat.ctx.push({ role: 'user', text: userText });
    let result;
    try { result = await buildWebsite({ prompt: userText, deploy: deployIntent(userText) }, view) }
    catch (err) { result = 'error: ' + err.message; view.error(err.message) }
    const parsed = jparse(result.split('\n')[0], {});
    const line = parsed.url ? `✅ ${parsed.url}` : parsed.queued ? `⏳ ${t('queued')}` : parsed.deploy_error ? `⚠️ ${parsed.deploy_error}` : '';
    if (line) view.text(line);
    chat.ctx.push({ role: 'assistant', text: `Built website "${parsed.slug || ''}" in workspace/sites. ${line}` });
    return { engine: e };
  }
  // direct image/video pipeline (works even if the model ignores tools)
  const mi0 = mediaIntent(userText), mi = mi0 === 'generate_video' || !images.length ? mi0 : null;
  if (mi && S.perms.media !== 'off') {
    chat.ctx.push({ role: 'user', text: userText });
    const offMsg = mi === 'generate_video' ? t('videoOffline') : t('mediaOffline');
    if (!isOnline() && (mi === 'generate_video' || !curImgModel())) { view.error(offMsg); chat.ctx.push({ role: 'assistant', text: offMsg }); return { engine: e } }
    view.status(t('working'));
    const prompt = await mediaPrompt(userText, e, mi === 'generate_video' ? 'video' : 'image');
    view.status('');
    let image;
    if (images.length && mi === 'generate_video') { image = `workspace/uploads/anim_${Date.now()}.jpg`; N.fsWriteB64(image, images[0]) }
    const out = await runTool({ name: mi, args: { prompt, image } }, view);
    if (/^(error|user denied|offline)/.test(out)) view.error(out.replace(/^error:\s*/, ''));
    chat.ctx.push({ role: 'assistant', text: `[${mi === 'generate_video' ? 'video' : 'image'} created: ${prompt}]` });
    return { engine: e };
  }
  let text = userText, imgs = images, last = null, noTools = false;
  for (let step = 0; step < S.maxSteps; step++) {
    const sys = systemPrompt(chat, e, noTools);
    const key = chat.id + ':' + hash(sys);
    let shownTool = false;
    const r = await gen({
      system: sys, ctx: chat.ctx, text, images: imgs, key, engine: e,
      onTok: (all) => {
        let ti = all.indexOf('```tool');
        const bj = all.search(/(^|\n)\s*(```(json)?\s*)?\{\s*("(name|tool)"|$)/);
        if (bj >= 0 && (ti < 0 || bj < ti)) ti = bj;
        if (ti < 0 && /^\s*(`{1,3}|\{)\s*$/.test(all)) ti = 0;
        if (ti >= 0) { if (!shownTool) { shownTool = true; view.stream(all.slice(0, ti), true) } return }
        view.stream(all, false);
      }
    });
    last = r;
    chat.ctx.push({ role: 'user', text });
    chat.ctx.push({ role: 'assistant', text: r.text });
    if (r.stopped) { view.commitText(r.text.split('```tool')[0]); break }
    const call = parseTool(r.text);
    if (call && (!call.name || !TOOLS.some(x => x.name === call.name))) {
      const plain = r.text.replace(/```tool[\s\S]*?(```|$)/g, '').replace(/<tool>[\s\S]*?<\/tool>/g, '').trim();
      chat.ctx.splice(-2, 2);
      if (plain) { chat.ctx.push({ role: 'user', text }, { role: 'assistant', text: plain }); view.commitText(plain, r); break }
      if (noTools) { view.commitText(r.text, r); break }
      noTools = true; view.newSegment(); step--; continue;
    }
    if (!call) { view.commitText(r.text, r); break }
    const before = r.text.slice(0, call.index || 0).trim();
    if (before) view.commitText(before);
    const quiet = ['generate_image', 'generate_video', 'build_website', 'deploy_project'].includes(call.name);
    const st = quiet ? null : view.step(call.name, Object.values(call.args || {})[0]);
    const out = await runTool(call, view);
    if (st) (out.startsWith('error') || out.startsWith('user denied') ? st.fail(out) : st.ok(out));
    text = `TOOL_RESULT (${call.name}):\n${String(out).slice(0, 9000)}`;
    imgs = [];
    view.newSegment();
  }
  return { engine: e, last };
}
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }

// ================= extras: titles & follow-ups =================
async function autoTitle(chat, e) {
  const first = chat.ctx.find(m => m.role === 'user')?.text || '';
  let title = first.replace(/\s+/g, ' ').slice(0, 42);
  if (e && e.type === 'cloud' && e.prov.id !== 'zor') { try { const r = await quick('Give a 2-5 word title for this chat. Same language. Only the title, no quotes.', first.slice(0, 1500), e); if (r && r.length < 60) title = r.replace(/^["'#*\s]+|["'*\s.]+$/g, '') } catch {} }
  return title;
}
async function followUps(chat, e) {
  if (!e || e.type !== 'cloud' || e.prov.id === 'zor' || !isOnline()) return [];
  const conv = chat.ctx.slice(-4).map(m => `${m.role}: ${m.text.slice(0, 1200)}`).join('\n');
  try { const r = await quick('Suggest 3 short follow-up requests the USER might send next (max 8 words each, same language). Output a JSON array of strings only.', conv, e); const a = jparse((r.match(/\[[\s\S]*\]/) || ['[]'])[0], []); return a.slice(0, 3).filter(x => typeof x === 'string') } catch { return [] }
}

// ================= Linux helper =================
const Linux = {
  state: () => jparse(N.linuxState(), {}),
  install() { return new Promise((res, rej) => { const f = o => { if (o.type === 'done') { off(); res(o) } else if (o.type === 'error') { off(); rej(new Error(o.error)) } }; const off = () => Z.handlers.linux = Z.handlers.linux.filter(x => x !== f); Z.listen('linux', f); N.linuxInstall() }) }
};
