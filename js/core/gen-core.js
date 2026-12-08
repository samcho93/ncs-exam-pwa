// LLM 문제 생성: 프롬프트 구성, JSON 파싱/검증 (브라우저 PWA와 서버가 함께 쓰는 모듈)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NCSGen = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

const TYPES = {
  mcq: '4지선다',
  match: '연결형',
  short: '단답형',
  calc: '계산형',
  ox: '진위형',
};
const TYPE_ORDER = ['mcq', 'match', 'short', 'calc', 'ox'];

const SYSTEM = `당신은 한국산업인력공단 국가기술자격 필기시험 출제위원입니다.
NCS(국가직무능력표준)의 능력단위 "수행준거"와 "학습모듈" 내용에 근거하여 정확하고 변별력 있는 문제를 출제합니다.
규칙:
- 반드시 제공된 수행준거·학습모듈 내용 범위 안에서 출제하고, 사실과 다른 내용을 만들지 않습니다.
- 각 문항은 서로 다른 수행준거(능력단위요소)를 고르게 다루도록 합니다.
- 문장은 시험지 문체(~으로 옳은 것은?, ~을 쓰시오., ~구하시오.)로 간결하게 작성합니다.
- 출력은 오직 JSON 하나만 출력합니다. 설명, 마크다운 코드블록 금지.`;

function typeGuide(counts) {
  const g = [];
  if (counts.mcq) g.push(`- mcq(4지선다) ${counts.mcq}문항: {"type":"mcq","question":"…으로 옳은 것은? / 옳지 않은 것은?","options":["보기1","보기2","보기3","보기4"],"answer":정답보기번호(1~4),"explanation":"해설","criterion":"관련 수행준거 번호(예: 1.2)"}
  · 보기는 짧은 용어/구절, 정답 위치는 문항마다 고르게 분산.`);
  if (counts.match) g.push(`- match(연결형) ${counts.match}문항: {"type":"match","question":"…을(를) 올바르게 연결하시오.","left":["항목1","항목2","항목3"],"right":["설명/용어A","설명/용어B","설명/용어C"],"answer":[left1에 맞는 right의 번호(1~3), left2…, left3…],"explanation":"","criterion":"…"}
  · left, right 각각 3개. right는 정답 순서와 다르게 섞어서 제시 (answer가 [1,2,3]이 되지 않도록).`);
  if (counts.short) g.push(`- short(단답형) ${counts.short}문항: {"type":"short","question":"다음 설명을 읽고 (     ) 안에 들어갈 용어를 쓰시오.","passage":"(     )는 …라는 설명 문장(빈칸 표시는 반드시 '(     )')","answer":"정답 용어(영문 병기 가능)","explanation":"","criterion":"…"}`);
  if (counts.calc) g.push(`- calc(계산형) ${counts.calc}문항: {"type":"calc","question":"주어진 수치로 …을(를) 구하시오. (단, 소수점 이하 둘째 자리에서 반올림하여 계산하시오)","answer":"최종 답(단위 포함)","solution":"계산 공식과 대입 과정","criterion":"…"}
  · 학습모듈에 나오는 공식(생산성, 재고, 센서, 회로, 효율 등)을 활용하고, 계산 결과가 정확한지 반드시 검산.`);
  if (counts.ox) g.push(`- ox(진위형) ${counts.ox}문항: {"type":"ox","question":"다음 설명이 옳으면 ○표, 틀리면 X표에 해당하는 번호를 선택하여 쓰시오.","statement":"판단할 진술문","answer":"O 또는 X","explanation":"틀린 경우 바른 내용","criterion":"…"}`);
  return g.join('\n');
}

function buildPrompt({ subject, unit, counts, difficulty, context, extra }) {
  const total = TYPE_ORDER.reduce((a, t) => a + (counts[t] || 0), 0);
  const elements = (unit.elements || []).map((e) => `${e.no}. ${e.name}`).join(', ');
  const user = `[자격종목] ${subject}
[능력단위] ${unit.name} (분류번호 ${unit.classNo || unit.code})
${unit.definition ? `[능력단위 정의] ${unit.definition}\n` : ''}${elements ? `[능력단위요소] ${elements}\n` : ''}[난이도] ${difficulty || '중'}

아래 근거 자료를 바탕으로 필기시험 문제 총 ${total}문항을 출제하세요.
문항 유형별 개수와 JSON 형식:
${typeGuide(counts)}
${extra ? `\n[추가 지시]\n${extra}\n` : ''}
출력 형식(이 형태의 JSON만 출력):
{"questions":[ …위 형식의 문항들, 유형 순서: mcq → match → short → calc → ox … ]}

===== 수행준거 =====
${context.criteria || '(없음)'}

===== 학습모듈 발췌 =====
${context.moduleText || '(없음)'}
`;
  return { system: SYSTEM, user };
}

