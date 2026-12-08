/**
 * Job-Fit Engine — answers the question users actually care about:
 *   "Is THIS job a good fit for me, where, and why?"
 *
 * Design principles (user direction, 2026-11-30):
 *  - LEAD WITH A VERDICT: one plain sentence — worth applying or not, and why.
 *  - FOR EVERY CLAIM, SHOW THE EVIDENCE: each "fit" names the exact source in
 *    the candidate's profile (a skill entry, a specific bullet, a language
 *    entry, a degree) and quotes it. No vague "good match" labels.
 *  - DISTINGUISH HARD GAPS FROM SOFT ONES: a hard gap is a stated requirement
 *    (language / degree / years) the profile does not meet — it can filter
 *    the candidate out. A soft gap is an unproven claim — the skill is listed
 *    but no bullet demonstrates it, so interview follow-ups will be tough.
 *  - NO INVENTED FACTS: we only ever quote what the profile actually contains.
 *    Missing data is reported as missing, never filled in.
 *
 * Pure module (no I/O, no LLM). The route in index.js supplies profile + JD.
 */

const { SKILL_SYNONYMS } = (() => {
  try { return require('./cv-tailoring'); } catch (e) { return { SKILL_SYNONYMS: [] }; }
})();

// Chinese synonyms appended per competency family, so Chinese resumes are not
// silently reported as "no evidence" when the JD is in English.
const CN_SYNONYMS = {
  'International Trade & Export Operations': /进出口|国际贸易|报关|货运|物流单证|跨境|外贸|shipping|incoterms/gi,
  'Supply Chain & Supplier Management': /供应链|物流|采购|供应商|供应商管理|分销|仓储|运输/gi,
  'Commercial Sales & Business Development': /销售|业务拓展|商务|营收|新业务|客户开发|业绩/gi,
  'Key Account & Customer Relationship Management': /大客户|客户关系|客户维护|客服|客户经理|crm|客户沟通/gi,
  'Project Coordination & Delivery': /项目管理|项目协调|项目交付|统筹|项目策划|项目执行/gi,
  'Marketing & Social Media': /市场|营销|社交媒体|微信|脸书|facebook|内容运营|品牌|市场调研|推广/gi,
  'Cost Control & Contract Negotiation': /成本控制|预算|报价|谈判|合同|定价|盈利|采购成本/gi,
  'Quality Assurance & Compliance': /质量|品控|质检|合规|标准|iso|检验|体系认证/gi,
  'Cross-Cultural Communication': /跨文化|多语言|双语|中文|英文|泰语|马来语|翻译|口译/gi,
  'Team Leadership': /团队负责人|带领团队|团队领导|领导|主管|管理团队|人员管理|带教|指导/gi,
  'Data Analysis & Reporting': /数据分析|分析|报表|数据看板|excel|数据仓库|商业智能|power bi|报告/gi,
  'IT & Process Improvement': /编程|软件|开发|系统|流程改进|自动化|erp|it支持|调试/gi,
  'Inventory & Purchasing': /库存|仓储|采购|物料|订单履行|仓库|stock/gi,
  'Customer Gifting & Engagement Programs': /礼品|客户活动|会员|客户参与|贵宾|客户拜访/gi,
  'Exhibition & Event Coordination': /展会|展览|活动策划|年会|会议|展销/gi,
};

/** Build a combined regex that matches any alias of a competency in either language. */
function competencyRegex(name) {
  const en = SKILL_SYNONYMS.find(([n]) => n === name);
  const parts = [];
  if (en) parts.push(en[1].source);
  if (CN_SYNONYMS[name]) parts.push(CN_SYNONYMS[name].source);
  if (!parts.length) {
    const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    parts.push(esc);
  }
  try { return new RegExp(parts.join('|'), 'gi'); } catch (e) { return new RegExp(String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); }
}

// Language aliases: map a JD language word to the names stored in profile.languages.
const LANGUAGE_ALIASES = {
  chinese: ['中文', '汉语', '普通话', 'mandarin', 'chinese', 'china'],
  english: ['英文', '英语', 'english'],
  thai: ['泰语', '泰文', 'thai'],
  malay: ['马来文', '马来语', 'malay', 'bahasa'],
  vietnamese: ['越南语', '越南话', 'vietnamese'],
  khmer: ['高棉语', '柬埔寨语', 'khmer', 'cambodian'],
  burmese: ['缅甸语', '缅甸话', 'burmese', 'myanmar'],
  spanish: ['西班牙语', 'spanish'],
  japanese: ['日语', 'japanese'],
  korean: ['韩语', 'korean'],
  french: ['法语', 'french'],
  german: ['德语', 'german'],
};

