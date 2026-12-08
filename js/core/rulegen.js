// 규칙 기반 문제 출제 (LLM 없이)
// 학습모듈·수행준거 본문에서 정의문("A란 ~을 말한다", "A는 ~ 기법이다")과
// 열거문("A는 B, C, D를 포함한다")을 찾아 4지선다·연결형·단답형·진위형 문항을 만든다.
// 브라우저(PWA)와 서버가 함께 쓰는 모듈. io = { getPages(id), getCriteriaText(id) }
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NCSRuleGen = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

const HANGUL = /[가-힣]/;
const STOP_LEAD = new Set(['이', '이의', '이는', '이것', '이것은', '이러한', '이런', '그', '그의', '그리고', '그러나', '또한', '또', '즉', '결국', '따라서', '한편', '특히', '일반적으로', '여기서', '이때', '이와', '이들', '이들은', '본', '위', '아래', '다음', '각', '모든', '우리', '현재', '최근', '기존', '보통', '주로', '흔히', '대개', '먼저', '첫째', '둘째', '셋째', '넷째', '예를', '예컨대', '다시', '이에', '그러므로', '하지만', '단', '또는', '및', '여러', '일부', '대부분', '해당', '관련', '예시', '위의', '상기', '이번', '각종', '다양한']);
// 너무 일반적이라 문제의 정답 용어로 쓸 수 없는 말
const GENERIC = new Set(['장치', '명령', '기능', '방법', '기술', '시스템', '자료', '부품', '모듈', '설비', '기계', '작업', '경우', '내용', '정보', '구성', '요소', '단계', '결과', '과정', '능력 단위', '단위', '대상', '항목', '방식', '형태', '목적', '역할', '종류', '특징', '구조']);
const BAD_TERM = /(것|수|때|경우|점|등|중|이상|이하|정도|부분|방법으로|위해|위한|통해|대한|관련|아래|위의|다음|아니라|에서|에게|으로|부터|까지|하고|하며|하여|해서|되어|된|하는|있는|없는|같은|모든|어떤|이러한)$/;

// ---------------- 텍스트 정리 ----------------

/** 한 줄 안의 어절로 접두어 사전을 만든다 (줄바꿈으로 잘린 단어를 다시 붙일지 판단용) */
function buildPrefixSet(lines) {
  const set = new Set();
  for (const line of lines) {
    for (const tok of line.split(/\s+/)) {
      const t = tok.replace(/^[^가-힣A-Za-z0-9]+|[^가-힣A-Za-z0-9]+$/g, '');
      for (let k = 2; k <= Math.min(10, t.length); k++) set.add(t.slice(0, k));
    }
  }
  return set;
}

function shouldJoin(prev, next, prefixes) {
  const a = (prev.match(/(\S+)$/) || [])[1] || '';
  const b = (next.match(/^(\S+)/) || [])[1] || '';
  if (!a || !b) return false;
  if (/[.,:;)\]」』·]$/.test(a) || /^[(\[「『•\-※\d]/.test(b)) return false;
  if (!HANGUL.test(a.slice(-1)) || !HANGUL.test(b[0])) return false;
  if (a.length === 1) return true; // 한 글자만 남은 줄 끝은 거의 단어가 잘린 것
  if (a.length >= 9) return false;
  const key = (a + b).slice(0, Math.min(a.length + 2, 10));
  return prefixes.has(key);
}

const HEADING = /^(\(\d{1,2}\)|\([가-하]\)|\d{1,2}\.|\d-\d{1,2}\.?|[①-⑳]|[가-하]\.|\[[^\]]{1,20}\])\s*/;

/**
 * 페이지 텍스트 → 문장 목록 [{text, el}] (el: 능력단위요소 번호 추정)
 */
