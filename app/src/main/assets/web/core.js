'use strict';
// ---------- native bridge (with browser fallback for development) ----------
const HAS_N = typeof window.N !== 'undefined';
if (!HAS_N) {
  const mem = {}; const fsMem = {};
  window.N = {
    ready(){}, info(){ return JSON.stringify({version:'dev',code:0,abi:'x86_64',device:'Browser',ram:12e9,availRam:6e9,free:200e9,thermal:0,battery:80,charging:false,online:navigator.onLine,sdk:36,lang:'en'}) },
    online(){ return navigator.onLine }, haptic(){}, kvGet(k){ return localStorage.getItem('zor.'+k) }, kvSet(k,v){ v==null?localStorage.removeItem('zor.'+k):localStorage.setItem('zor.'+k,v) },
    fsRead(p){ return fsMem[p]??null }, fsWrite(p,s){ fsMem[p]=s; return true }, fsReadB64(p){ return fsMem[p]?btoa(unescape(encodeURIComponent(fsMem[p]))):null }, fsWriteB64(p,s){ fsMem[p]=atob(s); return true },
    fsDelete(p){ Object.keys(fsMem).forEach(k=>{ if(k===p||k.startsWith(p+'/')) delete fsMem[k] }); return true }, fsExists(p){ return p in fsMem || Object.keys(fsMem).some(k=>k.startsWith(p+'/')) }, fsMkdir(){ return true }, fsAbs(p){ return '/data/'+p },
    fsList(p){ const s=new Map(); Object.keys(fsMem).forEach(k=>{ if(k.startsWith(p+'/')){ const r=k.slice(p.length+1).split('/'); s.set(r[0],{name:r[0],dir:r.length>1,size:r.length>1?0:fsMem[k].length,mtime:Date.now()}) } }); return JSON.stringify([...s.values()]) },
    fsTree(p){ return JSON.stringify(Object.keys(fsMem).filter(k=>k.startsWith(p+'/')).map(k=>({path:k.slice(p.length+1),size:fsMem[k].length}))) },
    http(id,method,url,headers,body,mode){ fetch(url,{method,headers:JSON.parse(headers),body:body&&!body.startsWith('b64:')?body:undefined}).then(async r=>{
        if(mode==='sse'){ const rd=r.body.getReader(); const dec=new TextDecoder(); let buf=''; for(;;){ const {done,value}=await rd.read(); if(done)break; buf+=dec.decode(value,{stream:true}); let i; while((i=buf.indexOf('\n'))>=0){ const l=buf.slice(0,i).trim(); buf=buf.slice(i+1); if(l) Z.on('http',{id,type:'line',data:l}) } } Z.on('http',{id,type:'done',status:r.status,headers:{}}) }
        else Z.on('http',{id,type:'done',status:r.status,headers:{},body:await r.text()}) }).catch(e=>Z.on('http',{id,type:'error',error:String(e)})) },
    httpCancel(){}, download(id){ setTimeout(()=>Z.on('dl',{id,type:'error',error:'browser'}),100) }, downloadCancel(){},
    llmLoad(){ setTimeout(()=>Z.on('llm',{type:'error',error:'no native'}),50) }, llmChat(id){ setTimeout(()=>Z.on('llmdone',{id,error:'no_model'}),50) }, llmStop(){}, llmUnload(){}, llmState(){ return '{}' },
    linuxState(){ return JSON.stringify({installed:false}) }, linuxInstall(){}, linuxReset(){}, sh(id){ setTimeout(()=>Z.on('sh',{id,out:'(browser) no linux',code:1}),50) }, termStart(){}, termWrite(){}, termKill(){},
    micPermission(){ return false }, sttStart(){}, sttStop(){}, ttsSpeak(id){ setTimeout(()=>Z.on('tts',{type:'idle'}),300) }, ttsStop(){}, keepScreen(){},
    saveToGallery(){ return true }, makeVideo(id){ setTimeout(()=>Z.on('vid',{id,type:'error',error:'browser'}),50) }, localImage(id){ setTimeout(()=>Z.on('img',{id,type:'error',error:'browser'}),50) }, localImageStop(){}, updateInstall(){}, pick(){}, openUrl(u){ window.open(u) }, copy(s){ navigator.clipboard?.writeText(s) }, share(){}, setBars(){}, phone(){ return 'ok' }, exit(){}
  };
}

// ---------- events ----------
const Z = window.Z = { handlers:{}, waiters:{} };
Z.on = (ev, o) => {
  if (o && o.id && Z.waiters[o.id]) { try { Z.waiters[o.id](ev, o) } catch (e) { console.error(e) } }
  (Z.handlers[ev] || []).forEach(f => { try { f(o) } catch (e) { console.error(e) } });
};
Z.listen = (ev, f) => (Z.handlers[ev] = Z.handlers[ev] || []).push(f);
Z.back = () => false;

