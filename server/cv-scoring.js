/**
 * CV Scoring Engine — deterministic, auditable scoring for resumes.
 *
 * Design principles (from competitive analysis, 2026-11-30):
 *  - TWO scores, never one blended number. A JD-match score (keyword coverage
 *    against a specific posting) and an evidence-quality score (verb strength,
 *    quantification, attribution, completeness) answer different questions and
 *    demand different fixes.
 *  - PARSE FIRST: if the resume cannot be parsed, content edits will not move
 *    the score. A parseability diagnosis gates the rewrite advice.
 *  - NO invented facts: missing keywords are reported, never added; unknown
 *    metrics are surfaced as "add a real number here", never fabricated.
 *
 * This module is pure (no I/O, no LLM). The route in index.js supplies data.
 */

// Strong, outcome-oriented action verbs (2026 guidance), per language.
// Chinese and Thai do not delimit words with spaces, so their verbs are matched
// as prefixes of the bullet (longest first) rather than as whitespace tokens.
const STRONG_VERBS_EN = new Set(`
  shipped owned led built scaled automated migrated designed developed delivered
  launched implemented optimized reduced increased saved grew generated negotiated
  coordinated established launched automated deployed instrumented mentored hired
  partnered decided framed pitched prototyped validated killed deprecated codified
  architected streamlined transformed drove executed spearheaded managed
`.trim().split(/\s+/));

const WEAK_VERBS_EN = new Set(`
  responsible worked helped assisted supported involved participated attended
  utilized leveraged facilitated handled maintained monitored performed provided
  tasks duties charge
`.trim().split(/\s+/));

// 中文强动词：结果/交付导向，用于项目符号开头。
const STRONG_VERBS_CN = `
  主导 搭建 交付 优化 推动 实现 提升 降低 缩减 增长 开拓 统筹 牵头 落地
  设计 开发 构建 领导 完成 达成 创建 建立 改进 重组 整合 孵化 拓展 策划
  执行 推进 攻克 解决 压缩 节约 创造 上线 发布 部署 迁移 改造 重塑 精简
  谈判 中标 获奖 主导 操盘 量产 复盘 革新 扭转 领跑 破局
`.trim().split(/\s+/);

// 中文弱动词：职责描述导向（对应 responsible / assisted）。
const WEAK_VERBS_CN = `
  负责 参与 协助 支持 配合 帮助 了解 熟悉 接触 涉及 承担 处理 维护 跟进
  从事 任职 担任 服务于 协助 支持 配合
`.trim().split(/\s+/);

// Thai strong verbs (result/delivery oriented openers).
const STRONG_VERBS_TH = `
  นำ พัฒนา สร้าง ปรับปรุง เพิ่ม ลด บริหาร ออกแบบ ดำเนินการ เปิดตัว
  ประยุกต์ ฝึกอบรม จัดการ บูรณาการ วิเคราะห์ ประเมิน ควบคุม ขยาย
  ประหยัด ปรับโครงสร้าง ริเริ่ม ก่อตั้ง ประสบความสำเร็จ ชนะ
`.trim().split(/\s+/);

// Thai weak verbs (responsibility-oriented openers).
const WEAK_VERBS_TH = `
  ช่วย สนับสนุน เข้าร่วม เกี่ยวข้อง รับผิดชอบ ดูแล ใช้ ทำงาน มีส่วนร่วม
  ปฏิบัติ ให้บริการ ติดตาม รักษา ช่วยเหลือ
`.trim().split(/\s+/);

// Back-compat aliases (the module previously exported single English sets).
const STRONG_VERBS = STRONG_VERBS_EN;
const WEAK_VERBS = WEAK_VERBS_EN;

// Outcome markers: a bullet that names a result, scope or decision.
const OUTCOME_RE = /(?:by|result(?:ed|ing)?|so|thereby|which (?:led|resulted)|from \d|to \d|reduced|increased|saved|grew|launched|shipped|delivered|adopted|became|achieved|improved|cut|boosted|accelerated|\d+\s*%|\d+\s*(?:users|clients|people|team|hours|days|projects|countries)|\$|\bUSD\b|¥|฿)/i;

// Quantification markers: a real, checkable number.
const NUMBER_RE = /(?:\d+(?:[.,]\d+)?\s*%|\d+(?:[.,]\d+)?\s*(?:users|clients|customers|people|staff|team|hours|days|weeks|months|projects|countries|units|orders|tickets)|\$\s?\d|¥\s?\d|฿\s?\d|\d{2,})/i;

