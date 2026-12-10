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

const tailoring = (() => {
  try { return require('./cv-tailoring'); } catch (e) { return { SKILL_SYNONYMS: [], yearsIn: () => 0 }; }
})();
const { SKILL_SYNONYMS } = tailoring;
const yearsIn = tailoring.yearsIn || (() => 0);
const jobRequirements = require('./job-requirements');

// Chinese synonyms live next to the English ones in cv-tailoring, so a Chinese
// posting is recognised by the same taxonomy instead of being silently blank.
const CN_SYNONYMS = tailoring.CN_SYNONYMS || {};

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
  chinese: 'Chinese', english: 'English', thai: 'Thai', malay: 'Malay',
  vietnamese: 'Vietnamese', khmer: 'Khmer', burmese: 'Burmese',
  spanish: 'Spanish', japanese: 'Japanese', korean: 'Korean',
  french: 'French', german: 'German',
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
       || raw.match(/(?:age|aged)\s*(\d{2})\s*(?:[-–—~至到]|to)\s*(\d{2})/i)
       || text.match(/(\d{2})\s*[-–—~至到]\s*(\d{2})\s*岁/);
  if (m) return { min: +m[1], max: +m[2] };
  // A single bound only counts when an age unit is actually present. Without
  // that requirement, "travel up to 30%" or "up to 40 hours" reads as an age
  // limit and the candidate is told to enter an age the job never asked for.
  m = raw.match(/(?:不超过|不大于|最高)\s*(\d{2})\s*(?:岁|周岁)/)
   || raw.match(/(\d{2})\s*(?:岁|周岁)\s*(?:以下|以内)/)
   || raw.match(/(?:up\s*to|under|below|max(?:imum)?|no\s*more\s*than|younger\s*than)\s*(\d{2})\s*(?:years?\s*old|yo\b)/i)
   || raw.match(/(?:age|aged)\s*(?:up\s*to|under|below|max(?:imum)?|no\s*more\s*than)\s*(\d{2})/i);
  if (m) return { min: 0, max: +m[1] };
  m = raw.match(/(?:至少|不少于)\s*(\d{2})\s*(?:岁|周岁)/)
   || raw.match(/(\d{2})\s*(?:岁|周岁)\s*(?:以上)/)
   || raw.match(/(?:over|above|at\s*least|older\s*than)\s*(\d{2})\s*(?:years?\s*old|yo\b)/i)
   || raw.match(/(?:age|aged)\s*(?:over|above|at\s*least|older\s*than)\s*(\d{2})/i);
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

