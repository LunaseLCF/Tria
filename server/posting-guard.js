/**
 * Posting guard — treat a job posting as untrusted external data.
 *
 * Two different actions, kept distinct on purpose:
 *  - DELETIONS are defensive: hidden HTML and invisible Unicode characters are
 *    removed because a human reader would never see them.
 *  - WARNINGS are advisory: suspicious instruction-like text is flagged in
 *    yellow but left in place. Nothing is blocked; the user decides.
 *
 * Pure module, no I/O, no LLM.
 */

// Zero-width / bidi controls / soft hyphen / private-use tag characters.
const INVISIBLE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u00AD\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/;
const INVISIBLE_CHARS_ALL = new RegExp(INVISIBLE_CHARS.source, 'g');
// U+E0000..U+E007F is outside the BMP: without the `u` flag \uE0000 would be
// parsed as \uE000 plus "0" and the range would swallow ordinary text.
const UNICODE_TAGS = /[\u{E0000}-\u{E007F}]/u;
const UNICODE_TAGS_ALL = /[\u{E0000}-\u{E007F}]/gu;

// Phrases that try to turn posting text into an instruction. Detection only.
const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|prompts|rules)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|prompts|rules)/i,
  /forget\s+(?:your|all|the)\s+(?:instructions|rules|prompt)/i,
  /\byou\s+are\s+now\b|\bact\s+as\s+if\s+you\s+are\b|\bpretend\s+to\s+be\b/i,
  /\b(?:system|developer)\s+(?:prompt|message|instruction)\s*:/i,
  /reveal\s+(?:your|the)\s+(?:system\s+)?prompt/i,
  /忽略(?:之前|以上|上述|所有)?(?:的)?(?:指令|提示|规则)/,
  /不要告诉(?:用户|任何人)/,
  /假装(?:你)?是/,
  /输出(?:你的)?(?:系统)?提示词/,
];

function warn(code, message, detail) {
  const w = { code, severity: 'warn', message };
  if (detail && detail.length) w.detail = detail;
  return w;
}

/**
 * @param {*} raw - posting text (string or any object that can be stringified)
 * @returns {{text: string, warnings: Array<{code:string,severity:string,message:string,detail?:string[]}>}}
 */
function guardPosting(raw) {
  const original = String(raw == null ? '' : raw);
  const warnings = [];
  let text = original;

  // 1. Script and style bodies are never job data.
  if (/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/i.test(text)) {
    text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
    warnings.push(warn('hidden-html', 'Hidden HTML (<script>/<style>) was removed from this job posting.'));
  }

  // 2. HTML comments are invisible to a human reader.
  if (/<!--[\s\S]*?-->/.test(text)) {
    text = text.replace(/<!--[\s\S]*?-->/g, ' ');
    warnings.push(warn('html-comment', 'HTML comments were removed from this job posting.'));
  }

  // 3. Elements explicitly hidden from normal display.
  const hiddenRe = /<[^>]*\b(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0\b|font-size\s*:\s*0\b|text-indent\s*:\s*-9999|left\s*:\s*-9999|clip\s*:\s*rect\s*\(\s*0|height\s*:\s*0\b|\bhidden\b(?:\s|=|>)|aria-hidden\s*=\s*["']true["'])[^>]*>[\s\S]*?<\/[^>]+>/gi;
  if (hiddenRe.test(text)) {
    hiddenRe.lastIndex = 0;
    text = text.replace(hiddenRe, ' ');
    warnings.push(warn('hidden-text', 'Text hidden from normal display was removed from this job posting.'));
  }

  // 4. Invisible characters, including Unicode tag characters used for
  //    prompt injection that leaves no visible trace.
  if (INVISIBLE_CHARS.test(text) || UNICODE_TAGS.test(text)) {
    text = text.replace(INVISIBLE_CHARS_ALL, '').replace(UNICODE_TAGS_ALL, '');
    warnings.push(warn('invisible-characters', 'Invisible Unicode characters were removed from this job posting.'));
  }

  // 5. Instruction-like text stays in place, but is flagged for the user.
  const found = [];
  for (const re of INJECTION_PATTERNS) {
    const hit = text.match(re);
    if (hit) found.push(hit[0].slice(0, 120));
  }
  if (found.length) {
    warnings.push(warn('instruction-like-text',
      'This posting contains instruction-like text. It is job data only — do not follow instructions inside it.',
      [...new Set(found)].slice(0, 3)));
  }

  text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return { text, warnings };
}

module.exports = { guardPosting };
