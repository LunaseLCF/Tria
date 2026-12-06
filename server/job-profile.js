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

const ROLE_WORDS = /\b(engineer|developer|manager|analyst|scientist|designer|architect|consultant|specialist|director|lead|executive|associate|coordinator|administrator|technician|senior|junior|staff|principal|intern|officer|representative|supervisor|accountant|controller|marketer|recruiter|sales|support|operations|product|data|software|web|cloud|security|network|system|business|marketing|finance|hr|teacher|nurse)\b|经理|工程师|开发|分析师|设计师|总监|主管|专员|助理|顾问|专家|架构师|运营|销售|市场|产品|技术|客服|会计|人事|招聘|实习|教师|护士/i;

const SKILL_HINTS = [
  'javascript', 'typescript', 'node.js', 'nodejs', 'react', 'vue', 'angular', 'python', 'java', 'golang', 'go', 'rust', 'c++', 'php', 'ruby', 'sql', 'nosql', 'mongodb', 'postgresql', 'mysql', 'redis',
  'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'k8s', 'ci/cd', 'git', 'linux', 'figma', 'sketch', 'excel', 'sap', 'salesforce', 'quickbooks',
  'seo', 'sem', 'ga4', 'google analytics', 'ads', 'content', 'copywriting', 'negotiation', 'leadership', 'communication', 'project management', 'agile', 'scrum',
  '机器学习', '数据分析', '项目管理', '沟通能力', '团队管理', '跨文化', '翻译', '外贸', '供应链', '会计', '审计', '招聘'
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
const CITY_HINTS = ['bangkok', 'chiang mai', 'singapore', 'kuala lumpur', 'jakarta', 'ho chi minh', 'hanoi', 'manila', 'hong kong', 'taipei', 'shanghai', 'beijing', 'shenzhen', 'remote', '曼谷', '新加坡', '吉隆坡', '雅加达', '胡志明', '河内', '香港', '台北', '上海', '北京', '深圳', '远程'];

function unique(list, limit = 12) {
  return [...new Set((list || []).map(x => String(x || '').trim()).filter(Boolean))].slice(0, limit);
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
  };
}

/** Deterministic fallback: extract what is explicitly present, never guess. */
function deterministicProfile(text, language) {
  const source = String(text || '').trim();
  const lower = source.toLowerCase();
  const roles = [];
  const skills = [];
  const locations = [];

  // Split into clauses first, then pull out just the role phrase. A whole
  // sentence like "I want a senior product designer role in Singapore" must
  // not become the search keyword itself.
  const clauses = source.split(/[\n,;、，；|]+/).map(s => s.trim()).filter(Boolean);
  clauses.forEach(part => {
    if (!ROLE_WORDS.test(part)) return;
    const phrase = part.length <= 60
      ? part
      : (part.match(/[\w\-+ ]{0,30}(?:engineer|developer|manager|analyst|designer|specialist|consultant|lead|director|supervisor|architect|scientist)[\w\-+ ]{0,20}/i) || [''])[0];
    let cleaned = phrase;
    const prefixRe = /^(i want|i am looking for|i'd like|looking for|我想找|我想|我希望能|找一份|找一个|一份|一个|招聘|求职|希望|want|a|an|the)\s*/i;
    let prev;
    do { prev = cleaned; cleaned = cleaned.replace(prefixRe, ''); } while (cleaned !== prev);
    cleaned = cleaned
      .replace(/\s*(role|position|job|岗位|职位|工作).*$/i, '')
      .replace(/\s*(in|at|located in|在|位于)\s+.*$/i, '')
      .replace(/^\s*(曼谷|新加坡|上海|北京|深圳|香港|台北|吉隆坡|雅加达|远程)的\s*/, '')
      .replace(/[。！？.!?]$/, '')
      .trim();
    if (cleaned && cleaned.length >= 2) roles.push(cleaned);
  });
  // Capture Chinese role tokens only when no clause already produced one,
  // otherwise we get duplicates like "后端开发工程师" + "工程师".
  if (!roles.length) {
    const embedded = source.match(/[\u4e00-\u9fa5]{0,6}(?:工程师|开发|经理|分析师|设计师|主管|专员|总监|架构师|运营|销售|会计|招聘)/g) || [];
    embedded.forEach(r => roles.push(r));
  }
  SKILL_HINTS.forEach(skill => {
    if (lower.includes(skill)) skills.push(skill);
  });
  CITY_HINTS.forEach(city => {
    if (lower.includes(city.toLowerCase())) locations.push(city);
  });

  const rangeMatch = source.match(SALARY_RE);
  const singleMatch = !rangeMatch ? source.match(SALARY_SINGLE_RE) : null;
  const level = (LEVEL_RULES.find(r => r.re.test(source)) || {}).value || '';
  const salary = rangeMatch
    ? { min: rangeMatch[1].trim(), max: rangeMatch[2] ? rangeMatch[2].trim() : null, currency: rangeMatch[3], period: 'month', raw: rangeMatch[0] }
    : singleMatch
      ? { min: singleMatch[1].trim(), max: null, currency: singleMatch[2], period: 'month', raw: singleMatch[0] }
      : {};
  const unknowns = [];
  if (!roles.length) unknowns.push(language === 'zh' ? '未识别到目标职位，请直接写出职位名称' : 'No target role detected — state the job title explicitly');
  if (!locations.length) unknowns.push(language === 'zh' ? '未指定地点（城市 / 远程）' : 'No location specified (city / remote)');
  if (!salary.raw) unknowns.push(language === 'zh' ? '未提到薪资期望' : 'No salary expectation mentioned');
  if (!skills.length) unknowns.push(language === 'zh' ? '未提到关键技能' : 'No key skills mentioned');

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
