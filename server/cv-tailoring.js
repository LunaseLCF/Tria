/**
 * CV Tailoring Engine
 * Reads a job posting and reworks the candidate's real profile so the CV is
 * relevant to that specific role — like an experienced HR manager would.
 *
 * Rules we follow (important for trust):
 *  - Never invent experience, employers, dates or skills the candidate does not have.
 *  - Only reorder, emphasize and rephrase information that is already in the profile.
 *  - Missing requirements are reported, not silently added to the CV.
 */

// Words that never carry "skill" signal in a job posting. They are dropped from
// keyword extraction so the job-fit engine does not report e.g. "missing:
// member, service, calls, reservations, fluent, languages" for a hotel role.
// NOTE: this is a template-literal word list — plain words only, no `#` comment
// lines inside (the string is split on whitespace; any word, including a stray
// `#`, would silently become a stopword).
const STOPWORDS = new Set(`
a an and are as at be been being by can could did do does doing for from had has have
he her here hers him his how i if in into is it its itself may me more most must my
no nor not of on once only or other our ours out over own same she should so some such
than that the their theirs them themselves then there these they this those through to
too under until up very was we were what when where which while who whom why will with
you your yours will would etc per pro plus
hands hand environment managing developing advantage category record track proven
work working role roles job position company team team teams staff year years
experience required requirement requirements include includes including ability strong
good excellent looking seek seeking new using use used within across about apply
application applicant candidates candidate level relevant skills skill please details
above after again against also always along among already another any anyone anyway
because before behind below best better between both bottom but each either
every everyone everywhere few final first follow following get got great
high however important inside instead know known last least less let likely
local major many middle might much near neither need needs next
normal often off open order part past people perhaps place
put quality quite real regard right run see seen side since soon
special spend spent still story subject take took top total turn turns understand
upon update various via wait want wants well whole without word words write written
zero one two three four five six seven eight nine
first second third next previous
full part today tomorrow yesterday daily weekly monthly annual yearly
hour hours day days week weeks month months
member members service services call calls reservation reservations booking bookings
customer customers client clients guest guests manager managers management
process processes task tasks project projects system systems platform
ability communication communications coordination
planning schedule schedules scheduling time
fluent fluency proficient proficiency professional professionalism
language languages english chinese mandarin thai malay vietnamese korean japanese
bilingual multilingual trilingual speaking spoken read reads reading write writes writing
related relations relation relate relates relates
question questions asked asking mentioned listed
knowledge understanding background base
benefits benefit compensation compensation salary
perks perk offering offer offered employment equal opportunity eeo
answer answers handle handles provide provides providing provide given given
`.trim().split(/\s+/));

// Canonical competency -> aliases. Used to detect requirements in a posting and
// to recognise the same competency in the candidate's own profile text.
const SKILL_SYNONYMS = [
  ['International Trade & Export Operations', /\b(import|export|customs|shipping|freight|international trade|cross-border|global trade|trade compliance|incoterms|documentation)\b/gi],
  ['Supply Chain & Supplier Management', /\b(supply chain|logistics|procurement|sourcing|supplier|vendor|distribution|shipping coordinator)\b/gi],
  ['Commercial Sales & Business Development', /\b(sales|business development|commercial|revenue|new business|business growth|client acquisition|account growth)\b/gi],
  ['Key Account & Customer Relationship Management', /\b(key account|customer relationship|client relationship|crm|account management|customer service|customer engagement|client communication)\b/gi],
  ['Project Coordination & Delivery', /\b(project management|project coordination|program management|project delivery|coordinat(e|ing|ion)|project planning)\b/gi],
  ['Marketing & Social Media', /\b(marketing|social media|digital marketing|wechat|facebook|content|campaign|brand|market research)\b/gi],
  ['Cost Control & Contract Negotiation', /\b(cost control|budget|costing|negotiation|negotiat(e|ing)|contract|pricing|profitability|purchase)\b/gi],
  ['Quality Assurance & Compliance', /\b(quality assurance|quality control|\bqa\b|\bqc\b|compliance|standards|iso|inspection)\b/gi],
  ['Cross-Cultural Communication', /\b(cross-cultural|multilingual|bilingual|mandarin|chinese|english|thai|malay|vietnamese|interpret|translation)\b/gi],
  ['Team Leadership', /\b(team leader|team lead|team leadership|leadership of|supervis(e|ing|or)|people management|mentor)\b|\b(?:manage|managing|managed|lead|leading|led)\s+(?:and\s+\w+\s+)?(?:a\s+)?team\b|\bteam\s+(?:management|leadership)\b/gi],
  ['Data Analysis & Reporting', /\b(data analysis|analytics|reporting|dashboard|excel|data warehousing|business intelligence|power bi)\b/gi],
  ['IT & Process Improvement', /\b(programming|software|developer|coding|debugging|systems|process improvement|automation|erp|it support)\b/gi],
  ['Inventory & Purchasing', /\b(inventory|stock|purchasing|order fulfilment|warehouse|materials)\b/gi],
  ['Customer Gifting & Engagement Programs', /\b(gifting|loyalty|customer program|customer engagement|premium customer|client visit)\b/gi],
  ['Exhibition & Event Coordination', /\b(exhibition|trade show|event coordination|annual event|conference)\b/gi],
];