// We-language that hides individual contribution.
const WE_LANGUAGE_RE = /\b(we|our team|the team)\b/i;

const STOP = new Set(`a an the and or of to in on for with by from as at is are was were be been being this that these those my our your their its it i we he she they you`.split(/\s+/));

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9\u0e00-\u0e7f\u4e00-\u9fff]+/g, ' ').trim();
}

function tokens(text) {
  return norm(text).split(/\s+/).filter(w => w.length >= 3 && !STOP.has(w));
}

/** Script language of a bullet: 'cn' | 'th' | 'en'. */
function bulletLanguage(text) {
  const s = String(text || '');
  if (/[\u4e00-\u9fff]/.test(s)) return 'cn';
  if (/[\u0e00-\u0e7f]/.test(s)) return 'th';
  return 'en';
}

/**
 * Language-aware leading-verb detection for verb-strength scoring.
 * English uses the first whitespace token. Chinese and Thai have no word
 * delimiters, so we look for a known verb within the first 16 characters
 * (longest match wins at the earliest position), which also handles openers
 * like "2023年主导..." or "ในปี 2566 นำ...".
 * Returns { verb, lang, strong, weak }.
 */
function leadingVerb(text) {
  const raw = String(text || '').trim().replace(/^[^\p{L}\p{N}]+/u, '');
  const lang = bulletLanguage(raw);
  if (lang === 'en') {
    const verb = raw.split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g, '');
    return { verb, lang, strong: STRONG_VERBS_EN.has(verb), weak: WEAK_VERBS_EN.has(verb) };
  }
  const strongSet = lang === 'cn' ? STRONG_VERBS_CN : STRONG_VERBS_TH;
  const weakSet = lang === 'cn' ? WEAK_VERBS_CN : WEAK_VERBS_TH;
  const candidates = [...strongSet, ...weakSet].sort((a, b) => b.length - a.length);
  const head = raw.slice(0, 16);
  let hit = null, hitPos = Infinity;
  for (const v of candidates) {
    const pos = head.indexOf(v);
    if (pos !== -1 && pos < hitPos) { hit = v; hitPos = pos; }
  }
  if (hit) return { verb: hit, lang, strong: strongSet.includes(hit), weak: weakSet.includes(hit) };
  return { verb: raw.slice(0, 8), lang, strong: false, weak: false };
}

function allBullets(profile) {
  const out = [];
  (profile?.experience || []).forEach((exp, ei) => {
    (Array.isArray(exp?.bullets) ? exp.bullets : []).forEach((b, bi) => {
      const text = String(b || '').trim();
      if (text) out.push({ text, expIndex: ei, bulletIndex: bi, role: exp.title || '', company: exp.company || '' });
    });
  });
  return out;
}

function allSkillTerms(profile) {
  const out = [];
  const skills = profile?.skills || {};
  ['primary', 'secondary', 'domain', 'software'].forEach(cat => {
    (Array.isArray(skills[cat]) ? skills[cat] : []).forEach(s => {
      const t = String(s || '').trim();
      if (t) out.push({ term: t, category: cat });
    });
  });
  return out;
}

function profileText(profile) {
  const parts = [];
  const id = profile?.identity || {};
  [id.summary, id.headline].forEach(v => { if (v) parts.push(String(v)); });
  allSkillTerms(profile).forEach(s => parts.push(s.term));
  allBullets(profile).forEach(b => parts.push(b.text));
  (profile?.careerGoals?.targetRoles || []).forEach(v => parts.push(String(v)));
  (profile?.careerGoals?.targetSectors || []).forEach(v => parts.push(String(v)));
  return parts.join(' \n ');
}

function clamp01(n) { return Math.max(0, Math.min(1, n)); }

/**
 * EVIDENCE-QUALITY SCORE (JD-independent).
 * Measures whether the resume shows outcomes the way a recruiter reads them.
 */