// Display names in Chinese, so requirement labels are readable in the CN UI.
const LANG_DISPLAY = {
  chinese: '中文', english: '英语', thai: '泰语', malay: '马来语',
  vietnamese: '越南语', khmer: '高棉语', burmese: '缅甸语',
  spanish: '西班牙语', japanese: '日语', korean: '韩语',
  french: '法语', german: '德语',
};

// Degree aliases: a JD degree requirement vs profile.education[].degree/topics.
const DEGREE_ALIASES = {
  bachelor: ['bachelor', 'undergraduate', '本科', '学士', 'b.s', 'b.a'],
  master: ['master', 'mba', '硕士', '研究生', 'm.s', 'm.a'],
  phd: ['phd', 'doctorate', '博士', 'ph.d'],
  diploma: ['diploma', '专科', '文凭'],
};

// Age requirements in a JD: "25-40 years old", "不超过35岁", "age 30-45",
// "under 35", "max 40". Returns {min,max} or null.
function ageRequirement(posting) {
  const raw = String(posting || '');
  const text = norm(raw);
  let m = raw.match(/(\d{2})\s*[-–—~至到]\s*(\d{2})\s*(?:岁|years?\s*old|yo\b)/i)
       || raw.match(/(?:age|aged)\s*(\d{2})\s*[-–—~至到]\s*(\d{2})/i)
       || text.match(/(\d{2})\s*[-–—~至到]\s*(\d{2})\s*岁/);
  if (m) return { min: +m[1], max: +m[2] };
  m = raw.match(/(?:不超过|不大于|最高|up\s*to|under|below|max(?:imum)?|no\s*more\s*than)\s*(\d{2})\s*(?:岁|years?\s*old|yo)?/i);
  if (m) return { min: 0, max: +m[1] };
  m = raw.match(/(?:至少|不少于|over|above|at\s*least)\s*(\d{2})\s*(?:岁|years?\s*old|yo)?/i);
  if (m) return { min: +m[1], max: 200 };
  return null;
}

/** Read a candidate's age: an explicit identity.age, or derived from birthYear/birthDate. */
function candidateAge(profile) {
  const id = profile?.identity || {};
  const direct = id.age != null && id.age !== '' ? Number(id.age) : NaN;
  if (Number.isFinite(direct) && direct > 0 && direct < 120) return direct;
  const by = id.birthYear != null && id.birthYear !== '' ? Number(id.birthYear)
    : (() => { const d = String(id.birthDate || id.dob || '').match(/(\d{4})/); return d ? +d[1] : NaN; })();
  if (Number.isFinite(by) && by > 1900) return new Date().getFullYear() - by;
  return null;
}

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9\u0e00-\u0e7f\u4e00-\u9fff]+/g, ' ').trim();
}

function stringify(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) return v.map(stringify).filter(Boolean).join(' ');
  if (typeof v === 'object') return [v.title, v.name, v.company, v.description, v.text].map(stringify).filter(Boolean).join(' ');
  return String(v);
}