// Chinese aliases per competency family. Without these, a Chinese posting matched
// no family at all (`postingSkills` was built from English regexes only), so the
// requirement list came back nearly empty and the fit score was meaningless.
// `\b` does not work around CJK, so these are plain alternatives.
const CN_SYNONYMS = {
  'International Trade & Export Operations': /进出口|国际贸易|报关|货运|物流单证|跨境|外贸/gi,
  'Supply Chain & Supplier Management': /供应链|物流|采购|供应商|分销|仓储|运输/gi,
  'Commercial Sales & Business Development': /销售|业务拓展|商务|营收|新业务|客户开发|业绩/gi,
  'Key Account & Customer Relationship Management': /大客户|客户关系|客户维护|客服|客户经理|客户沟通/gi,
  'Project Coordination & Delivery': /项目管理|项目协调|项目交付|统筹|项目策划|项目执行/gi,
  'Marketing & Social Media': /市场营销|营销|社交媒体|内容运营|品牌|市场调研|推广/gi,
  'Cost Control & Contract Negotiation': /成本控制|预算|报价|谈判|合同|定价|盈利能力/gi,
  'Quality Assurance & Compliance': /质量|品控|质检|合规|检验|体系认证/gi,
  'Cross-Cultural Communication': /跨文化|多语言|双语|翻译|口译/gi,
  'Team Leadership': /团队负责人|带领团队|团队领导|团队管理|管理团队|人员管理|带教|指导下属/gi,
  'Data Analysis & Reporting': /数据分析|数据看板|报表|商业智能|数据仓库/gi,
  'IT & Process Improvement': /编程|软件开发|流程改进|自动化|系统实施/gi,
  'Inventory & Purchasing': /库存|仓储|采购|物料|订单履行|补货/gi,
  'Customer Gifting & Engagement Programs': /礼品|客户活动|会员|客户参与|贵宾|客户拜访/gi,
  'Exhibition & Event Coordination': /展会|展览|活动策划|年会|展销/gi,
};

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokens(text) {
  return norm(text).split(/\s+/).filter(w => w.length >= 3 && !STOPWORDS.has(w));
}

