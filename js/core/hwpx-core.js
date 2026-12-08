// 레이아웃 블록 → HWPX(한글 OWPML) 패키지 생성 (브라우저 PWA와 서버가 함께 쓰는 모듈)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NCSHwpx = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

const TEMPLATE_FILES = ['header.xml', 'secpr.xml', 'section-head.xml', 'settings.xml', 'version.xml', 'container.xml', 'manifest.xml'];
let TPL = {};
const read = (f) => {
  if (TPL[f] == null) throw new Error('HWPX 템플릿 없음: ' + f);
  return TPL[f];
};

const PAGE_W = 59528; // A4 폭 (HWPUNIT, 1mm = 283.465)
const MM = 283.465;
const COL_GAP = 1700; // 단 사이 간격 (약 6mm)

const esc = (s) => String(s ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 문자 스타일 정의 (height: 1/100 pt)
const CHAR_STYLES = {
  normal: { height: 1000 },
  bold: { height: 1000, bold: true },
  title: { height: 1600, bold: true },
  examTitle: { height: 1800, bold: true },
  subtitle: { height: 950, color: '#333333' },
  heading: { height: 1100, bold: true, color: '#1F3864' },
  answer: { height: 1000, bold: true, color: '#C00000' },
  note: { height: 900, color: '#2E75B6' },
  small: { height: 850, color: '#333333' },
  cell: { height: 950 },
  cellBold: { height: 950, bold: true },
  cellAnswer: { height: 950, bold: true, color: '#C00000' },
};

const BORDER = { none: 2, solid: 3, fill: 4 }; // borderFill id

function buildHeader(paraDefs) {
  let h = read('header.xml');

  // --- borderFill 추가: 3 = 실선 테두리, 4 = 실선 + 회색 바탕 ---
  const baseBf = h.match(/<hh:borderFill id="2"[\s\S]*?<\/hh:borderFill>/)[0];
  const solid = baseBf.replace(/<hh:(left|right|top|bottom)Border type="NONE" width="[^"]*"/g, '<hh:$1Border type="SOLID" width="0.12 mm"');
  const bf3 = solid.replace('id="2"', 'id="3"');
  const bf4 = solid.replace('id="2"', 'id="4"').replace(/faceColor="[^"]*"/, 'faceColor="#E7E6E6"');
  h = h.replace(/<hh:borderFills itemCnt="\d+">/, '<hh:borderFills itemCnt="4">')
    .replace('</hh:borderFills>', `${bf3}${bf4}</hh:borderFills>`);

  // --- charPr 추가 (템플릿 id=0을 복제) ---
  const baseChar = h.match(/<hh:charPr id="0"[\s\S]*?<\/hh:charPr>/)[0];
  let charCnt = Number(h.match(/<hh:charProperties itemCnt="(\d+)"/)[1]);
  const charIds = {};
  let charXml = '';
  for (const [name, st] of Object.entries(CHAR_STYLES)) {
    const id = charCnt++;
    charIds[name] = id;
    let x = baseChar.replace('id="0"', `id="${id}"`)
      .replace(/height="\d+"/, `height="${st.height}"`)
      .replace(/textColor="[^"]*"/, `textColor="${st.color || '#000000'}"`);
    if (st.bold) x = x.replace('<hh:underline', '<hh:bold/><hh:underline');
    charXml += x;
  }
  h = h.replace(/<hh:charProperties itemCnt="\d+">/, `<hh:charProperties itemCnt="${charCnt}">`)
    .replace('</hh:charProperties>', `${charXml}</hh:charProperties>`);

  // --- paraPr 추가 (템플릿 id=0을 복제) ---
  const basePara = h.match(/<hh:paraPr id="0"[\s\S]*?<\/hh:paraPr>/)[0];
  let paraCnt = Number(h.match(/<hh:paraProperties itemCnt="(\d+)"/)[1]);
  const paraIds = {};
  let paraXml = '';
  for (const [key, d] of Object.entries(paraDefs)) {
    const id = paraCnt++;
    paraIds[key] = id;
    let x = basePara.replace('id="0"', `id="${id}"`)
      .replace(/<hh:align horizontal="[A-Z]+"/, `<hh:align horizontal="${d.align}"`)
      .replace(/keepWithNext="\d"/, `keepWithNext="${d.keep ? 1 : 0}"`)
      .replace(/keepLines="\d"/, `keepLines="${d.keepLines ? 1 : 0}"`); // 문단 보호: 한 문단이 단/쪽에 걸쳐 나뉘지 않음
    // HwpUnitChar case 값은 default 값의 1/2
    const setMargins = (m, k) => m
      .replace(/<hc:left value="-?\d+"/, `<hc:left value="${d.left * k}"`)
      .replace(/<hc:prev value="-?\d+"/, `<hc:prev value="${d.prev * k}"`)
      .replace(/<hh:lineSpacing type="PERCENT" value="\d+"/, `<hh:lineSpacing type="PERCENT" value="${d.line}"`);
    x = x.replace(/<hp:case[\s\S]*?<\/hp:case>/, (m) => setMargins(m, 0.5));
    x = x.replace(/<hp:default>[\s\S]*?<\/hp:default>/, (m) => setMargins(m, 1));
    paraXml += x;
  }
  h = h.replace(/<hh:paraProperties itemCnt="\d+">/, `<hh:paraProperties itemCnt="${paraCnt}">`)
    .replace('</hh:paraProperties>', `${paraXml}</hh:paraProperties>`);
  return { header: h, charIds, paraIds };
}

const ALIGN = { justify: 'JUSTIFY', left: 'LEFT', center: 'CENTER', right: 'RIGHT' };

function paraKey(b) { return `${b.align || 'justify'}|${b.indent || 0}|${b.space || 0}|${b.keep ? 1 : 0}`; }
const cellKey = (align) => `cell-${align || 'center'}`;

function secPrXml(setup) {
  const m = setup.margin;
  const hu = (mm) => Math.round(mm * MM);
  return read('secpr.xml').replace(/<hp:margin [^>]*\/>/,
    `<hp:margin header="${hu(setup.header)}" footer="${hu(setup.footer)}" gutter="0" left="${hu(m.left)}" right="${hu(m.right)}" top="${hu(m.top)}" bottom="${hu(m.bottom)}"/>`);
}

const PAGE_NUM_CTRL = '<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl>';

function colCtrl(count, line) {
  const lineXml = line ? '<hp:colLine type="SOLID" width="0.12 mm" color="#000000"/>' : '';
  return `<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="${count}" sameSz="1" sameGap="${COL_GAP}">${lineXml}</hp:colPr></hp:ctrl>`;
}

function makeSection(blocks, setup, charIds, paraIds) {
  let pid = 1;
  let tblId = 1000;
  const parts = [];
  const textWidth = PAGE_W - Math.round((setup.margin.left + setup.margin.right) * MM);
  let width = textWidth;
  let pendingCtrl = `<hp:run charPrIDRef="${charIds.normal}">${secPrXml(setup)}${PAGE_NUM_CTRL}</hp:run>`;
  const run = (t, s) => `<hp:run charPrIDRef="${charIds[s] ?? charIds.normal}"><hp:t>${esc(t)}</hp:t></hp:run>`;
  const takeCtrl = () => { const c = pendingCtrl; pendingCtrl = ''; return c; };

  for (const b of blocks) {
    if (b.kind === 'columns') {
      pendingCtrl += `<hp:run charPrIDRef="${charIds.normal}">${colCtrl(b.count, b.line)}</hp:run>`;
      width = Math.floor((textWidth - COL_GAP * (b.count - 1)) / b.count);
      continue;
    }
    if (b.kind === 'p') {
      const runs = b.runs.filter((r) => r.t !== undefined && r.t !== '').map((r) => run(r.t, r.s)).join('') || `<hp:run charPrIDRef="${charIds[b.runs[0]?.s] ?? charIds.normal}"/>`;
      parts.push(`<hp:p id="${pid++}" paraPrIDRef="${paraIds[paraKey(b)]}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${takeCtrl()}${runs}</hp:p>`);
      continue;
    }
    if (b.kind === 'table') {
      const rowH = b.rowH || 1700;
      const scale = width / b.widths.reduce((a, w) => a + w, 0);
      const widths = b.widths.map((w) => Math.floor(w * scale));
      const solid = b.border === 'solid';
      const rowsXml = b.rows.map((r, ri) => {
        let col = 0;
        return `<hp:tr>${r.map((c) => {
          const cell = typeof c === 'string' ? { t: c } : (c || { t: '' });
          const cs = cell.colSpan || 1; const rs = cell.rowSpan || 1;
          const w = widths.slice(col, col + cs).reduce((a, x) => a + x, 0);
          const bf = solid ? (cell.fill ? BORDER.fill : BORDER.solid) : BORDER.none;
          const xml = `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${bf}">`
            + `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">`
            + `<hp:p id="${pid++}" paraPrIDRef="${paraIds[cellKey(cell.align)]}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${cell.t ? run(cell.t, cell.s || 'cell') : `<hp:run charPrIDRef="${charIds.cell}"/>`}</hp:p>`
            + `</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${ri}"/><hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/>`
            + `<hp:cellSz width="${w}" height="${rowH * rs}"/><hp:cellMargin left="283" right="283" top="141" bottom="141"/></hp:tc>`;
          col += cs;
          return xml;
        }).join('')}</hp:tr>`;
      }).join('');
      const tbl = `<hp:tbl id="${tblId++}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="0" rowCnt="${b.rows.length}" colCnt="${widths.length}" cellSpacing="0" borderFillIDRef="${solid ? BORDER.solid : BORDER.none}" noAdjust="0">`
        + `<hp:sz width="${widths.reduce((a, w) => a + w, 0)}" widthRelTo="ABSOLUTE" height="${rowH * b.rows.length}" heightRelTo="ABSOLUTE" protect="0"/>`
        + `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>`
        + `<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="283" right="283" top="141" bottom="141"/>`
        + rowsXml + '</hp:tbl>';
      parts.push(`<hp:p id="${pid++}" paraPrIDRef="${paraIds['table-holder']}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${takeCtrl()}<hp:run charPrIDRef="${charIds.normal}">${tbl}<hp:t/></hp:run></hp:p>`);
    }
  }
  return read('section-head.xml') + parts.join('') + '</hs:sec>';
}