function evidenceQuality(profile) {
  const bullets = allBullets(profile);
  const issues = [];
  let quantified = 0, outcomeNamed = 0, strongVerb = 0, weakVerb = 0, weLang = 0;
  const languages = { en: 0, cn: 0, th: 0 };

  bullets.forEach((b, i) => {
    const hasNum = NUMBER_RE.test(b.text);
    const hasOutcome = OUTCOME_RE.test(b.text);
    if (hasNum) quantified++;
    if (hasOutcome) outcomeNamed++;
    const verb = leadingVerb(b.text);
    languages[verb.lang]++;
    if (verb.strong) strongVerb++;
    if (verb.weak) weakVerb++;
    if (WE_LANGUAGE_RE.test(b.text)) weLang++;
  });

  const n = bullets.length || 1;

  // Completeness of the core sections.
  const id = profile?.identity || {};
  const completenessChecks = [
    { key: 'name', ok: !!id.name, label: 'Name' },
    { key: 'contact', ok: !!(id.email || id.phone), label: 'Email or phone' },
    { key: 'location', ok: !!id.location, label: 'Location' },
    { key: 'summary', ok: !!id.summary, label: 'Summary' },
    { key: 'experience', ok: (profile?.experience || []).length > 0, label: 'Experience' },
    { key: 'education', ok: (profile?.education || []).length > 0, label: 'Education' },
    { key: 'skills', ok: allSkillTerms(profile).length > 0, label: 'Skills' },
    { key: 'targetRoles', ok: (profile?.careerGoals?.targetRoles || []).length > 0, label: 'Target roles' },
  ];
  const completeCount = completenessChecks.filter(c => c.ok).length;
  completenessChecks.filter(c => !c.ok).forEach(c => issues.push({ type: 'completeness', field: c.key, detail: c.label }));

  // Bullet-level issues (the +7..12 lever).
  bullets.forEach((b, i) => {
    if (!NUMBER_RE.test(b.text) && !OUTCOME_RE.test(b.text)) {
      issues.push({ type: 'no-outcome', expIndex: b.expIndex, bulletIndex: b.bulletIndex, text: b.text, role: b.role });
    }
    const verb = leadingVerb(b.text);
    if (verb.weak) {
      issues.push({ type: 'weak-verb', expIndex: b.expIndex, bulletIndex: b.bulletIndex, text: b.text, verb: verb.verb, language: verb.lang, role: b.role });
    }
    if (WE_LANGUAGE_RE.test(b.text)) {
      issues.push({ type: 'we-language', expIndex: b.expIndex, bulletIndex: b.bulletIndex, text: b.text, role: b.role });
    }
  });

  // Scoring weights: outcomes 35, verbs 20, quantification 15, attribution 10, completeness 20.
  const outcomeScore = clamp01(outcomeNamed / n) * 35;
  const verbScore = clamp01((strongVerb - weakVerb * 0.5) / n) * 20;
  const quantScore = clamp01(quantified / n) * 15;
  const attributionScore = clamp01(1 - weLang / n) * 10;
  const completenessScore = (completeCount / completenessChecks.length) * 20;
  const score = Math.round(outcomeScore + verbScore + quantScore + attributionScore + completenessScore);

  return {
    score,
    verdict: score >= 80 ? 'Strong' : score >= 65 ? 'Good' : score >= 50 ? 'Needs work' : 'Weak',
    breakdown: {
      outcomes: Math.round(outcomeScore), verbs: Math.round(verbScore),
      quantification: Math.round(quantScore), attribution: Math.round(attributionScore),
      completeness: Math.round(completenessScore),
    },
    stats: {
      bullets: bullets.length, quantified, outcomeNamed, strongVerb, weakVerb, weLang,
      languages,
      completeFields: completeCount, totalFields: completenessChecks.length,
    },
    issues,
  };
}

/**
 * JD-MATCH SCORE (against a specific posting).
 * Keyword + competency coverage. Missing items are reported, never added.
 * Accepts the posting text and an optional pre-computed analysis object
 * ({ keywords:[{term,count}], postingSkills:[{name,hits}] }).
 */
