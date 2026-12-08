/* global NCSScan, NCSRuleGen, NCSGen, NCSLlm, NCSHwpx, ExamLayout, JSZip */
// 서버 없이 브라우저(모바일 PWA) 안에서 /api/* 를 처리한다.
// - 수행준거·학습모듈: ZIP(또는 PDF) 업로드 → pdf.js 로 텍스트 추출 → IndexedDB 에 텍스트만 저장
// - 설정(API 키 포함): 이 기기의 localStorage
// - 출력: HWPX (브라우저에서 생성)
(function () {
  'use strict';

  // ---------------- 설정 ----------------
  const SETTINGS_KEY = 'ncs-exam-settings';
  const DEFAULTS = {
    provider: 'anthropic',
    models: { anthropic: 'claude-sonnet-5-5', openai: 'gpt-5', gemini: 'gemini-2.5-pro', ollama: 'llama3.1', 'openai-compatible': '' },
    apiKeys: { anthropic: '', openai: '', gemini: '', 'openai-compatible': '' },
    baseUrls: { ollama: 'http://localhost:11434', 'openai-compatible': 'http://localhost:1234/v1' },
    temperature: 0.7,
    maxTokens: 8000,
    contextChars: 40000,
    timeoutSec: 300,
    lastJob: {},
  };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function deepMerge(a, b) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object') out[k] = deepMerge(a[k], v);
      else out[k] = v;
    }
    return out;
  }
  function loadSettings() {
    try { return deepMerge(clone(DEFAULTS), JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); }
    catch { return clone(DEFAULTS); }
  }
  function saveSettings(partial) {
    const merged = deepMerge(loadSettings(), partial);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    return merged;
  }
  function masked(s) {
    const c = clone(s);
    for (const k of Object.keys(c.apiKeys)) c.apiKeys[k] = c.apiKeys[k] ? `••••${c.apiKeys[k].slice(-4)}` : '';
    return c;
  }

  // ---------------- IndexedDB (추출한 텍스트 저장) ----------------
  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open('ncs-exam', 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('texts'); req.result.createObjectStore('meta'); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('저장 공간이 부족할 수 있습니다.'));
    });
  }
  const idbGet = (store, key) => tx(store, 'readonly', (s) => s.get(key));
  const idbPut = (store, key, val) => tx(store, 'readwrite', (s) => s.put(val, key));
  const idbDel = (store, key) => tx(store, 'readwrite', (s) => s.delete(key));
  const idbKeys = (store) => tx(store, 'readonly', (s) => s.getAllKeys());

  const EMPTY_WS = { criteria: [], modules: [] };
  async function getWorkspace() { return (await idbGet('meta', 'workspace')) || clone(EMPTY_WS); }
  const setWorkspace = (ws) => idbPut('meta', 'workspace', ws);

  // 텍스트 메모리 캐시
  const mem = new Map();
  const io = {
    async getPages(id, opts) {
      let pages = mem.get(id);
      if (!pages) {
        pages = await idbGet('texts', id);
        if (!pages) throw new Error('이 기기에 저장된 자료가 없습니다. 수행준거·학습모듈 ZIP 파일을 다시 올려 주세요.');
        mem.set(id, pages);
      }
      return opts && opts.maxPages ? pages.slice(0, opts.maxPages) : pages;
    },
    getCriteriaText: (id) => NCSScan.criteriaText(id, io),
  };

  // ---------------- PDF ----------------
  let pdfjsP = null;
  function pdfjs() {
    if (!pdfjsP) {
      const base = new URL('vendor/pdfjs/', document.baseURI).href;
      pdfjsP = import(base + 'pdf.min.mjs').then((m) => {
        m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
        return m;
      });
    }
    return pdfjsP;
  }
  async function pdfPages(data) {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data, verbosity: 0, isEvalSupported: false, useSystemFonts: false }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let s = '';
      for (const it of content.items) { s += it.str; if (it.hasEOL) s += '\n'; }
      pages.push(s);
      page.cleanup();
    }
    await doc.destroy();
    return pages;
  }

  // ZIP 안의 한글 파일명: UTF-8 표시가 없으면 CP949(EUC-KR) 로 해석 (Windows 압축)
  function decodeFileName(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return new TextDecoder('euc-kr').decode(bytes); }
  }

  /** 업로드한 파일(ZIP/PDF)에서 PDF 항목 목록 */
  async function collectPdfs(files) {
    const out = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed') {
        const zip = await JSZip.loadAsync(f, { decodeFileName });
        zip.forEach((p, entry) => {
          if (entry.dir || !/\.pdf$/i.test(p) || /(^|\/)(__MACOSX|\.)/.test(p)) return;
          out.push({ name: NCSScan.baseName(p), size: entry._data && entry._data.uncompressedSize, read: () => entry.async('uint8array') });
        });
      } else if (/\.pdf$/i.test(f.name)) {
        out.push({ name: f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });
      }
    }
    return out;
  }

  /**
   * ZIP/PDF 가져오기
   * @param {File[]} files
   * @param {'criteria'|'modules'} hint 어느 칸에 올렸는지 (LM 으로 시작하는 파일은 항상 학습모듈)
   * @param {(msg:string, ratio:number)=>void} onProgress
   */
  async function importFiles(files, hint, onProgress = () => {}) {
    onProgress('압축 파일 여는 중…', 0);
    const list = await collectPdfs(files);
    if (!list.length) throw new Error('PDF 파일을 찾지 못했습니다. 수행준거·학습모듈 PDF가 들어 있는 ZIP 파일이나 폴더를 고르세요.');
    const ws = await getWorkspace();
    const fresh = { criteria: [], modules: [] };
    const skipped = [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const kind = NCSScan.looksLikeModule(it.name) ? 'modules' : hint;
      const code = (it.name.match(NCSScan.CODE_RE) || [])[1];
      if (!code) { skipped.push(it.name); continue; }
      const id = `${kind}:${it.name}:${it.size || 0}`;
      // 폴더 안에 같은 PDF 가 여러 번(하위 폴더, ZIP 과 풀린 파일) 있으면 한 번만
      if (fresh[kind].some((f) => f.id === id)) continue;
      onProgress(`PDF 읽는 중 ${i + 1}/${list.length} · ${it.name}`, i / list.length);
      if (!(await idbGet('texts', id))) {
        const pages = await pdfPages(await it.read());
        await idbPut('texts', id, pages);
        mem.set(id, pages);
      }
      fresh[kind].push({ id, name: it.name, size: it.size || 0 });
    }
    // 이번에 올린 종류는 새 목록으로 바꾼다
    for (const k of ['criteria', 'modules']) if (fresh[k].length) ws[k] = fresh[k];
    await setWorkspace(ws);
    await cleanupTexts(ws);
    onProgress('완료', 1);
    return { workspace: summary(ws), added: { criteria: fresh.criteria.length, modules: fresh.modules.length }, skipped };
  }

  async function cleanupTexts(ws) {
    const keep = new Set([...ws.criteria, ...ws.modules].map((f) => f.id));
    for (const k of await idbKeys('texts')) if (!keep.has(k)) { await idbDel('texts', k); mem.delete(k); }
  }

  const summary = (ws) => ({ criteria: ws.criteria.map((f) => f.name), modules: ws.modules.map((f) => f.name) });

  async function clearWorkspace() {
    await setWorkspace(clone(EMPTY_WS));
    await cleanupTexts(EMPTY_WS);
  }

  // ---------------- HWPX ----------------
  let tplP = null;
  function templates() {
    if (!tplP) {
      tplP = Promise.all(NCSHwpx.TEMPLATE_FILES.map(async (f) => {
        const r = await fetch('assets/hwpx/' + f);
        if (!r.ok) throw new Error('HWPX 템플릿을 불러오지 못했습니다: ' + f);
        return [f, await r.text()];
      })).then(Object.fromEntries).catch((e) => { tplP = null; throw e; });
    }
    return tplP;
  }

  async function exportDoc(exam, kind) {
    const label = kind === 'answer' ? '답안지' : '문제지';
    const title = `${exam.subject} 필기시험 ${label}`;
    const blob = await NCSHwpx.buildHwpx(ExamLayout.build(exam, kind), title, ExamLayout.pageSetup(exam), { tpl: await templates(), JSZip, type: 'blob' });
    const name = `${exam.subject}_${exam.format === 'real' ? '시험지형_' : ''}${label}_${(exam.date || '').replace(/-/g, '')}.hwpx`;
    return { blob, name };
  }

  // ---------------- /api 라우팅 ----------------
  async function call(url, body) {
    const u = new URL(url, location.href);
    const s = loadSettings();
    switch (u.pathname.replace(/^.*\/api\//, '/api/')) {
      case '/api/settings': {
        if (!body) return masked(s);
        const b = clone(body);
        if (b.apiKeys) for (const [k, v] of Object.entries(b.apiKeys)) if (typeof v === 'string' && v.startsWith('••••')) delete b.apiKeys[k];
        return masked(saveSettings(b));
      }
      case '/api/providers': return NCSLlm.PROVIDERS;
      case '/api/models': return NCSLlm.listModels(u.searchParams.get('provider'), s, { browser: true });
      case '/api/test-llm': return NCSLlm.testConnection((p) => NCSLlm.complete(p, { ...s, maxTokens: 1000 }, { browser: true }));
      case '/api/capabilities': return { hwpConvert: false, platform: 'pwa', local: true };
      case '/api/scan': {
        const ws = await getWorkspace();
        if (!ws.criteria.length && !ws.modules.length) throw new Error('먼저 수행준거·학습모듈 ZIP 파일을 올리세요.');
        return NCSScan.scanSources(ws, io);
      }
      case '/api/generate-unit': {
        const { subject, unit, counts, difficulty, extra, method } = body || {};
        if (method === 'rule') return NCSRuleGen.generateUnitRule({ unit, counts }, io);
        const context = await NCSScan.buildContext(unit, s.contextChars, io);
        return NCSGen.generateWith({ subject, unit, counts, difficulty, extra, context }, (p) => NCSLlm.complete(p, s, { browser: true }));
      }
      default:
        throw new Error('지원하지 않는 기능: ' + u.pathname);
    }
  }

  window.LocalAPI = { call, importFiles, clearWorkspace, getWorkspace: async () => summary(await getWorkspace()), exportDoc };
})();