function toSentences(pages, { stopAtRefs = true } = {}) {
  const allLines = pages.flatMap((p) => p.split('\n')).map((l) => l.trim()).filter(Boolean);
  const prefixes = buildPrefixSet(allLines);
  const segments = []; // {text, el}
  let el = '';
  let cur = null;
  const headings = new Set(); // 소제목 = 용어 후보
  const flush = () => { if (cur && cur.text.trim()) segments.push(cur); cur = null; };

  for (const page of pages) {
    if (stopAtRefs && /^\s*\d*\s*참고\s*자료\s*$/m.test(page) && segments.length > 20) break;
    if (/교수\s*[・·]?\s*학습\s*방법|평가\s*준거|평가\s*방법/.test(page)) { flush(); continue; }
    for (let line of page.split('\n')) {
      line = line.replace(/\s+/g, ' ').trim();
      if (!line || /^\d{1,3}$/.test(line)) continue; // 쪽번호
      const elm = line.match(/^(\d)-\d{1,2}\.?\s+\S/);
      if (elm) el = elm[1];
      const isBullet = /^[•·\-※○◦▪■□▶]/.test(line);
      const isHeading = HEADING.test(line) && line.length < 45 && !/다\.$/.test(line);
      if (isHeading) {
        flush(); segments.push({ text: line, el, heading: true });
        const h = cleanTerm(line.replace(HEADING, '').replace(/^\d+\s*/, ''));
        if (h) headings.add(h);
        continue;
      }
      if (isBullet || HEADING.test(line)) { flush(); cur = { text: line.replace(/^[•·\-※○◦▪■□▶]\s*/, '').replace(HEADING, ''), el }; continue; }
      if (!cur) { cur = { text: line, el }; continue; }
      cur.text += (shouldJoin(cur.text, line, prefixes) ? '' : ' ') + line;
    }
    flush();
  }
  flush();

  const out = [];
  for (const s of segments) {
    if (s.heading) continue;
    for (const t of s.text.split(/(?<=다\.)\s+/)) {
      // PDF 에서 띄어 쓴 서술어 붙이기 ("의미 한다" → "의미한다")
      const text = t.trim()
        .replace(/(의미|정의|지칭|분류|구분|사용|구성|말) (한다|된다)/g, '$1$2')
        .replace(/([가-힣A-Za-z)]) 이란 /g, '$1이란 ');
      if (text.length < 12) continue;
      if (/할 수 있다\.$|학습자|교수자|학습 ?목표|필요 지식|수행 내용|<표|<그림|\[그림|\[표/.test(text)) continue;
      // 앞부분이 잘린 문장 ("Identifier) 또는 …") 제외
      const firstClose = text.indexOf(')');
      if (firstClose >= 0 && (text.indexOf('(') < 0 || text.indexOf('(') > firstClose)) continue;
      out.push({ text, el: s.el });
    }
  }
  out.headings = [...headings];
  return out;
}

// ---------------- 정의문 / 열거문 추출 ----------------

function cleanTerm(raw) {
  let t = raw.replace(/^[\s"'“‘「『(]+|["'”’」』\s]+$/g, '').trim();
  let words = t.split(' ');
  while (words.length && STOP_LEAD.has(words[0])) words.shift();
  t = words.join(' ');
  // "동작의 낭비 동작의 낭비" 처럼 소제목이 붙어 반복된 경우
  const half = t.length / 2;
  if (Number.isInteger(half - 0.5) && t.slice(0, half - 0.5) === t.slice(half + 0.5)) t = t.slice(0, half - 0.5);
  words = t.split(' ');
  if (words.length > 4) return null;
  if (t.length < 2 || t.length > 28) return null;
  if (GENERIC.has(t)) return null;
  if (!/[가-힣A-Za-z]/.test(t) || /[,.;:!?·]/.test(t) || /^\d/.test(t)) return null;
  if (BAD_TERM.test(t.replace(/\([^)]*\)$/, ''))) return null;
  const plain = t.replace(/\([^)]*\)$/, '').trim();
  if (/\)/.test(plain) || (t.includes(')') && !t.includes('('))) return null;
  // 동사·형용사 어간으로 끝나는 조각 ("사용하", "변화하", "위와 같", "제어기 또")
  if (/(하|되|있|없|같|않|또|시키|하여|되어|이|않|겠|았|었|였)$/.test(plain) && !/(데이터|이더|라이|디바이|서비|프로세|베이|레이|센서|미터|모터|컨트롤러|트랜지스|다이오드|하이|키|시)$/.test(plain)) return null;
  // 앞쪽 어절이 조사/어미로 끝나면 용어가 아니라 구절
  const ws = plain.split(' ');
  if (ws.slice(0, -1).some((w) => /(을|를|에|에서|으로|하여|하고|하는|되는|된|한|할|될|며|고|면|서|게|이|가|은|는|도)$/.test(w) && !/^(및|또는)$/.test(w))) return null;
  if (/[을를에서의로과와]$/.test(t.replace(/\([^)]*\)$/, '')) && !/(과정|관리|원리|기기|시스템)$/.test(t)) return null;
  return t;
}