/** All searchable evidence units from the profile, each with a human location label. */
function evidenceIndex(profile) {
  const units = [];
  const skills = profile?.skills || {};
  ['primary', 'secondary', 'domain', 'software'].forEach(cat => {
    (Array.isArray(skills[cat]) ? skills[cat] : []).forEach(s => {
      if (stringify(s)) units.push({ source: `Skills → ${cat}`, text: stringify(s), kind: 'skill' });
    });
  });
  (Array.isArray(profile?.languages) ? profile.languages : []).forEach(l => {
    const text = stringify(l.language || l);
    if (text) units.push({ source: 'Languages', text: `${text}${l.level ? ' (' + l.level + ')' : ''}`, kind: 'language', raw: text });
  });
  (profile?.experience || []).forEach((exp, ei) => {
    const role = exp.title || exp.role || 'Role';
    const company = exp.company || '';
    (Array.isArray(exp.bullets) ? exp.bullets : []).forEach(b => {
      const text = stringify(b);
      if (text) units.push({ source: `Experience ${ei + 1}: ${role}${company ? ' @ ' + company : ''}`, text, kind: 'bullet', role, company });
    });
  });
  (profile?.education || []).forEach((ed, di) => {
    const parts = [ed.degree, ed.institution || ed.school, ed.topics].filter(Boolean).map(stringify);
    if (parts.length) units.push({ source: `Education ${di + 1}`, text: parts.join(' — '), kind: 'education' });
  });
  const id = profile?.identity || {};
  if (id.summary) units.push({ source: 'Summary', text: stringify(id.summary), kind: 'summary' });
  (profile?.careerGoals?.targetRoles || []).forEach(r => {
    if (stringify(r)) units.push({ source: 'Target roles', text: stringify(r), kind: 'goal' });
  });
  return units;
}

/** Does a requirement regex match an evidence unit? (case-insensitive, exact alias) */
function regexMatches(re, unit) {
  re.lastIndex = 0;
  return re.test(String(unit.text || ''));
}

/** Find the strongest evidence for a requirement; prefer bullets (proof) over a bare skill listing. */
function findEvidence(term, units) {
  const re = competencyRegex(term);
  const hits = units.filter(u => regexMatches(re, u));
  if (!hits.length) return null;
  // A bullet with a number is the strongest proof; then any bullet; then language/education; then skill.
  const rank = u => (u.kind === 'bullet' && /\d/.test(u.text)) ? 5 : u.kind === 'bullet' ? 4 : u.kind === 'language' ? 3 : u.kind === 'education' ? 3 : u.kind === 'skill' ? 2 : 1;
  hits.sort((a, b) => rank(b) - rank(a));
  const best = hits[0];
  const hasBulletProof = hits.some(h => h.kind === 'bullet');
  return {
    source: best.source,
    quote: best.text,
    kind: best.kind,
    provenByExperience: hasBulletProof,
    otherHits: hits.filter(h => h !== best).slice(0, 2).map(h => ({ source: h.source, quote: h.text })),
  };
}

/** Detect language requirements in the JD and check them against profile.languages. */
/**
 * Extract language requirements with their REAL semantics.
 *
 * A JD can say:
 *   "英语可作为商务工作语言，会当地语言（越南语/泰语/高棉语/缅甸语）优先"
 * This means: English is required; ONE of the listed local languages is a
 * PREFERENCE (not mandatory), and any one of them satisfies it. Treating
 * "越南语" as a hard requirement (the old behaviour) is wrong.
 *
 * Returns groups: [{ language, label, required, met, candidates }].
 * A group with several candidates is an "any one of these" list.
 */
