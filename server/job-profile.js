/**
 * Ideal Job Profile Generator
 *
 * Turns a job seeker's plain-language description of "what I want" into a
 * structured profile that can be fed directly to /api/jobs/search and job-fit.
 *
 * Design rules:
 *  - Never invent facts the user did not state. Anything missing is reported
 *    in `unknowns` so the UI can ask a follow-up.
 *  - LLM is optional. A deterministic rule parser provides a usable fallback
 *    when no model is configured, so the endpoint always works.
 */

const ROLE_WORDS = /\b(engineer|developer|manager|analyst|scientist|designer|architect|consultant|specialist|director|lead|executive|associate|coordinator|administrator|technician|senior|junior|staff|principal|intern|officer|representative|supervisor|accountant|controller|marketer|recruiter|sales|support|operations|product|data|software|web|cloud|security|network|system|business|marketing|finance|hr|teacher|nurse)\b|经理|工程师|开发|分析师|设计师|总监|主管|专员|助理|顾问|专家|架构师|运营|销售|市场|产品|技术|客服|会计|人事|招聘|实习|教师|护士|负责人|主管/i;

// "N years of experience" in both scripts. Used to (a) map seniority and
// (b) surface the number as its own traceable fact, with its source phrase.
function extractYears(source) {
  const raw = String(source || '');
  let m = raw.match(/(\d{1,2})\s*\+?\s*(?:to|-|–)?\s*(\d{1,2})?\s*(?:years?|年)(?:\s*(?:of|相关|的相关)?)?\s*(?:experience|经验|经历)/i)
       || raw.match(/(\d{1,2})\s*年(?:以上|及以上)?[^。；;，,\n]{0,12}?(?:经验|经历)/);
  if (!m) return null;
  const n = Math.min(40, Math.max(0, Number(m[1] || 0)));
  const to = Number(m[2] || 0);
  const value = to && to > n ? `${n}-${to}` : String(n || '');
  if (!value) return null;
  return { years: value, source: m[0].trim() };
}

function levelFromYears(n) {
  const num = Number(String(n || '').split('-')[0]);
  if (Number.isNaN(num)) return '';
  if (num >= 10) return 'leadership';
  if (num >= 5) return 'senior';
  if (num >= 2) return 'mid';
  return 'junior';
}

const SKILL_HINTS = [
  'javascript', 'typescript', 'node.js', 'nodejs', 'react', 'vue', 'angular', 'python', 'java', 'golang', 'go', 'rust', 'c++', 'php', 'ruby', 'sql', 'nosql', 'mongodb', 'postgresql', 'mysql', 'redis',
  'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'k8s', 'ci/cd', 'git', 'linux', 'figma', 'sketch', 'excel', 'sap', 'salesforce', 'quickbooks',
  'seo', 'sem', 'ga4', 'google analytics', 'ads', 'content', 'copywriting', 'negotiation', 'leadership', 'communication', 'project management', 'agile', 'scrum',
  // Industry / trade: these read as keywords the user actually typed.
  '进出口', '贸易', '外贸', '批发', '分销', '清关', '报关', 'trading', 'import', 'export', 'wholesale', 'distribution', 'customs',
  '水果', '生鲜', '农产品', 'fruit', 'produce', 'agriculture',
  '供应链', '采购', '物流', '仓储', 'sourcing', 'procurement', 'logistics', 'supply chain',
  '机器学习', '数据分析', '项目管理', '沟通能力', '团队管理', '跨文化', '翻译', '会计', '审计', '招聘'
];

// Regions and countries. The old CITY list had no Southeast Asia and no
// "Thailand", so a perfectly clear "in Southeast Asia / did it in Thailand"
// came back with an empty location.
const REGION_HINTS = [
  'southeast asia', 'south east asia', 'se asia', '东南亚',
  'thailand', '泰国', 'indonesia', '印度尼西亚', 'vietnam', '越南',
  'malaysia', '马来西亚', 'philippines', '菲律宾', 'myanmar', '缅甸',
  'cambodia', '柬埔寨', 'laos', '老挝', 'brunei', '文莱'
];

const LEVEL_RULES = [
  { re: /\b(intern|junior|entry[- ]?level|graduate)\b|实习|应届|初级/i, value: 'junior' },
  { re: /\b(senior|staff|principal|lead)\b|资深|高级|专家/i, value: 'senior' },
  { re: /\b(director|head of|vp|executive)\b|总监|负责人|高管/i, value: 'leadership' },
  { re: /\b(manager|supervisor)\b|经理|主管/i, value: 'manager' },
  { re: /\b(mid[- ]?level|3\+?\s*years?)\b|三年|3年/i, value: 'mid' }
];

