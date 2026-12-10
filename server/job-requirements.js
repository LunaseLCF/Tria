/**
 * Atomic requirement extraction.
 *
 * `cv-tailoring.js` describes requirements as broad competency families
 * ("Data Analysis & Reporting"). That is fine for reordering a CV, but it is a
 * closed list: a posting that names SAP, APICS CSCP or "forecast accuracy"
 * produced almost no families, so the fit engine judged two of eight stated
 * requirements and scored the candidate 100/100.
 *
 * This module pulls out the specific, checkable things a posting names. It is a
 * curated list on purpose, not a generic noun or acronym grab: a false gap
 * ("you are missing: mm") damages trust far more than a missed one, and the
 * product rule is that a requirement is only reported when we can name it and
 * look for it honestly.
 *
 * Pure module: no I/O, no LLM. `job-fit.js` consumes the output.
 */

/**
 * Enterprise tools / systems. `\b` boundaries matter: without them "excel"
 * matches inside "excellent" and every posting demands Excel.
 */
const TOOLS = [
  ['SAP', /\bsap\b/i],
  ['Oracle', /\boracle\b/i],
  ['Excel', /\bexcel\b|电子表格/i],
  ['Power BI', /\bpower\s*bi\b|\bpowerbi\b/i],
  ['Tableau', /\btableau\b/i],
  ['SQL', /\bsql\b/i],
  ['Python', /\bpython\b/i],
  ['Salesforce', /\bsalesforce\b/i],
  ['HubSpot', /\bhubspot\b/i],
  ['Anaplan', /\banaplan\b/i],
  ['WMS', /\bwms\b|仓储管理系统/i],
  ['TMS', /\btms\b|运输管理系统/i],
  ['Blue Yonder / JDA', /\bblue\s*yonder\b|\bjda\b/i],
  ['Kinaxis', /\bkinaxis\b/i],
  ['Jira', /\bjira\b/i],
  ['Git', /\bgit\b/i],
  ['AWS', /\baws\b|amazon\s+web\s+services/i],
  ['Azure', /\bazure\b/i],
  ['Docker', /\bdocker\b/i],
  ['Figma', /\bfigma\b/i],
  ['Photoshop', /\bphotoshop\b/i],
  ['AutoCAD', /\bautocad\b/i],
  ['Google Analytics', /\bgoogle\s+analytics\b|\bga4\b/i],
  ['QuickBooks', /\bquickbooks\b/i],
  ['Xero', /\bxero\b/i],
];

/**
 * Certifications. Entries with a `context` regex only count when the line
 * really talks about certification: "CPA" is also a marketing metric (cost per
 * acquisition) and "CSM" is also a job title (customer success manager).
 */
const CERTS = [
  ['APICS CSCP', /\bcscp\b/i],
  ['APICS CPIM', /\bcpim\b/i],
  ['APICS', /\bapics\b/i],
  ['PMP', /\bpmp\b/i],
  ['PRINCE2', /\bprince2\b/i],
  ['Six Sigma', /\bsix\s*sigma\b|六西格玛/i],
  ['CIPS', /\bcips\b/i],
  ['ITIL', /\bitil\b/i],
  ['Scrum Master', /\bscrum\s*master\b/i],
  ['ISO 9001', /\biso\s*9001\b/i],
  ['ISO 14001', /\biso\s*14001\b/i],
  ['ISO 45001', /\biso\s*45001\b/i],
  ['ISO 22000', /\biso\s*22000\b/i],
  ['HACCP', /\bhaccp\b/i],
  ['CPA', /\bcpa\b/i, /认证|certif|qualified|licen[cs]e|执业|会计师/i],
  ['ACCA', /\bacca\b/i, /认证|certif|qualified|licen[cs]e|会员/i],
  ['CFA', /\bcfa\b/i, /认证|certif|chartered|持证/i],
];

/**
 * Named capabilities that are concrete enough to check against a profile and
 * that the competency taxonomy does not already name.
 */
const CAPABILITIES = [
  ['Forecast accuracy', /预测准确率|预测精度|forecast\s+accuracy|forecast\s+error/i],
  ['S&OP', /\bs\s*&\s*op\b|sales\s+(?:and|&)\s+operations\s+planning|销售与运营计划/i],
  ['Demand planning', /需求计划|demand\s+planning/i],
];

const DICTIONARY = [
  ...TOOLS.map(([name, re]) => ({ name, kind: 'tool', patterns: [re] })),
  ...CERTS.map(([name, re, context]) => ({ name, kind: 'cert', patterns: [re], context })),
  ...CAPABILITIES.map(([name, re]) => ({ name, kind: 'capability', patterns: [re] })),
];