const DEF_PATTERNS = [
  // A(이)란 ~ 이다/말한다
  { re: /^(.{2,40}?)(?:이)?란\s+(.{10,220})$/, score: 3 },
  // A은/는 ~을 말한다/의미한다
  { re: /^(.{2,40}?)(?:은|는)\s+(.{10,220}?(?:(?:을|를)\s*(?:말한다|의미한다|뜻한다|일컫는다|가리킨다|지칭한다|정의한다)|(?:이라고|라고)\s*(?:한다|부른다)|역할을\s*한다)\.)$/, score: 3 },
  // A은/는 ~ 장치/기법/시스템…이다
  { re: /^(.{2,40}?)(?:은|는)\s+(.{12,220}?(?:장치|장비|기기|기구|방법|기법|시스템|기술|과정|활동|도구|프로그램|소프트웨어|모듈|센서|신호|방식|단위|명령어|명령|함수|요소|개념|로봇|구조|설비|표준|규격|프로토콜|언어|공정|제도|이론|원리|현상|수법|기능|회로|소자|부품|재료|자재|물품|자산|지표|비율|값|양|형태|유형|단계|체계|모델|구성품|부분|통신|네트워크|계층|서비스|플랫폼|데이터베이스|관리|분석|작업|낭비|로스|시간|비용|조건|능력|문서|도면|선도|그래프|차트|기호|코드|장소|공간)(?:이다|다)\.)$/, score: 2 },
];

function extractDefinitions(sentences, knownTerms = []) {
  const defs = [];
  const seen = new Set();
  for (const { text, el } of sentences) {
    if (text.length > 260) continue;
    for (const { re, score } of DEF_PATTERNS) {
      const m = text.match(re);
      if (!m) continue;
      let term = cleanTerm(m[1]);
      let kind = 'def';
      // "A는 ~ 부분을 B라고 한다" → 정답 용어는 B
      const naming = text.match(/(?:^|\s)((?:\S+\s)?\S+?)\s*(?:\(([A-Za-z][^)]*)\)\s*)?(?:이라고|라고)\s*(?:한다|부른다)\.$/);
      if (naming) {
        const cand = [naming[1], naming[1].split(' ').slice(-1)[0]].map((c) => cleanTerm(c)).find(Boolean);
        if (!cand) break;
        if (text.split(baseTerm(cand)).length > 2) break; // 문장에 여러 번 나오는 말은 빈칸 문제로 부적합
        term = naming[2] ? `${cand}(${naming[2]})` : cand;
        kind = 'naming';
      }
      if (!term) break;
      const key = term.replace(/\s|\([^)]*\)/g, '');
      if (seen.has(key)) break;
      const body = m[2].trim();
      if (body.length < 10 || /^(다음|아래|위|그림|표)/.test(body)) break;
      // 문장 시작 부분(용어 앞)에 다른 말이 있으면 그 부분은 버리고 용어부터 시작
      const start = text.indexOf(term);
      const sentence = start > 0 && kind === 'def' ? text.slice(start) : text;
      seen.add(key);
      defs.push({ term, body, sentence, el, kind, score: score + (text.length < 140 ? 1 : 0) - (kind === 'naming' ? 1 : 0) });
      break;
    }
  }

  // 보조 규칙: 소제목·핵심 용어로 알려진 용어로 시작하는 문장 ("브레인스토밍은 … 기법이다.")
  const known = [...new Set(knownTerms)].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const { text, el } of sentences) {
    if (text.length < 20 || text.length > 220 || !/다\.$/.test(text)) continue;
    for (const term of known) {
      const key = term.replace(/\s|\([^)]*\)/g, '');
      if (seen.has(key)) continue;
      const m = text.match(new RegExp(`^${escRe(term)}(?:\\s*\\([^)]*\\))?\\s*(?:이란|란|은|는)\\s+(.{12,})$`));
      if (!m) continue;
      const body = m[1].trim();
      if (/^(다음|아래|위|그림|표)|다음과 같|아래와 같|이 있다\.$|수 있다\.$/.test(body)) continue;
      seen.add(key);
      defs.push({ term, body, sentence: text, el, kind: 'def', score: 1 });
      break;
    }
  }
  return defs;
}