const SALARY_RE = /(\d+(?:[.,]\d+)?\s*[kKmM]?)\s*(?:-|~|to|至)\s*(\d+(?:[.,]\d+)?\s*[kKmM]?)\s*(thb|baht|usd|sgd|myr|idr|vnd|\$|rmb|cny|¥|฿|元|万|泰铢|新币|马币)/i;
const SALARY_SINGLE_RE = /(\d+(?:[.,]\d+)?\s*[kKmM]?)\s*(thb|baht|usd|sgd|myr|idr|vnd|\$|rmb|cny|¥|฿|元|万|泰铢|新币|马币)/i;
// Bare "15k-25k" / "15K–25K" ranges carry their own unit in the k; no trailing
// currency word required. Common in Chinese job posts ("月薪15k-25k").
const SALARY_K_RANGE_RE = /(\d+(?:[.,]\d+)?\s*[kK])\s*(?:-|~|–|to|至)\s*(\d+(?:[.,]\d+)?\s*[kK])/i;
const CITY_HINTS = ['bangkok', 'chiang mai', 'singapore', 'kuala lumpur', 'jakarta', 'ho chi minh', 'hanoi', 'manila', 'hong kong', 'taipei', 'shanghai', 'beijing', 'shenzhen', 'remote', '曼谷', '新加坡', '吉隆坡', '雅加达', '胡志明', '河内', '香港', '台北', '上海', '北京', '深圳', '远程'];

function unique(list, limit = 12) {
  return [...new Set((list || []).map(x => String(x || '').trim()).filter(Boolean))].slice(0, limit);
}

/**
 * Return a short window of the user's own text around the first occurrence of
 * `term`, so the UI can point at exactly what they wrote. E.g. "进出口" in
 * "…水果进出口有关…" becomes "…水果进出口有关…". Case-insensitive.
 */
function contextIn(text, term, span = 8) {
  const t = String(term || '').trim();
  const full = String(text || '');
  if (!t) return t;
  const idx = full.toLowerCase().indexOf(t.toLowerCase());
  if (idx === -1) return t;
  const start = Math.max(0, idx - span);
  const end = Math.min(full.length, idx + t.length + span);
  let s = full.slice(start, end);
  if (start > 0) s = '…' + s;
  if (end < full.length) s = s + '…';
  return s;
}

function normalizeProfile(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const arr = v => Array.isArray(v) ? v : [];
  const str = v => String(v || '').trim();
  const salary = src.salary && typeof src.salary === 'object' ? src.salary : {};
  return {
    summary: str(src.summary).slice(0, 600),
    roles: unique(arr(src.roles), 10),
    keywords: unique(arr(src.keywords), 20),
    skills: unique(arr(src.skills), 20),
    level: str(src.level).slice(0, 40),
    location: str(src.location).slice(0, 120),
    remote: src.remote === true || /remote|远程/i.test(str(src.location)),
    salary: {
      min: salary.min === undefined || salary.min === null ? null : salary.min,
      max: salary.max === undefined || salary.max === null ? null : salary.max,
      currency: str(salary.currency).slice(0, 12),
      period: str(salary.period).slice(0, 12),
      raw: str(salary.raw).slice(0, 80),
    },
    mustHaves: unique(arr(src.mustHaves), 12),
    niceToHaves: unique(arr(src.niceToHaves), 12),
    dealBreakers: unique(arr(src.dealBreakers), 12),
    unknowns: unique(arr(src.unknowns), 12),
    // Where each fact came from (rule engine). Absent on the LLM path, which
    // cannot reliably quote back; the UI then shows values without sources.
    sources: src.sources && typeof src.sources === 'object' ? src.sources : null,
  };
}

/**
 * Deterministic fallback: extract what is explicitly present, never guess.
 *
 * Every extracted fact also records `source` — the fragment of the user's own
 * text it came from — so the UI can show "进出口 ← 你写的「水果进出口」"
 * instead of a bare badge the user has to reverse-engineer.
 */