function jdMatch(profile, posting, analysis) {
  const text = String(posting || '').trim();
  if (!text && !analysis) return { score: null, verdict: 'no-jd', reason: 'no-jd' };

  let keywords = [], postingSkills = [];
  if (analysis) {
    keywords = Array.isArray(analysis.keywords) ? analysis.keywords : [];
    postingSkills = Array.isArray(analysis.postingSkills) ? analysis.postingSkills : [];
  }
  // Lightweight local extraction when no analysis is supplied.
  if (!keywords.length) {
    const freq = new Map();
    tokens(text).forEach(w => freq.set(w, (freq.get(w) || 0) + 1));
    keywords = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([term, count]) => ({ term, count }));
  }

  const pText = norm(profileText(profile));
  const skillTerms = allSkillTerms(profile).map(s => norm(s.term));

  // Keywords are tokenized in lower case, but a job posting writes "SAP" and
  // "APICS CSCP". Report the surface form the reader actually sees, otherwise
  // the gap list looks like noise the user has to decode.
  const surfaceForm = (term) => {
    const esc = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`(^|[^A-Za-z])(${esc})(?![A-Za-z])`, 'i').exec(text);
    return m ? m[2] : String(term);
  };

  const matchedKeywords = [];
  const missingKeywords = [];
  keywords.slice(0, 30).forEach(k => {
    const term = norm(k.term || k);
    if (!term) return;
    const found = pText.includes(term) || skillTerms.some(s => s.includes(term) || term.includes(s));
    (found ? matchedKeywords : missingKeywords).push(surfaceForm(k.term || k));
  });

  const matchedSkills = [];
  const missingSkills = [];
  postingSkills.forEach(s => {
    const name = norm(s.name);
    // A posting competency is matched if any alias word appears in profile text.
    const aliasWords = tokens(s.name).filter(w => w.length > 3);
    const found = aliasWords.some(w => pText.includes(w)) || skillTerms.some(st => aliasWords.some(w => st.includes(w)));
    (found ? matchedSkills : missingSkills).push(s.name);
  });

  const kwTotal = matchedKeywords.length + missingKeywords.length;
  const skTotal = matchedSkills.length + missingSkills.length;
  const kwScore = kwTotal ? (matchedKeywords.length / kwTotal) * 60 : 0;
  const skScore = skTotal ? (matchedSkills.length / skTotal) * 40 : (kwTotal ? 40 : 0);
  const score = Math.round(kwScore + skScore);

  return {
    score,
    verdict: score >= 75 ? 'Strong' : score >= 55 ? 'Good' : score >= 35 ? 'Moderate' : 'Weak',
    matchedKeywords, missingKeywords: missingKeywords.slice(0, 12),
    matchedSkills, missingSkills,
    coverage: skTotal ? Math.round(matchedSkills.length / skTotal * 100) : null,
    keywordTotal: kwTotal,
  };
}

/**
 * PARSEABILITY DIAGNOSIS (the "fix format first" gate).
 * Our CV is rendered from structured profile data via moderncv LaTeX, which is
 * single-column and text-based. We diagnose the inputs that commonly break ATS
 * parsers: contact placement, photos/graphics, two-column markers, non-standard
 * section names, inconsistent dates, and empty core sections.
 */
function parseability(profile, latex) {
  const issues = [];
  const id = profile?.identity || {};

  // Contact info must be present and ideally in body text. Our LaTeX puts name
  // and contact in moderncv title block; flag a photo because some ATS choke on it.
  if (id.photoUrl) {
    issues.push({ severity: 'warning', code: 'photo', fix: 'photo-export',
      detail: 'A profile photo is attached; some ATS parsers mis-read photo headers. Export a text-only version for ATS submissions.' });
  }
  if (!id.email && !id.phone) {
    issues.push({ severity: 'critical', code: 'no-contact', fix: 'add-contact',
      detail: 'No email or phone in the profile — the resume may be unreadable after parsing.' });
  }
  if (!id.name) {
    issues.push({ severity: 'critical', code: 'no-name', fix: 'add-name',
      detail: 'No candidate name — many ATS systems key records on the name field.' });
  }

  // Detect risky LaTeX constructs if source is supplied.
  if (latex) {
    const src = String(latex);
    if (/\includegraphics|\\photo\b|tikz|pstricks/i.test(src)) {
      issues.push({ severity: 'warning', code: 'graphics', fix: 'remove-graphics',
        detail: 'The CV source contains an image/graphic command that can break text extraction.' });
    }
    if (/\begin\{(?:multicols|columns|minipage|textpos)/i.test(src) || /columnwidth\s*[\/\*]\s*2|0\.5\\textwidth/i.test(src)) {
      issues.push({ severity: 'critical', code: 'two-column', fix: 'single-column',
        detail: 'A two-column layout was detected. Convert to single column before applying — this is the single biggest parse-rate killer (+10–18 points).' });
    }
    const sectionNames = [...src.matchAll(/\\section\{([^}]+)\}/g)].map(m => m[1]);
    const expected = ['experience', 'education', 'skills'];
    expected.forEach(exp => {
      if (!sectionNames.some(s => norm(s).includes(exp))) {
        // The detail is a translation template: the client substitutes {section}
        // with the localized section name, so the sentence stays one key.
        issues.push({ severity: 'info', code: 'section-' + exp, fix: 'standard-sections',
          section: exp,
          detail: 'No standard "{section}" section heading detected — use conventional section names so parsers classify content correctly.' });
      }
    });
  } else {
    issues.push({ severity: 'info', code: 'no-source', fix: 'generate-source',
      detail: 'LaTeX source was not available for a full layout scan; structural checks used profile data only.' });
  }

  // Date consistency across experience/education.
  const dates = [];
  [...(profile?.experience || []), ...(profile?.education || [])].forEach(e => {
    [e?.start, e?.end].forEach(d => { if (d) dates.push(String(d)); });
  });
  const styles = new Set();
  dates.forEach(d => {
    if (/^\d{4}[-/]\d{1,2}$/.test(d)) styles.add('yyyy-mm');
    else if (/^\d{4}$/.test(d)) styles.add('yyyy');
    else if (/\d{4}\s*年/.test(d)) styles.add('yyyy-cn');
    else if (/present|current|至今|now/i.test(d)) styles.add('present');
    else styles.add('other');
  });
  styles.delete('present');
  if (styles.size > 1) {
    issues.push({ severity: 'warning', code: 'date-format', fix: 'consistent-dates',
      detail: 'Date formats are inconsistent (e.g. mixed formats). Normalize to one format (MMM YYYY) across all entries.' });
  }

  const critical = issues.filter(i => i.severity === 'critical').length;
  const warnings = issues.filter(i => i.severity === 'warning').length;
  const score = Math.max(0, 100 - critical * 25 - warnings * 10 - (issues.length - critical - warnings) * 3);

  return {
    score,
    verdict: critical > 0 ? 'parse-blocked' : warnings > 0 ? 'parse-risk' : 'parse-safe',
    parseFirst: critical > 0 || warnings > 0,
    criticalCount: critical, warningCount: warnings,
    issues,
  };
}