function josaEuro(word) {
  const c = word.replace(/\([^)]*\)$/, '').trim().slice(-1);
  const code = c.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return '(으)로';
  const jong = code % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

function splitItems(s) {
  let items = s.split(/\s*,\s*|\s+및\s+|\s+그리고\s+/).map((x) => x.trim()).filter(Boolean);
  items = items.map((x) => x.replace(/\s*등$/, '').replace(/^(와|과)\s*/, '')
    .replace(/([가-힣A-Za-z0-9)])(이나|이며|이고|나|며)$/, (all, c, j) => {
      // "모듈이나" → "모듈", 받침 없는 "시스템나" 같은 오분리는 그대로 둔다
      if (j === '나' || j === '며') return /[가-힣]/.test(c) && !hasBatchim(c) ? c : all;
      return c;
    }));
  if (items.length >= 2) {
    // 마지막 항목의 공통 꼬리 제거: "운반, 대기의 낭비" → "대기"
    const last = items[items.length - 1];
    const m = last.match(/^(.+?)의\s+(\S+)$/);
    if (m && items.slice(0, -1).every((x) => !x.includes(' ') || x.length <= 6)) items[items.length - 1] = m[1];
    items[items.length - 1] = items[items.length - 1].replace(/(와|과)$/, '');
  }
  return items;
}

function extractEnumerations(sentences) {
  const out = [];
  const re = /^(.{2,40}?)(?:에는|에서는|은|는|로는|으로는)\s+(.{6,200}?)\s*(?:등(?:이|을|으로|로)?|(?:이|가|을|를|으로|로))?\s*(?:있다|포함한다|해당한다|이다|구분한다|구분된다|분류한다|분류된다|구성된다|나뉜다|나눌 수 있다|사용한다|해당된다)\.?$/;
  for (const { text, el } of sentences) {
    const m = text.match(re);
    if (!m) continue;
    const topic = cleanTerm(m[1].replace(/^[-•]\s*/, ''));
    if (!topic) continue;
    const items = splitItems(m[2]);
    if (items.length < 3 || items.length > 10) continue;
    const cleaned = items.map((x) => x.replace(/^(크게|주로|보통|대표적으로|일반적으로)\s+/, '').replace(/\s*등\S{0,3}$/, '').trim());
    if (cleaned.some((x) => x.length > 22 || x.length < 1 || x.split(' ').length > 3 || /[.\[\]]|다$|하여|하고|으며|가지|(고|며|은|는|이|가|을|를|에|있고)$/.test(x))) continue;
    if (out.some((o) => norm(o.topic) === norm(topic))) continue;
    out.push({ topic, items: [...new Set(cleaned)], sentence: text, el });
  }
  return out;
}

