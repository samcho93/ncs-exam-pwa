// 수행준거·학습모듈 분석 (브라우저 PWA와 서버가 함께 쓰는 모듈)
// 파일 접근은 io 로 주입한다: io.getPages(id, {maxPages}) → string[]
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NCSScan = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CODE_RE = /(\d{10})/;

  const baseName = (p) => String(p).split(/[\\/]/).pop();

  /** 파일명에서 능력단위명 추정: "LM1511010103_스마트설비+기구설계.pdf" → "스마트설비 기구설계" */
  function nameFromFilename(file) {
    let base = baseName(file).replace(/\.[^.]+$/, '');
    base = base.replace(/^LM/i, '').replace(CODE_RE, '');
    base = base.replace(/^[_\s-]*(\d{2}v\d+)?[_\s-]*/i, '');
    return base.replace(/\+/g, ' ').replace(/_/g, ' ').trim();
  }

  function normalizeSpaces(s) {
    return s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }

  /** 수행준거 PDF 페이지 텍스트 분석 */
  function parseCriteriaPages(pages, fileName) {
    const text = normalizeSpaces(pages.join('\n'));
    const name = (text.match(/능력단위\s*명칭\s*[:：]\s*(.+)/) || [])[1];
    const classNo = (text.match(/분류번호\s*[:：]\s*([0-9]{10}_[0-9]{2}v\d+)/) || [])[1];
    const def = (text.match(/능력단위\s*정의\s*[:：]\s*([\s\S]+?)\n분류번호/) || [])[1];
    // 능력단위요소: "0204010310_23v3.1\n공정 문제점 분석하기"
    // 요소명이 줄바꿈으로 잘리는 경우("…준\n비하기")가 있어 수행준거 번호(1.1) 줄 전까지 이어 붙인다.
    const elements = [];
    const seen = new Set();
    const re = /\d{10}_\d{2}v\d+\.(\d+)\s*\n((?:(?!\s*\d+\s*\.\s*\d|\s*【|\s*\d{10}_)[^\n]*\n){1,3})/g;
    let m;
    while ((m = re.exec(text))) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      const en = m[2].split('\n').map((s) => s.trim()).filter(Boolean).join('').replace(/\s+/g, ' ');
      elements.push({ no: m[1], name: en });
    }
    return {
      name: name ? name.trim() : nameFromFilename(fileName || ''),
      classNo: classNo || null,
      definition: def ? def.replace(/\s*\n\s*/g, ' ').trim() : '',
      elements,
      text,
    };
  }

  /** 학습모듈 표지에서 모듈 코드 */
  function parseModuleMetaPages(pages) {
    const first = pages.slice(0, 2).join('\n');
    return { lmCode: (first.match(/LM\d{10}_\d{2}v\d+/) || [])[0] || null };
  }

  /** 파일명으로 학습모듈인지 판단 (ZIP 하나에 둘 다 들어 있을 때) */
  function looksLikeModule(fileName) {
    return /^LM\d{10}/i.test(baseName(fileName));
  }

  /**
   * 파일명으로 종류 판단. "LM0204010310_…" → 학습모듈, "0204010310_23v3 …" → 수행준거, 그 밖에는 올린 칸(hint)
   * @returns {'criteria'|'modules'}
   */
  function classify(fileName, hint) {
    const b = baseName(fileName);
    if (/^LM\d{10}/i.test(b)) return 'modules';
    if (/^\d{10}_\d{2}v\d+/i.test(b)) return 'criteria';
    return hint;
  }

  /**
   * 수행준거·학습모듈 파일 목록 → 능력단위 목록
   * @param {{criteria:{id,name}[], modules:{id,name}[]}} src  id: 서버=경로, PWA=저장소 키
   * @param {{getPages:Function}} io
   * @param {(msg:string)=>void} [onProgress]
   */
  async function scanSources(src, io, onProgress) {
    const warnings = [];
    const units = new Map();
    const get = (code) => {
      if (!units.has(code)) units.set(code, { code, name: '', criteriaFile: null, moduleFile: null, criteriaName: '', moduleName: '', classNo: null, lmCode: null, elements: [], definition: '' });
      return units.get(code);
    };
    const total = (src.criteria || []).length + (src.modules || []).length;
    let done = 0;
    const tick = (name) => { done++; if (onProgress) onProgress(`${done}/${total} ${name}`); };

    for (const f of src.criteria || []) {
      const code = (baseName(f.name).match(CODE_RE) || [])[1];
      if (!code) { warnings.push(`능력단위 코드가 없는 파일 건너뜀: ${baseName(f.name)}`); tick(f.name); continue; }
      const u = get(code);
      u.criteriaFile = f.id; u.criteriaName = baseName(f.name);
      try {
        const c = parseCriteriaPages(await io.getPages(f.id), f.name);
        u.name = c.name; u.classNo = c.classNo; u.elements = c.elements; u.definition = c.definition;
      } catch (e) {
        warnings.push(`수행준거 읽기 실패(${baseName(f.name)}): ${e.message}`);
        u.name = u.name || nameFromFilename(f.name);
      }
      tick(f.name);
    }

    for (const f of src.modules || []) {
      const code = (baseName(f.name).match(CODE_RE) || [])[1];
      if (!code) { warnings.push(`능력단위 코드가 없는 파일 건너뜀: ${baseName(f.name)}`); tick(f.name); continue; }
      const u = get(code);
      u.moduleFile = f.id; u.moduleName = baseName(f.name);
      if (!u.name) u.name = nameFromFilename(f.name);
      try { Object.assign(u, parseModuleMetaPages(await io.getPages(f.id, { maxPages: 2 }))); }
      catch (e) { warnings.push(`학습모듈 읽기 실패(${baseName(f.name)}): ${e.message}`); }
      tick(f.name);
    }

    const list = [...units.values()].sort((a, b) => a.code.localeCompare(b.code));
    return { units: list, warnings };
  }

  /** 수행준거 전문 텍스트 */
  async function criteriaText(id, io) {
    return parseCriteriaPages(await io.getPages(id), '').text;
  }

  /**
   * LLM 근거 텍스트: 수행준거 전문 + 학습모듈 본문(분량 제한, 고르게 샘플링)
   */
  async function buildContext(unit, maxChars, io) {
    maxChars = maxChars || 40000;
    const criteria = unit.criteriaFile ? await criteriaText(unit.criteriaFile, io) : '';
    let moduleText = '';
    if (unit.moduleFile) {
      const pages = await io.getPages(unit.moduleFile);
      // 표지/목차/빈 페이지 제외
      const body = pages
        .map((p) => normalizeSpaces(p))
        .filter((p) => p.length > 200 && !/^\s*차\s*례/.test(p) && !/NCS-학습모듈의 위치/.test(p));
      const budget = Math.max(0, maxChars - criteria.length);
      const total = body.reduce((a, p) => a + p.length, 0);
      if (total <= budget) moduleText = body.join('\n\n');
      else {
        const ratio = budget / total;
        let acc = 0; const chosen = [];
        body.forEach((p, i) => {
          acc += ratio;
          if (acc >= 1 || i === 0) { chosen.push(p); acc -= 1; }
        });
        moduleText = chosen.join('\n\n').slice(0, budget);
      }
    }
    return { criteria, moduleText };
  }

  return { CODE_RE, baseName, nameFromFilename, normalizeSpaces, parseCriteriaPages, parseModuleMetaPages, looksLikeModule, classify, scanSources, criteriaText, buildContext };
});