/**
 * PRIORITY ACTIONS — ranked by typical point-lift (competitive research Q1 2026).
 * Each action names which score it moves, so users pull the right lever.
 */
function priorityActions({ jd, evidence, parse }) {
  const actions = [];
  if (parse && (parse.criticalCount > 0 || parse.warningCount > 0)) {
    actions.push({ rank: 1, lift: '+10–18', scoreType: 'parse', code: 'fix-parse',
      detail: 'Fix the parse issues above before rewriting any wording.',
      issues: parse.issues.filter(i => i.severity !== 'info').length });
  }
  if (jd && jd.score !== null && jd.missingSkills.length + jd.missingKeywords.length > 0) {
    actions.push({ rank: actions.length + 1, lift: '+15–22', scoreType: 'jd',
      code: 'add-keywords',
      detail: 'Add genuinely-held JD keywords to the summary and bullets — only if they are true for you.',
      count: jd.missingSkills.length + jd.missingKeywords.length });
  }
  const noOutcome = (evidence?.issues || []).filter(i => i.type === 'no-outcome').length;
  const weakVerb = (evidence?.issues || []).filter(i => i.type === 'weak-verb').length;
  if (noOutcome || weakVerb) {
    actions.push({ rank: actions.length + 1, lift: '+7–12', scoreType: 'evidence', code: 'rewrite-bullets',
      detail: 'Rewrite weak bullets with a strong verb + scope + real outcome (XYZ). Add a real number only where you have one.',
      noOutcome, weakVerb });
  }
  const missingSummary = (evidence?.issues || []).some(i => i.type === 'completeness' && i.field === 'summary');
  if (missingSummary) {
    actions.push({ rank: actions.length + 1, lift: '+5–9', scoreType: 'both', code: 'rewrite-summary',
      detail: 'Write a summary that names the target role and 2–3 of your relevant skills.' });
  }
  return actions;
}

function diagnose({ profile, posting, postingAnalysis, latex }) {
  const evidence = evidenceQuality(profile || {});
  const jd = jdMatch(profile || {}, posting, postingAnalysis);
  const parse = parseability(profile || {}, latex);
  const actions = priorityActions({ jd, evidence, parse });
  return { evidence, jd, parse, actions };
}

module.exports = {
  diagnose,
  evidenceQuality,
  jdMatch,
  parseability,
  priorityActions,
  STRONG_VERBS,
  WEAK_VERBS,
  STRONG_VERBS_EN, WEAK_VERBS_EN,
  STRONG_VERBS_CN, WEAK_VERBS_CN,
  STRONG_VERBS_TH, WEAK_VERBS_TH,
  leadingVerb, bulletLanguage,
};