function extractKeyTerms(pages) {
  const text = pages.slice(0, 20).join('\n');
  const m = text.match(/핵심\s*용어\s*\n([\s\S]{3,400}?)(?:\n\s*\n|\n[^,\n]*$|$)/);
  if (!m) return [];
  return m[1].replace(/\n/g, ' ').split(/\s*,\s*/)
    // PDF 에서 잘린 한 글자 어절 붙이기 ("I/O리스 트" → "I/O리스트")
    .map((s) => s.trim().replace(/(\S) ([가-힣])(?=\s|$)/g, '$1$2'))
    .filter((s) => s.length >= 2 && s.length <= 20 && !GENERIC.has(s));
}

// ---------------- 출제 ----------------

function shuffle(a) {
  const arr = a.slice();
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
const baseTerm = (t) => t.replace(/\s*\([^)]*\)\s*$/, '').trim();
const norm = (t) => baseTerm(t).replace(/\s+/g, '');


function hasBatchim(word) {
  const c = word.replace(/\s*\([^)]*\)\s*$/, '').trim().slice(-1);
  const code = c.charCodeAt(0) - 0xac00;
  if (code >= 0 && code <= 11171) return code % 28 !== 0;
  return /[lmnr0136789]$/i.test(c); // 영문·숫자: 대략적인 받침 판단
}
// 용어 뒤에 올 수 있는 것: 끝, 공백, 문장부호, 조사 ("명령"이 "명령어" 안에서 바뀌지 않도록)
const AFTER_TERM = '(?=$|[\\s,.()\\]\'’"”:;·]|이란|으로|은|는|이|가|을|를|과|와|란|로|의|에|도|만|라고|이라고)';
const escRe = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const JOSA_PAIRS = [['은', '는'], ['이', '가'], ['을', '를'], ['과', '와'], ['이란', '란'], ['으로', '로']];
/** 문장 속 용어를 다른 단어로 바꾸면서 뒤따르는 조사를 맞춘다 */
function replaceTerm(sentence, from, to) {
  let s = sentence;
  for (const v of [from, baseTerm(from)]) {
    // 용어 뒤의 영문 병기 "(programmable …)" 도 함께 바꾼다
    s = s.replace(new RegExp(escRe(v) + '(?:\\s*\\([^)]*\\))?(이란|으로|은|는|이|가|을|를|과|와|란|로)?' + AFTER_TERM, 'g'), (all, j) => {
      if (!j) return to;
      const pair = JOSA_PAIRS.find((pr) => pr.includes(j));
      return to + (hasBatchim(to) ? pair[0] : pair[1]);
    });
  }
  return s;
}

/** 문장에서 용어를 빈칸으로 바꾼다 */
function blankOut(sentence, term) {
  let s = sentence;
  for (const v of [term, baseTerm(term)]) s = s.replace(new RegExp(escRe(v) + AFTER_TERM, 'g'), '(     )');
  return s.replace(/\(\s{5}\)(\s*\(\s*[A-Za-z][^)]*\))/g, '(     )');
}

/** 능력단위요소별로 고르게 섞기 */
function spread(items) {
  const byEl = new Map();
  for (const it of shuffle(items).sort((a, b) => b.score - a.score)) {
    const k = it.el || '';
    if (!byEl.has(k)) byEl.set(k, []);
    byEl.get(k).push(it);
  }
  const lists = shuffle([...byEl.values()]);
  const out = [];
  while (lists.some((l) => l.length)) for (const l of lists) if (l.length) out.push(l.shift());
  return out;
}

function pickDistractors(pool, exclude, n) {
  const ex = new Set(exclude.map(norm));
  const cands = shuffle([...new Set(pool)]).filter((t) => !ex.has(norm(t)));
  return cands.slice(0, n);
}