const uid = (p='') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmtBytes = n => n >= 1e9 ? (n/1e9).toFixed(2)+' GB' : n >= 1e6 ? (n/1e6).toFixed(0)+' MB' : n >= 1e3 ? (n/1e3).toFixed(0)+' KB' : (n|0)+' B';
const jparse = (s, d) => { try { return s == null ? d : JSON.parse(s) } catch { return d } };
const isOnline = () => { try { return N.online() } catch { return false } };
const info = () => jparse(N.info(), {});

const netErr = e => /resolve host|no address|timed? ?out|reset|unexpected end|failed to connect|unreachable|network|socket|connection (abort|refused|closed)|ssl|eof|software caused/i.test((e && e.message) || String(e || ''));
const noConn = e => /resolve host|no address|failed to connect|unreachable|connection refused/i.test((e && e.message) || String(e || ''));
let stopEpoch = 0;
async function waitNet(ms = 60000, ep = stopEpoch) { const end = Date.now() + ms; while (!isOnline() && Date.now() < end && ep === stopEpoch) await sleep(1000) }
const netStatus = s => { try { UI.status(s) } catch {} };
function http1(method, url, { headers = {}, body = null, mode = 'text', onLine = null, id = uid('h') } = {}, seen = {}) {
  return new Promise((res, rej) => {
    Z.waiters[id] = (ev, o) => {
      if (ev !== 'http') return;
      if (o.type === 'line') { seen.line = 1; onLine && onLine(o.data); return }
      delete Z.waiters[id];
      if (o.type === 'error') rej(new Error(o.error)); else res(o);
    };
    const b = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    N.http(id, method, url, JSON.stringify(headers), b, mode);
  });
}
async function http(method, url, opts = {}) {
  const ep = stopEpoch;
  let waited = false;
  for (let i = 0; ; i++) {
    const seen = {};
    try { const r = await http1(method, url, opts, seen); if (waited) netStatus(''); return r }
    catch (e) {
      if (seen.line || !noConn(e) || ep !== stopEpoch) throw e;
      if (!isOnline()) { waited = true; netStatus(t('netWait')); await waitNet(Infinity, ep); if (ep !== stopEpoch) throw e; i = 0 }
      else if (i >= 4) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}
async function getJSON(url, headers = {}) { const r = await http('GET', url, { headers }); return { status: r.status, data: jparse(r.body, null), raw: r.body, headers: r.headers } }
async function sendJSON(method, url, body, headers = {}) { const r = await http(method, url, { headers: { 'Content-Type': 'application/json', ...headers }, body }); return { status: r.status, data: jparse(r.body, null), raw: r.body, headers: r.headers } }
function shell(cmd, timeout = 120) { return new Promise(res => { const id = uid('s'); Z.waiters[id] = (ev, o) => { if (ev === 'sh') { delete Z.waiters[id]; res(o) } }; N.sh(id, cmd, timeout) }) }

// ---------- storage ----------
const KV = { get: (k, d) => jparse(N.kvGet(k), d), set: (k, v) => N.kvSet(k, JSON.stringify(v)) };
const DEFAULTS = {
  lang: null, theme: 'dark', accent: '#8b5cf6', font: 16, haptics: true, hapticStream: true, typing: 'fast',
  engine: 'auto', localModel: null, cloud: { provider: 'zor', model: 'openai' }, gpu: true, ctx: 0, temp: 0.7,
  name: '', instructions: '', style: 'direct', autoTitle: true, followups: true, learn: true, autoSum: true, maxSteps: 10,
  voice: { engine: 'auto', ar: 'ar-JO-TaimNeural', en: 'en-US-AndrewMultilingualNeural', de: 'de-DE-ChristophNeural', g: 'Charon', rate: 0, autoSpeak: false },
  perms: { web: 'allow', files: 'allow', linux: 'allow', git: 'ask', deploy: 'allow', media: 'allow', phone: 'allow', storage: 'ask', memory: 'allow', notes: 'allow' },
  imgProv: 'auto', imgModel: null, avatar: 'bridge', avSize: 1, autoUpd: true, onboarded: false, tools: { web: true, image: true, site: true, linux: true }
};
const S = window.S = Object.assign(structuredClone(DEFAULTS), KV.get('settings', {}));
for (const k of ['voice', 'perms', 'cloud', 'tools']) S[k] = Object.assign(structuredClone(DEFAULTS[k]), S[k] || {});
if (!S.voice.v2) { if (S.voice.ar === 'ar-SA-HamedNeural') S.voice.ar = 'ar-JO-TaimNeural'; if (S.voice.rate === 5) S.voice.rate = 0; S.voice.v2 = 1 }
if (!S.ctxOpen) { S.ctx = 0; S.perms.phone = 'allow'; S.ctxOpen = 1 }
const saveS = () => KV.set('settings', S);
const K = window.K = KV.get('keys', {});
const saveK = () => KV.set('keys', K);
const ttsCfg = () => { try { N.ttsConfig && N.ttsConfig(K.gemini || '', S.voice.g || 'Charon') } catch {} };
let MEM = KV.get('memory', []);
const saveMem = () => KV.set('memory', MEM);
const Notes = {
  all: () => KV.get('notes', []),
  save(l) { KV.set('notes', l) },
  add(text, title) { const n = { id: uid('n'), title: (title || '').trim() || String(text).split('\n')[0].slice(0, 50), text: String(text), u: Date.now() }; Notes.save([n, ...Notes.all()]); return n },
  del(id) { Notes.save(Notes.all().filter(n => n.id !== id)) },
  find(q) { q = (q || '').toLowerCase(); return Notes.all().filter(n => !q || (n.title + ' ' + n.text).toLowerCase().includes(q)) }
};

// ---------- i18n ----------
const t = k => (I18N[S.lang || 'en'] || I18N.en)[k] ?? I18N.en[k] ?? k;
function applyLang() {
  const L = I18N[S.lang || 'en'];
  document.documentElement.lang = S.lang || 'en';
  document.documentElement.dir = L.dir;
  $$('[data-t]').forEach(e => e.textContent = t(e.dataset.t));
  $$('[data-ph]').forEach(e => e.placeholder = t(e.dataset.ph));
}

// ---------- feedback ----------
let lastTick = 0;
const haptic = (k = 'click') => { if (!S.haptics) return; if (k === 'tick') { const n = performance.now(); if (n - lastTick < 55) return; lastTick = n } try { N.haptic(k) } catch {} };
let toastT;
function toast(s, ms = 2200) { const e = $('#toast'); e.textContent = s; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms) }

// ---------- chats ----------
const Projects = {
  all: () => KV.get('projects', []),
  save(list) { KV.set('projects', list) },
  get(id) { return Projects.all().find(p => p.id === id) },
  add(name, desc) { const p = { id: uid('p'), name, desc, memos: {}, created: Date.now() }; Projects.save([p, ...Projects.all()]); return p },
  remove(id) { Projects.save(Projects.all().filter(p => p.id !== id)) },
  absorb(c) { const l = Projects.all(), p = l.find(x => x.id === c.project); if (!p || !c.memo) return; p.memos = p.memos || {}; p.memos[c.id] = { t: c.title || '', s: c.memo.text, u: Date.now() }; Projects.save(l) },
  summary(id) { const p = Projects.get(id); if (!p) return ''; return Object.values(p.memos || {}).sort((a, b) => b.u - a.u).map(m => `[${m.t}] ${m.s}`).join('\n').slice(0, 6000) }
};
const Chats = {
  index: KV.get('chats', []),
  saveIndex() { KV.set('chats', this.index) },
  load(id) { return jparse(N.fsRead(`chats/${id}.json`), null) },
  save(c) {
    c.updated = Date.now();
    N.fsWrite(`chats/${c.id}.json`, JSON.stringify(c));
    const i = this.index.findIndex(x => x.id === c.id);
    const meta = { id: c.id, title: c.title, updated: c.updated, pinned: !!c.pinned, ...(c.project ? { project: c.project } : {}) };
    if (i >= 0) this.index[i] = meta; else this.index.unshift(meta);
    this.saveIndex();
  },
  remove(id) { N.fsDelete(`chats/${id}.json`); this.index = this.index.filter(x => x.id !== id); this.saveIndex() },
  create() { return { id: uid('c'), title: '', messages: [], created: Date.now(), updated: Date.now(), summary: '' } }
};

// ---------- on-device model catalog ----------
const HF = 'https://huggingface.co/';
const MODELS = [
  { id: 'gemma4-e2b', name: 'Gemma 4 E2B', org: 'Google', repo: 'litert-community/gemma-4-E2B-it-litert-lm', file: 'gemma-4-E2B-it.litertlm', size: 2588147712, vision: true, ctx: 32768, tags: ['recommended', 'vision'], d: { en: 'Best all-rounder. Arabic, German, code, images.', ar: 'الأفضل عموماً: عربي، ألماني، برمجة، وصور.', de: 'Bester Allrounder: Arabisch, Deutsch, Code, Bilder.' } },
  { id: 'gemma4-e4b', name: 'Gemma 4 E4B', org: 'Google', repo: 'litert-community/gemma-4-E4B-it-litert-lm', file: 'gemma-4-E4B-it.litertlm', size: 3659530240, vision: true, ctx: 32768, tags: ['strongest', 'vision'], d: { en: 'Highest quality on-device. Slower, needs more RAM.', ar: 'أعلى جودة على الجهاز، أبطأ ويحتاج ذاكرة أكبر.', de: 'Höchste Qualität auf dem Gerät, langsamer.' } },
  { id: 'qwen35-4b', name: 'Qwen 3.5 4B', org: 'Alibaba', repo: 'litert-community/Qwen3.5-4B', file: 'Qwen3.5-4B_mixed_int4.litertlm', size: 2754166784, ctx: 32768, tags: ['reasoning'], d: { en: 'Strong reasoning and coding. Multilingual.', ar: 'استدلال وبرمجة قوية ومتعدد اللغات.', de: 'Starkes Denken und Programmieren.' } },
  { id: 'qwen3-4b', name: 'Qwen3 4B', org: 'Alibaba', repo: 'litert-community/Qwen3-4B', file: 'qwen3_4b_mixed_int4.litertlm', size: 2272935936, ctx: 32768, tags: ['reasoning'], d: { en: 'Thinking model, great for logic and math.', ar: 'نموذج تفكير ممتاز للمنطق والرياضيات.', de: 'Denkmodell für Logik und Mathe.' } },
  { id: 'qwen35-2b', name: 'Qwen 3.5 2B', org: 'Alibaba', repo: 'litert-community/Qwen3.5-2B', file: 'Qwen3.5-2B_int8.litertlm', size: 2119843840, ctx: 32768, tags: [], d: { en: 'Balanced speed and quality.', ar: 'توازن بين السرعة والجودة.', de: 'Ausgewogen zwischen Tempo und Qualität.' } },
  { id: 'phi4-mini', name: 'Phi-4 mini', org: 'Microsoft', repo: 'litert-community/Phi-4-mini-instruct', file: 'Phi-4-mini-instruct_multi-prefill-seq_q8_ekv4096.litertlm', size: 3910090752, ctx: 4096, tags: [], d: { en: 'Good at English, math and code.', ar: 'جيد بالإنجليزية والرياضيات والبرمجة.', de: 'Gut in Englisch, Mathe und Code.' } },
  { id: 'deepseek-r1-15b', name: 'DeepSeek R1 Distill 1.5B', org: 'DeepSeek', repo: 'litert-community/DeepSeek-R1-Distill-Qwen-1.5B', file: 'DeepSeek-R1-Distill-Qwen-1.5B_multi-prefill-seq_q8_ekv4096.litertlm', size: 1833451520, ctx: 4096, tags: ['reasoning'], d: { en: 'Small reasoning model (shows its thinking).', ar: 'نموذج استدلال صغير يعرض تفكيره.', de: 'Kleines Denkmodell.' } },
  { id: 'qwen3-17b', name: 'Qwen3 1.7B', org: 'Alibaba', repo: 'litert-community/Qwen3-1.7B', file: 'Qwen3-1.7B_dynamic_wi4b32_afp32.litertlm', size: 977184032, ctx: 8192, tags: ['fastest'], d: { en: 'Very fast, under 1 GB.', ar: 'سريع جداً وأقل من 1 غيغابايت.', de: 'Sehr schnell, unter 1 GB.' } },
  { id: 'lfm25-12b', name: 'LFM 2.5 1.2B', org: 'Liquid AI', repo: 'litert-community/LFM2.5-1.2B-Instruct', file: 'LFM2.5-1.2B-Instruct_int4.litertlm', size: 736015744, ctx: 8192, tags: ['fastest'], d: { en: 'Tiny and quick for simple chats.', ar: 'صغير وسريع للمحادثات البسيطة.', de: 'Winzig und flott.' } },
  { id: 'qwen25-15b', name: 'Qwen 2.5 1.5B', org: 'Alibaba', repo: 'litert-community/Qwen2.5-1.5B-Instruct', file: 'Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv4096.litertlm', size: 1597922856, ctx: 4096, tags: [], d: { en: 'Light and reliable.', ar: 'خفيف وموثوق.', de: 'Leicht und zuverlässig.' } },
  { id: 'qwen3-06b', name: 'Qwen3 0.6B', org: 'Alibaba', repo: 'litert-community/Qwen3-0.6B', file: 'Qwen3-0.6B.litertlm', size: 613722264, ctx: 4096, tags: ['fastest'], d: { en: 'Smallest. For quick tests.', ar: 'الأصغر، للتجربة السريعة.', de: 'Das kleinste, zum Testen.' } }
];
const IMG_MODELS = [
  { id: 'sd-turbo', name: 'SD Turbo', org: 'Stability AI', repo: 'Green-Sky/SD-Turbo-GGUF', file: 'sd_turbo-f16-q8_0.gguf', size: 2023745376, img: { steps: 2, cfg: 1, fast: true }, tags: ['fastest', 'offline'], d: { en: 'Offline pictures in seconds (1–2 steps).', ar: 'صور بدون إنترنت خلال ثوانٍ.', de: 'Offline-Bilder in Sekunden.' } },
  { id: 'sd15', name: 'Stable Diffusion 1.5', org: 'Stability AI', repo: 'second-state/stable-diffusion-v1-5-GGUF', file: 'stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf', size: 1566768416, img: { steps: 20, cfg: 7, neg: 'blurry, low quality, deformed, watermark, text' }, tags: ['offline'], d: { en: 'Classic offline model, more detail, slower.', ar: 'نموذج كلاسيكي بدون إنترنت، تفاصيل أكثر وأبطأ.', de: 'Klassisches Offline-Modell, mehr Details, langsamer.' } }
];
const modelPath = m => `models/${m.file}`;
const modelReady = m => N.fsExists(modelPath(m));
const downloadedModels = () => MODELS.filter(modelReady);
const curImgModel = () => IMG_MODELS.find(m => m.id === S.imgModel && modelReady(m)) || IMG_MODELS.find(modelReady) || null;
const curLocal = () => MODELS.find(m => m.id === S.localModel && modelReady(m)) || downloadedModels()[0] || null;

// ---------- cloud providers (OpenAI compatible) ----------
const PROVIDERS = [
  { id: 'zor', name: 'Al-Deiri Cloud', url: 'https://text.pollinations.ai/openai', models: ['openai'], free: true, nokey: true },
  { id: 'gemini', name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', list: 'https://generativelanguage.googleapis.com/v1beta/openai/models', models: ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite', 'gemma-4-31b-it'], key: 'gemini', link: 'https://aistudio.google.com/apikey', vision: true },
  { id: 'nvidia', name: 'NVIDIA NIM', url: 'https://integrate.api.nvidia.com/v1/chat/completions', list: 'https://integrate.api.nvidia.com/v1/models', models: ['moonshotai/kimi-k3.1-pro', 'z-ai/glm-5.3-flash', 'mistralai/mistral-large-4-1t-a52b'], key: 'nvidia', link: 'https://build.nvidia.com/settings/api-keys' },
  { id: 'openrouter', name: 'OpenRouter (free models)', url: 'https://openrouter.ai/api/v1/chat/completions', list: 'https://openrouter.ai/api/v1/models', models: ['openrouter/free'], key: 'openrouter', link: 'https://openrouter.ai/keys', freeFilter: true },
  { id: 'groq', name: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', list: 'https://api.groq.com/openai/v1/models', models: ['llama-3.3-70b-versatile'], key: 'groq', link: 'https://console.groq.com/keys' },
  { id: 'cerebras', name: 'Cerebras', url: 'https://api.cerebras.ai/v1/chat/completions', list: 'https://api.cerebras.ai/v1/models', models: ['llama-3.3-70b'], key: 'cerebras', link: 'https://cloud.cerebras.ai' },
  { id: 'mistral', name: 'Mistral', url: 'https://api.mistral.ai/v1/chat/completions', list: 'https://api.mistral.ai/v1/models', models: ['mistral-small-latest'], key: 'mistral', link: 'https://console.mistral.ai/api-keys' },
  { id: 'pollen', name: 'Pollinations (free key)', url: 'https://gen.pollinations.ai/v1/chat/completions', list: 'https://gen.pollinations.ai/v1/models', models: ['openai'], key: 'pollinations', link: 'https://enter.pollinations.ai' },
  { id: 'custom', name: 'Custom / Ollama / LM Studio', url: '', models: [], key: 'customKey', custom: true }
];
const provById = id => PROVIDERS.find(p => p.id === id) || PROVIDERS[0];
const provReady = p => p.nokey || (p.custom ? !!K.customUrl : !!K[p.key]);
const provUrl = p => p.custom ? (K.customUrl || '').replace(/\/+$/, '') + (/(chat\/completions)$/.test(K.customUrl || '') ? '' : '/chat/completions') : p.url;