// Lines that are headings, not asks. Matching them would fill the "cannot
// check this" list with "Requirements" and "About the role".
const SECTION_HEADER = /^(?:任职要求|岗位要求|职位要求|职位描述|工作职责|岗位职责|职责描述|要求|加分项|福利|我们提供|requirements?|qualifications?|responsibilities|about(?:\s+the)?(?:\s+role|\s+you|\s+us)?|what\s+you.{0,3}ll\s+(?:need|do)|job\s+description|benefits?|the\s+role)\s*[:：]?$/i;

// A line only counts as an ask when it reads like one. Without this, company
// blurbs and perk lists become "requirements we could not check".
const REQ_MARK = /(要求|经验|熟练|掌握|熟悉|具备|持有|能接受|愿意|年以上|认证|资格|能力|加分|优先|案例|成功|experience|proficien|familiar|knowledge|ability|required|require|must|strong|expertise|hands-on|advantage|preferred|certif|degree|years?|skill|willing|able\s+to|proven|track\s+record|demonstrated)/i;

/** Split a posting into candidate requirement lines. */
function splitLines(posting) {
  const out = [];
  String(posting || '').replace(/\r/g, '').split('\n').forEach(raw => {
    const line = raw
      .trim()
      .replace(/^[-–—•·*]\s*/, '')
      .replace(/^[（(]?\d{1,2}[.、)）]\s*/, '');
    if (!line) return;
    // Chinese postings often pack several asks into one line separated by ；.
    line.split(/[；;]/).forEach(part => {
      const t = part.trim();
      if (t) out.push(t);
    });
  });
  return out;
}

function looksLikeRequirement(line) {
  if (line.length < 6 || line.length > 220) return false;
  if (SECTION_HEADER.test(line)) return false;
  if (/^(?:about|we\s+are|we['’]re|our\s|the\s+company|company\s+overview|公司介绍|我们|关于)/i.test(line)) return false;
  return REQ_MARK.test(line);
}

/** Does a line mark the item as a preference rather than a must? */
function tierOf(line) {
  return /优先|加分|preferred|prefer\b|a\s+plus|nice\s+to\s+have|advantage|bonus|is\s+a\s+plus/i.test(line)
    ? 'wishlist' : 'hard';
}

// "CSCP 或 CPIM", "SAP or Oracle": alternatives, not two separate requirements.
// "Excel 与 Power BI" / "Excel and Power BI" are both required, so the gap must
// contain only a connector word — nothing else.
const OR_CONNECTOR = /^[\s()（）\[\]\/、,，]*?(?:or|或|\|)[\s()（）\[\]\/、,，]*$/i;

/**
 * Extract specific requirements from a posting.
 *
 * @returns {{ items: Array<{name:string,kind:string,tier:string,patterns:RegExp[]}>,
 *             lines: Array<{text:string,itemNames:string[]}> }}
 *   `lines` lists every line that read like an ask, so the caller can report
 *   the ones that produced no checkable item instead of silently dropping them.
 */
function extract(posting) {
  const items = [];
  const lines = [];
  const seen = new Set();

  splitLines(posting).forEach(text => {
    if (!looksLikeRequirement(text)) return;
    const tier = tierOf(text);

    const hits = [];
    for (const entry of DICTIONARY) {
      if (entry.context && !entry.context.test(text)) continue;
      for (const re of entry.patterns) {
        re.lastIndex = 0;
        const m = re.exec(text);
        if (m) { hits.push({ ...entry, start: m.index, end: m.index + m[0].length }); break; }
      }
    }
    hits.sort((a, b) => a.start - b.start);

    // Fold "X 或 Y" into one requirement that either alternative satisfies.
    const merged = [];
    hits.forEach(hit => {
      const prev = merged[merged.length - 1];
      const gap = prev ? text.slice(prev.end, hit.start) : '';
      if (prev && OR_CONNECTOR.test(gap) && !prev.name.split(' / ').includes(hit.name)) {
        prev.name = `${prev.name} / ${hit.name}`;
        prev.patterns = [...prev.patterns, ...hit.patterns];
        prev.end = Math.max(prev.end, hit.end);
      } else {
        merged.push({ ...hit, patterns: [...hit.patterns] });
      }
    });

    // "APICS CSCP 或 CPIM 认证" also hits the generic APICS entry. Once the
    // specific certification is named, the umbrella name is a duplicate row.
    const specific = merged.filter(hit =>
      !merged.some(other => other !== hit && new RegExp(`\\b${hit.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(other.name)));

    const names = [];
    specific.forEach(hit => {
      names.push(hit.name);
      const key = `${hit.name}|${hit.kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ name: hit.name, kind: hit.kind, tier, patterns: hit.patterns });
    });
    lines.push({ text, itemNames: names });
  });

  return { items, lines };
}

module.exports = { extract, splitLines, looksLikeRequirement, tierOf, DICTIONARY };
