// 문제지/답안지 레이아웃 (브라우저 미리보기와 서버 HWPX 출력이 공유)
//
// 블록 종류
//   {kind:'p', align, indent, space, keep, g, runs:[{t, s}]}
//   {kind:'table', rows:[[cell]], widths:[..], border:'none'|'solid', rowH, g}
//       cell = 문자열 | {t, s, align, colSpan, rowSpan, fill}
//   {kind:'columns', count, line}   ← 이후 내용을 다단(count단)으로 배치
// g: 문항 묶음 번호 (미리보기에서 한 단에 함께 배치), keep: 다음 문단과 같은 쪽에 두기
// 문자 스타일 s: normal | bold | title | subtitle | heading | answer | note | cell | cellBold | examTitle | small
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ExamLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const TYPES = { mcq: '4지선다', match: '연결형', short: '단답형', calc: '계산형', ox: '진위형' };
  const TYPE_ORDER = ['mcq', 'match', 'short', 'calc', 'ox'];
  const CIRCLED = ['①', '②', '③', '④', '⑤'];
  const KOR_CIRCLED = ['㉠', '㉡', '㉢', '㉣', '㉤'];
  const BLANK = '(     )';

  const P = (runs, opt = {}) => ({
    kind: 'p', align: opt.align || 'justify', indent: opt.indent || 0, space: opt.space || 0,
    keep: !!opt.keep, g: opt.g,
    runs: typeof runs === 'string' ? [{ t: runs, s: opt.s || 'normal' }] : runs,
  });

  /** 쪽 설정 (mm) */
  function pageSetup(exam) {
    if (exam.format === 'real') return { margin: { left: 15, right: 15, top: 15, bottom: 15 }, header: 0, footer: 8 };
    return { margin: { left: 30, right: 30, top: 20, bottom: 15 }, header: 15, footer: 15 };
  }

  function countSummary(questions) {
    const c = {};
    questions.forEach((q) => { c[q.type] = (c[q.type] || 0) + 1; });
    return TYPE_ORDER.filter((t) => c[t]).map((t) => `${TYPES[t]} ${c[t]}`).join(', ');
  }

  function unitTitle(u) {
    return `${u.name} (${u.classNo || u.lmCode || u.code})`;
  }

  function questionLine(no, q) {
    let text = q.question.replace(/\s*\(\s*\)\s*$/, '');
    if ((q.type === 'mcq' || q.type === 'ox') && !text.includes(BLANK)) text += ` ${BLANK}`;
    return `${no}. ${text}`;
  }

  /** 보기 배치: 폭(narrow=2단)에 따라 한 줄 / 두 줄 / 네 줄 */
  function optionLines(options, narrow) {
    const items = options.map((o, i) => `${CIRCLED[i]} ${o}`);
    const total = items.reduce((a, s) => a + s.length, 0);
    const longest = Math.max(...items.map((s) => s.length));
    const [oneLine, twoLine] = narrow ? [24, 12] : [52, 26];
    if (total <= oneLine) return [items.join('   ')];
    if (longest <= twoLine) return [items[0] + '   ' + items[1], items[2] + '   ' + items[3]];
    return items;
  }

  function answerText(q) {
    switch (q.type) {
      case 'mcq': return CIRCLED[q.answer - 1];
      case 'match': return q.answer.map((a, i) => `${CIRCLED[i]}-${KOR_CIRCLED[a - 1]}`).join(', ');
      case 'ox': return q.answer === 'O' ? '○' : 'X';
      default: return q.answer;
    }
  }

  function questionBlocks(no, q, withAnswer, opt = {}) {
    const g = opt.g;
    const narrow = !!opt.narrow;
    const ind = opt.indent ?? 1;
    const out = [];
    out.push(P([{ t: questionLine(no, q), s: 'normal' }], { space: opt.space ?? 1, g }));
    switch (q.type) {
      case 'mcq':
        if (q.passage) out.push(P(q.passage, { indent: ind, g }));
        optionLines(q.options, narrow).forEach((l) => out.push(P(l, { indent: ind, g })));
        if (withAnswer) out.push(P([{ t: `정답: ${CIRCLED[q.answer - 1]} ${q.options[q.answer - 1]}`, s: 'answer' }], { indent: ind, g }));
        break;
      case 'match': {
        const rows = q.left.map((l, i) => [CIRCLED[i], { t: l, align: 'left' }, 'ㆍ', 'ㆍ', KOR_CIRCLED[i], { t: q.right[i], align: 'left' }]);
        out.push({ kind: 'table', rows, widths: narrow ? [1600, 8000, 1100, 1100, 1600, 10600] : [2200, 13000, 2000, 2000, 2200, 21120], border: 'none', g });
        if (withAnswer) {
          const ans = q.answer.map((a, i) => `${CIRCLED[i]} - ${KOR_CIRCLED[a - 1]}`).join(', ');
          out.push(P([{ t: `정답: ${ans}`, s: 'answer' }], { indent: ind, g }));
        }
        break;
      }
      case 'short':
        if (q.passage) out.push(P(q.passage, { indent: ind, g }));
        if (withAnswer) out.push(P([{ t: `정답: ${q.answer}`, s: 'answer' }], { indent: ind, g }));
        break;
      case 'calc':
        if (withAnswer) {
          if (q.solution) out.push(P([{ t: `○ 계산과정: ${q.solution}`, s: 'answer' }], { indent: ind, g }));
          out.push(P([{ t: `정답: ${q.answer}`, s: 'answer' }], { indent: ind, g }));
        } else {
          out.push(P('○ 계산과정:', { indent: ind, g }));
          out.push(P('', { indent: ind, g }));
          out.push(P('○ 답:', { indent: ind, g }));
        }
        break;
      case 'ox':
        if (q.statement) out.push(P(q.statement, { indent: ind, g }));
        if (withAnswer) out.push(P([{ t: `정답: ${q.answer === 'O' ? '○' : 'X'}`, s: 'answer' }], { indent: ind, g }));
        break;
    }
    if (withAnswer) {
      if (q.explanation) out.push(P([{ t: `해설: ${q.explanation}`, s: 'note' }], { indent: ind, g }));
      if (q.criterion || opt.unitName) {
        const src = [opt.unitName, q.criterion ? `수행준거 ${q.criterion}` : ''].filter(Boolean).join(' / ');
        out.push(P([{ t: `[${src}]`, s: 'note' }], { indent: ind, g }));
      }
    }
    // 한 문항이 단/쪽에 걸쳐 나뉘지 않도록 마지막 문단을 제외하고 keep 지정
    out.forEach((b, i) => {
      if (b.kind === 'p' && i < out.length - 1) b.keep = true;
      if (opt.ref) b.ref = opt.ref; // 미리보기에서 클릭 → 문항 편집
    });
    return out;
  }

  // ---------------- 능력단위별 양식 (기존) ----------------
  function buildByUnit(exam, kind) {
    const withAnswer = kind === 'answer';
    const blocks = [];
    const total = exam.units.reduce((a, u) => a + u.questions.length, 0);
    blocks.push(P([{ t: `${exam.subject} 필기시험 ${withAnswer ? '답안지' : '문제지'}`, s: 'title' }], { align: 'center' }));
    blocks.push(P([{ t: `시행일: ${exam.date || ''}    총 ${total}문항    능력단위 ${exam.units.length}개`, s: 'subtitle' }], { align: 'center' }));
    if (!withAnswer) blocks.push(P([{ t: '수험번호: ______________    성명: ______________', s: 'subtitle' }], { align: 'right' }));
    blocks.push(P(''));
    let no = 0;
    let g = 0;
    exam.units.forEach((u, ui) => {
      if (!u.questions.length) return;
      if (exam.numbering !== 'global') no = 0;
      blocks.push(P([{ t: `${unitTitle(u.unit)} : ${countSummary(u.questions)}`, s: 'heading' }], { space: ui ? 2 : 0, keep: true }));
      u.questions.forEach((q, qi) => {
        no += 1;
        blocks.push(...questionBlocks(no, q, withAnswer, { g: g++, ref: `${u.unit.code}:${qi}` }));
      });
    });
    return blocks;
  }

  // ---------------- 실제 시험지 양식 ----------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** 전체 문항을 섞는다. mix: 'random'(유형·능력단위 모두 무작위) | 'type'(유형 순서 유지, 유형 안에서 무작위) */
  function mixQuestions(exam) {
    const r = exam.real || {};
    const all = [];
    exam.units.forEach((u) => u.questions.forEach((q, qi) => all.push({ q, unit: u.unit, ref: `${u.unit.code}:${qi}` })));
    const rnd = mulberry32(Number(r.seed) || 1);
    if (r.mix === 'type') {
      return TYPE_ORDER.flatMap((t) => shuffle(all.filter((x) => x.q.type === t), rnd));
    }
    return shuffle(all, rnd);
  }

  function realHeader(exam, withAnswer) {
    const r = exam.real || {};
    const total = exam.units.reduce((a, u) => a + u.questions.length, 0);
    const blocks = [];
    const year = (exam.date || '').slice(0, 4) || String(new Date().getFullYear());
    const session = r.session ? ` ${r.session}` : '';
    const top = [r.org, `${year}년도${session} ${r.grade || '산업기사'} 필기시험`].filter(Boolean).join('  ');
    blocks.push(P([{ t: top, s: 'subtitle' }], { align: 'center' }));
    blocks.push(P([{ t: withAnswer ? `${exam.subject} 정답 및 해설` : exam.subject, s: 'examTitle' }], { align: 'center', space: 0 }));
    const L = (t) => ({ t, s: 'cellBold', fill: true });
    const time = r.time ? `${r.time}분` : '';
    const rows = [
      [L('자격종목'), { t: exam.subject, colSpan: 3 }, null, null, L('시험시간'), time, L('형별'), { t: r.form || 'A', s: 'cellBold' }],
      withAnswer
        ? [L('시행일'), { t: exam.date || '', colSpan: 3 }, null, null, L('문항수'), `${total}문항`, L('비고'), '']
        : [L('수험번호'), { t: '', colSpan: 3 }, null, null, L('성명'), { t: '', colSpan: 3 }, null, null],
    ];
    blocks.push({ kind: 'table', rows: rows.map((rw) => rw.filter((c) => c !== null)), widths: [10, 14, 14, 14, 10, 14, 8, 8], border: 'solid', rowH: 2000 });
    if (!withAnswer) {
      blocks.push(P([{ t: `※ 문항수: ${total}문항  ※ 답안카드(답안지) 작성 시 형별 누락, 표기 착오로 인한 불이익은 수험자에게 있습니다.`, s: 'small' }], { align: 'left', space: 1 }));
    }
    blocks.push(P('', { s: 'small' }));
    return blocks;
  }

  function buildReal(exam, kind) {
    const withAnswer = kind === 'answer';
    const r = exam.real || {};
    const cols = Number(r.columns) === 1 ? 1 : 2;
    const mixed = mixQuestions(exam);
    const blocks = realHeader(exam, withAnswer);

    if (withAnswer) {
      // 정답표: 한 줄에 5문항 (번호 | 정답)
      const per = mixed.some((x) => answerText(x.q).length > 8) ? 4 : 5;
      const rows = [];
      const head = [];
      for (let i = 0; i < per; i++) head.push({ t: '번호', s: 'cellBold', fill: true }, { t: '정답', s: 'cellBold', fill: true });
      rows.push(head);
      for (let i = 0; i < mixed.length; i += per) {
        const row = [];
        for (let k = 0; k < per; k++) {
          const x = mixed[i + k];
          row.push({ t: x ? String(i + k + 1) : '', s: 'cellBold' }, x ? { t: answerText(x.q), s: 'cellAnswer' } : '');
        }
        rows.push(row);
      }
      blocks.push(P([{ t: '■ 정답표', s: 'heading' }], { keep: true }));
      blocks.push({ kind: 'table', rows, widths: Array.from({ length: per }, () => [6, 14]).flat(), border: 'solid', rowH: 1500 });
      blocks.push(P(''));
      blocks.push(P([{ t: '■ 문항별 정답 및 해설', s: 'heading' }], { space: 1 }));
    }

    if (cols > 1) blocks.push({ kind: 'columns', count: cols, line: true });
    mixed.forEach((x, i) => {
      blocks.push(...questionBlocks(i + 1, x.q, withAnswer, {
        g: i, ref: x.ref, narrow: cols > 1, space: i ? 2 : 0, unitName: withAnswer ? x.unit.name : '',
      }));
    });
    return blocks;
  }

  /**
   * @param {object} exam {subject, date, units:[{unit, questions}], numbering, format:'unit'|'real', real:{...}}
   * @param {'exam'|'answer'} kind
   */
  function build(exam, kind) {
    return exam.format === 'real' ? buildReal(exam, kind) : buildByUnit(exam, kind);
  }

  return { build, pageSetup, mixQuestions, TYPES, TYPE_ORDER, CIRCLED, KOR_CIRCLED, countSummary };
});