function contentHpf(title) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><opf:package xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history" xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:ooxmlchart="http://www.hancom.co.kr/hwpml/2016/ooxmlchart" xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" version="" unique-identifier="" id=""><opf:metadata><opf:title>${esc(title)}</opf:title><opf:language>ko</opf:language><opf:meta name="creator" content="text">NCS 문제출제기</opf:meta><opf:meta name="subject" content="text"/><opf:meta name="description" content="text"/><opf:meta name="lastsaveby" content="text">NCS 문제출제기</opf:meta><opf:meta name="CreatedDate" content="text">${now}</opf:meta><opf:meta name="ModifiedDate" content="text">${now}</opf:meta><opf:meta name="keyword" content="text"/></opf:metadata><opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/><opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest><opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0"/></opf:spine></opf:package>`;
}

/**
 * @param {object[]} blocks layout.build() 결과
 * @param {string} title
 * @param {object} setup layout.pageSetup() 결과 (mm)
 * @param {{tpl:Object<string,string>, JSZip:Function, type?:string}} env  tpl: assets/hwpx 템플릿 내용
 * @returns {Promise<Buffer|Blob>}
 */
async function buildHwpx(blocks, title, setup, env) {
  setup = setup || { margin: { left: 30, right: 30, top: 20, bottom: 15 }, header: 15, footer: 15 };
  TPL = env.tpl;
  const paraDefs = {};
  blocks.filter((b) => b.kind === 'p').forEach((b) => {
    const key = paraKey(b);
    if (!paraDefs[key]) paraDefs[key] = { align: ALIGN[b.align] || 'JUSTIFY', left: (b.indent || 0) * 1400, prev: (b.space || 0) * 600, line: 160, keep: b.keep, keepLines: true };
  });
  for (const a of ['left', 'center', 'right']) paraDefs[cellKey(a)] = { align: ALIGN[a], left: 0, prev: 0, line: 130 };
  paraDefs['table-holder'] = { align: 'LEFT', left: 0, prev: 200, line: 130 };

  const { header, charIds, paraIds } = buildHeader(paraDefs);
  const section = makeSection(blocks, setup, charIds, paraIds);
  const prvText = blocks.filter((b) => b.kind === 'p').map((b) => b.runs.map((r) => r.t).join('')).join('\r\n').slice(0, 1000);

  const zip = new env.JSZip();
  zip.file('mimetype', 'application/hwp+zip', { compression: 'STORE' });
  zip.file('version.xml', read('version.xml'));
  zip.file('Contents/header.xml', header);
  zip.file('Contents/section0.xml', section);
  zip.file('Preview/PrvText.txt', prvText);
  zip.file('settings.xml', read('settings.xml'));
  zip.file('META-INF/container.xml', read('container.xml'));
  zip.file('Contents/content.hpf', contentHpf(title));
  zip.file('META-INF/manifest.xml', read('manifest.xml'));
  return zip.generateAsync({ type: env.type || 'nodebuffer', mimeType: 'application/hwp+zip', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

return { buildHwpx, TEMPLATE_FILES };
});