function languageGaps(posting, profile) {
  const raw = String(posting || '');
  const langs = Array.isArray(profile?.languages) ? profile.languages.map(l => norm(l.language || l)) : [];
  const hasLangData = langs.length > 0;
  const out = [];

  // 1) Detect "preferred" contexts — a clause containing 优先/preferred/a plus.
  //    Languages inside such a clause are preferences, not hard requirements.
  const prefRanges = [];
  const prefRe = /(优先|优先考虑|有.*者优先|preferred|prefer\b|a\s*plus|plus\b|advantage|bonus|加分)/gi;
  let pm;
  while ((pm = prefRe.exec(raw)) !== null) {
    const before = raw.slice(0, pm.index);
    // Clause boundary: full stop / semicolon / comma / newline / colon.
    const boundaries = [before.lastIndexOf('。'), before.lastIndexOf('；'), before.lastIndexOf(';'),
      before.lastIndexOf('，'), before.lastIndexOf(','), before.lastIndexOf('\n'), before.lastIndexOf('：')];
    const start = Math.max(...boundaries) + 1;
    prefRanges.push({ start, end: pm.index + pm[0].length });
  }

  // 2) Find every language mention with its position; group mentions that are
  //    alternatives (separated by / 、 , 或) or inside the same preferred clause.
  const mentions = [];
  Object.entries(LANGUAGE_ALIASES).forEach(([lang, aliases]) => {
    aliases.forEach(alias => {
      const re = new RegExp(alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      let m;
      while ((m = re.exec(raw)) !== null) {
        if (!mentions.some(x => x.lang === lang && m.index < x.end && x.start < m.index + m[0].length)) {
          mentions.push({ lang, start: m.index, end: m.index + m[0].length });
        }
        if (m.index === re.lastIndex) re.lastIndex++;
      }
    });
  });
  mentions.sort((a, b) => a.start - b.start);

  // 3) Build groups: consecutive mentions joined by separators form one group.
  const SEP_RE = /^[\s\/、,，或or|）)]*$/i;
  const groups = [];
  mentions.forEach(m => {
    const isPreferred = prefRanges.some(r => m.start >= r.start && m.start <= r.end);
    const prev = groups[groups.length - 1];
    const gap = prev ? raw.slice(prev.end, m.start) : '';
    const joinable = prev && prev.preferred === isPreferred && SEP_RE.test(gap);
    if (joinable) {
      prev.candidates.push(m.lang);
      prev.end = m.end;
    } else {
      groups.push({ candidates: [m.lang], preferred: isPreferred, start: m.start, end: m.end });
    }
  });

  // 4) Resolve each group: required = !preferred; met = any candidate present.
  groups.forEach(g => {
    const matched = g.candidates.filter(lang => LANG_DISPLAY[lang] && langs.some(l =>
      LANGUAGE_ALIASES[lang].some(a => l.includes(a) || a.includes(l))));
    const label = g.candidates.map(l => LANG_DISPLAY[l] || l).join(' / ');
    // Only an actual multi-language list is "any one of these". A single
    // preferred language is just "X（优先）", not a made-up list.
    let display = label;
    if (g.candidates.length > 1) display = `当地语言（${label}，任选其一）`;
    else if (g.preferred) display = `${label}（优先）`;
    out.push({
      language: g.candidates[0],
      candidates: g.candidates,
      label: display,
      required: !g.preferred,
      preferred: g.preferred,
      met: matched.length > 0,
      matched,
      hasData: hasLangData,
    });
  });
  // A language stated as required elsewhere must not also appear as a
  // redundant "preferred" group (e.g. "商务英语...优先" in the same JD).
  const requiredSet = new Set(out.filter(g => g.required).flatMap(g => g.candidates));
  return out.filter(g => g.required || !g.candidates.some(l => requiredSet.has(l)));
}

/** Detect a degree requirement and check it. */
function degreeGap(posting, profile) {
  const text = norm(posting);
  const required = Object.entries(DEGREE_ALIASES).find(([k, aliases]) => aliases.some(a => text.includes(a)));
  if (!required) return null;
  const education = profile?.education || [];
  const edu = education.map(e => norm([e.degree, e.topics, e.institution].filter(Boolean).join(' '))).join(' ');
  const hasData = education.length > 0 && edu.length > 0;
  const met = required[1].some(a => edu.includes(a));
  return { degree: required[0], met, hasData };
}

/** Years of relevant experience required vs evidenced. */
function yearsGap(posting, profile, analysis) {
  const required = analysis?.yearsRequired || 0;
  if (!required) return null;
  const experience = profile?.experience || [];
  const dates = [];
  experience.forEach(exp => {
    const start = String(exp.start || '').match(/(\d{4})/);
    const end = String(exp.end || '').match(/(\d{4})/);
    if (start) dates.push({ start: +start[1], end: end ? +end[1] : new Date().getFullYear() });
  });
  const years = dates.reduce((sum, d) => sum + Math.max(0, d.end - d.start), 0);
  // No dated experience at all => we cannot compute years — not the same as
  // "0 years". This must be reported as undeterminable, not a hard gap.
  const hasData = dates.length > 0;
  return { required, evidenced: years, met: hasData && years >= required, hasData };
}

/**
 * Build the fit report.
 * @param {object} p - { profile, posting, postingAnalysis }
 */