function shortBody(def) {
  const b = def.body.trim();
  let m = b.match(/^(.*?)\s*(?:을|를)\s*(?:말한다|의미한다|뜻한다|일컫는다|가리킨다|지칭한다|정의한다)\.$/);
  if (m) return m[1].trim();
  m = b.match(/^(.*?\S)\s*이다\.$/);
  if (m) return m[1].trim();
  m = b.match(/^(.*\S)다\.$/);
  if (m && /[가-힣A-Za-z)]$/.test(m[1]) && !/(한|된|있|없|같|않|하|되|간|진|른|는|이)$/.test(m[1])) return m[1].trim();
  return b;
}

/**
 * @returns {{questions:object[], missing:object, stats:object, notes:string[]}}
 */
async function generateUnitRule({ unit, counts }, io) {
  let sentences = [];
  let keyTerms = [];
  if (unit.moduleFile) {
    const pages = await io.getPages(unit.moduleFile);
    sentences = toSentences(pages);
    keyTerms = extractKeyTerms(pages);
  }
  let critSentences = [];
  if (unit.criteriaFile) {
    const c = { text: await io.getCriteriaText(unit.criteriaFile) };
    // 고려사항의 "-" 항목들을 문장으로
    critSentences = c.text.split('\n').reduce((acc, line) => {
      const l = line.trim();
      if (/^-/.test(l)) acc.push(l.slice(1).trim());
      else if (acc.length && l && !/^[•【□]/.test(l) && !/다\.$/.test(acc[acc.length - 1])) acc[acc.length - 1] += (HANGUL.test(l[0]) ? '' : ' ') + l;
      return acc;
    }, []).map((text) => ({ text, el: '' }));
  }

  const defs = extractDefinitions([...sentences, ...critSentences], [...(sentences.headings || []), ...keyTerms]);
  const enums = extractEnumerations([...critSentences, ...sentences]);
  const termPool = [...defs.map((d) => d.term), ...keyTerms];
  const usedDefs = new Set();
  const usedEnums = new Set();
  const questions = [];
  const notes = [];
  const defQueue = spread(defs);
  const nextDef = (pred = () => true) => {
    const d = defQueue.find((x) => !usedDefs.has(x) && pred(x));
    if (d) usedDefs.add(d);
    return d;
  };

  // 4지선다: 열거문(옳지 않은 것) ↔ 정의문(용어 고르기) 번갈아
  for (let i = 0; i < (counts.mcq || 0); i++) {
    const useEnum = i % 2 === 0;
    let q = null;
    if (useEnum) q = enumMcq(enums, usedEnums, termPool);
    if (!q) q = defMcq(nextDef, termPool);
    if (!q && !useEnum) q = enumMcq(enums, usedEnums, termPool);
    if (q) questions.push(q);
  }

  // 연결형: 짧은 정의 3개
  for (let i = 0; i < (counts.match || 0); i++) {
    const picks = [];
    for (let k = 0; k < 3; k++) {
      const d = nextDef((x) => x.kind !== 'naming' && shortBody(x).length <= 48 && !picks.some((p) => norm(p.term) === norm(x.term)));
      if (d) picks.push(d);
    }
    if (picks.length < 3) { picks.forEach((p) => usedDefs.delete(p)); break; }
    const order = shuffle([0, 1, 2]);
    const right = order.map((o) => shortBody(picks[o]));
    const answer = picks.map((_, i2) => order.indexOf(i2) + 1);
    questions.push({
      type: 'match', question: '다음 용어와 설명을 올바르게 연결하시오.',
      left: picks.map((p) => p.term), right, answer,
      explanation: picks.map((p) => p.sentence).join(' '), criterion: picks[0].el,
    });
  }

  // 단답형
  for (let i = 0; i < (counts.short || 0); i++) {
    const d = nextDef();
    if (!d) break;
    questions.push({
      type: 'short', question: '다음 설명을 읽고 (     ) 안에 들어갈 용어를 쓰시오.',
      passage: blankOut(d.sentence, d.term), answer: d.term, explanation: '', criterion: d.el,
    });
  }

  // 진위형: 절반은 참, 절반은 용어를 바꾼 거짓
  for (let i = 0; i < (counts.ox || 0); i++) {
    const d = nextDef();
    if (!d) break;
    const makeFalse = Math.random() < 0.5;
    const wrong = makeFalse ? pickDistractors(defs.map((x) => x.term), [d.term], 1)[0] : null;
    if (makeFalse && wrong && !d.sentence.includes(baseTerm(wrong))) {
      const st = replaceTerm(d.sentence, d.term, baseTerm(wrong));
      questions.push({
        type: 'ox', question: '다음 설명이 옳으면 ○표, 틀리면 X표에 해당하는 번호를 선택하여 쓰시오.',
        statement: st, answer: 'X', explanation: `${baseTerm(wrong)}${hasBatchim(wrong) ? '이' : '가'} 아니라 ${d.term}에 대한 설명이다.`, criterion: d.el,
      });
    } else {
      questions.push({
        type: 'ox', question: '다음 설명이 옳으면 ○표, 틀리면 X표에 해당하는 번호를 선택하여 쓰시오.',
        statement: d.sentence, answer: 'O', explanation: '', criterion: d.el,
      });
    }
  }

  if (counts.calc) notes.push('계산형은 규칙 기반으로 출제할 수 없습니다. (LLM 출제 또는 직접 입력)');

  const missing = {};
  for (const t of ['mcq', 'match', 'short', 'calc', 'ox']) {
    const have = questions.filter((q) => q.type === t).length;
    if ((counts[t] || 0) > have) missing[t] = counts[t] - have;
  }
  if (!unit.moduleFile) notes.push('학습모듈이 없어 수행준거만으로 출제했습니다.');
  else if (Object.keys(missing).some((t) => t !== 'calc')) notes.push(`근거 문장이 부족합니다 (정의문 ${defs.length}개, 열거문 ${enums.length}개 추출).`);
  return { questions, missing, notes, stats: { sentences: sentences.length, definitions: defs.length, enumerations: enums.length, keyTerms: keyTerms.length } };

  // ---- helpers (호이스팅) ----
  function enumMcq(list, used, pool) {
    const e = shuffle(list).find((x) => !used.has(x));
    if (!e) return null;
    const otherItems = list.filter((x) => x !== e).flatMap((x) => x.items);
    const bad = (t) => norm(t).includes(norm(e.topic)) || norm(e.topic).includes(norm(t));
    const outsider = pickDistractors(otherItems.filter((t) => !bad(t)), e.items, 1)[0]
      || pickDistractors(pool.filter((t) => !bad(t)), e.items, 1)[0];
    if (!outsider) return null;
    used.add(e);
    const opts = shuffle(shuffle(e.items).slice(0, 3).concat(outsider));
    return {
      type: 'mcq', question: `다음 중 ${e.topic}${josaEuro(e.topic)} 옳지 않은 것은?`,
      options: opts, answer: opts.indexOf(outsider) + 1,
      explanation: e.sentence, criterion: e.el,
    };
  }
  function defMcq(next, pool) {
    const d = next((x) => pickDistractors(pool, [x.term], 3).length === 3);
    if (!d) return null;
    const opts = shuffle([d.term, ...pickDistractors(pool, [d.term], 3)]);
    return {
      type: 'mcq', question: '다음 설명에 해당하는 용어로 옳은 것은?',
      passage: blankOut(d.sentence, d.term), options: opts, answer: opts.indexOf(d.term) + 1,
      explanation: d.sentence, criterion: d.el,
    };
  }
}

  return { generateUnitRule, toSentences, extractDefinitions, extractEnumerations, extractKeyTerms };
});