/** LLM 응답에서 JSON 추출 */
function extractJson(text) {
  let t = (text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.search(/[\[{]/);
  if (start > 0) t = t.slice(start);
  const lastObj = t.lastIndexOf('}');
  const lastArr = t.lastIndexOf(']');
  t = t.slice(0, Math.max(lastObj, lastArr) + 1);
  try { return JSON.parse(t); } catch (e) {
    // 흔한 오류 보정: 후행 쉼표
    const fixed = t.replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(fixed);
  }
}

const str = (v) => (v == null ? '' : String(v).trim());

function normalizeQuestion(q) {
  const type = TYPES[q.type] ? q.type : (Object.keys(TYPES).find((k) => TYPES[k] === q.type) || null);
  if (!type) return null;
  const base = { type, question: str(q.question), explanation: str(q.explanation), criterion: str(q.criterion) };
  if (!base.question) return null;
  switch (type) {
    case 'mcq': {
      const options = (q.options || []).map((o) => str(o).replace(/^[①②③④1-4][.)]?\s*/, '')).slice(0, 4);
      if (options.length !== 4) return null;
      const rawAns = str(q.answer);
      const circled = '①②③④'.indexOf(rawAns.charAt(0));
      let ans = circled >= 0 ? circled + 1 : parseInt(rawAns, 10);
      if (!(ans >= 1 && ans <= 4)) {
        const plain = rawAns.replace(/^[①②③④1-4][.)]?\s*/, '');
        const idx = options.findIndex((o) => o === plain);
        if (idx < 0) return null; // 정답을 판별할 수 없는 문항은 버리고 재요청
        ans = idx + 1;
      }
      return { ...base, options, answer: ans };
    }
    case 'match': {
      const left = (q.left || []).map(str).slice(0, 3);
      const right = (q.right || []).map(str).slice(0, 3);
      if (left.length !== 3 || right.length !== 3) return null;
      let answer = (q.answer || []).map((a) => parseInt(a, 10));
      if (answer.length !== 3 || answer.some((a) => !(a >= 1 && a <= 3)) || new Set(answer).size !== 3) answer = [1, 2, 3];
      return { ...base, left, right, answer };
    }
    case 'short': {
      let passage = str(q.passage);
      if (passage && !/\(\s*\)/.test(passage)) passage = `(     ) ${passage}`;
      passage = passage.replace(/\(\s*\)/g, '(     )');
      return { ...base, passage, answer: str(q.answer) };
    }
    case 'calc':
      return { ...base, answer: str(q.answer), solution: str(q.solution) };
    case 'ox': {
      const a = str(q.answer).toUpperCase();
      const answer = /^(O|○|TRUE|참|맞)/.test(a) ? 'O' : 'X';
      return { ...base, statement: str(q.statement), answer };
    }
    default: return null;
  }
}

/** 요청 개수에 맞게 정리 (유형 순서 정렬, 초과분 제거) */
function arrange(questions, counts) {
  const out = [];
  for (const t of TYPE_ORDER) {
    out.push(...questions.filter((q) => q.type === t).slice(0, counts[t] || 0));
  }
  return out;
}

function shortage(questions, counts) {
  const miss = {};
  for (const t of TYPE_ORDER) {
    const have = questions.filter((q) => q.type === t).length;
    if ((counts[t] || 0) > have) miss[t] = counts[t] - have;
  }
  return miss;
}

  /**
   * 한 능력단위의 문제 생성. 부족하면 1회 추가 요청.
   * @param {{subject, unit, counts, difficulty, extra, context:{criteria,moduleText}}} args
   * @param {(prompt:{system,user})=>Promise<string>} complete
   */
  async function generateWith({ subject, unit, counts, difficulty, extra, context }, complete) {
    const questions = [];
    let need = { ...counts };
    let raw = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = buildPrompt({ subject, unit, counts: need, difficulty, context, extra: attempt ? `${extra || ''}\n앞서 출제한 문항과 겹치지 않게 출제하세요: ${questions.map((q) => q.question).join(' / ')}` : extra });
      raw = await complete(prompt);
      let parsed;
      try { parsed = extractJson(raw); } catch (e) {
        if (attempt === 1) throw new Error(`LLM 응답을 JSON으로 해석하지 못했습니다: ${e.message}\n응답 일부: ${raw.slice(0, 300)}`);
        continue;
      }
      const list = Array.isArray(parsed) ? parsed : (parsed.questions || []);
      questions.push(...list.map(normalizeQuestion).filter(Boolean));
      need = shortage(questions, counts);
      if (!Object.keys(need).length) break;
    }
    const result = arrange(questions, counts);
    return { questions: result, missing: shortage(result, counts) };
  }

  return { TYPES, TYPE_ORDER, SYSTEM, buildPrompt, extractJson, normalizeQuestion, arrange, shortage, generateWith };
});
