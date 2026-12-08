/* global ExamLayout */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const TYPES = ExamLayout.TYPES;
  const TYPE_ORDER = ExamLayout.TYPE_ORDER;

  const state = {
    units: [],        // 스캔된 능력단위
    rows: {},         // code → {on, counts}
    results: {},      // code → {questions, error, missing}
    kind: 'exam',
    providers: {},
    settings: null,
    generating: false,
    seed: Math.floor(Math.random() * 1e9),
  };

  // 서버 없이 브라우저 안에서 처리 (모바일 PWA)
  const LOCAL = !!(window.NCS_LOCAL && window.LocalAPI);

  // ---------- 공통 ----------
  async function api(url, body, method) {
    if (LOCAL) return window.LocalAPI.call(url, body);
    let res;
    try {
      res = await fetch(url, {
        method: method || (body ? 'POST' : 'GET'),
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error('서버에 연결할 수 없습니다. start.bat 창이 열려 있는지 확인하고, 닫혔다면 다시 실행하세요.');
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    if (!res.ok) throw new Error(data?.error || data || `HTTP ${res.status}`);
    return data;
  }
  let toastTimer;
  function toast(msg, err = false, ms = 3500) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  // ---------- 설정 ----------
  async function loadSettings() {
    state.providers = await api('/api/providers');
    state.settings = await api('/api/settings');
    const sel = $('#sProvider');
    sel.innerHTML = Object.entries(state.providers).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('');
    updateBadge();
    const lj = state.settings.lastJob || {};
    if (lj.subject && !$('#subject').value) $('#subject').value = lj.subject;
    if (lj.criteriaDir && !$('#criteriaDir').value) $('#criteriaDir').value = lj.criteriaDir;
    if (lj.moduleDir && !$('#moduleDir').value) $('#moduleDir').value = lj.moduleDir;
  }
  function updateBadge() {
    const s = state.settings; if (!s) return;
    const p = state.providers[s.provider];
    $('#llmBadge').textContent = `${p ? p.label.replace(/\s*\(.*\)/, '') : s.provider} · ${s.models[s.provider] || '모델 미지정'}`;
  }

  function fillModelSelect(provider, list, current) {
    const opts = [...new Set([...(list || []), ...(current ? [current] : [])])];
    $('#sModel').innerHTML = opts.map((m) => `<option ${m === current ? 'selected' : ''}>${esc(m)}</option>`).join('')
      + '<option value="__custom">직접 입력…</option>';
    if (!opts.length) $('#sModel').value = '__custom';
    syncCustomModel();
  }
  function syncCustomModel() {
    const custom = $('#sModel').value === '__custom';
    $('#rowCustomModel').hidden = !custom;
  }

  function renderProviderFields() {
    const prov = $('#sProvider').value;
    const p = state.providers[prov] || {};
    const s = state.settings;
    $('#rowKey').hidden = !(p.needsKey || prov === 'openai-compatible');
    $('#rowBase').hidden = !p.needsBaseUrl;
    $('#rowCli').hidden = !p.needsCli;
    $('#sKey').value = s.apiKeys[prov] || '';
    $('#sKey').placeholder = prov === 'openai-compatible' ? 'API 키 (필요 시)' : 'API 키 입력';
    $('#sBase').value = s.baseUrls[prov] || '';
    $('#sCli').value = s.claudeCliPath || 'claude';
    $('#sCustomModel').value = '';
    fillModelSelect(prov, p.models, s.models[prov]);
    $('#testResult').textContent = '';
  }

  function openSettings() {
    const s = state.settings;
    $('#sProvider').value = s.provider;
    $('#sTemp').value = s.temperature;
    $('#sMaxTokens').value = s.maxTokens;
    $('#sTimeout').value = s.timeoutSec;
    $('#sContext').value = s.contextChars;
    renderProviderFields();
    $('#settingsModal').hidden = false;
  }

  function collectSettings() {
    const prov = $('#sProvider').value;
    const model = $('#sModel').value === '__custom' ? $('#sCustomModel').value.trim() : $('#sModel').value;
    const out = {
      provider: prov,
      models: { [prov]: model },
      temperature: Number($('#sTemp').value),
      maxTokens: Number($('#sMaxTokens').value),
      timeoutSec: Number($('#sTimeout').value),
      contextChars: Number($('#sContext').value),
    };
    if (!$('#rowKey').hidden) out.apiKeys = { [prov]: $('#sKey').value.trim() };
    if (!$('#rowBase').hidden) out.baseUrls = { [prov]: $('#sBase').value.trim() };
    if (!$('#rowCli').hidden) out.claudeCliPath = $('#sCli').value.trim() || 'claude';
    return out;
  }

  async function saveSettings(close = true) {
    state.settings = await api('/api/settings', collectSettings());
    updateBadge();
    if (close) { $('#settingsModal').hidden = true; toast('설정을 저장했습니다.'); }
  }

  // ---------- 폴더 선택 / 스캔 ----------
  async function pickFolder(inputId, title) {
    const initial = $('#' + inputId).value;
    try {
      let p;
      if (window.electronAPI?.pickFolder) p = await window.electronAPI.pickFolder({ title, initial });
      else p = (await api('/api/pick-folder', { title, initial })).path;
      if (p) $('#' + inputId).value = p;
    } catch (e) { toast('폴더 선택 실패: ' + e.message + ' (경로를 직접 입력하세요)', true); }
  }

  /** ZIP 파일 선택 (여러 개 고르면 ; 로 이어짐) */
  async function pickZip(inputId, title) {
    const initial = $('#' + inputId).value;
    try {
      let p;
      if (window.electronAPI?.pickFile) p = await window.electronAPI.pickFile({ title, initial });
      else p = (await api('/api/pick-file', { title, initial })).path;
      if (p) $('#' + inputId).value = p;
    } catch (e) { toast('파일 선택 실패: ' + e.message + ' (경로를 직접 입력하세요)', true); }
  }

  // ---------- ZIP 업로드 (PWA) ----------
  function showWorkspace(ws) {
    const fmt = (list) => (list.length ? `${list.length}개 저장됨 · ${list.slice(0, 2).join(', ')}${list.length > 2 ? ' …' : ''}` : '올린 파일 없음');
    $('#zipCriteriaState').textContent = fmt(ws.criteria);
    $('#zipModulesState').textContent = fmt(ws.modules);
    $('#zipCriteriaState').classList.toggle('has', ws.criteria.length > 0);
    $('#zipModulesState').classList.toggle('has', ws.modules.length > 0);
    return ws.criteria.length + ws.modules.length;
  }

  const isSource = (f) => /\.(pdf|zip)$/i.test(f.name);

  /** 파일 선택 / 폴더 선택 입력에서 가져오기 */
  function importInput(input, hint) {
    const files = [...input.files].filter(isSource); // 폴더에서는 PDF·ZIP 만
    const total = input.files.length;
    input.value = '';
    if (!total) return;
    if (!files.length) return toast('선택한 폴더에 PDF·ZIP 파일이 없습니다.', true);
    importFiles(files, hint);
  }

  /** 끌어다 놓기: 파일·ZIP·폴더(하위 폴더 포함) */
  async function droppedFiles(dt) {
    const entries = [...dt.items].map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return [...dt.files];
    const out = [];
    const walk = async (entry) => {
      if (entry.isFile) {
        if (isSource(entry)) out.push(await new Promise((res, rej) => entry.file(res, rej)));
        return;
      }
      const reader = entry.createReader();
      // readEntries 는 한 번에 최대 100개씩 돌려준다
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    };
    for (const e of entries) await walk(e);
    return out;
  }

  async function importFiles(files, hint) {
    if (!files.length) return;
    const box = $('#zipProgress');
    box.hidden = false;
    const bar = box.querySelector('.bar > div');
    const msg = box.querySelector('.zip-msg');
    $$('#zipRow input, #zipRow .pick-btns .btn, #btnScan').forEach((b) => { b.disabled = true; });
    try {
      const r = await window.LocalAPI.importFiles(files, hint, (m, ratio) => { msg.textContent = m; bar.style.width = `${Math.round(ratio * 100)}%`; });
      showWorkspace(r.workspace);
      const added = [r.added.criteria && `수행준거 ${r.added.criteria}개`, r.added.modules && `학습모듈 ${r.added.modules}개`].filter(Boolean).join(', ');
      toast(`${added} 저장 완료` + (r.skipped.length ? ` · 코드 없는 파일 ${r.skipped.length}개 건너뜀` : ''));
      box.hidden = true;
      await scan();
    } catch (e) {
      msg.textContent = '실패: ' + e.message;
      toast('자료 읽기 실패: ' + e.message, true, 6000);
    } finally {
      $$('#zipRow input, #zipRow .pick-btns .btn, #btnScan').forEach((b) => { b.disabled = false; });
    }
  }

  async function scan() {
    if (LOCAL) return scanLocal();
    const criteriaDir = $('#criteriaDir').value.trim();
    const moduleDir = $('#moduleDir').value.trim();
    if (!criteriaDir && !moduleDir) return toast('수행준거 또는 학습모듈 폴더를 지정하세요.', true);
    $('#btnScan').disabled = true;
    $('#scanMsg').innerHTML = '<span class="spin"></span> PDF를 분석하는 중… (처음에는 시간이 걸릴 수 있습니다)';
    try {
      api('/api/settings', { lastJob: { subject: $('#subject').value.trim() } }).catch(() => {});
      applyScan(await api('/api/scan', { criteriaDir, moduleDir }));
    } catch (e) {
      $('#scanMsg').textContent = '';
      toast('불러오기 실패: ' + e.message, true);
    } finally { $('#btnScan').disabled = false; }
  }

  async function scanLocal() {
    $('#btnScan').disabled = true;
    $('#scanMsg').innerHTML = '<span class="spin"></span> 능력단위를 정리하는 중…';
    try {
      api('/api/settings', { lastJob: { subject: $('#subject').value.trim() } }).catch(() => {});
      applyScan(await api('/api/scan', {}));
    } catch (e) {
      $('#scanMsg').textContent = '';
      toast(e.message, true);
    } finally { $('#btnScan').disabled = false; }
  }

  function applyScan(r) {
    state.units = r.units;
    const bulk = bulkCounts();
    for (const u of r.units) if (!state.rows[u.code]) state.rows[u.code] = { on: true, counts: { ...bulk } };
    renderUnits();
    $('#unitsCard').hidden = false;
    const both = r.units.filter((u) => u.criteriaFile && u.moduleFile).length;
    $('#scanMsg').textContent = `능력단위 ${r.units.length}개 (수행준거+학습모듈 모두 있음 ${both}개)` + (r.warnings.length ? ` · 경고 ${r.warnings.length}건` : '');
    if (r.warnings.length) { console.warn(r.warnings); toast(r.warnings.slice(0, 3).join('\n'), true, 6000); }
  }

  function bulkCounts() {
    const c = {};
    $$('[data-bulk]').forEach((i) => { c[i.dataset.bulk] = Math.max(0, parseInt(i.value, 10) || 0); });
    return c;
  }

  function renderUnits() {
    const tb = $('#unitRows');
    tb.innerHTML = state.units.map((u) => {
      const r = state.rows[u.code];
      const sum = TYPE_ORDER.reduce((a, t) => a + (r.counts[t] || 0), 0);
      return `<tr data-code="${u.code}" class="${r.on ? '' : 'off'}">
        <td class="chk"><input type="checkbox" data-on ${r.on ? 'checked' : ''}></td>
        <td class="cls">${esc(u.classNo || u.code)}</td>
        <td class="name">${esc(u.name)}${u.elements?.length ? `<small>${esc(u.elements.map((e) => e.name).join(' · '))}</small>` : ''}</td>
        <td class="src" data-label="수행준거">${u.criteriaFile ? '<span class="ok" title="' + esc(u.criteriaName || u.criteriaFile) + '">✔</span>' : '<span class="no">—</span>'}</td>
        <td class="src" data-label="학습모듈">${u.moduleFile ? '<span class="ok" title="' + esc(u.moduleName || u.moduleFile) + '">✔</span>' : '<span class="no">—</span>'}</td>
        ${TYPE_ORDER.map((t) => `<td class="cnt" data-label="${TYPES[t]}"><input type="number" inputmode="numeric" min="0" max="20" data-type="${t}" value="${r.counts[t] || 0}"></td>`).join('')}
        <td class="sum" data-label="합계"><b>${sum}</b></td>
      </tr>`;
    }).join('');
    updateTotal();
  }

  function updateTotal() {
    let total = 0;
    for (const u of state.units) {
      const r = state.rows[u.code];
      if (r.on) total += TYPE_ORDER.reduce((a, t) => a + (r.counts[t] || 0), 0);
    }
    $('#grandTotal').textContent = total;
    $('#chkAll').checked = state.units.every((u) => state.rows[u.code].on);
  }

  // ---------- 생성 ----------
  function selectedUnits() {
    return state.units.filter((u) => {
      const r = state.rows[u.code];
      return r.on && TYPE_ORDER.some((t) => r.counts[t] > 0);
    });
  }

  function renderProgress(list) {
    const done = list.filter((u) => ['done', 'err'].includes(u._st)).length;
    $('#progress').hidden = false;
    $('#progress').innerHTML = `<div class="bar"><div style="width:${list.length ? (done / list.length) * 100 : 0}%"></div></div>
      <ul>${list.map((u) => {
        const res = state.results[u.code];
        const st = u._st || 'wait';
        const label = { wait: '대기', run: '<span class="spin"></span> 생성 중', done: '완료', err: '오류' }[st];
        let info = '';
        if (st === 'done' && res) {
          info = `${res.questions.length}문항 · ${ExamLayout.countSummary(res.questions)}`;
          const miss = Object.entries(res.missing || {}).map(([t, n]) => `${TYPES[t]} ${n}`).join(', ');
          if (miss) info += ` · 부족: ${miss}`;
          if (res.notes?.length) info += ` · ${res.notes.join(' ')}`;
        }
        if (st === 'err' && res) info = res.error;
        return `<li data-code="${u.code}"><span class="st ${st}">${label}</span><span class="nm">${esc(u.name)}</span><span class="info" title="${esc(info)}">${esc(info)}</span>
          ${['done', 'err'].includes(st) && !state.generating ? `<button class="btn small" data-regen="${u.code}">재생성</button>` : ''}</li>`;
      }).join('')}</ul>`;
  }

  async function generateOne(u, list) {
    const r = state.rows[u.code];
    u._st = 'run'; renderProgress(list);
    try {
      const res = await api('/api/generate-unit', {
        subject: $('#subject').value.trim() || '국가기술자격',
        unit: u, counts: r.counts,
        difficulty: $('#difficulty').value,
        extra: $('#extra').value.trim(),
        method: $('#genMethod').value,
      });
      state.results[u.code] = res;
      u._st = 'done';
    } catch (e) {
      state.results[u.code] = { questions: state.results[u.code]?.questions || [], error: e.message };
      u._st = 'err';
    }
    renderProgress(list);
    renderPreview();
  }

  async function generate(onlyCode) {
    if (state.generating) return;
    if (!$('#subject').value.trim()) return toast('자격종목을 입력하세요.', true);
    const list = onlyCode ? state.units.filter((u) => u.code === onlyCode) : selectedUnits();
    if (!list.length) return toast('출제할 능력단위와 문항 수를 설정하세요.', true);
    state.generating = true;
    $('#btnGenerate').disabled = true;
    const all = onlyCode ? state._lastList || list : list;
    if (!onlyCode) { state._lastList = list; list.forEach((u) => { u._st = 'wait'; delete state.results[u.code]; }); }
    $('#genMsg').textContent = onlyCode ? '선택한 능력단위를 다시 생성합니다…' : `${list.length}개 능력단위 문제를 생성합니다…`;
    $('#previewCard').hidden = false;
    // 동시에 2개씩 처리
    const queue = [...list];
    const worker = async () => { while (queue.length) await generateOne(queue.shift(), all); };
    await Promise.all([worker(), worker()]);
    state.generating = false;
    $('#btnGenerate').disabled = false;
    renderProgress(all);
    const errs = list.filter((u) => u._st === 'err').length;
    $('#genMsg').textContent = errs ? `완료 (오류 ${errs}건 — 재생성 버튼으로 다시 시도하세요)` : '생성 완료';
    toast(errs ? `생성 완료 (오류 ${errs}건)` : '문제 생성이 완료되었습니다.', !!errs);
  }

  // ---------- 미리보기 ----------
  function realOptions() {
    return {
      grade: $('#rGrade').value, session: $('#rSession').value.trim(), time: $('#rTime').value,
      form: $('#rForm').value, mix: $('#rMix').value, columns: Number($('#rColumns').value),
      org: $('#rOrg').value.trim(), seed: state.seed,
    };
  }

  function currentExam() {
    const order = state._lastList || state.units;
    return {
      subject: $('#subject').value.trim() || '국가기술자격',
      date: $('#examDate').value,
      numbering: $('#numbering').value,
      format: $('#fmtMode').value,
      real: realOptions(),
      units: order.filter((u) => state.results[u.code]?.questions?.length).map((u) => ({
        unit: { code: u.code, name: u.name, classNo: u.classNo, lmCode: u.lmCode },
        questions: state.results[u.code].questions,
      })),
    };
  }

  const HU_PER_MM = 283.465;
  const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };

  function blockNode(b) {
    if (b.kind === 'table') {
      const tw = b.widths.reduce((a, w) => a + w, 0);
      const t = el('table', b.border === 'solid' ? 'solid' : '');
      const rowH = ((b.rowH || 1700) / HU_PER_MM).toFixed(2);
      t.innerHTML = `<colgroup>${b.widths.map((w) => `<col style="width:${(w / tw * 100).toFixed(3)}%">`).join('')}</colgroup>`
        + b.rows.map((r) => `<tr style="height:${rowH}mm">${r.map((c) => {
          const cell = typeof c === 'string' ? { t: c } : (c || { t: '' });
          const cls = [cell.fill ? 'fill' : '', cell.align === 'left' ? 'al-left' : ''].join(' ');
          return `<td class="${cls}"${cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''}${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}><span class="s-${cell.s || 'cell'}">${esc(cell.t)}</span></td>`;
        }).join('')}</tr>`).join('');
      return t;
    }
    const p = el('p', [`al-${b.align || 'justify'}`, b.indent ? `ind-${b.indent}` : '', b.space ? `sp-${b.space}` : ''].join(' '));
    p.innerHTML = b.runs.map((r) => `<span class="s-${r.s}">${esc(r.t)}</span>`).join('');
    return p;
  }

  /** HWP 와 같은 쪽 설정으로 A4 쪽을 나누어 그린다 (문항 단위로 단/쪽 넘김) */
  function renderPaged(blocks, setup) {
    const host = $('#paper');
    host.innerHTML = '';
    const m = setup.margin;
    let pageNo = 0; let area; let cols = null; let colIdx = 0; let colCount = 1;
    const newPage = () => {
      pageNo += 1;
      const page = el('div', 'page');
      page.style.padding = `${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm`;
      area = el('div', 'area');
      const pno = el('div', 'pno'); pno.textContent = `- ${pageNo} -`;
      page.append(area, pno);
      host.append(page);
      cols = null; colIdx = 0;
    };
    const makeCols = () => {
      const last = area.lastElementChild;
      const used = last ? last.offsetTop + last.offsetHeight : 0;
      const wrap = el('div', 'cols');
      wrap.style.height = `${Math.max(40, area.clientHeight - used)}px`;
      for (let i = 0; i < colCount; i++) wrap.append(el('div', 'col'));
      area.append(wrap);
      cols = [...wrap.children]; colIdx = 0;
    };
    const target = () => (colCount > 1 ? cols[colIdx] : area);
    const fits = (t) => t.scrollHeight <= t.clientHeight + 1;
    const place = (nodes) => {
      if (colCount > 1 && !cols) makeCols();
      let t = target();
      const hadContent = t.childElementCount > 0;
      nodes.forEach((n) => t.append(n));
      if (fits(t) || !hadContent) return; // 빈 단에도 안 들어가는 긴 문항은 그대로 둔다
      nodes.forEach((n) => n.remove());
      if (colCount > 1 && colIdx < colCount - 1) colIdx += 1;
      else { newPage(); if (colCount > 1) makeCols(); }
      t = target();
      nodes.forEach((n) => t.append(n));
    };

    newPage();
    // 문항(g) 단위로 묶어서 배치
    let group = []; let gid;
    const flush = () => { if (group.length) place(group); group = []; gid = undefined; };
    for (const b of blocks) {
      if (b.kind === 'columns') { flush(); colCount = b.count; cols = null; continue; }
      if (b.kind !== 'p' && b.kind !== 'table') continue;
      if (b.g === undefined || b.g !== gid) flush();
      gid = b.g;
      const node = blockNode(b);
      if (b.ref) { node.dataset.ref = b.ref; node.title = '클릭하여 문항 편집'; }
      group.push(node);
      if (b.g === undefined) flush();
    }
    flush();
    return pageNo;
  }

  /** 좁은 화면(모바일)에서는 A4 쪽을 화면 폭에 맞게 축소 (배치 계산에 영향 없도록 transform 사용) */
  function fitPages() {
    const host = $('#paper');
    host.style.transform = ''; host.style.width = ''; host.style.marginBottom = ''; host.style.marginRight = '';
    const page = host.querySelector('.page');
    if (!page) return;
    const wrap = host.parentElement;
    const cs = getComputedStyle(wrap);
    const avail = wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const pw = page.offsetWidth;
    const s = Math.min(1, avail / pw);
    if (s >= 0.999) return;
    const h = host.offsetHeight;
    host.style.width = `${pw}px`;
    host.style.transformOrigin = 'top left';
    host.style.transform = `scale(${s})`;
    host.style.marginBottom = `${-h * (1 - s)}px`;
    host.style.marginRight = `${-pw * (1 - s)}px`;
  }

  function renderPreview() {
    const exam = currentExam();
    $('#previewCard').hidden = false;
    $('#realOpts').hidden = exam.format !== 'real';
    if (!exam.units.length) { $('#paper').innerHTML = '<p class="muted">생성된 문제가 없습니다.</p>'; return; }
    const pages = renderPaged(ExamLayout.build(exam, state.kind), ExamLayout.pageSetup(exam));
    fitPages();
    $('#pageInfo').textContent = `${pages}쪽 · ${exam.units.reduce((a, u) => a + u.questions.length, 0)}문항`;
  }

  // ---------- 출제 방식 ----------
  function syncMethod() {
    const rule = $('#genMethod').value === 'rule';
    $('#methodNote').textContent = rule
      ? '학습모듈·수행준거의 정의문과 열거문으로 4지선다·연결형·단답형·진위형을 만듭니다. 계산형은 만들 수 없습니다. 생성 후 미리보기에서 문항을 클릭해 고치거나 지우세요.'
      : '설정한 LLM이 수행준거와 학습모듈을 읽고 문제를 출제합니다.';
    $('#extra').closest('label').hidden = rule;
  }

  // ---------- 문항 편집 ----------
  let editing = null; // {code, idx}

  function field(label, id, value, { area = false, rows = 2, hint = '' } = {}) {
    const input = area
      ? `<textarea id="${id}" rows="${rows}">${esc(value ?? '')}</textarea>`
      : `<input id="${id}" value="${esc(value ?? '')}">`;
    return `<label>${label}${input}</label>${hint ? `<p class="edit-hint">${hint}</p>` : ''}`;
  }

  function openEditor(ref) {
    const [code, idxStr] = ref.split(':');
    const idx = Number(idxStr);
    const q = state.results[code]?.questions?.[idx];
    if (!q) return;
    editing = { code, idx };
    const unit = state.units.find((u) => u.code === code);
    $('#editTitle').innerHTML = `문항 편집 <span class="edit-type">${TYPES[q.type]}</span> <span class="edit-type">${esc(unit?.name || code)}</span>`;
    const C = ExamLayout.CIRCLED; const K = ExamLayout.KOR_CIRCLED;
    let html = field('문제', 'eQuestion', q.question, { area: true, rows: 2 });
    switch (q.type) {
      case 'mcq':
        html += field('설명문 (선택)', 'ePassage', q.passage, { area: true, rows: 3, hint: '문제 아래에 들여쓰기로 표시됩니다. 비워 두면 표시하지 않습니다.' });
        html += `<div class="edit-grid">${q.options.map((o, i) => field(`보기 ${C[i]}`, `eOpt${i}`, o)).join('')}</div>`;
        html += `<label>정답<select id="eAnswer">${q.options.map((_, i) => `<option value="${i + 1}" ${q.answer === i + 1 ? 'selected' : ''}>${C[i]}</option>`).join('')}</select></label>`;
        break;
      case 'match':
        html += '<p class="edit-hint">왼쪽 항목(①②③)과 오른쪽 항목(㉠㉡㉢), 그리고 각 왼쪽 항목의 정답을 고르세요.</p>';
        html += q.left.map((l, i) => `<div class="edit-row"><b>${C[i]}</b><input id="eLeft${i}" value="${esc(l)}"><b>${K[i]}</b><input id="eRight${i}" value="${esc(q.right[i])}">
          <select id="eMatch${i}">${[0, 1, 2].map((k) => `<option value="${k + 1}" ${q.answer[i] === k + 1 ? 'selected' : ''}>${C[i]} → ${K[k]}</option>`).join('')}</select></div>`).join('');
        break;
      case 'short':
        html += field('설명문 (빈칸은 (     ) 로 표시)', 'ePassage', q.passage, { area: true, rows: 4 });
        html += field('정답', 'eAnswerText', q.answer);
        break;
      case 'calc':
        html += field('정답', 'eAnswerText', q.answer);
        html += field('계산과정', 'eSolution', q.solution, { area: true, rows: 3 });
        break;
      case 'ox':
        html += field('판단할 진술문', 'eStatement', q.statement, { area: true, rows: 3 });
        html += `<label>정답<select id="eAnswer"><option value="O" ${q.answer === 'O' ? 'selected' : ''}>○ (옳다)</option><option value="X" ${q.answer === 'X' ? 'selected' : ''}>X (틀리다)</option></select></label>`;
        break;
    }
    html += `<div class="edit-grid">${field('해설', 'eExplanation', q.explanation, { area: true, rows: 3 })}${field('관련 수행준거 번호', 'eCriterion', q.criterion)}</div>`;
    $('#editBody').innerHTML = html;
    $('#editModal').hidden = false;
    $('#eQuestion').focus();
  }

  function saveEditor() {
    if (!editing) return;
    const list = state.results[editing.code].questions;
    const q = { ...list[editing.idx] };
    const v = (id) => ($('#' + id)?.value ?? '').trim();
    q.question = v('eQuestion');
    if (!q.question) return toast('문제를 입력하세요.', true);
    q.explanation = v('eExplanation');
    q.criterion = v('eCriterion');
    switch (q.type) {
      case 'mcq':
        q.passage = v('ePassage');
        q.options = [0, 1, 2, 3].map((i) => v(`eOpt${i}`));
        if (q.options.some((o) => !o)) return toast('보기 4개를 모두 입력하세요.', true);
        q.answer = Number(v('eAnswer'));
        break;
      case 'match': {
        q.left = [0, 1, 2].map((i) => v(`eLeft${i}`));
        q.right = [0, 1, 2].map((i) => v(`eRight${i}`));
        q.answer = [0, 1, 2].map((i) => Number(v(`eMatch${i}`)));
        if (new Set(q.answer).size !== 3) return toast('연결형 정답이 겹칩니다. ㉠㉡㉢을 한 번씩만 고르세요.', true);
        break;
      }
      case 'short': q.passage = v('ePassage'); q.answer = v('eAnswerText'); break;
      case 'calc': q.answer = v('eAnswerText'); q.solution = v('eSolution'); break;
      case 'ox': q.statement = v('eStatement'); q.answer = v('eAnswer'); break;
    }
    list[editing.idx] = q;
    $('#editModal').hidden = true;
    renderPreview();
    toast('문항을 수정했습니다.');
  }

  function deleteEditing() {
    if (!editing) return;
    if (!confirm('이 문항을 삭제할까요?')) return;
    state.results[editing.code].questions.splice(editing.idx, 1);
    $('#editModal').hidden = true;
    renderPreview();
    if (state._lastList) renderProgress(state._lastList);
    toast('문항을 삭제했습니다.');
  }

  // ---------- 저장 ----------
  async function exportDoc(kind) {
    const exam = currentExam();
    if (!exam.units.length) return toast('먼저 문제를 생성하세요.', true);
    const format = $('#format').value;
    if (format === 'print') return printDoc(kind);
    const btn = kind === 'exam' ? $('#btnExportExam') : $('#btnExportAnswer');
    btn.disabled = true; const old = btn.textContent; btn.innerHTML = '<span class="spin"></span> 변환 중';
    try {
      if (LOCAL) {
        const r = await window.LocalAPI.exportDoc(exam, kind);
        await saveBlob(r.blob, r.name);
        return;
      }
      const res = await fetch('/api/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ exam, kind, format }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const name = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/) || [])[1] || `exam.${format}`);
      const note = res.headers.get('x-export-note');
      if (note) { $('#exportNote').textContent = decodeURIComponent(note); toast(decodeURIComponent(note), true, 6000); }
      await saveBlob(blob, name);
    } catch (e) { toast('저장 실패: ' + e.message, true, 6000); }
    finally { btn.disabled = false; btn.textContent = old; }
  }

  /** 브라우저 인쇄: 미리보기 쪽을 그대로 인쇄 (PDF로 저장 선택 가능) */
  function printDoc(kind) {
    if (state.kind !== kind) {
      state.kind = kind;
      $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.kind === kind));
    }
    renderPreview();
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
  }

  async function saveBlob(blob, name) {
    if (window.electronAPI?.saveFile) {
      const saved = await window.electronAPI.saveFile({ name, data: new Uint8Array(await blob.arrayBuffer()) });
      if (saved) toast(`저장했습니다: ${saved}`);
      return;
    }
    // 모바일: 공유 시트로 내보내기 (파일 앱에 저장, 한컴오피스·메일·메신저로 보내기)
    if (LOCAL && matchMedia('(pointer: coarse)').matches && navigator.canShare) {
      const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); toast(`내보냈습니다: ${name}`); return; }
        catch (e) { if (e.name === 'AbortError') return; /* 공유 실패 → 다운로드 */ }
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`다운로드: ${name}`);
  }

  // 작업 저장/불러오기 (JSON)
  function saveJob() {
    const job = {
      version: 1,
      subject: $('#subject').value, date: $('#examDate').value, difficulty: $('#difficulty').value, numbering: $('#numbering').value,
      criteriaDir: $('#criteriaDir').value, moduleDir: $('#moduleDir').value, extra: $('#extra').value,
      format: $('#fmtMode').value, real: realOptions(), method: $('#genMethod').value,
      units: state.units.map(({ _st, ...u }) => u), rows: state.rows, results: state.results,
      order: (state._lastList || []).map((u) => u.code),
    };
    saveBlob(new Blob([JSON.stringify(job, null, 2)], { type: 'application/json' }), `${job.subject || '출제작업'}_${(job.date || '').replace(/-/g, '')}.json`);
  }
  function loadJob(file) {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const j = JSON.parse(fr.result);
        $('#subject').value = j.subject || ''; $('#examDate').value = j.date || today();
        $('#difficulty').value = j.difficulty || '중'; $('#numbering').value = j.numbering || 'unit';
        $('#criteriaDir').value = j.criteriaDir || ''; $('#moduleDir').value = j.moduleDir || ''; $('#extra').value = j.extra || '';
        state.units = j.units || []; state.rows = j.rows || {}; state.results = j.results || {};
        if (j.format) $('#fmtMode').value = j.format;
        if (j.method) { $('#genMethod').value = j.method; syncMethod(); }
        if (j.real) {
          const r = j.real;
          $('#rGrade').value = r.grade || '산업기사'; $('#rSession').value = r.session ?? '제1회'; $('#rTime').value = r.time ?? 150;
          $('#rForm').value = r.form || 'A'; $('#rMix').value = r.mix || 'random'; $('#rColumns').value = String(r.columns || 2);
          $('#rOrg').value = r.org || ''; if (r.seed) state.seed = r.seed;
        }
        state._lastList = (j.order || []).map((c) => state.units.find((u) => u.code === c)).filter(Boolean);
        state._lastList.forEach((u) => { u._st = state.results[u.code]?.error ? 'err' : 'done'; });
        renderUnits(); $('#unitsCard').hidden = false;
        if (state._lastList.length) renderProgress(state._lastList);
        renderPreview();
        toast('작업을 불러왔습니다.');
      } catch (e) { toast('불러오기 실패: ' + e.message, true); }
    };
    fr.readAsText(file, 'utf-8');
  }

  // ---------- 이벤트 ----------
  function bind() {
    $('#examDate').value = today();
    $('#btnSettings').onclick = openSettings;
    $$('[data-close]').forEach((b) => { b.onclick = () => { $('#settingsModal').hidden = true; }; });
    $('#sProvider').onchange = renderProviderFields;
    $('#sModel').onchange = syncCustomModel;
    $('#btnRefreshModels').onclick = async () => {
      const btn = $('#btnRefreshModels'); btn.disabled = true;
      try {
        await saveSettings(false); // 입력한 키로 조회하기 위해 먼저 저장
        const prov = $('#sProvider').value;
        const r = await api('/api/models?provider=' + encodeURIComponent(prov));
        fillModelSelect(prov, r.models, state.settings.models[prov]);
        $('#testResult').className = 'test-result ' + (r.error ? 'err' : 'ok');
        $('#testResult').textContent = r.error ? `목록 조회 실패 (기본 목록 표시): ${r.error}` : `모델 ${r.models.length}개를 불러왔습니다.`;
      } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
    };
    $('#btnTest').onclick = async () => {
      const out = $('#testResult');
      out.className = 'test-result'; out.innerHTML = '<span class="spin"></span> 연결 테스트 중…';
      try {
        await saveSettings(false);
        const r = await api('/api/test-llm', {});
        out.className = 'test-result ok'; out.textContent = `연결 성공 (${r.ms}ms)\n응답: ${r.reply}`;
      } catch (e) { out.className = 'test-result err'; out.textContent = '연결 실패: ' + e.message; }
    };
    $('#btnSaveSettings').onclick = () => saveSettings().catch((e) => toast(e.message, true));

    $$('[data-pick]').forEach((b) => { b.onclick = () => pickFolder(b.dataset.pick, b.dataset.title); });
    $$('[data-pick-zip]').forEach((b) => { b.onclick = () => pickZip(b.dataset.pickZip, b.dataset.title); });
    $('#btnScan').onclick = scan;

    $('#unitRows').addEventListener('input', (e) => {
      const tr = e.target.closest('tr'); if (!tr) return;
      const r = state.rows[tr.dataset.code];
      if (e.target.matches('[data-on]')) { r.on = e.target.checked; tr.classList.toggle('off', !r.on); }
      if (e.target.dataset.type) {
        r.counts[e.target.dataset.type] = Math.max(0, parseInt(e.target.value, 10) || 0);
        tr.querySelector('.sum b').textContent = TYPE_ORDER.reduce((a, t) => a + (r.counts[t] || 0), 0);
      }
      updateTotal();
    });
    $('#chkAll').onchange = (e) => { state.units.forEach((u) => { state.rows[u.code].on = e.target.checked; }); renderUnits(); };
    $('#btnBulk').onclick = () => {
      const c = bulkCounts();
      state.units.forEach((u) => { if (state.rows[u.code].on) state.rows[u.code].counts = { ...c }; });
      renderUnits();
    };
    $('#btnGenerate').onclick = () => generate();
    $('#progress').addEventListener('click', (e) => { const c = e.target.dataset?.regen; if (c) generate(c); });

    $$('.tab').forEach((t) => { t.onclick = () => { $$('.tab').forEach((x) => x.classList.toggle('active', x === t)); state.kind = t.dataset.kind; renderPreview(); }; });
    ['#subject', '#examDate', '#numbering'].forEach((s) => $(s).addEventListener('change', () => { if (!$('#previewCard').hidden) renderPreview(); }));
    ['#fmtMode', '#rGrade', '#rSession', '#rTime', '#rForm', '#rMix', '#rColumns', '#rOrg'].forEach((sel) => $(sel).addEventListener('change', renderPreview));
    $('#genMethod').onchange = syncMethod;
    syncMethod();
    // 미리보기에서 문항 클릭 → 편집
    $('#paper').addEventListener('click', (e) => { const n = e.target.closest('[data-ref]'); if (n) openEditor(n.dataset.ref); });
    $('#paper').addEventListener('mouseover', (e) => {
      const n = e.target.closest('[data-ref]');
      $$('.page .hl').forEach((x) => x.classList.remove('hl'));
      if (n) $$(`.page [data-ref="${n.dataset.ref}"]`).forEach((x) => x.classList.add('hl'));
    });
    $$('[data-close-edit]').forEach((b) => { b.onclick = () => { $('#editModal').hidden = true; }; });
    $('#btnSaveQ').onclick = saveEditor;
    $('#btnDeleteQ').onclick = deleteEditing;
    $('#btnReshuffle').onclick = () => { state.seed = Math.floor(Math.random() * 1e9); renderPreview(); toast('문항 순서를 새로 섞었습니다.'); };
    let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (!$('#previewCard').hidden) renderPreview(); }, 300); });
    $('#btnExportExam').onclick = () => exportDoc('exam');
    $('#btnExportAnswer').onclick = () => exportDoc('answer');
    $('#btnSaveJob').onclick = saveJob;
    $('#btnLoadJob').onclick = () => $('#jobFile').click();
    $('#jobFile').onchange = (e) => { if (e.target.files[0]) loadJob(e.target.files[0]); e.target.value = ''; };

    if (LOCAL) setupLocalMode();
    else $('#format option[value=print]').remove();

    api('/api/capabilities').then((c) => {
      if (LOCAL) return;
      if (!c.hwpConvert) {
        $('#format').value = 'hwpx';
        $('#format option[value=hwp]').textContent += ' — 한글 설치 필요';
        $('#format option[value=pdf]').textContent += ' — 한글 설치 필요';
        $('#exportNote').textContent = '이 PC에서 한글(한컴오피스)을 찾지 못했습니다. HWPX 파일은 한글 2014 이상에서 열 수 있습니다.';
      }
    }).catch(() => {});
  }

  /** 모바일 PWA: 폴더 대신 ZIP 업로드, HWPX·인쇄 출력, 규칙 기반 기본 */
  function setupLocalMode() {
    document.body.classList.add('local-mode');
    $('.folder-row').hidden = true;
    $('.folder-note').hidden = true;
    $('.folder-row').closest('.card').querySelector('h2').lastChild.textContent = '수행준거 · 학습모듈 자료 (ZIP · 폴더)';
    $('#zipRow').hidden = false;
    $('#btnScan').textContent = '능력단위 다시 불러오기';
    $('#zipCriteria').onchange = (e) => importInput(e.target, 'criteria');
    $('#zipModules').onchange = (e) => importInput(e.target, 'modules');
    $('#dirCriteria').onchange = (e) => importInput(e.target, 'criteria');
    $('#dirModules').onchange = (e) => importInput(e.target, 'modules');
    $$('[data-pick-input]').forEach((b) => { b.onclick = () => $('#' + b.dataset.pickInput).click(); });
    // 폴더 선택은 PC 브라우저(Chrome·Edge·Firefox·Safari)에서 지원. 휴대폰은 ZIP 만
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
    if (mobile || !('webkitdirectory' in document.createElement('input'))) {
      $$('.pick-dir').forEach((b) => { b.hidden = true; });
      $$('.drop-hint').forEach((h) => { h.hidden = true; });
      $$('.zip-title small').forEach((s) => { s.textContent = s.textContent.replace('ZIP 또는 폴더', 'ZIP 파일'); });
      $('.folder-row').closest('.card').querySelector('h2').lastChild.textContent = '수행준거 · 학습모듈 자료 (ZIP)';
    }
    $$('.zip-box').forEach((box) => {
      box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('drag'); });
      box.addEventListener('dragleave', () => box.classList.remove('drag'));
      box.addEventListener('drop', async (e) => {
        e.preventDefault(); box.classList.remove('drag');
        try {
          const files = await droppedFiles(e.dataTransfer);
          if (!files.length) return toast('PDF·ZIP 파일이 없습니다.', true);
          importFiles(files, box.dataset.kind);
        } catch (err) { toast('끌어다 놓은 자료를 읽지 못했습니다: ' + err.message, true); }
      });
    });
    $('#btnClearZip').onclick = async () => {
      if (!confirm('이 기기에 저장된 수행준거·학습모듈 자료를 모두 지울까요?')) return;
      await window.LocalAPI.clearWorkspace();
      showWorkspace({ criteria: [], modules: [] });
      state.units = []; renderUnits(); $('#unitsCard').hidden = true;
      $('#scanMsg').textContent = '';
      toast('저장된 자료를 지웠습니다.');
    };
    // 한글 변환은 PC(한컴오피스)에서만: 모바일은 HWPX 와 인쇄(PDF)
    $('#format option[value=hwp]').remove();
    $('#format option[value=pdf]').remove();
    $('#format').value = 'hwpx';
    $('#exportNote').textContent = 'HWPX는 한컴오피스(모바일 한컴오피스 Viewer 포함)·한글 2014 이상에서 열립니다. PDF가 필요하면 "인쇄 / PDF로 저장"을 고르세요.';
    $$('#settingsModal .modal-body p.muted').forEach((p) => {
      if (p.textContent.includes('API 키')) p.textContent = 'API 키는 이 기기의 브라우저 저장소에만 저장되고, 문제를 만들 때 선택한 LLM 회사 서버로 직접 전송됩니다.';
    });
    $('#genMethod').value = localStorage.getItem('ncs-method') || 'rule';
    $('#genMethod').addEventListener('change', () => localStorage.setItem('ncs-method', $('#genMethod').value));
    syncMethod();
    window.LocalAPI.getWorkspace().then((ws) => { if (showWorkspace(ws)) scanLocal(); }).catch(() => {});

    // 설치형 PWA: 오프라인 실행용 서비스 워커
    if (window.NCS_PWA && 'serviceWorker' in navigator) {
      const hadController = !!navigator.serviceWorker.controller; // 첫 설치에는 안내하지 않음
      navigator.serviceWorker.register('sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w?.addEventListener('statechange', () => {
            if (w.state === 'activated' && hadController) toast('새 버전이 설치되었습니다. 앱을 다시 열면 적용됩니다.', false, 6000);
          });
        });
      }).catch((e) => console.warn('서비스 워커 등록 실패', e));
    }
    // 저장 공간을 브라우저가 임의로 지우지 않도록 요청
    navigator.storage?.persist?.().catch(() => {});
  }

  bind();
  loadSettings().catch((e) => toast('설정 로드 실패: ' + e.message, true));
})();
