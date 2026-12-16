'use strict';
// ================= full-screen pages =================
const UPDATE_REPO = 'M7mdloverrr/zoor-ai';
const VOICES = {
  ar: ['ar-JO-TaimNeural', 'ar-JO-SanaNeural', 'ar-AE-HamdanNeural', 'ar-AE-FatimaNeural', 'ar-KW-FahedNeural', 'ar-KW-NouraNeural', 'ar-QA-MoazNeural', 'ar-QA-AmalNeural', 'ar-BH-AliNeural', 'ar-BH-LailaNeural', 'ar-OM-AbdullahNeural', 'ar-OM-AyshaNeural', 'ar-SA-HamedNeural', 'ar-SA-ZariyahNeural', 'ar-SY-LaithNeural', 'ar-SY-AmanyNeural', 'ar-EG-ShakirNeural', 'ar-EG-SalmaNeural', 'ar-LB-RamiNeural', 'ar-LB-LaylaNeural', 'ar-MA-JamalNeural', 'ar-MA-MounaNeural'],
  en: ['en-US-AndrewMultilingualNeural', 'en-US-AvaMultilingualNeural', 'en-US-BrianMultilingualNeural', 'en-US-EmmaMultilingualNeural', 'en-US-JennyNeural', 'en-US-AriaNeural', 'en-US-GuyNeural', 'en-GB-RyanNeural', 'en-GB-SoniaNeural', 'en-GB-LibbyNeural'],
  de: ['de-DE-ChristophNeural', 'de-DE-TanjaNeural', 'de-AT-JonasNeural', 'de-AT-IngridNeural', 'de-CH-JanNeural', 'de-CH-LeniNeural', 'en-US-AndrewMultilingualNeural', 'en-US-AvaMultilingualNeural']
};
const vName = v => v.replace(/Neural$/, '').replace(/Multilingual/, ' ✦').split('-').slice(2).join('') + ' · ' + v.split('-').slice(0, 2).join('-');
const getP = p => p.split('.').reduce((o, k) => o?.[k], S);
const setP = (p, v) => { const ks = p.split('.'); let o = S; ks.slice(0, -1).forEach(k => o = o[k]); o[ks.at(-1)] = v; saveS() };
const R = {
  sw: (p, l, sub) => `<div class="row tap" data-sw="${p}"><div class="lbl">${l}${sub ? `<small>${sub}</small>` : ''}</div><div class="sw ${getP(p) ? 'on' : ''}"></div></div>`,
  seg: (p, l, opts) => `<div class="row"><div class="lbl">${l}</div><div class="seg" data-seg="${p}">${opts.map(([v, n]) => `<button data-v="${v}" class="${getP(p) == v ? 'on' : ''}">${n}</button>`).join('')}</div></div>`,
  sel: (p, l, opts) => `<div class="row"><div class="lbl">${l}</div><select data-sel="${p}">${opts.map(([v, n]) => `<option value="${esc(v)}" ${getP(p) == v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>`,
  range: (p, l, min, max, step, fmt = x => x) => `<div class="row" style="flex-wrap:wrap"><div class="lbl">${l}</div><div class="val" data-rv="${p}">${fmt(getP(p))}</div><input type="range" data-range="${p}" min="${min}" max="${max}" step="${step}" value="${getP(p)}" style="width:100%"></div>`,
  link: (go, ic, l, val = '') => `<div class="row tap" data-go2="${go}"><span class="ri">${ic}</span><div class="lbl">${l}</div><div class="val">${val}</div><span style="color:var(--tx3)">›</span></div>`,
  text: (p, l, ph = '', area = false) => `<div class="row" style="flex-direction:column;align-items:stretch;gap:6px"><div class="lbl">${l}</div>${area ? `<textarea rows="3" data-txt="${p}" placeholder="${esc(ph)}">${esc(getP(p) || '')}</textarea>` : `<input data-txt="${p}" value="${esc(getP(p) || '')}" placeholder="${esc(ph)}">`}</div>`
};
const fmts = {};
function bindRows(root, onChange = () => {}) {
  $$('[data-sw]', root).forEach(r => r.onclick = () => { const p = r.dataset.sw; setP(p, !getP(p)); $('.sw', r).classList.toggle('on', !!getP(p)); haptic(); onChange(p) });
  $$('[data-seg]', root).forEach(g => g.onclick = ev => { const b = ev.target.closest('button'); if (!b) return; const p = g.dataset.seg; const v = isNaN(+b.dataset.v) || b.dataset.v === '' ? b.dataset.v : +b.dataset.v; setP(p, v); $$('button', g).forEach(x => x.classList.toggle('on', x === b)); haptic(); onChange(p) });
  $$('[data-sel]', root).forEach(s => s.onchange = () => { setP(s.dataset.sel, s.value); onChange(s.dataset.sel) });
  $$('[data-range]', root).forEach(r => r.oninput = () => { const p = r.dataset.range; setP(p, +r.value); const v = $(`[data-rv="${p}"]`, root); if (v) v.textContent = (fmts[p] || (x => x))(+r.value); haptic('tick'); onChange(p) });
  $$('[data-txt]', root).forEach(i => i.onchange = () => { setP(i.dataset.txt, i.value.trim()); onChange(i.dataset.txt) });
  $$('[data-go2]', root).forEach(r => r.onclick = () => { haptic(); Pages[r.dataset.go2]() });
}

const stack = [];
const Pages = window.Pages = {
  open(title, html, after, act = '') {
    const cur = { title, html, after, act };
    stack.push(cur); Pages.render(cur);
  },
  render(p) {
    $('#page').classList.remove('hidden'); $('#pageTitle').textContent = p.title; $('#pageBack').style.visibility = p.noBack ? 'hidden' : ''; $('#pageAct').innerHTML = p.act || '';
    $('#pageBody').innerHTML = typeof p.html === 'function' ? p.html() : p.html; $('#pageBody').scrollTop = 0;
    p.after && p.after($('#pageBody'));
  },
  back() { if (stack.length && stack[stack.length - 1].noBack) return; const p = stack.pop(); p && p.onClose && p.onClose(); if (stack.length) Pages.render(stack[stack.length - 1]); else { $('#page').classList.add('hidden'); applyLang(); refreshChip(); renderChatList() } },
  closeAll() { for (let i = stack.length; i > 0; i--) Pages.back() },
  refresh() { const p = stack[stack.length - 1]; if (p) Pages.render(p) },

  // ---------- onboarding ----------
  onboard() {
    Pages.open('', () => `<div class="hero" style="min-height:80vh"><div class="logo"></div><h1>${t('welcomeT')}</h1><p style="color:var(--tx2);max-width:420px">${t('welcomeB')}</p><p style="color:var(--tx3);font-size:13px;margin:4px 0 0">${t('dev')}</p>
      <div class="seg" id="obLang">${['ar', 'en', 'de'].map(l => `<button data-l="${l}" class="${S.lang === l ? 'on' : ''}">${I18N[l].name}</button>`).join('')}</div>
      <div style="display:flex;flex-direction:column;gap:10px;width:100%;max-width:360px;margin-top:10px">
      <button class="btn acc" id="obModel" style="justify-content:center;padding:14px">⤓ Gemma 4 E2B · ${fmtBytes(MODELS[0].size)} · ${t('offline')}</button>
      <button class="btn prim" id="obStart" style="justify-content:center;padding:14px">${t('start')}</button></div></div>`,
      root => {
        $('#obLang', root).onclick = ev => { const b = ev.target.closest('button'); if (!b) return; S.lang = b.dataset.l; saveS(); applyLang(); haptic(); Pages.refresh() };
        $('#obStart', root).onclick = () => { S.onboarded = true; saveS(); stack.length = 0; $('#page').classList.add('hidden'); applyLang(); renderChat(); refreshChip() };
        stack[stack.length - 1].noBack = true; $('#pageBack').style.visibility = 'hidden';
        $('#obModel', root).onclick = () => { S.onboarded = true; saveS(); startDownload(MODELS[0]); stack.length = 0; Pages.models() };
      });
  },

  // ---------- settings ----------
  settings() {
    const inf = info();
    Pages.open(t('settings'), () => `
      <div class="sec">${t('assistant')}</div><div class="list">
        ${R.text('name', t('yourName'))}
        ${R.seg('style', t('style'), [['direct', t('stDirect')], ['balanced', t('stBalanced')], ['detailed', t('stDetailed')]])}
        ${R.text('instructions', t('instructions'), t('instructionsH'), true)}
        ${R.sel('engine', t('engine'), [['auto', t('engAuto')], ['local', t('engLocal')], ['cloud', t('engCloud')]])}
        ${R.link('models', '◈', t('models'), esc(curLocal()?.name || ''))}
        ${R.link('integrations', '🔗', t('integrations'), (K.github ? '🐙' : '') + (K.vercel ? '▲' : ''))}
        ${R.link('permissions', '🛡', t('permissions'))}
        ${R.link('memory', '🧠', t('memory'), MEM.length || '')}
        ${R.sw('bubble', t('bubble'), t('bubbleH'))}
        ${R.seg('avatar', t('avatar'), [['bridge', t('avBridge')], ['tower', t('avTower')], ['clippy', 'Clippy'], ['classic', t('avClassic')]].filter(([v]) => v === 'classic' || (N.avatars?.() || 'bridge,tower,clippy').split(',').includes(v)))}
        ${R.range('avSize', t('avSize'), 0.5, 2, 0.05, x => Math.round(x * 100) + '%')}
        <div class="row tap" id="asPick"><span class="ri">📷</span><div class="lbl">${t('asPickT')}<small>${N.assistActive?.() ? '✓' : t('asPickH')}</small></div><span style="color:var(--tx3)">›</span></div>
        ${R.link('voiceSettings', '🎙', t('voiceSet'))}
        ${R.link('terminal', '›_', t('linux'))}
      </div>
      <div class="sec">${t('appearance')}</div><div class="list">
        <div class="row"><div class="lbl">${t('language')}</div><div class="seg" id="langSeg">${['ar', 'en', 'de'].map(l => `<button data-l="${l}" class="${S.lang === l ? 'on' : ''}">${I18N[l].name}</button>`).join('')}</div></div>
        ${R.seg('theme', t('theme'), [['dark', t('dark')], ['amoled', 'AMOLED'], ['light', t('light')]])}
        <div class="row"><div class="lbl">${t('accent')}</div><div class="colors" id="colors">${['#8b5cf6', '#10a37f', '#3b82f6', '#ec4899', '#f59e0b', '#ef4444', '#14b8a6'].map(c => `<button data-c="${c}" style="background:${c}" class="${S.accent === c ? 'on' : ''}"></button>`).join('')}</div></div>
        ${R.range('font', t('fontSize'), 13, 21, 1, x => x + 'px')}
        ${R.seg('typing', t('typing'), [['fast', t('fast')], ['smooth', t('smooth')], ['instant', t('instant')]])}
        ${R.sw('haptics', t('haptics'))}
        ${R.sw('hapticStream', t('hapticStream'))}
      </div>
      <div class="sec">${t('chats')}</div><div class="list">
        ${R.sw('autoTitle', t('autoTitle'))}${R.sw('followups', t('followups'))}${R.sw('learn', t('learn'))}${R.sw('autoSum', t('autoSum'))}
        ${R.sel('ctx', t('ctx'), [[0, t('ctxOpen')], [4096, '4K'], [8192, '8K'], [16384, '16K'], [32768, '32K']])}
        ${R.range('temp', t('temp'), 0, 1.5, 0.05, x => (+x).toFixed(2))}
        ${R.range('maxSteps', t('maxSteps'), 2, 25, 1)}
      </div>
      <div class="sec">${t('battery')}</div><div class="list">
        ${R.sw('gpu', t('gpu'), t('gpuH'))}
        <div class="row"><div class="lbl">${t('device')}</div><div class="val">${esc(inf.device || '')}</div></div>
        <div class="row"><div class="lbl">${t('ram')}</div><div class="val">${fmtBytes(inf.availRam)} / ${fmtBytes(inf.ram)}</div></div>
        <div class="row"><div class="lbl">${t('batteryLvl')}</div><div class="val">${inf.battery}%${inf.charging ? ' ⚡' : ''}</div></div>
        <div class="row"><div class="lbl">${t('thermal')}</div><div class="val">${['🟢', '🟢', '🟡', '🟠', '🔴', '🔴', '🔴'][inf.thermal | 0] || ''} ${inf.thermal | 0}/6</div></div>
        <div class="row"><div class="lbl">${t('storage')}</div><div class="val">${fmtBytes(inf.free)}</div></div>
        <div class="row tap" id="unload"><div class="lbl">${t('remove')} · RAM</div><div class="val">${llmState.backend || ''}</div></div>
      </div>
      <div class="sec">${t('data')}</div><div class="list">
        <div class="row tap" id="exp"><div class="lbl">${t('export')}</div></div>
        <div class="row tap" id="clr"><div class="lbl" style="color:var(--bad)">${t('clearAll')}</div></div>
      </div>
      <div class="sec">${t('updates')}</div><div class="list">
        ${R.sw('autoUpd', t('autoUpd'))}
        <div class="row tap" id="upd"><div class="lbl">${t('checkUpd')}</div><div class="val">v${esc(inf.version)}</div></div>
      </div>
      <p style="text-align:center;color:var(--tx3);font-size:12px;margin-top:18px">${t('appName')} v${esc(inf.version)} · ${esc(inf.abi)}<br>${t('dev')}</p>`,
      root => {
        fmts.font = x => x + 'px'; fmts.avSize = x => Math.round(x * 100) + '%'; fmts.temp = x => (+x).toFixed(2);
        const ap = $('#asPick', root); if (ap) ap.onclick = () => N.assistSettings();
        bindRows(root, p => { if (['theme', 'font'].includes(p)) applyTheme(); if (p === 'theme') Pages.refresh(); if (p === 'ctx' || p === 'gpu') { S.llmSafe = 0; S.noGpu = {}; saveS(); N.llmUnload() } if (p === 'bubble') syncBubble(true); if (p === 'avatar' || p === 'avSize') syncBubble(false) });
        $('#langSeg', root).onclick = ev => { const b = ev.target.closest('button'); if (!b) return; S.lang = b.dataset.l; saveS(); applyLang(); $('#pageTitle').textContent = t('settings'); stack[stack.length - 1].title = t('settings'); Pages.refresh() };
        $('#colors', root).onclick = ev => { const b = ev.target.closest('button'); if (!b) return; S.accent = b.dataset.c; saveS(); applyTheme(); Pages.refresh() };
        $('#unload', root).onclick = () => { N.llmUnload(); toast(t('done')) };
        $('#exp', root).onclick = () => { const all = Chats.index.map(c => Chats.load(c.id)).filter(Boolean); const p = `workspace/exports/zor-chats-${new Date().toISOString().slice(0, 10)}.json`; N.fsWrite(p, JSON.stringify(all, null, 1)); toast(t('exported')); N.share('Zor AI chats', N.fsAbs(p)) };
        $('#clr', root).onclick = () => { if (confirm(t('clearAllQ'))) { Chats.index.slice().forEach(c => Chats.remove(c.id)); chat = Chats.create(); renderChat(); toast(t('done')) } };
        $('#upd', root).onclick = () => Pages.checkUpdate(false);
      });
  },

  // ---------- models ----------
  models() {
    Pages.open(t('models'), () => {
      const inf = info(); const cur = curLocal();
      const row = m => {
        const ready = modelReady(m); const d = DL[m.id];
        const pct = d && d.total ? d.got / d.total : 0;
        const inUse = m.img ? (curImgModel() || {}).id === m.id : cur && cur.id === m.id;
        return `<div class="row" data-m="${m.id}" style="flex-wrap:wrap"><div class="lbl"><b>${m.name}</b> <small>${m.org} · ${fmtBytes(m.size)}${m.vision ? ' · 👁 ' + t('vision') : ''}<br>${esc(m.d[S.lang] || m.d.en)}</small>${m.tags.map(x => `<span class="tag ${x === 'recommended' ? 'acc' : ''}">${t(x)}</span>`).join('')}</div>
        <div style="display:flex;gap:6px;align-items:center">${ready ? (inUse ? `<span class="tag acc">${t('inUse')}</span>` : `<button class="btn" data-a="use">${t('use')}</button>`) + `<button class="btn red" data-a="rm">✕</button>` : d ? `<button class="btn" data-a="cancel">${Math.round(pct * 100)}% ✕</button>` : `<button class="btn acc" data-a="dl">⤓ ${t('download')}</button>`}</div>
        ${d ? `<div style="width:100%"><div class="bar"><i style="width:${pct * 100}%"></i></div><small style="color:var(--tx3);font-size:12px">${fmtBytes(d.got)} / ${fmtBytes(d.total || m.size)} ${d.speed ? '· ' + fmtBytes(d.speed) + '/s' : ''}</small></div>` : ''}</div>`;
      };
      return `<p style="color:var(--tx2);font-size:13px;margin:4px 4px 10px">${t('noModel').split('.')[1] || ''} RAM ${fmtBytes(inf.ram)} · ${t('storage')} ${fmtBytes(inf.free)}</p><div class="list">` + MODELS.map(row).join('') + `</div><p style="color:var(--tx3);font-size:12px;margin:12px 4px">Hugging Face · litert-community · LiteRT-LM (GPU/CPU)</p>
        <div class="sec">🎨 ${t('imgModels')}</div><div class="list">` + IMG_MODELS.map(row).join('') + `</div><p style="color:var(--tx3);font-size:12px;margin:12px 4px">stable-diffusion.cpp (CPU) · ${t('imgModelsNote')}</p>`;
    }, root => {
      root.onclick = ev => {
        const b = ev.target.closest('[data-a]'); if (!b) return; const m = MODELS.concat(IMG_MODELS).find(x => x.id === b.closest('[data-m]').dataset.m); haptic();
        const a = b.dataset.a;
        if (a === 'dl') startDownload(m);
        if (a === 'cancel') { N.downloadCancel(DL[m.id].id); delete DL[m.id]; Pages.refresh() }
        if (a === 'use' && m.img) { S.imgModel = m.id; saveS(); Pages.refresh(); return }
        if (a === 'use') { S.localModel = m.id; if (S.engine === 'cloud') S.engine = 'auto'; saveS(); Pages.refresh(); refreshChip(); loadLocal(m).then(o => toast(`${t('loaded')} · ${o.backend || ''}`)).catch(e => toast(e.message, 4000)) }
        if (a === 'rm' && m.img) { if (!confirm(`${t('remove')} ${m.name}?`)) return; N.fsDelete(modelPath(m)); if (S.imgModel === m.id) { S.imgModel = null; saveS() } Pages.refresh(); return }
        if (a === 'rm') { if (!confirm(`${t('remove')} ${m.name}?`)) return; if (llmState.file === N.fsAbs(modelPath(m))) N.llmUnload(); N.fsDelete(modelPath(m)); if (S.localModel === m.id) { S.localModel = null; saveS() } Pages.refresh(); refreshChip() }
      };
    });
  },

  // ---------- integrations ----------
  integrations() {
    Pages.open(t('integrations'), () => `
      <div class="sec">GitHub</div><div class="list">
        <div class="row"><span class="ri">🐙</span><div class="lbl">GitHub<small>${K.github ? t('connected') + ' · ' + esc(K.githubUser || '') : t('notConnected')}</small></div><button class="btn" data-link="https://github.com/settings/tokens/new?scopes=repo,workflow&description=Zor%20AI">${t('getToken')}</button></div>
        <div class="row" style="gap:8px"><input type="password" id="kgh" placeholder="ghp_… / github_pat_…" value="${esc(K.github || '')}"><button class="btn" id="tgh">${t('test')}</button></div>
      </div>
      <div class="sec">Vercel</div><div class="list">
        <div class="row"><span class="ri">▲</span><div class="lbl">Vercel<small>${K.vercel ? t('connected') : t('notConnected')}</small></div><button class="btn" data-link="https://vercel.com/account/settings/tokens">${t('getToken')}</button></div>
        <div class="row" style="gap:8px"><input type="password" id="kvc" placeholder="Vercel token" value="${esc(K.vercel || '')}"><button class="btn" id="tvc">${t('test')}</button></div>
        <div class="row"><input id="kvt" placeholder="Team ID (optional)" value="${esc(K.vercelTeam || '')}"></div>
      </div>
      <div class="sec">${t('providers')}</div><div class="list">
        ${PROVIDERS.filter(p => !p.nokey && !p.custom).map(p => `<div class="row" style="flex-wrap:wrap;gap:8px"><div class="lbl"><b>${p.name}</b>${K[p.key] ? ` <span class="tag acc">${t('connected')}</span>` : ''}</div><button class="btn" data-link="${p.link}">${t('getToken')}</button><div style="display:flex;gap:6px;width:100%"><input type="password" data-k="${p.key}" placeholder="${t('key')}" value="${esc(K[p.key] || '')}"><button class="btn" data-lm="${p.id}">${t('loadModels')}</button></div></div>`).join('')}
        <div class="row" style="flex-wrap:wrap;gap:8px"><div class="lbl"><b>Hugging Face</b> <small>${t('imgProv')} (Z-Image · FLUX · Wan)</small></div><button class="btn" data-link="https://huggingface.co/settings/tokens">${t('getToken')}</button><input type="password" data-k="hf" placeholder="hf_…" value="${esc(K.hf || '')}"></div>
        <div class="row" style="flex-direction:column;align-items:stretch;gap:6px"><div class="lbl"><b>${t('custom')}</b><small>http://192.168.1.10:11434/v1 (Ollama) · LM Studio</small></div><input data-k="customUrl" placeholder="Base URL" value="${esc(K.customUrl || '')}"><input type="password" data-k="customKey" placeholder="${t('key')}" value="${esc(K.customKey || '')}"><input data-k="customModel" placeholder="${t('model')}" value="${esc(K.customModel || '')}"></div>
      </div>
      <div class="sec">${t('imgProv')}</div><div class="list">${R.seg('imgProv', t('imgProv'), [['auto', 'Auto'], ['free', 'Free'], ['pollen', 'Pollinations'], ['hf', 'Z-Image / FLUX'], ['local', t('offline')]])}</div>`,
      root => {
        bindRows(root);
        $$('[data-link]', root).forEach(b => b.onclick = () => N.openUrl(b.dataset.link));
        $$('[data-k]', root).forEach(i => i.onchange = () => { const v = i.value.trim(); if (v) K[i.dataset.k] = v; else delete K[i.dataset.k]; saveK(); refreshChip() });
        $('#kgh', root).onchange = e => { K.github = e.target.value.trim(); delete K.githubUser; if (!K.github) delete K.github; saveK() };
        $('#kvc', root).onchange = e => { K.vercel = e.target.value.trim(); if (!K.vercel) delete K.vercel; saveK() };
        $('#kvt', root).onchange = e => { K.vercelTeam = e.target.value.trim(); if (!K.vercelTeam) delete K.vercelTeam; saveK() };
        $('#tgh', root).onclick = async () => { K.github = $('#kgh', root).value.trim(); delete K.githubUser; saveK(); try { toast('✓ ' + await ghUser()); Pages.refresh() } catch (e) { toast('✕ ' + e.message) } };
        $('#tvc', root).onclick = async () => { K.vercel = $('#kvc', root).value.trim(); saveK(); const r = await getJSON('https://api.vercel.com/v2/user', { Authorization: 'Bearer ' + K.vercel }).catch(e => ({ status: 0 })); toast(r.status === 200 ? '✓ ' + (r.data.user?.username || '') : '✕ ' + r.status); Pages.refresh() };
        $$('[data-lm]', root).forEach(b => b.onclick = async () => {
          const p = provById(b.dataset.lm); const k = K[p.key]; if (!k) return toast(t('key') + '?');
          b.textContent = '…';
          try {
            const r = await getJSON(p.list, { Authorization: 'Bearer ' + k });
            let ids = (r.data?.data || r.data?.models || []).map(m => (m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
            if (p.freeFilter) ids = ids.filter(x => x.endsWith(':free') || x === 'openrouter/free');
            if (p.id === 'gemini') ids = ids.filter(x => /gemini|gemma/.test(x) && !/embed|image|tts|audio|live|veo|imagen/.test(x));
            if (!ids.length) throw new Error(r.status);
            sheet(ids.slice(0, 60).map(id => ({ i: '☁', l: id, on: S.cloud.provider === p.id && S.cloud.model === id, f: () => { K['models_' + p.id] = [id, ...(K['models_' + p.id] || p.models).filter(x => x !== id)].slice(0, 8); saveK(); S.cloud = { provider: p.id, model: id }; S.engine = 'cloud'; saveS(); refreshChip(); toast('✓ ' + id) } })), p.name);
          } catch (e) { toast('✕ ' + e.message) }
          b.textContent = t('loadModels');
        });
      });
  },

  // ---------- permissions ----------
  permissions() {
    const g = [['web', 'permWeb', '🔎'], ['files', 'permFiles', '📁'], ['linux', 'permLinux', '›_'], ['git', 'permGit', '🐙'], ['deploy', 'permDeploy', '🚀'], ['media', 'permMedia', '🎨'], ['phone', 'permPhone', '📱'], ['notes', 'permNotes', '📝'], ['storage', 'permStorage', '🗂'], ['memory', 'permMemory', '🧠']];
    Pages.open(t('permissions'), () => `<div class="list">${g.map(([k, l, i]) => `<div class="row" style="flex-wrap:wrap"><span class="ri">${i}</span><div class="lbl">${t(l)}</div>${R.seg('perms.' + k, '', [['allow', t('permAllow')], ['ask', t('permAsk')], ['off', t('permOff')]]).replace(/^<div class="row"><div class="lbl"><\/div>/, '').replace(/<\/div>$/, '')}</div>`).join('')}</div>`, root => bindRows(root));
  },

  // ---------- memory ----------
  memory() {
    Pages.open(t('memory'), () => `${R.sw('learn', t('learn'))}<div class="list" style="margin-top:10px">${MEM.length ? MEM.map((m, i) => `<div class="row"><div class="lbl">${esc(m)}</div><button class="btn red" data-i="${i}">✕</button></div>`).join('') : `<div class="row"><div class="lbl" style="color:var(--tx3)">${t('memEmpty')}</div></div>`}</div>
      <div style="display:flex;gap:8px;margin-top:12px"><input id="memIn" placeholder="${t('memAdd')}"><button class="btn acc" id="memAdd">＋</button></div>`,
      root => { bindRows(root); root.onclick = ev => { const b = ev.target.closest('[data-i]'); if (b) { MEM.splice(+b.dataset.i, 1); saveMem(); Pages.refresh() } }; $('#memAdd', root).onclick = () => { const v = $('#memIn', root).value.trim(); if (v) { MEM.push(v); saveMem(); Pages.refresh() } } });
  },

  notes() {
    Pages.open(t('notes'), () => {
      const l = Notes.all();
      return `<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px"><textarea id="noteIn" rows="3" placeholder="${t('noteAdd')}"></textarea><button class="btn acc" id="noteAdd">＋ ${t('noteAdd')}</button></div>
        <div class="list">${l.length ? l.map(n => `<div class="row" data-n="${n.id}" style="align-items:flex-start"><div class="lbl"><b>${esc(n.title)}</b><small style="white-space:pre-wrap">${esc(n.text.slice(0, 400))}</small></div><button class="btn" data-sn="${n.id}">📤</button><button class="btn red" data-nd="${n.id}">✕</button></div>`).join('') : `<div class="row"><div class="lbl" style="color:var(--tx3)">${t('empty')}</div></div>`}</div>`;
    }, root => {
      root.onclick = ev => {
        if (ev.target.id === 'noteAdd') { const v = $('#noteIn', root).value.trim(); if (v) { haptic(); Notes.add(v); Pages.refresh() } return }
        const d = ev.target.closest('[data-nd]'); if (d) { Notes.del(d.dataset.nd); Pages.refresh(); return }
        const s = ev.target.closest('[data-sn]'); if (s) { const n = Notes.all().find(x => x.id === s.dataset.sn); if (n) N.phone('note', JSON.stringify({ title: n.title, text: n.text })) }
      };
    });
  },

  // ---------- voice ----------
  voiceSettings() {
    Pages.open(t('voiceSet'), () => `<div class="list">
      ${R.seg('voice.engine', t('voiceEngine'), [['auto', 'Auto'], ['gemini', 'Gemini'], ['edge', 'Neural'], ['system', t('offline')]])}
      ${R.sel('voice.g', t('voiceG'), ['Charon', 'Puck', 'Fenrir', 'Orus', 'Kore', 'Aoede', 'Leda', 'Zephyr'].map(v => [v, v]))}
      <div class="row"><div class="lbl"><small>${t('veG')}</small></div></div>
      <div class="row"><div class="lbl"><small>${t('veAuto')}</small></div></div>
      ${R.sel('voice.ar', t('voiceAr'), VOICES.ar.map(v => [v, vName(v)]))}
      ${R.sel('voice.en', t('voiceEn'), VOICES.en.map(v => [v, vName(v)]))}
      ${R.sel('voice.de', t('voiceDe'), VOICES.de.map(v => [v, vName(v)]))}
      ${R.range('voice.rate', t('rate'), -30, 40, 5, x => (x > 0 ? '+' : '') + x + '%')}
      ${R.sw('voice.autoSpeak', t('autoSpeak'))}
      </div><div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn" data-tv="ar">▶ العربية</button><button class="btn" data-tv="en">▶ English</button><button class="btn" data-tv="de">▶ Deutsch</button><button class="btn acc" id="vgo">🎙 ${t('voiceMode')}</button></div>`,
      root => {
        fmts['voice.rate'] = x => (x > 0 ? '+' : '') + x + '%';
        bindRows(root);
        const sample = { ar: 'هلا والله، أنا الديري. شو بتحب أساعدك اليوم؟', en: "Hi, I'm Al-Deiri. How can I help you today?", de: 'Hallo, ich bin Al-Deiri. Wie kann ich dir heute helfen?' };
        $$('[data-tv]', root).forEach(b => b.onclick = () => { const l = b.dataset.tv; N.ttsStop(); ttsCfg(); N.ttsSpeak(uid('t'), sample[l], S.voice[l], S.voice.rate | 0, S.voice.engine) });
        $('#vgo', root).onclick = () => { Pages.back(); Voice.open() };
      });
  },

  // ---------- terminal / linux ----------
  terminal(cmd) {
    const st = Linux.state();
    const strip = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r(?!\n)/g, '');
    let hist = KV.get('termHist', []), hi = hist.length;
    const page = {
      title: t('terminal') + ' · zor-ai',
      html: () => st.installed || Linux.state().installed ? `<div id="term"></div><div class="keys">${['Tab', '^C', '^D', '↑', '↓', 'clear', 'ls', 'cd ..', 'apk add ', 'python3', 'node', 'git '].map(k => `<button data-k="${k}">${k}</button>`).join('')}</div><div class="tin"><input id="tcmd" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="${t('termPh')}"><button class="btn acc" id="tsend">⏎</button></div>`
        : `<div class="hero" style="min-height:60vh"><div class="logo"></div><h1>Linux · zor-ai</h1><p style="color:var(--tx2);max-width:440px">${t('linuxH')}</p><button class="btn acc" id="linst" style="padding:14px 22px">${t('linuxInstall')}</button><div class="bar" style="width:220px"><i id="lbar"></i></div><small id="lmsg" style="color:var(--tx3)"></small></div>`,
      act: `<button class="icon" id="tmenu">⋮</button>`,
      after(root) {
        $('#tmenu').onclick = () => sheet([{ i: '↻', l: t('linuxReset'), f: () => { if (confirm(t('linuxReset') + '?')) { N.termKill(); N.linuxReset(); setTimeout(() => Pages.refresh(), 800) } } }, { i: '📁', l: t('files'), f: () => Pages.files('workspace') }]);
        if (!Linux.state().installed) {
          $('#linst', root).onclick = async ev => {
            ev.target.disabled = true; ev.target.textContent = t('linuxInstalling');
            const f = o => { if (o.type === 'progress') { const b = $('#lbar'); if (b) b.style.width = o.pct + '%'; const m = $('#lmsg'); if (m) m.textContent = o.step } };
            Z.listen('linux', f);
            try { await Linux.install(); toast(t('linuxReady')); Pages.refresh() } catch (e) { toast(e.message, 5000); ev.target.disabled = false; ev.target.textContent = t('retry') }
            Z.handlers.linux = Z.handlers.linux.filter(x => x !== f);
          };
          return;
        }
        const term = $('#term', root);
        const add = s => { term.textContent += strip(s); if (term.textContent.length > 200000) term.textContent = term.textContent.slice(-150000); term.scrollTop = term.scrollHeight };
        add(Pages._termBuf || '');
        if (!Pages._termOn) { Pages._termOn = true; Pages._termBuf = ''; N.termStart() }
        Pages._termAdd = add;
        const inp = $('#tcmd', root);
        const run = c => { N.termWrite(c + '\n'); if (c.trim()) { hist.push(c); hist = hist.slice(-200); KV.set('termHist', hist); hi = hist.length } };
        $('#tsend', root).onclick = () => { run(inp.value); inp.value = ''; inp.focus() };
        inp.onkeydown = e => { if (e.key === 'Enter') { run(inp.value); inp.value = '' } else if (e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); inp.value = hist[hi] || '' } else if (e.key === 'ArrowDown') { hi = Math.min(hist.length, hi + 1); inp.value = hist[hi] || '' } };
        $('.keys', root).onclick = e => {
          const k = e.target.dataset.k; if (!k) return; haptic();
          if (k === '^C') N.termWrite('\x03'); else if (k === '^D') N.termWrite('\x04'); else if (k === 'Tab') { N.termWrite(inp.value + '\t'); inp.value = '' }
          else if (k === '↑') { hi = Math.max(0, hi - 1); inp.value = hist[hi] || '' } else if (k === '↓') { hi = Math.min(hist.length, hi + 1); inp.value = hist[hi] || '' }
          else if (k === 'clear') term.textContent = ''; else if (/ $/.test(k)) { inp.value = k; inp.focus() } else run(k);
        };
        if (cmd) { setTimeout(() => run(cmd), Pages._termStarted ? 50 : 700); cmd = null }
        Pages._termStarted = true;
      }
    };
    stack.push(page); Pages.render(page);
  },

  // ---------- gallery ----------
  gallery() {
    Pages.open(t('gallery'), () => {
      const items = jparse(N.fsList('workspace/media'), []).filter(f => !f.dir && /\.(jpe?g|png|webp|mp4)$/i.test(f.name)).sort((a, b) => b.mtime - a.mtime);
      if (!items.length) return `<div class="hero" style="min-height:50vh"><div style="font-size:48px">🎨</div><p style="color:var(--tx2)">${t('empty')}</p><button class="btn acc" id="gnew">${t('sugImg')}</button></div>`;
      return `<div class="grid">${items.map(f => /\.mp4$/i.test(f.name) ? `<video data-p="workspace/media/${f.name}" src="file://${N.fsAbs('workspace/media/' + f.name)}" muted playsinline></video>` : `<img loading="lazy" data-p="workspace/media/${f.name}" src="file://${N.fsAbs('workspace/media/' + f.name)}">`).join('')}</div>`;
    }, root => { root.onclick = ev => { const p = ev.target.dataset.p; if (p) Pages.viewMedia(p); if (ev.target.id === 'gnew') { Pages.back(); setForced('image'); $('#input').focus() } } });
  },
  viewMedia(p) {
    const vid = /\.mp4$/i.test(p); const src = 'file://' + N.fsAbs(p);
    Pages.open('', `<div style="display:flex;flex-direction:column;gap:12px">${vid ? `<video src="${src}" controls autoplay loop playsinline style="width:100%;border-radius:14px"></video>` : `<img src="${src}" style="width:100%;border-radius:14px">`}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn acc" id="mSave">⤓ ${t('saveGallery')}</button><button class="btn" id="mShare">${t('share')}</button><button class="btn red" id="mDel">${t('del')}</button></div></div>`,
      root => {
        $('#mSave', root).onclick = () => toast(N.saveToGallery(p, vid ? 'video/mp4' : 'image/jpeg') ? t('savedGallery') : t('failed'));
        $('#mShare', root).onclick = () => N.share('', N.fsAbs(p));
        $('#mDel', root).onclick = () => { N.fsDelete(p); Pages.back(); Pages.refresh() };
      });
  },

  // ---------- projects ----------
  projects() {
    Pages.open(t('projects'), () => {
      const dirs = jparse(N.fsList('workspace/sites'), []).filter(f => f.dir).sort((a, b) => b.mtime - a.mtime);
      const ps = Projects.all();
      const top = `<button class="btn acc" id="padd" style="width:100%;margin-bottom:10px">＋ ${t('addProject')}</button>` + (ps.length ? `<div class="list">${ps.map(p => `<div class="row tap" data-p="${p.id}"><span class="ri">📂</span><div class="lbl"><b>${esc(p.name)}</b><small>${esc((p.desc || '').slice(0, 90))}</small></div><div class="val">${Chats.index.filter(c => c.project === p.id).length} 💬</div></div>`).join('')}</div>` : '');
      if (!dirs.length) return top + `<div class="hero" style="min-height:30vh"><div style="font-size:48px">🧱</div><p style="color:var(--tx2)">${t('empty')}</p><button class="btn" id="pnew">${t('sugSite')}</button></div>`;
      return top + `<div class="sec">${t('websites')}</div><div class="list">${dirs.map(d => { const m = jparse(N.fsRead(`workspace/sites/${d.name}/zor.json`), {}); return `<div class="row" data-s="${esc(d.name)}" style="flex-wrap:wrap"><span class="ri">🧱</span><div class="lbl"><b>${esc(d.name)}</b><small>${esc((m.prompt || '').slice(0, 90))}</small>${m.url ? `<small style="color:var(--ok)">● ${esc(m.url)}</small>` : ''}</div>
        <div style="display:flex;gap:6px;width:100%;margin-top:6px;flex-wrap:wrap"><button class="btn prim" data-a="pv">${t('preview')}</button><button class="btn" data-a="dep">🚀 ${t('deploy')}</button>${m.url ? `<button class="btn" data-a="open">${t('open')}</button>` : ''}<button class="btn" data-a="files">${t('files')}</button><button class="btn red" data-a="del">✕</button></div></div>` }).join('')}</div>`;
    }, root => {
      root.onclick = async ev => {
        if (ev.target.id === 'pnew') { Pages.back(); setForced('site'); $('#input').focus(); return }
        if (ev.target.id === 'padd') { haptic(); const n = (prompt(t('projName')) || '').trim(); if (!n) return; const d = (prompt(t('projDesc')) || '').trim(); const p = Projects.add(n, d); Pages.project(p.id); return }
        const pr = ev.target.closest('[data-p]'); if (pr) { haptic(); return Pages.project(pr.dataset.p) }
        const b = ev.target.closest('[data-a]'); if (!b) return; const s = b.closest('[data-s]').dataset.s; haptic();
        const a = b.dataset.a;
        if (a === 'pv') Pages.preview(N.fsAbs(`workspace/sites/${s}/index.html`), s);
        if (a === 'open') N.openUrl(jparse(N.fsRead(`workspace/sites/${s}/zor.json`), {}).url);
        if (a === 'files') Pages.files(`workspace/sites/${s}`);
        if (a === 'del') { if (confirm(t('del') + ' ' + s + '?')) { N.fsDelete(`workspace/sites/${s}`); Pages.refresh() } }
        if (a === 'dep') { b.disabled = true; b.textContent = t('deploying'); try { const r = await deployProject(s); toast(r.queued ? t('needOnline') : '✓ ' + r.url, 5000); Pages.refresh() } catch (e) { toast(e.message, 5000); b.disabled = false; b.textContent = t('deploy') } }
      };
    });
  },
  project(id) {
    const p = Projects.get(id); if (!p) return;
    Pages.open(p.name, () => {
      const cs = Chats.index.filter(c => c.project === id);
      return `${p.desc ? `<p style="color:var(--tx2);margin:0 4px 12px">${esc(p.desc)}</p>` : ''}<button class="btn acc" id="pchat" style="width:100%;margin-bottom:10px">＋ ${t('newChat')}</button>
        <div class="list">${cs.length ? cs.map(c => `<div class="row tap" data-c="${c.id}"><span class="ri">💬</span><div class="lbl">${esc(c.title || '…')}</div></div>`).join('') : `<div class="row"><div class="lbl" style="color:var(--tx3)">${t('empty')}</div></div>`}</div>
        <button class="btn red" id="pdel" style="margin-top:14px">✕ ${t('del')}</button>`;
    }, root => {
      root.onclick = ev => {
        if (ev.target.id === 'pchat') { haptic(); for (let i = stack.length; i > 0; i--) Pages.back(); newChat(id); return }
        if (ev.target.id === 'pdel') { if (confirm(t('del') + ' ' + p.name + '?')) { Projects.remove(id); Pages.back(); Pages.refresh && Pages.refresh() } return }
        const r = ev.target.closest('[data-c]'); if (r) { haptic(); for (let i = stack.length; i > 0; i--) Pages.back(); openChat(r.dataset.c) }
      };
    });
  },
  files(dir) {
    Pages.open(dir.replace(/^workspace\/?/, '/') || '/', () => {
      const items = jparse(N.fsList(dir), []).sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
      return `<div class="list">${items.length ? items.map(f => `<div class="row tap" data-f="${esc(f.name)}" data-d="${f.dir ? 1 : 0}"><span class="ri">${f.dir ? '📁' : '📄'}</span><div class="lbl">${esc(f.name)}</div><div class="val">${f.dir ? '' : fmtBytes(f.size)}</div></div>`).join('') : `<div class="row"><div class="lbl" style="color:var(--tx3)">${t('empty')}</div></div>`}</div>`;
    }, root => {
      root.onclick = ev => {
        const r = ev.target.closest('[data-f]'); if (!r) return; const p = dir + '/' + r.dataset.f;
        if (r.dataset.d === '1') return Pages.files(p);
        if (/\.(jpe?g|png|webp|gif|mp4)$/i.test(p)) return Pages.viewMedia(p);
        if (/\.html?$/i.test(p)) return Pages.preview(N.fsAbs(p), r.dataset.f);
        Pages.editor(p);
      };
    });
  },
  editor(p) {
    Pages.open(p.split('/').pop(), `<textarea id="ed" style="width:100%;height:calc(100vh - 150px);font:13px/1.5 ui-monospace,monospace;direction:ltr" spellcheck="false">${esc(N.fsRead(p) || '')}</textarea><div style="display:flex;gap:8px;margin-top:8px"><button class="btn acc" id="edS">${t('save')}</button><button class="btn" id="edC">${t('copy')}</button></div>`,
      root => { $('#edS', root).onclick = () => { N.fsWrite(p, $('#ed', root).value); toast('✓') }; $('#edC', root).onclick = () => { N.copy($('#ed', root).value); toast(t('copied')) } });
  },
  preview(abs, title) {
    Pages.open(title || t('preview'), `<iframe class="pv" src="file://${abs}?t=${Date.now()}"></iframe>`, root => { $('#pageBody').style.padding = '0'; }, `<button class="icon" id="pvOpen">⤢</button>`);
    stack[stack.length - 1].onClose = () => { $('#pageBody').style.padding = '' };
    $('#pvOpen').onclick = () => N.openUrl('file://' + abs);
  },

  // ---------- updates ----------
  async checkUpdate(silent) {
    try {
      const r = await getJSON(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`);
      const rel = r.data; if (!rel || !rel.tag_name) throw new Error('no release');
      const code = +((rel.tag_name.match(/(\d+)$/) || [])[1] || 0);
      const inf = info();
      const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name) && /arm64|universal|zor/i.test(a.name)) || (rel.assets || []).find(a => /\.apk$/i.test(a.name));
      if (code > (inf.code | 0) && apk) {
        sheet([{ html: `<div style="padding:6px 10px"><b>${t('updAvail')} · ${esc(rel.tag_name)}</b><div class="md" style="font-size:14px;color:var(--tx2);max-height:40vh;overflow:auto">${renderMd(rel.body || '')}</div><div class="bar"><i id="ubar"></i></div></div>` }, { i: '⤓', l: t('install') + ' · ' + fmtBytes(apk.size), keep: true, f: () => N.updateInstall(apk.browser_download_url) }]);
      } else if (!silent) toast(t('upToDate'));
    } catch (e) { if (!silent) toast(t('upToDate')) }
  }
};
Z.listen('upd', o => { if (o.type === 'progress') { const b = $('#ubar'); if (b) b.style.width = (o.got / o.total * 100) + '%' } else if (o.type === 'error') toast(o.error, 4000) });
Z.listen('term', o => { if (o.exit) { Pages._termOn = false; return } if (Pages._termAdd && !$('#page').classList.contains('hidden') && $('#term')) Pages._termAdd(o.data); else Pages._termBuf = ((Pages._termBuf || '') + o.data).slice(-50000) });

// ---------- model downloads ----------
const DL = {};
function startDownload(m) {
  if (DL[m.id]) return;
  const id = uid('d'); const d = DL[m.id] = { id, got: 0, total: m.size, t: performance.now(), g0: 0 };
  N.download(id, HF + m.repo + '/resolve/main/' + m.file + '?download=true', modelPath(m), JSON.stringify(K.hf ? { Authorization: 'Bearer ' + K.hf } : {}));
  Z.waiters[id] = (ev, o) => {
    if (ev !== 'dl') return;
    if (o.type === 'progress') { const now = performance.now(); if (now - d.t > 1000) { d.speed = (o.got - d.g0) / ((now - d.t) / 1000); d.t = now; d.g0 = o.got } d.got = o.got; d.total = o.total || m.size; if (stack.length && $('#pageTitle').textContent === t('models')) updateDlRow(m, d) }
    else { delete Z.waiters[id]; delete DL[m.id]; if (o.type === 'done') { toast(`${m.name} · ${t('downloaded')}`); haptic('success'); if (m.img) { if (!S.imgModel) { S.imgModel = m.id; saveS() } } else if (!S.localModel) { S.localModel = m.id; saveS() } refreshChip() } else if (o.error !== 'cancelled') toast(`${m.name}: ${o.error}`, 5000); if (stack.length && $('#pageTitle').textContent === t('models')) Pages.refresh() }
  };
  toast(`${t('downloading')} ${m.name}`);
  if (stack.length && $('#pageTitle').textContent === t('models')) Pages.refresh();
}
function updateDlRow(m, d) {
  const row = $(`[data-m="${m.id}"]`); if (!row) return;
  const pct = d.total ? d.got / d.total : 0;
  const i = $('.bar i', row); if (i) i.style.width = pct * 100 + '%'; else return Pages.refresh();
  const s = $('small[style]', row.lastElementChild); if (s) s.textContent = `${fmtBytes(d.got)} / ${fmtBytes(d.total)} ${d.speed ? '· ' + fmtBytes(d.speed) + '/s' : ''}`;
  const b = $('[data-a="cancel"]', row); if (b) b.textContent = Math.round(pct * 100) + '% ✕';
}
$('#pageBack').onclick = () => { haptic(); Pages.back() };
boot();