function uniq(arr) {
  const seen = new Set();
  return arr.filter(x => { const k = String(x).toLowerCase().trim(); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}

function countMatches(text, re) {
  re.lastIndex = 0;
  const m = String(text || '').match(re);
  return m ? m.length : 0;
}

/** Occurrences of a competency family in a text, counting English and Chinese aliases. */
function familyHits(text, name) {
  const en = SKILL_SYNONYMS.find(([n]) => n === name);
  let hits = en ? countMatches(text, en[1]) : 0;
  const cn = CN_SYNONYMS[name];
  if (cn) hits += countMatches(text, cn);
  return hits;
}

/**
 * Years of experience a posting asks for.
 *
 * Both languages are needed: the English pattern never matched "7 年以上供应链
 * 计划经验", so a Chinese posting reported 0 required years and the years check
 * silently disappeared. The requirement word must sit near the number — "founded
 * 20 years ago" is not a requirement — and the largest stated number wins,
 * because "7+ years, including 3 in FMCG" asks for seven.
 */
function yearsIn(text) {
  const raw = String(text || '');
  const found = [];
  // English: number (+ optional range) followed by "years" and, within the same
  // clause, the word "experience".
  for (const m of raw.matchAll(/(\d{1,2})\s*\+?\s*(?:to|-|–)?\s*(\d{1,2})?\s*years?[^.;\n]{0,40}?experience/gi)) {
    found.push(Math.max(+m[1], +(m[2] || 0)));
  }
  // Chinese: "7 年(以上)…经验/经历".
  for (const m of raw.matchAll(/(\d{1,2})\s*年(?:以上|及以上)?[^。；;，,\n]{0,12}?(?:经验|经历)/g)) {
    found.push(+m[1]);
  }
  const valid = found.filter(n => n > 0 && n < 40);
  return valid.length ? Math.max(...valid) : 0;
}

/** Extract requirements from the posting. */
function analyzePosting(posting, role, company) {
  // Drop the header block ("岗位：…", "Company: …", "Location: …") before
  // counting words. Otherwise the employer's own name becomes a "missing
  // skill" and the candidate is told they lack "meridian consumer goods".
  const body = String(posting || '').replace(
    /^[^\n]*?(?:岗位|职位|公司|地点|薪资|Job Title|Company|Location|Salary)\s*[：:][^\n]*$/gim, ' ');
  const text = `${body}\n${role || ''}`;
  // Keywords are meant to be things the candidate could be missing as SKILLS.
  // Counting every frequent word turns filler into a gap ("end", "advantage"),
  // so only lines that actually state a requirement contribute keywords.
  const REQ_MARK = /(experience|proven|skilled|proficien|knowledge|familiar|ability|required|require|must|strong|advantage|expertise|hands-on|认证|要求|经验|熟悉|熟练|掌握|优先|具备|负责)/i;
  const reqLines = body.split(/\r?\n/).filter(l => REQ_MARK.test(l));
  const keywordSource = reqLines.length >= 3 ? reqLines.join('\n') : body;
  const words = tokens(`${keywordSource}\n${role || ''}`);
  const freq = new Map();
  words.forEach(w => freq.set(w, (freq.get(w) || 0) + 1));
  const keywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 60)
    .map(([term, count]) => ({ term, count }));

  const postingSkills = [];
  SKILL_SYNONYMS.forEach(([name]) => {
    const hits = familyHits(text, name);
    if (hits > 0) postingSkills.push({ name, hits });
  });

  // Experience years, e.g. "5+ years", "3 to 5 years", "7 年以上…经验".
  // Negative lookahead skips age phrases like "25-40 years old".
  const yearsRequired = yearsIn(posting);

  let seniority = '';
  const roleText = norm(role);
  // Only claim seniority when the title explicitly says so — "Manager" alone is
  // not a "Senior" claim and must not be added to the candidate's profile.
  if (/\b(senior|sr|lead|principal|staff|head|director|executive)\b/.test(roleText)) seniority = 'Senior';
  else if (/\b(junior|jr|entry|graduate|assistant)\b/.test(roleText)) seniority = 'Early-career';

  return { company: company || '', role: role || '', keywords, postingSkills, yearsRequired, seniority, text: norm(text) };
}

/** Score any candidate text against the posting. */
function scoreText(text, analysis) {
  const n = norm(text);
  if (!n) return 0;
  let score = 0;
  analysis.postingSkills.forEach(s => {
    if (familyHits(n, s.name) > 0) score += 8;
  });
  analysis.keywords.slice(0, 40).forEach(k => {
    if (n.includes(k.term)) score += Math.min(k.count, 3);
  });
  return score;
}

function allSkills(profile) {
  const out = [];
  const skills = profile.skills || {};
  ['primary', 'secondary', 'domain', 'software'].forEach(cat => {
    (skills[cat] || []).forEach(name => {
      if (name && String(name).trim()) out.push({ name: String(name).trim(), category: cat, score: 0, order: out.length });
    });
  });
  return out;
}

function readableYears(profile) {
  // Only state a number of years when the candidate's OWN dates support it —
  // never borrow the posting's "5+ years required" and claim it as theirs.
  const years = [];
  (profile.experience || []).forEach(exp => {
    const s = String(exp.start || '').match(/\b(19|20)\d{2}\b/);
    if (s) years.push(parseInt(s[0], 10));
  });
  const eduYears = (profile.education || []).map(e => String(e.end || '').match(/\b(19|20)\d{2}\b/)).filter(Boolean).map(m => parseInt(m[0], 10));
  const all = [...years, ...eduYears];
  if (all.length >= 2) {
    const span = new Date().getFullYear() - Math.min(...all);
    if (span >= 1 && span <= 45) return `${span}+ years`;
  }
  return 'progressive';
}

function makeSummary(profile, analysis, topSkills, topRoles) {
  const target = analysis.role || (profile.careerGoals?.targetRoles || [])[0] || 'this role';
  const yrs = readableYears(profile);
  // Use clean skill names as the "domain" language — job titles read awkwardly
  // after "experience in", e.g. "experience in import & export manager".
  const domains = uniq(topSkills.slice(0, 3).map(s => String(s.name).toLowerCase()))
    .join(', ').replace(/, ([^,]*)$/, ' and $1');
  const skillNames = uniq(topSkills.slice(0, 5).map(s => s.name)).join(', ');
  const lead = analysis.seniority && !String(target).toLowerCase().includes(analysis.seniority.toLowerCase())
    ? `${analysis.seniority} ${target}` : target;

  let summary = `Results-oriented ${lead || 'professional'} with ${yrs} of progressive professional experience${domains ? ` across ${domains}` : ''}.`;
  if (skillNames) summary += ` Core strengths include ${skillNames}.`;
  if (analysis.company) summary += ` Motivated to bring this track record to ${analysis.company} and contribute directly to its ${target} team.`;
  else summary += ` Seeking to apply this background to a ${target} role where delivery and stakeholder trust matter.`;
  return summary;
}

/** Trim long bullets so highlights stay readable on an A4 page. */
// Resume parsers often split one achievement into several lines. Re-join lines
// that clearly continue the previous one (start lowercase / with a clause word)
// so each CV bullet is a complete, readable statement.
function mergeBulletFragments(bullets) {
  const out = [];
  (bullets || []).forEach(raw => {
    const b = typeof raw === 'string' ? raw.trim() : String(raw?.text || '').trim();
    if (!b) return;
    const continues = /^(and|or|but|which|who|whose|that|including|channels|system|to |of |in |for |with |from |such as|and other|customers|approach|relevant|relevant business|required|preparation|inventory|maintained|feedback|it |these|this|coordinated|supported|represent|contribute|monitor|including a)/i.test(b)
      || (/^[a-z]/.test(b) && !/^(e\.g|i\.e)/.test(b));
    if (continues && out.length) {
      const prev = out[out.length - 1];
      out[out.length - 1] = prev.replace(/[,;:]$/, '') + ' ' + b;
    } else {
      out.push(b);
    }
  });
  return out;
}

function trimBullet(text, max = 190) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[,;:]$/, '')}…`;
}

/**
 * Tailor a profile to a job posting.
 * Returns { tailoredProfile, report }.
 */
function tailorResume(profile, company, role, posting) {
  const analysis = analyzePosting(posting, role, company);
  const tailored = JSON.parse(JSON.stringify(profile || {}));
  const report = { company: analysis.company, role: analysis.role, changes: [], matched: [], missing: [], coverage: 0, summary: '', highlights: [] };

  // --- Skills: score, dedupe, reorder matched first ---
  const scored = allSkills(profile || {});
  scored.forEach(s => { s.score = scoreText(s.name, analysis); });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const ordered = [];
  scored.forEach(s => {
    const existing = ordered.find(o => norm(o.name) === norm(s.name));
    if (!existing) ordered.push(s);
  });
  const catOrder = ['primary', 'secondary', 'domain', 'software'];
  const rebuilt = { primary: [], secondary: [], domain: [], software: [] };
  ordered.forEach((s, i) => {
    const cat = i < 8 && s.score > 0 ? 'primary' : s.category;
    rebuilt[cat].push(s.name);
  });
  tailored.skills = { ...(tailored.skills || {}), ...rebuilt };
  const matchedSkills = ordered.filter(s => s.score > 0);
  report.matched = matchedSkills.map(s => s.name);
  if (matchedSkills.length) {
    report.changes.push(`Reordered Core Competencies so ${matchedSkills.length} skill${matchedSkills.length === 1 ? '' : 's'} relevant to this posting appear first.`);
  }

  // Requirements the posting asks for that we cannot evidence in the profile.
  // Evidence can live anywhere: skills, languages, experience titles/bullets.
  const profileEvidence = [
    ...allSkills(profile || {}).map(s => s.name),
    ...(profile.languages || []).map(l => `${l.language || ''} ${l.level || ''}`),
    ...(profile.experience || []).flatMap(e => [e.title || '', e.company || '', ...(e.bullets || [])]),
    ...(profile.behavioral?.strengths || []),
  ].map(norm).join(' ');
  analysis.postingSkills.forEach(ps => {
    if (familyHits(profileEvidence, ps.name) === 0) report.missing.push(ps.name);
  });

  // --- Experience: score and reorder, promote matching bullets ---
  const experience = (tailored.experience || []).map((exp, idx) => {
    const e = { ...exp, _score: scoreText(`${exp.title || ''} ${exp.company || ''} ${(exp.bullets || []).join(' ')}`, analysis), _idx: idx };
    const bullets = mergeBulletFragments(exp.bullets || exp.responsibilities || []).map((txt, bi) => {
      return { txt, score: scoreText(txt, analysis), idx: bi };
    });
    bullets.sort((a, b) => b.score - a.score || a.idx - b.idx);
    e.bullets = bullets.map(b => b.txt);
    delete e.responsibilities;
    e._promoted = bullets.filter(b => b.score > 0).length;
    return e;
  });
  experience.sort((a, b) => b._score - a._score || a._idx - b._idx);
  report.changes.push(`Prioritised ${experience.length} position${experience.length === 1 ? '' : 's'} by relevance to "${analysis.role || 'this role'}"${experience[0]?.title ? ` — leading with ${experience[0].title}` : ''}.`);
  const promoted = experience.reduce((n, e) => n + (e._promoted || 0), 0);
  if (promoted) report.changes.push(`Moved ${promoted} achievement bullet${promoted === 1 ? '' : 's'} that echo the posting's language to the top of their roles.`);
  experience.forEach(e => { delete e._score; delete e._idx; delete e._promoted; });
  tailored.experience = experience;

  // --- Highlights: best real evidence across all roles ---
  // Skip parser fragments that begin mid-sentence (lowercase or a trailing
  // clause) so the "Why my background fits" bullets read cleanly.
  const fragmentStart = /^(and|or|but|which|who|including|including a|channels|system|to |of |in |for |with |as well as|customers|and other|from |such as)/i;
  const candidates = [];
  experience.forEach(exp => {
    (exp.bullets || []).forEach(b => {
      let t = trimBullet(b);
      if (!t || t.length < 25) return;
      if (fragmentStart.test(t)) return;
      // "Express, Foton, and other ..." — a capitalized name-list fragment.
      if (/^[A-Z][a-z]+,\s+[A-Z]/.test(t)) return;
      // A well-formed bullet starts with a capital letter or a verb-like word.
      if (!/^[A-Z]/.test(t) && !/^(manage|lead|plan|coordinate|support|develop|maintain|implement|monitor|oversee|work|perform|provide|handle|drive)/i.test(t)) return;
      candidates.push({ text: t, score: scoreText(t, analysis), idx: candidates.length });
    });
  });
  candidates.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const highlights = candidates.slice(0, 4).map(c => c.text);
  report.highlights = highlights;
  if (highlights.length) report.changes.push(`Added a "Why My Background Fits" section with ${highlights.length} of your strongest, posting-relevant achievements.`);

  // --- Tailored summary (replaces the old placeholder text) ---
  const roles = experience.map(e => e.title).filter(Boolean);
  const summary = makeSummary(profile || {}, analysis, matchedSkills, roles);
  report.summary = summary;
  report.changes.push('Wrote a targeted profile statement that names the role, your relevant background and the company instead of a generic placeholder.');
  tailored.summary = summary;
  tailored.highlights = highlights;
  tailored._matchedSkills = report.matched;

  const totalReq = analysis.postingSkills.length;
  report.coverage = totalReq ? Math.round((totalReq - report.missing.length) / totalReq * 100) : (report.matched.length ? 100 : 0);
  report.requirements = analysis.postingSkills.map(s => s.name);
  report.yearsRequired = analysis.yearsRequired;
  report.keywords = analysis.keywords.slice(0, 12).map(k => k.term);

  return { tailoredProfile: tailored, report };
}

module.exports = { analyzePosting, tailorResume, scoreText, yearsIn, familyHits, SKILL_SYNONYMS, CN_SYNONYMS };