function analyze({ profile, posting, postingAnalysis }) {
  const p = profile || {};
  const postingText = stringify(posting);
  const units = evidenceIndex(p);
  const analysis = postingAnalysis || null;
  const skills = (analysis && analysis.postingSkills) || [];
  const keywords = (analysis && analysis.keywords) || [];

  const matches = [];
  const gaps = [];
  const unknowns = [];

  // How complete is the profile? If the sections that would hold evidence are
  // entirely empty, we genuinely cannot judge — report as unknown, not "no fit".
  const hasSkillData = units.some(u => u.kind === 'skill');
  const hasExperienceData = units.some(u => u.kind === 'bullet');

  // PASS 1 — JD only. Extract requirements and freeze their importance tiers
  // before reading a single line of the candidate profile. `classifyCondition`
  // looks only at the requirement text and the posting, never at the profile.
  const requirements = skills.map(s => ({
    name: s.name,
    tier: classifyCondition(s.name, postingText),
  }));

  // PASS 2 — profile only. Decide match / gap / unknown from the evidence index.
  // Tiers frozen in pass 1 are never recomputed or downgraded here: a missing
  // skill does not turn a must-have into a bonus, and a weak match does not
  // promote a preferred item into a hard requirement.
  requirements.forEach(({ name, tier }) => {
    const ev = findEvidence(name, units);
    if (ev && ev.provenByExperience) {
      matches.push({ type: 'strong', tier, requirement: name, source: ev.source, quote: ev.quote,
        reason: '技能在简历里有真实经历佐证' });
    } else if (ev) {
      matches.push({ type: 'listed', tier, requirement: name, source: ev.source, quote: ev.quote,
        reason: '技能栏有列出，但缺少项目经历佐证' });
    } else if (!hasSkillData && !hasExperienceData) {
      unknowns.push({ requirement: name, tier,
        reason: 'JD 要求此项，但你的档案里既没有技能记录也没有工作经历——无法判断你是否具备',
        fix: '先在 Profile 里填写技能和至少一段工作经历，之后才能判断这一项' });
    } else if (tier === 'wishlist') {
      // Optional/superior skill: always put in a separate "bonus" list, not gaps.
      matches.push({ type: 'optional', tier, requirement: name, source: null, quote: null,
        reason: '这是加分项，非硬性要求；有更好，没有也不影响匹配' });
    } else {
      gaps.push({ severity: 'soft', tier, requirement: name,
        reason: 'JD 要求此项，但你的档案里找不到相关技能或经历',
        fix: '只有当你确实做过时，才把相关经历或技能补进档案；不要编造' });
    }
  });

  // 2) Hard requirements: language, degree, years, age. Each distinguishes
  //    "unmet" from "undeterminable because the profile lacks the data".
  const langReqs = languageGaps(postingText, p);
  const requiredLangs = langReqs.filter(l => l.required);
  langReqs.forEach(l => {
    const tier = l.preferred ? 'wishlist' : 'hard';
    if (l.met) {
      // Quote the actual language entry as evidence.
      const matchedLang = l.matched && l.matched[0];
      const langUnit = matchedLang && units.find(u => u.kind === 'language' && LANGUAGE_ALIASES[matchedLang].some(a =>
        norm(u.raw || u.text).includes(a) || a.includes(norm(u.raw || u.text))));
      matches.push({ type: 'strong', tier, requirement: l.label,
        source: langUnit ? langUnit.source : 'Languages', quote: langUnit ? langUnit.text : '语言能力已记录在档案',
        reason: l.preferred ? 'JD 列为优先项，你已具备其中一种，符合' : 'JD 要求该语言，档案中已记录' });
    } else if (l.preferred) {
      // "优先" is a bonus, NOT a requirement — never turn it into a hard gap.
      // Suppress entirely to avoid misleading the user; optional bonus info.
    } else if (!l.hasData) {
      unknowns.push({ requirement: l.label, tier,
        reason: 'JD 要求该语言，但你的档案里没有任何语言能力记录——无法判断是否满足',
        fix: '在 Profile → Languages 添加你的语言及熟练度；这是硬性条件，缺记录可能被直接筛掉' });
    } else {
      gaps.push({ severity: 'hard', tier, requirement: l.label,
        reason: 'JD 明确要求该语言，你记录的语言里不包含它——可能直接被筛掉',
        fix: '如果你确实具备，请补进 Profile → Languages；如果不会，这类岗位大概率不适合' });
    }
  });
  const degree = degreeGap(postingText, p);
  if (degree) {
    if (degree.met) matches.push({ type: 'strong', tier: 'hard', requirement: `${degree.degree}（学历要求）`, source: 'Education',
      quote: (p.education || []).map(e => [e.degree, e.topics].filter(Boolean).join(' ')).join('; '),
      reason: '学历符合 JD 要求' });
    else if (!degree.hasData) {
      unknowns.push({ requirement: `${degree.degree}（学历要求）`, tier: 'hard',
        reason: 'JD 要求该学历，但你的档案里没有教育经历——无法判断是否满足',
        fix: '在 Profile → Education 添加你的学历信息' });
    } else {
      gaps.push({ severity: 'hard', tier: 'hard', requirement: `${degree.degree}（学历要求）`,
        reason: 'JD 要求该学历，你记录的教育经历里没有对应学历',
        fix: '若学历信息有误请更新档案；否则该岗位硬性条件不满足' });
    }
  }
  const years = yearsGap(postingText, p, analysis);
  if (years) {
    if (years.met) matches.push({ type: 'strong', tier: 'hard', requirement: `${years.required} 年经验`, source: 'Experience',
      quote: `档案中可推断约 ${years.evidenced} 年相关经历`, reason: '经验年限达到 JD 要求' });
    else if (!years.hasData) {
      unknowns.push({ requirement: `${years.required} 年经验`, tier: 'hard',
        reason: `JD 要求至少 ${years.required} 年，但你的工作经历没有填写起止时间——无法计算年限`,
        fix: '在 Profile → Experience 为每段经历填写开始/结束年份，之后才能判断' });
    } else {
      gaps.push({ severity: 'hard', tier: 'hard', requirement: `${years.required} 年经验`,
        reason: `JD 要求至少 ${years.required} 年，档案中可确认的只有约 ${years.evidenced} 年`,
        fix: '若确有相关经历未记录，请补全经历起止时间；否则年限是硬性缺口' });
    }
  }
  const ageReq = ageRequirement(postingText);
  if (ageReq) {
    const age = candidateAge(p);
    const label = `${ageReq.min ? ageReq.min + '–' : '≤'}${ageReq.max || ''} 岁（年龄要求）`;
    if (age == null) {
      unknowns.push({ requirement: label,
        reason: '这份工作有年龄要求，但你的档案里没有年龄信息——无法判断是否满足',
        fix: '在 Profile → Personal Info 填写年龄；若该岗位有年龄上限，缺这项可能无法判断你是否合条件' });
    } else if (age >= ageReq.min && age <= ageReq.max) {
      matches.push({ type: 'strong', requirement: label, source: 'Personal Info',
        quote: `档案中的年龄 ${age} 岁`, reason: '年龄在 JD 要求的范围内' });
    } else {
      gaps.push({ severity: 'hard', requirement: label,
        reason: `你的年龄 ${age} 岁，不在 JD 要求的 ${ageReq.min}–${ageReq.max} 岁范围内`,
        fix: '若年龄填写有误请更正；此类硬性条件不满足时，投递前请斟酌' });
    }
  }

  // 3) Keyword coverage (secondary evidence, not the headline).
  const matchedKeywords = [];
  const missingKeywords = [];
  keywords.slice(0, 30).forEach(k => {
    const term = k.term || k;
    const esc = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let re;
    try { re = new RegExp(esc, 'gi'); } catch (e) { return; }
    const ev = units.find(u => regexMatches(re, u));
    if (ev) matchedKeywords.push(term); else missingKeywords.push(term);
  });

  // Score: strong matches weigh most; listed matches half; hard gaps hurt.
  // Unknowns are NOT penalised — we lack data, so no conclusion can be drawn.
  // Optional/wishlist matches don't add to the score but also don't reduce it.
  const strongCount = matches.filter(m => m.type === 'strong').length;
  const listedCount = matches.filter(m => m.type === 'listed').length;
  const hardGaps = gaps.filter(g => g.severity === 'hard').length;
  const softGaps = gaps.filter(g => g.severity === 'soft').length;
  const total = skills.length + requiredLangs.length + (degree ? 1 : 0) + (years ? 1 : 0) + (ageReq ? 1 : 0) || 1;
  let score = Math.round(((strongCount + listedCount * 0.5) / total) * 100 - hardGaps * 15 - softGaps * 3);
  score = Math.max(0, Math.min(100, score));

  let verdict;
  if (unknowns.length > total / 2) {
    // Only when MORE THAN half the requirements cannot be judged is the whole
    // verdict unreliable. A single missing field (e.g. age) must not override
    // an otherwise strong match — it is reported separately below instead.
    verdict = { tone: 'unknown', text: `你的档案信息不足，有 ${unknowns.length} 项无法判断——请先补全档案，结论才可靠。` };
  } else if (hardGaps > 0) {
    verdict = { tone: 'caution', text: `有 ${hardGaps} 处硬性条件不满足，投之前需要先确认——这类缺口可能直接让你被筛掉。` };
  } else if (score >= 70) {
    verdict = { tone: 'good', text: '整体很匹配，值得投——你的核心经验与这份工作高度对口。' };
  } else if (score >= 45) {
    verdict = { tone: 'mixed', text: '部分匹配，可以投——但你需要在申请前补强几处证据。' };
  } else {
    verdict = { tone: 'poor', text: '匹配度偏低——这份工作与你档案里的经历差距较大，建议谨慎。' };
  }
  if (unknowns.length && !verdict.text.includes('无法判断')) {
    verdict.text += ` 另有 ${unknowns.length} 项因档案资料不足无法判断，见下方说明。`;
  }

  return {
    score, verdict,
    matches, gaps, unknowns,
    matchedKeywords: matchedKeywords.slice(0, 12), missingKeywords: missingKeywords.slice(0, 12),
    counts: { strong: strongCount, listed: listedCount, hard: hardGaps, soft: softGaps, unknown: unknowns.length, requirements: total },
    hasPosting: !!postingText,
  };
}