function deterministicProfile(text, language) {
  const source = String(text || '').trim();
  const lower = source.toLowerCase();
  const isZh = language === 'zh' || language === 'cn' || language === 'zh-CN' || language === 'zh_CN';

  const roles = [];          // strings, for the search payload
  const roleSources = [];    // { value, source }
  const skills = [];
  const skillSources = [];
  const locations = [];
  const locationSources = [];

  // Split into clauses first, then pull out just the role phrase. A whole
  // sentence like "I want a senior product designer role in Singapore" must
  // not become the search keyword itself.
  // Split on sentence terminators too: a Chinese run-on like
  // "双休。希望用上AI产品能力" would otherwise be treated as one role phrase
  // simply because it contains the word 产品.
  const clauses = source.split(/[\n,;、，；|。！？.!?]+/).map(s => s.trim()).filter(Boolean);
  clauses.forEach(part => {
    if (!ROLE_WORDS.test(part)) return;
    const phrase = part.length <= 60
      ? part
      : (part.match(/[\w\-+ ]{0,30}(?:engineer|developer|manager|analyst|designer|specialist|consultant|lead|director|supervisor|architect|scientist)[\w\-+ ]{0,20}/i) || [''])[0];
    let cleaned = phrase;
    // English articles must be whole words, otherwise "AI产品经理" loses its
    // leading "A" (matched as article "a", case-insensitive) -> "I产品经理".
    // Chinese prefixes need NO word boundary: "我想找一份AI产品经理" has the
    // role glued directly onto the prefix with no space.
    const prefixRe = /^(?:(?:i want|i am looking for|i'd like|looking for|want)(?=\s|$)\s*|(?:我想找一份|我想找一个|我想找|我希望能|找一份|找一个|我想要|我想|希望|想找|想要|一份|一个|招聘|求职)(?:的)?|(?:a|an|the)\b\s*)/i;
    let prev;
    do { prev = cleaned; cleaned = cleaned.replace(prefixRe, ''); } while (cleaned !== prev);
    cleaned = cleaned
      .replace(/\s*(role|position|job|岗位|职位|工作).*$/i, '')
      .replace(/\s*(in|at|located in|在|位于)\s+.*$/i, '')
      .replace(/^\s*(曼谷|新加坡|上海|北京|深圳|香港|台北|吉隆坡|雅加达|远程)的\s*/, '')
      // "在泰国做过分公司的负责人" -> "分公司负责人": peel a leading
      // "worked in <place>" experience prefix, so the keyword is the role.
      .replace(/^在[\u4e00-\u9fa5A-Za-z]{1,6}(?:做过|担任|任职|负责|工作|任过|当过)\s*的?/, '')
      // "担任过/曾任/做过 <role>" -> "<role>": strip a leading "served as" verb.
      .replace(/^(?:担任|曾任|当过|做过|任过|工作)\s*过?/, '')
      .replace(/的(?=(?:分公司|子公司|分部)?(?:负责人|经理|主管|总监|专员|专家|架构师))/, '')
      .replace(/[。！？.!?]$/, '')
      .replace(/的$/, '')   // "我想找一份AI产品经理的" -> "AI产品经理"
      .trim();
    // A clause like "希望用上AI产品能力" merely contains 产品 but is not a
    // job title. Real titles END with a role noun (工程师/经理/分析师...);
    // phrases where the role word is followed by 能力/规划/文档 etc. are
    // skill/preference descriptions, not titles.
    const endsWithRole = /(?:工程师|开发|经理|分析师|设计师|总监|主管|专员|助理|顾问|专家|架构师|运营|销售|市场|会计|人事|招聘|教师|护士|负责人|officer|manager|engineer|designer|analyst|developer|specialist|director|consultant)$/i.test(cleaned);
    if (cleaned && cleaned.length >= 2 && endsWithRole) {
      roles.push(cleaned);
      // Keep the original clause as the traceable source.
      roleSources.push({ value: cleaned, source: part });
    }
  });
  // Capture Chinese role tokens only when no clause already produced one,
  // otherwise we get duplicates like "后端开发工程师" + "工程师".
  if (!roles.length) {
    const embedded = source.match(/[\u4e00-\u9fa5]{0,6}(?:工程师|开发|经理|分析师|设计师|主管|专员|总监|架构师|运营|销售|会计|招聘|负责人)/g) || [];
    embedded.forEach(r => {
      roles.push(r);
      roleSources.push({ value: r, source: r });
    });
  }
  SKILL_HINTS.forEach(skill => {
    if (lower.includes(skill.toLowerCase())) {
      skills.push(skill);
      skillSources.push({ value: skill, source: contextIn(source, skill) });
    }
  });
  // Regions and countries, not just cities: Southeast Asia / Thailand are the
  // most common SEA answers and were both missing before.
  const placeHints = [...CITY_HINTS, ...REGION_HINTS];
  placeHints.forEach(city => {
    if (lower.includes(city.toLowerCase())) {
      locations.push(city);
      locationSources.push({ value: city, source: contextIn(source, city) });
    }
  });

  const years = extractYears(source);
  const rangeMatch = source.match(SALARY_RE) || source.match(SALARY_K_RANGE_RE);
  const singleMatch = !rangeMatch ? source.match(SALARY_SINGLE_RE) : null;
  // "8 年经验" beats the keyword LEVEL_RULES: map years to seniority, and keep
  // the original number as a traceable fact. A bare title keyword like
  // "senior" is weaker evidence than the user's own stated years.
  const level = years ? levelFromYears(years.years) : ((LEVEL_RULES.find(r => r.re.test(source)) || {}).value || '');
  const salary = rangeMatch
    ? { min: rangeMatch[1].trim(), max: rangeMatch[2] ? rangeMatch[2].trim() : null, currency: rangeMatch[3] || 'k', period: 'month', raw: rangeMatch[0] }
    : singleMatch
      ? { min: singleMatch[1].trim(), max: null, currency: singleMatch[2], period: 'month', raw: singleMatch[0] }
      : {};
  const unknowns = [];
  if (!roles.length) unknowns.push(isZh ? '未识别到目标职位，请直接写出职位名称' : 'No target role detected — state the job title explicitly');
  if (!locations.length) unknowns.push(isZh ? '未指定地点（城市 / 地区 / 远程）' : 'No location specified (city / region / remote)');
  if (!salary.raw) unknowns.push(isZh ? '未提到薪资期望' : 'No salary expectation mentioned');
  if (!skills.length) unknowns.push(isZh ? '未提到关键技能' : 'No key skills mentioned');

  return normalizeProfile({
    summary: source.slice(0, 600),
    roles: roles.length ? roles : [],
    skills,
    keywords: [...roles, ...skills].filter(Boolean),
    level,
    location: locations.join(', '),
    remote: /remote|远程/i.test(source),
    salary,
    mustHaves: skills.slice(0, 6),
    niceToHaves: [],
    dealBreakers: [],
    unknowns,
    sources: {
      roles: roleSources,
      skills: skillSources,
      location: locationSources,
      years: years ? { value: years.years, source: years.source } : null,
      salary: salary.raw ? { value: salary.raw, source: salary.raw } : null,
    },
  });
}

/** Build the direct payload for /api/jobs/search from a normalized profile. */
function toSearchPayload(profile, limit = 40) {
  const terms = unique([...(profile.roles || []), ...(profile.keywords || []), ...(profile.skills || [])], 12);
  return {
    keywords: terms.join(', '),
    location: profile.location || '',
    limit,
  };
}

/** Build a structured "ideal posting" usable by /api/job-fit. */
function toIdealPosting(profile) {
  const parts = [];
  if (profile.roles.length) parts.push(`Target role: ${profile.roles.join(', ')}`);
  if (profile.level) parts.push(`Seniority: ${profile.level}`);
  if (profile.location) parts.push(`Location: ${profile.location}`);
  if (profile.salary.raw) parts.push(`Expected salary: ${profile.salary.raw}`);
  if (profile.skills.length) parts.push(`Required skills: ${profile.skills.join(', ')}`);
  if (profile.mustHaves.length) parts.push(`Must have: ${profile.mustHaves.join(', ')}`);
  if (profile.niceToHaves.length) parts.push(`Nice to have: ${profile.niceToHaves.join(', ')}`);
  return parts.join('\n');
}

function buildPrompt(text, language, withProfile) {
  const lang = language === 'zh' ? '简体中文' : language === 'th' ? 'ไทย' : 'English';
  const profileBlock = withProfile
    ? `\nThe candidate's real profile (use ONLY to decide what is realistic, never to invent new facts):\n${JSON.stringify(withProfile).slice(0, 4000)}\n`
    : '';
  return {
    system: 'You are a career search assistant. Convert the job seeker description into a structured ideal-job profile. Return JSON only. Never invent skills, employers, salaries or locations the user did not mention. Put anything unclear in "unknowns".',
    user: `Job seeker said (in ${lang}):\n"""${String(text || '').slice(0, 3000)}"""\n${profileBlock}\nReturn JSON with keys: summary (string), roles (string[]), keywords (string[] for job search), skills (string[]), level (string), location (string), remote (boolean), salary ({min,max,currency,period,raw}), mustHaves (string[]), niceToHaves (string[]), dealBreakers (string[]), unknowns (string[]). Use the user's own words where possible.`,
  };
}

module.exports = {
  normalizeProfile,
  deterministicProfile,
  toSearchPayload,
  toIdealPosting,
  buildPrompt,
};