/** Find the strongest evidence for any of several patterns; prefer bullets (proof) over a bare skill listing. */
function findEvidenceByPatterns(patterns, units) {
  const hits = units.filter(u => patterns.some(re => regexMatches(re, u)));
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

/** Find the strongest evidence for a competency family by name. */
function findEvidence(term, units) {
  return findEvidenceByPatterns([competencyRegex(term)], units);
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
    if (g.candidates.length > 1) display = `Local language (any one of ${label})`;
    else if (g.preferred) display = `${label} (preferred)`;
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

  // PASS 1 — JD only. Two sources, both frozen before the profile is read:
  //   1. competency families from the taxonomy, and
  //   2. the specific things the posting names (SAP, APICS CSCP, forecast
  //      accuracy). Source 2 is what stops a posting with eight stated asks
  //      from being judged on two of them and scored 100/100.
  const extracted = jobRequirements.extract(postingText);
  const requirements = [
    ...skills.map(s => ({
      name: s.name,
      tier: classifyCondition(s.name, postingText),
      patterns: [competencyRegex(s.name)],
      specific: false,
    })),
    ...extracted.items.map(it => ({
      name: it.name,
      tier: it.tier,
      kind: it.kind,
      patterns: it.patterns,
      specific: true,
    })),
  ];

  // PASS 2 — profile only. Decide match / gap / unknown from the evidence index.
  // Tiers frozen in pass 1 are never recomputed or downgraded here: a missing
  // skill does not turn a must-have into a bonus, and a weak match does not
  // promote a preferred item into a hard requirement.
  const citedEvidence = new Set();
  requirements.forEach(({ name, tier, patterns, specific, kind }) => {
    const ev = findEvidenceByPatterns(patterns, units);
    const evidenceKey = ev ? `${ev.source}|${ev.quote}` : null;
    // A specific item whose proof is the same bullet a family already cited
    // would be a second row saying the same thing. Skip it rather than pad the
    // list — the row count is what makes the verdict readable.
    if (specific && evidenceKey && citedEvidence.has(evidenceKey)) return;
    if (evidenceKey) citedEvidence.add(evidenceKey);

    if (ev && ev.provenByExperience) {
      matches.push({ type: 'strong', tier, requirement: name, source: ev.source, quote: ev.quote,
        reason: 'Backed by real experience in your profile' });
    } else if (ev) {
      matches.push({ type: 'listed', tier, requirement: name, source: ev.source, quote: ev.quote,
        reason: 'Listed as a skill, but no experience bullet proves it' });
    } else if (!hasSkillData && !hasExperienceData) {
      unknowns.push({ requirement: name, tier,
        reason: 'The posting asks for this, but your profile has neither skills nor work experience — cannot tell',
        fix: 'Add your skills and at least one role in Profile, then this can be judged' });
    } else if (tier === 'wishlist') {
      // Optional/superior skill: always put in a separate "bonus" list, not gaps.
      matches.push({ type: 'optional', tier, requirement: name, source: null, quote: null,
        reason: 'A bonus, not a requirement — good to have, no penalty without it' });
    } else if (kind === 'cert') {
      // A certification is a yes/no fact, not a matter of emphasis: either it is
      // held or it is not. That makes it a hard gap, unlike a skill the profile
      // may simply have failed to mention.
      gaps.push({ severity: 'hard', tier, requirement: name,
        reason: 'The posting requires this certification and your profile does not list it',
        fix: 'If you hold it, add the certificate under Profile → Skills; if not, this is a hard gap' });
    } else {
      gaps.push({ severity: 'soft', tier, requirement: name,
        reason: 'The posting asks for this, and your profile shows no related skill or experience',
        fix: 'Add the experience or skill only if you genuinely have it — never invent it' });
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
        source: langUnit ? langUnit.source : 'Languages', quote: langUnit ? langUnit.text : 'Language recorded in your profile',
        reason: l.preferred ? 'Listed as preferred, and you already have one of them' : 'Required by the posting, and recorded in your profile' });
    } else if (l.preferred) {
      // "优先" is a bonus, NOT a requirement — never turn it into a hard gap.
      // Suppress entirely to avoid misleading the user; optional bonus info.
    } else if (!l.hasData) {
      unknowns.push({ requirement: l.label, tier,
        reason: 'The posting requires this language, but your profile records no languages at all — cannot tell',
        fix: 'Add your languages and levels under Profile → Languages; this is a hard condition and a missing record can screen you out' });
    } else {
      gaps.push({ severity: 'hard', tier, requirement: l.label,
        reason: 'The posting requires this language; the ones you list do not include it — this can filter you out',
        fix: 'If you do have it, add it under Profile → Languages; if not, this job is probably not a match' });
    }
  });
  const degree = degreeGap(postingText, p);
  if (degree) {
    if (degree.met) matches.push({ type: 'strong', tier: 'hard', requirement: `${degree.degree} degree`, source: 'Education',
      quote: (p.education || []).map(e => [e.degree, e.topics].filter(Boolean).join(' ')).join('; '),
      reason: 'Your education meets the stated requirement' });
    else if (!degree.hasData) {
      unknowns.push({ requirement: `${degree.degree} degree`, tier: 'hard',
        reason: 'The posting requires this degree, but your profile has no education entries — cannot tell',
        fix: 'Add your education under Profile → Education' });
    } else {
      gaps.push({ severity: 'hard', tier: 'hard', requirement: `${degree.degree} degree`,
        reason: 'The posting requires this degree; your recorded education does not include it',
        fix: 'Update the profile if the degree is recorded wrongly; otherwise this hard condition is not met' });
    }
  }
  const years = yearsGap(postingText, p, analysis);
  if (years) {
    if (years.met) matches.push({ type: 'strong', tier: 'hard', requirement: `${years.required}+ years of experience`, source: 'Experience',
      quote: `About ${years.evidenced} years of relevant experience can be inferred from your profile`, reason: 'Your years of experience meet the stated requirement' });
    else if (!years.hasData) {
      unknowns.push({ requirement: `${years.required}+ years of experience`, tier: 'hard',
        reason: `The posting asks for at least ${years.required} years, but your roles have no start/end dates — cannot compute it`,
        fix: 'Add start and end dates to each role under Profile → Experience, then this can be judged' });
    } else {
      gaps.push({ severity: 'hard', tier: 'hard', requirement: `${years.required}+ years of experience`,
        reason: `The posting asks for at least ${years.required} years; your profile supports about ${years.evidenced}`,
        fix: 'If relevant experience is missing, fill in the dates; otherwise the years requirement is a hard gap' });
    }
  }
  const ageReq = ageRequirement(postingText);
  if (ageReq) {
    const age = candidateAge(p);
    const label = `Age ${ageReq.min ? ageReq.min + '–' : '≤'}${ageReq.max || ''}`;
    if (age == null) {
      unknowns.push({ requirement: label,
        reason: 'This job states an age range, but your profile has no age — cannot tell',
        fix: 'Add your age under Profile → Personal Info; without it an age limit cannot be checked' });
    } else if (age >= ageReq.min && age <= ageReq.max) {
      matches.push({ type: 'strong', requirement: label, source: 'Personal Info',
        quote: `Age ${age} recorded in your profile`, reason: 'Your age is inside the stated range' });
    } else {
      gaps.push({ severity: 'hard', requirement: label,
        reason: `You are ${age}, outside the stated ${ageReq.min}–${ageReq.max} range`,
        fix: 'Correct the age if it is wrong; if it is right, think carefully before applying' });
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

  // 4) Requirement lines that no rule can check — "willing to travel 30%",
  //    "能接受区域内约 30% 的出差". They are not gaps and not profile gaps; they
  //    are simply outside what this engine can verify. Reporting them is the
  //    honest alternative to quietly judging two of eight stated asks.
  const unchecked = [];
  extracted.lines.forEach(line => {
    if (line.itemNames.length) return;
    // A line already accounted for by a requirement row must not appear twice —
    // "Experience managing and developing a team" was both a weak-evidence gap
    // and an "cannot check this" line.
    if (requirements.some(r => r.patterns.some(re => regexMatches(re, { text: line.text })))) return;
    if (languageGaps(line.text, p).length) return;
    if (degreeGap(line.text, p)) return;
    if (ageRequirement(line.text)) return;
    if (yearsIn(line.text)) return;
    if (unchecked.some(u => u.requirement === line.text)) return;
    unchecked.push({
      requirement: line.text,
      tier: jobRequirements.tierOf(line.text),
      reason: 'Stated in the posting, but the system has no field to compare it against — not guessed, not counted as a gap',
    });
  });

  // Score = how much of what this job asks for you can actually evidence,
  // weighted by how much each item matters.
  //
  // The previous formula divided by the number of *extracted* requirements, so
  // a posting where we only recognised two asks scored 100/100 for matching
  // both. Coverage is now the headline, and `coverage` below records how much
  // of the posting we were able to check at all — so a thin reading can no
  // longer masquerade as a strong verdict.
  const strongCount = matches.filter(m => m.type === 'strong').length;
  const listedCount = matches.filter(m => m.type === 'listed').length;
  const hardGaps = gaps.filter(g => g.severity === 'hard').length;
  const softGaps = gaps.filter(g => g.severity === 'soft').length;

  const weightOf = t => (t === 'wishlist' ? 0.4 : t === 'interview' ? 0 : 1);
  const creditOf = m => (m.type === 'strong' ? 1 : m.type === 'listed' ? 0.6 : m.type === 'optional' ? 0.4 : 0);
  let wTotal = 0;
  let wCredit = 0;
  const add = (tier, credit) => {
    const w = weightOf(tier);
    if (!w) return; // interview-only items are shown but never scored
    wTotal += w;
    wCredit += w * credit;
  };
  matches.forEach(m => add(m.tier, creditOf(m)));
  gaps.forEach(g => add(g.tier, 0));
  unknowns.forEach(u => add(u.tier, 0));

  const score = wTotal ? Math.max(0, Math.min(100, Math.round((wCredit / wTotal) * 100))) : 0;
  const judgedRows = matches.length + gaps.length + unknowns.length;
  const allRows = judgedRows + unchecked.length;
  const coverage = allRows ? judgedRows / allRows : 0;

  // A stated hard requirement the profile does not meet caps the headline.
  // Coverage alone would report "83/100" for someone missing a required
  // certification, and a number like that reads as "apply now" no matter what
  // the verdict sentence says.
  let cappedScore = score;
  if (hardGaps > 0) cappedScore = Math.min(cappedScore, Math.max(0, 85 - 20 * hardGaps));
  // Two requirements both met is not a 100/100 profile — it is a posting we
  // could barely read. Never let a thin sample look like a perfect match.
  const thin = judgedRows > 0 && judgedRows < 3;
  if (thin) cappedScore = Math.min(cappedScore, 90);

  let verdict;
  if (!wTotal) {
    verdict = { tone: 'unknown', text: '这份岗位描述里没有可核对的具体要求——换一份写得更具体的 JD，或者手动对照岗位要求看看。' };
  } else if (unknowns.length > judgedRows / 2) {
    // Only when MORE THAN half the requirements cannot be judged is the whole
    // verdict unreliable. A single missing field (e.g. age) must not override
    // an otherwise strong match — it is reported separately below instead.
    verdict = { tone: 'unknown', text: `你的档案信息不足，有 ${unknowns.length} 项无法判断——请先补全档案，结论才可靠。` };
  } else if (hardGaps > 0) {
    verdict = { tone: 'caution', text: `有 ${hardGaps} 处硬性条件不满足，投之前需要先确认——这类缺口可能直接让你被筛掉。` };
  } else if (coverage < 0.6) {
    verdict = { tone: 'mixed', text: `岗位描述里有 ${unchecked.length} 项无法自动核对，能核对的只有 ${judgedRows} 项——结论只覆盖了一部分要求，请自行确认其余几条。` };
  } else if (cappedScore >= 70) {
    verdict = { tone: 'good', text: '整体很匹配，值得投——你的核心经验与这份工作高度对口。' };
  } else if (cappedScore >= 45) {
    verdict = { tone: 'mixed', text: '部分匹配，可以投——但你需要在申请前补强几处证据。' };
  } else {
    verdict = { tone: 'poor', text: '匹配度偏低——这份工作与你档案里的经历差距较大，建议谨慎。' };
  }
  if (unknowns.length && !verdict.text.includes('无法判断')) {
    verdict.text += ` 另有 ${unknowns.length} 项因档案资料不足无法判断，见下方说明。`;
  }
  if (thin) {
    verdict.text += ` 这份岗位描述里能自动核对的要求只有 ${judgedRows} 项，结论仅供参考。`;
  }

  return {
    // No requirement to score is not a zero score — it is "nothing to score".
    // Returning null lets the UI show "—" instead of a misleading 0/100.
    score: wTotal ? cappedScore : null, verdict,
    matches, gaps, unknowns, unchecked,
    // How much of the posting we could actually check. The UI shows this next
    // to the score so a high number on a thin reading cannot mislead.
    coverage: { judged: judgedRows, total: allRows, ratio: Math.round(coverage * 100) },
    matchedKeywords: matchedKeywords.slice(0, 12), missingKeywords: missingKeywords.slice(0, 12),
    counts: { strong: strongCount, listed: listedCount, hard: hardGaps, soft: softGaps, unknown: unknowns.length, unchecked: unchecked.length, requirements: allRows },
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