// Soft skills that should NEVER be used as hard filters — they're interview
// verification items, not screen-out criteria.
const SOFT_SKILL_PATTERNS = [
  /沟通|communication|teamwork|协作|领导力|leadership|抗压|adaptability|flexible|proactive/i,
  /性格|personality|attitude|积极|热情|enthusiasm|细心|detail.?oriented/i,
  /责任心|责任|responsible|ownership|self.?motivated/i,
  /时间管理|time.?management|organize/i,
];

/** Determine the semantic tier of a JD requirement.
 *
 * Returns: 'hard' | 'wishlist' | 'interview'
 *
 * - 'hard': explicitly required; missing it is a real gap.
 * - 'wishlist': JD marks as "优先/nice-to-have"; missing it adds nothing,
 *   but having it is a bonus. Never auto-fail on these.
 * - 'interview': soft-skill keywords (communication, leadership, etc.) that
 *   are interview-verification only. They should be surfaced so the user can
 *   prepare evidence, but never used as an automatic filter.
 */
function classifyCondition(text, postingText) {
  if (!text) return 'hard';
  const t = text.toLowerCase();
  // 1) Explicit priority markers in the term itself.
  if (/优先|bonus|plus|nice.?to.?have|advantage/i.test(t)) return 'wishlist';
  // 2) Soft-skill / interview-only patterns — always surface but never filter.
  for (const pat of SOFT_SKILL_PATTERNS) {
    if (pat.test(text)) return 'interview';
  }
  // 3) Look at the raw posting for preference context around this requirement.
  //    Match by any alias of the competency, not only by its internal family
  //    label: a JD says "data analysis" while our name is "Data Analysis &
  //    Reporting". Context is bounded by punctuation so a preference on one
  //    item does not leak onto the next item in the list.
  if (postingText) {
    try {
      const re = competencyRegex(text);
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(postingText)) !== null) {
        if (!m[0]) { re.lastIndex++; continue; }
        const before = postingText.slice(Math.max(0, m.index - 60), m.index);
        const after = postingText.slice(m.index + m[0].length, m.index + m[0].length + 60);
        const clauseBefore = before.split(/[,;，；。.!?\n]/).pop() || '';
        const clauseAfter = after.split(/[,;，；。.!?\n]/)[0] || '';
        const ctx = `${clauseBefore} ${clauseAfter}`;
        if (/(优先|加分|prefer\w*|bonus|plus|nice\s*to\s*have|advantage|optional)/i.test(ctx)) return 'wishlist';
      }
    } catch (_) {
      // Keep the safe default below if alias matching cannot be constructed.
    }
  }
  return 'hard';
}

module.exports = { analyze, evidenceIndex, findEvidence, languageGaps, degreeGap, yearsGap, ageRequirement, candidateAge, classifyCondition };
