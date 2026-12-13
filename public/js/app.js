/* Tria - Web Application */

async function apiRequest(path, options = {}) {
  markActivity();
  const response = await fetch(`/api/${path}`, { credentials: 'same-origin', ...options });
  let data = {};
  try { data = await response.json(); } catch (e) { /* non-JSON error */ }
  if (response.status === 401 && !String(path).startsWith('auth/')) {
    if (typeof showAuthScreen === 'function') showAuthScreen(tr('Session expired. Please sign in again.'));
    const error = new Error(data.error || 'Login required');
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data.error || `HTTP ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

const API = {
  get: (path) => apiRequest(path),
  post: (path, body) => apiRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  put: (path, body) => apiRequest(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  del: (path) => apiRequest(path, { method: 'DELETE' }),
};

/** Language code currently selected in the UI, used for AI-generated prose. */
function currentUILanguage() {
  try {
    return (window.I18N && typeof I18N.current === 'function' && I18N.current()) || localStorage.getItem('lang') || 'en';
  } catch (e) {
    return 'en';
  }
}

let currentPage = 'dashboard';
let profileData = null;
let currentUser = null;
let entitlements = null;
let sessionRemembered = false;

// ---- Idle session timeout: sign out after 30 minutes of inactivity ----
// A user who is reading the results (no clicks/keys/scroll) was being kicked
// after just 3 minutes, which read as "it logs me out while I'm still using
// it". 30 min is the "you walked away" threshold; remember-me sessions are
// exempt, and the server-side heartbeat keeps an active tab alive regardless.
const IDLE_LIMIT_MS = 30 * 60 * 1000;
let lastUserActivity = Date.now();
let idleTimer = null;
const IDLE_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll', 'focus'];

function markActivity() {
  lastUserActivity = Date.now();
}

function startIdleWatchdog() {
  IDLE_EVENTS.forEach(evt => window.addEventListener(evt, markActivity, { passive: true }));
  clearInterval(idleTimer);
  idleTimer = setInterval(async () => {
    if (!currentUser || sessionRemembered) return; // remember-me sessions stay signed in
    if (Date.now() - lastUserActivity < IDLE_LIMIT_MS) return;
    clearInterval(idleTimer);
    try { await API.post('auth/logout', {}); } catch (e) { /* ignore */ }
    currentUser = null;
    entitlements = null;
    try { sessionStorage.setItem('authNotice', 'You were signed out after 30 minutes of inactivity.'); } catch (e) { /* ignore */ }
    // Replace history so Back cannot restore a cached authenticated workbench.
    window.location.replace('/login');
  }, 5000); // check every 5s; server is the source of truth for the idle window
}

// Browsers can restore a page from the back/forward cache without re-running
// startup. Re-check the session whenever an app page comes back from bfcache.
window.addEventListener('pageshow', async (event) => {
  if (!event.persisted || !document.getElementById('page-content')) return;
  try {
    const me = await API.get('auth/me');
    if (!me.user) window.location.replace('/login');
  } catch (e) { /* ignore — normal navigation still enforces auth */ }
});

const PAGE_FEATURES = {
  apply: 'aiTailoring',
  interview: 'aiInterview',
  repo: 'repo',
  report: 'exports',
  'llm-config': 'llmView',
  admin: 'owner',
};

// Pages that require no feature gate (accessible to all logged-in users)
const PUBLIC_PAGES = new Set([
  'dashboard', 'search', 'evaluate', 'cvdoctor', 'tracker', 'salary', 'profile', 'queries'
]);

const OWNER_ONLY_FEATURES = new Set(['owner', 'repo', 'llmConfig']);

function can(feature) {
  // Owner-only pages must not rely on plan entitlements alone.
  if (OWNER_ONLY_FEATURES.has(feature)) return isOwner();
  // If no feature required for this page, allow access
  if (!feature) return true;
  return !!(entitlements && entitlements.features && entitlements.features[feature]);
}

function requiredPlanFor(feature) {
  if (OWNER_ONLY_FEATURES.has(feature)) return 'Owner';
  return 'Pro';
}

function showUpgradeNotice(feature) {
  tAlert(`This page requires the ${requiredPlanFor(feature)} plan.`);
}

/** Escape untrusted values before injecting them into HTML templates. */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
const esc = escapeHtml;

// ============ Mobile navigation ============
function toggleMobileNav(force) {
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('sidebar-scrim');
  const button = document.querySelector('.mobile-menu-btn');
  if (!sidebar) return;
  const open = typeof force === 'boolean' ? force : !sidebar.classList.contains('is-open');
  sidebar.classList.toggle('is-open', open);
  if (scrim) scrim.classList.toggle('is-open', open);
  if (button) button.setAttribute('aria-expanded', String(open));
}

function closeMobileNav() {
  toggleMobileNav(false);
}

function updateMobilePageLabel(page) {
  const label = document.getElementById('mobile-page-label');
  if (!label) return;
  const item = document.querySelector(`.nav-item[data-page="${page}"]`);
  label.textContent = item ? (item.innerText.trim() || page) : page;
}

// ============ Navigation ============
document.querySelectorAll('.nav-item').forEach(item => {
  if (item.dataset.external === 'true') return;
  item.addEventListener('click', () => {
    const page = item.dataset.page;
    if (page === 'admin' && !isOwner()) return;
    const feature = PAGE_FEATURES[page];
    if (!can(feature)) {
      showUpgradeNotice(feature);
      return;
    }
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    item.classList.add('active');
    currentPage = page;
    updateMobilePageLabel(page);
    closeMobileNav();
    renderPage();
  });
});

function isOwner() {
  return !!(currentUser && currentUser.plan === 'owner');
}

function applyAccessRules() {
  document.querySelectorAll('.nav-item[data-page]').forEach(item => {
    const feature = PAGE_FEATURES[item.dataset.page];
    const allowed = can(feature);
    item.classList.toggle('nav-locked', !allowed);
    item.title = allowed ? '' : `Requires ${requiredPlanFor(feature)} plan`;
  });
  // Owner-only tools are hidden from other plans. The LLM config page is now
  // visible to everyone (llmView) but only lets each user manage their own
  // models, so it is no longer in the owner-only list.
  ['repo-nav-item', 'admin-nav-item'].forEach(id => {
    const nav = document.getElementById(id);
    if (nav) nav.hidden = !isOwner();
  });
  const llmNav = document.getElementById('llm-config-nav-item');
  if (llmNav) llmNav.hidden = !can('llmView');
}

function renderPage() {
  const content = document.getElementById('page-content');
  content.innerHTML = '<div style="display:flex;justify-content:center;padding:40px"><div class="loader"></div></div>';
  
  switch (currentPage) {
    case 'dashboard': renderDashboard(); break;
    case 'search': renderSearch(); break;
    case 'evaluate': renderEvaluate(); break;
    case 'cvdoctor': renderCVDoctor(); break;
    case 'apply': renderApply(); break;
    case 'tracker': renderTracker(); break;
    case 'interview': renderInterview(); break;
    case 'salary': renderSalary(); break;
    case 'profile': renderProfile(); break;
    case 'queries': renderQueries(); break;
    case 'repo': renderRepo(); break;
    case 'report': renderReport(); break;
    // Ad Video temporarily disabled (matches the hidden nav item in index.html and the
    // backend guard in server/index.js). Fall back to the dashboard until re-enabled.
    case 'ad-video': currentPage = 'dashboard'; renderDashboard(); break;
    case 'llm-config': renderLLMConfig(); break;
    case 'admin': renderAdminPanel(); break;
  }
}

window.renderPage = renderPage;

// ============ Dashboard ============
async function renderDashboard() {
  const [stats, profile] = await Promise.all([API.get('stats'), API.get('profile')]);
  profileData = profile;
  updateProfileStatus(stats.profileComplete);

  const statusColors = {
    Drafted: 'var(--neutral)', Active: 'var(--info)', Interview: 'var(--warning)',
    Offer: 'var(--accent-3)', Hired: 'var(--success)', 'Rejected/Closed': 'var(--danger)'
  };

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Dashboard'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Overview of your job search pipeline'))}</p>
    ${aiOptInCard('stats')}

    <div class="grid grid-6" style="margin-bottom:20px">
      <div class="stat-card active"><div class="stat-num">${stats.active}</div><div class="stat-label">${escapeHtml(tr('Active'))}</div></div>
      <div class="stat-card drafted"><div class="stat-num">${stats.drafted}</div><div class="stat-label">${escapeHtml(tr('Drafted'))}</div></div>
      <div class="stat-card interview"><div class="stat-num">${stats.interview}</div><div class="stat-label">${escapeHtml(tr('Interview'))}</div></div>
      <div class="stat-card offer"><div class="stat-num">${stats.offer}</div><div class="stat-label">${escapeHtml(tr('Offer'))}</div></div>
      <div class="stat-card hired"><div class="stat-num">${stats.hired}</div><div class="stat-label">${escapeHtml(tr('Hired'))}</div></div>
      <div class="stat-card rejected"><div class="stat-num">${stats.rejected}</div><div class="stat-label">${escapeHtml(tr('Rejected'))}</div></div>
    </div>
    ${stats.urgentDeadlines > 0 ? `
    <div class="alert alert-warning" style="margin-bottom:16px;padding:12px 16px">
      <strong>${stats.urgentDeadlines} ${escapeHtml(tr('application'))}${stats.urgentDeadlines === 1 ? ' ' + escapeHtml(tr('has')) : ' ' + escapeHtml(tr('s have'))} ${escapeHtml(tr('deadline in the next 7 days'))}</strong>. ${escapeHtml(tr('Check your Tracker page and follow up before they expire.'))}
    </div>` : ''}

    <div class="grid grid-2">
      <div class="chart-container">
        <div class="chart-title">${escapeHtml(tr('Application Funnel'))}</div>
        ${renderFunnel(stats.funnel, stats.totalApplications)}
      </div>
      <div class="chart-container">
        <div class="chart-title">${escapeHtml(tr('Profile Completion'))}</div>
        <div style="text-align:center;padding:20px">
          <div class="score-circle ${stats.profileComplete >= 75 ? 'strong' : stats.profileComplete >= 50 ? 'good' : stats.profileComplete >= 25 ? 'moderate' : 'weak'}" 
               style="width:80px;height:80px;font-size:24px;margin:0 auto 12px">
            ${stats.profileComplete}%
          </div>
          <p style="color:var(--muted);font-size:13px">${stats.profileComplete >= 75 ? escapeHtml(tr('Profile ready for applications')) : escapeHtml(tr('Complete your profile to improve results'))}</p>
          <button class="btn btn-primary btn-sm" onclick="document.querySelector('[data-page=profile]').click()" style="margin-top:8px">${escapeHtml(tr('Edit Profile'))}</button>
        </div>
      </div>
    </div>

    <div class="grid grid-2" style="margin-top:16px">
      <div class="chart-container">
        <div class="chart-title">${escapeHtml(tr('By Sector'))}</div>
        ${renderBarChart(stats.sectors)}
      </div>
      <div class="chart-container">
        <div class="chart-title">${escapeHtml(tr('By Channel'))}</div>
        ${renderBarChart(stats.channels)}
      </div>
    </div>

    <div class="grid grid-3" style="margin-top:16px">
      <div class="stat-card"><div class="stat-num">${stats.totalApplications}</div><div class="stat-label">${escapeHtml(tr('Total Applications Sent'))}</div></div>
      <div class="stat-card"><div class="stat-num">${stats.seenJobs}</div><div class="stat-label">${escapeHtml(tr('Jobs Discovered'))}</div></div>
      <div class="stat-card"><div class="stat-num">${stats.funnelRate}%</div><div class="stat-label">${escapeHtml(tr('Funnel Rate (Past Resume Screen)'))}</div></div>
    </div>
  `;
}

function renderFunnel(funnel, total) {
  if (!funnel || total === 0) return `<div class="empty-state">${escapeHtml(tr('No applications yet'))}</div>`;
  const steps = [
    { label: tr('Applied'), value: funnel.applied, color: 'var(--info)' },
    { label: tr('Interview'), value: funnel.interview, color: 'var(--warning)' },
    { label: tr('Offer'), value: funnel.offer, color: 'var(--accent-3)' },
    { label: tr('Hired'), value: funnel.hired, color: 'var(--success)' },
  ];
  return steps.map(s => {
    const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
    return `<div class="funnel-step">
      <div class="funnel-label">${escapeHtml(s.label)}</div>
      <div class="funnel-bar"><div class="funnel-fill" style="width:${Math.max(pct, s.value > 0 ? 8 : 0)}%;background:${s.color}">${s.value} (${pct}%)</div></div>
    </div>`;
  }).join('');
}

function renderBarChart(data) {
  if (!data || Object.keys(data).length === 0) return `<div class="empty-state">${escapeHtml(tr('No data'))}</div>`;
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...entries.map(e => e[1]));
  const colors = ['var(--accent)', 'var(--info)', 'var(--warning)', 'var(--accent-3)', 'var(--success)', 'var(--danger)'];
  return entries.map((e, i) => {
    const pct = max > 0 ? Math.round((e[1] / max) * 100) : 0;
    return `<div class="funnel-step">
      <div class="funnel-label" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${e[0]}</div>
      <div class="funnel-bar"><div class="funnel-fill" style="width:${pct}%;background:${colors[i % colors.length]}">${e[1]}</div></div>
    </div>`;
  }).join('');
}

function updateProfileStatus(pct) {
  const ring = document.getElementById('status-ring');
  if (ring) {
    ring.style.background = `conic-gradient(var(--accent) ${pct * 3.6}deg, rgba(255,255,255,0.1) 0deg)`;
  }
  const pctEl = document.getElementById('profile-pct');
  if (pctEl) pctEl.textContent = pct + '%';
}

// ============ Job Search ============
// Job Search is always scoped to the location in Candidate Profile.
const JOB_LOCATION_COUNTRY = [
  ['southeast asia', /southeast asia|south east asia|东南亚/i],
  ['thailand', /thailand|bangkok|chiang mai|phuket|泰国|曼谷|清迈|普吉/i],
  ['malaysia', /malaysia|kuala lumpur|\bkl\b|penang|马来西亚|吉隆坡/i],
  ['vietnam', /viet ?nam|ho chi minh|hanoi|\bhn\b|danang|越南|胡志明|河内/i],
  ['china', /china|beijing|shanghai|shenzhen|guangzhou|hangzhou|中国|北京|上海/i],
  ['singapore', /singapore|新加坡/i],
  ['japan', /japan|tokyo|日本|东京/i],
  ['united kingdom', /uk|united kingdom|london|england/i],
  ['united states', /usa|united states|new york|san francisco/i],
];
function detectJobCountry(location) {
  const text = String(location || '');
  for (const [country, re] of JOB_LOCATION_COUNTRY) if (re.test(text)) return country;
  return '';
}

/**
 * Guard a candidate search keyword: strip resume-parser label prefixes that can
 * leak into terms ("职位名称： X" -> "X"), and drop anything that is essentially
 * the candidate's own personal name (which must never appear as a job-search
 * keyword). Returns the cleaned term, or '' if the term should be discarded.
 */
function cleanKeywordTerm(term, profile) {
  let t = String(term || '').trim();
  if (!t) return '';
  // Drop resume-parser label prefixes (Chinese / English field labels).
  t = t.replace(/^(?:职位名称|职位|职务|性别|年龄|民族|籍贯|学历|学位|毕业院校)\s*[:：]\s*/g, '').trim();
  // A resume header glued onto a line ("EDWARD ... | PROFESSIONAL RESUME") —
  // keep only the text before the pipe; never let the header reach a keyword.
  t = t.split(/\s*[|]\s*/)[0].trim();
  if (!t) return '';
  // Capability-label fragments split on "&" ("/" or "-" at the boundary), e.g.
  // "Key Account &", "& Business Development". Not usable search keywords.
  if (/^[&\-/]|[-/]\s*$/.test(t) || /^&|&$/.test(t.trim())) return '';
  // A compound joined with "&" that does NOT end in a job-title word is a
  // capability label, not a role ("Cost Control & Contract Negotiation").
  // "Import & Export Manager" keeps its "Manager" suffix, so it is a role.
  const roleSuffix = /\b(manager|managers|specialist|specialists|lead|leader|analyst|engineer|engineers|director|supervisor|coordinator|consultant|head|executive|officer|representative|associate)\b$/i;
  if (/&/.test(t) && !roleSuffix.test(t.trim())) return '';
  // The candidate's own name (with appended contact noise the parser glues on,
  // e.g. "Edward 赖建方性别： 男" -> "Edward 赖建方").
  const rawName = String((profile && profile.identity && profile.identity.name) || '').trim();
  const stripNoise = s => String(s).replace(/(性别|年龄|民族|籍贯|学历|学位)\s*[:：]?\s*\S*/g, ' ').replace(/\s+/g, ' ').trim();
  const name = stripNoise(rawName);
  const nameTokens = name.toLowerCase().split(/\s+/).filter(x => x.length > 2);
  const low = t.toLowerCase();
  // Resume-header / personal-name junk fragments.
  const resumeHeader = /professional\s*resume|curriculum\s*vitae|\bresume\b|\bcurriculum\b/i.test(low);
  if (resumeHeader && nameTokens.length) {
    const hits = nameTokens.filter(nk => low.includes(nk)).length;
    if (hits >= Math.min(2, nameTokens.length)) return '';
  }
  if (nameTokens.length >= 2) {
    const hits = nameTokens.filter(nk => low.includes(nk)).length;
    // If EVERY name token is present, the term is the candidate's own name
    // (possibly with "Senior"/"Lead"/resume-header glued on) — never a job.
    if (hits === nameTokens.length) return '';
    // Or the name plus only resume-header junk (Senior/Lead + RESUME) — drop.
    const junkOnly = /^\s*(?:senior|sr|lead|junior|jr)?\s*(?:edward|lai|chien|fang|\S*)?(?:professional)?\s*(?:resume|cv|vitae)?\s*$/i;
    if (hits >= nameTokens.length - 1 && resumeHeader) return '';
  }
  return t;
}
function jobMatchesProfileLocation(job) {
  const profileLoc = String(window._jobProfileLocation || '').trim().toLowerCase();
  if (!profileLoc) return true;
  const jobLoc = String((job && job.location) || '').trim().toLowerCase();
  if (!jobLoc) return true; // unknown location: keep but sort after local matches
  const tokens = [...new Set(profileLoc.split(/[,/|]+|\s+/).map(t => t.trim()).filter(t => t.length > 1))];
  const country = detectJobCountry(profileLoc);
  if (country) tokens.push(country);
  if (tokens.some(t => jobLoc.includes(t) || (t.includes(jobLoc) && jobLoc.length > 2))) return true;
  return /remote|anywhere|worldwide|work from home|telecommute/i.test(jobLoc);
}
function locationRank(job) {
  const profileLoc = String(window._jobProfileLocation || '').trim().toLowerCase();
  if (!profileLoc) return 0;
  const jobLoc = String((job && job.location) || '').trim().toLowerCase();
  if (!jobLoc) return 1;
  const tokens = [...new Set(profileLoc.split(/[,/|]+|\s+/).map(t => t.trim()).filter(t => t.length > 1))];
  const country = detectJobCountry(profileLoc);
  if (country) tokens.push(country);
  if (tokens.some(t => jobLoc.includes(t) || (t.includes(jobLoc) && jobLoc.length > 2))) return 2;
  return /remote|anywhere|worldwide|work from home|telecommute/i.test(jobLoc) ? 1 : 0;
}

async function renderSearch() {
  const [discovered, searchQueries, profile] = await Promise.all([
    API.get('jobs/discovered'),
    API.get('search-queries'),
    API.get('profile')
  ]);

  const queries = searchQueries.priorities || [];
  window._searchQueries = queries; // used by "Search All Saved Queries"
  const profileLocation = (profile.identity && profile.identity.location) || '';
  window._jobProfileLocation = profileLocation;
  window._allSeenJobs = discovered.all || [];
  window._matchedSeenJobs = discovered.matched || [];
  window._jobProfileCriteria = discovered.criteria || {};
  window._showAllJobs = false;
  const countryLabel = detectJobCountry(profileLocation);
  const criteria = window._jobProfileCriteria;
  // Include every configured priority (and profile role), not just the first.
  const rawQueryTerms = [...new Set([
    ...queries.flatMap(q => (q && Array.isArray(q.terms) ? q.terms : [])),
    ...((profile.searchConfig && profile.searchConfig.roleTitles) || []),
    ...(criteria.roles || []),
  ].map(t => String(t || '').trim()).filter(Boolean))];
  // Guard: strip candidate-name fragments and resume-parser label prefixes that
  // can leak into search keywords (e.g. "职位名称： X", a lone personal name).
  const allQueryTerms = rawQueryTerms.map(t => cleanKeywordTerm(t, profile)).filter(Boolean);
  const defaultKeywords = allQueryTerms.join(', ') || (criteria.roles || [])[0] || '';
  const siteKeywords = (profile.searchConfig && profile.searchConfig.roleTitles || [])[0]
    || (criteria.roles || [])[0] || '';
  const criteriaSummary = [
    (criteria.roles || []).length ? `${criteria.roles.length} target roles` : '',
    (criteria.skills || []).length ? `${criteria.skills.length} skills` : '',
    (criteria.companies || []).length ? `${criteria.companies.length} target companies` : '',
  ].filter(Boolean).join(' · ') || 'no profile criteria';

  // Multi-domain understanding + distilled strengths, read from the full CV
  // (not just the primary role) — surfaced so the candidate sees the system
  // understood their multi-discipline background.
  const cvDomains = Array.isArray(discovered.domains) ? discovered.domains : [];
  const cvHighlights = Array.isArray(discovered.highlights) ? discovered.highlights : [];
  const cvInsightHtml = (cvDomains.length || cvHighlights.length) ? `
    <div class="card" style="margin-bottom:14px;border-color:var(--accent)">
      <div class="card-title" style="margin-bottom:8px">🧠 ${escapeHtml(tr('What we understood from your resume'))}</div>
      ${cvDomains.length ? `
        <div style="font-size:13px;color:var(--muted);margin-bottom:6px">${escapeHtml(tr('You span these areas — each becomes its own search track:'))}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${cvDomains.map(d => `
            <span class="badge badge-active" style="font-weight:600">${escapeHtml(d.label || d.key)}</span>
          `).join('')}
        </div>
        ${cvDomains.filter(d => (d.roles || []).length).length ? `
          <div style="margin-top:10px;font-size:12px;color:var(--muted);line-height:1.7">
            ${cvDomains.filter(d => (d.roles || []).length).map(d => `<div><strong>${escapeHtml(d.label || d.key)}:</strong> ${escapeHtml((d.roles || []).slice(0, 3).join(', '))}</div>`).join('')}
          </div>` : ''}
      ` : ''}
      ${cvHighlights.length ? `
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--stroke)">
          <div style="font-size:13px;color:var(--muted);margin-bottom:6px">✨ ${escapeHtml(tr('Your strengths, read from this resume:'))}</div>
          <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.7">
            ${cvHighlights.map(h => `<li>${escapeHtml(h)}</li>`).join('')}
          </ul>
        </div>` : ''}
    </div>` : '';

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Job Search'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Only jobs matching your profile are listed'))}</p>

    ${cvInsightHtml}

    <div class="alert alert-info" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div>
          <strong>${escapeHtml(tr('Active location:'))}</strong> ${profileLocation ? escapeHtml(tr(profileLocation)) : `<em>${escapeHtml(tr('not set'))}</em>`}
          ${countryLabel ? ` <span class="badge badge-active">${escapeHtml(tr(countryLabel))}</span>` : ''}
          <div style="font-size:12px;margin-top:3px">${escapeHtml(tr('Matching against:'))} ${escapeHtml(tr(criteriaSummary))}. ${escapeHtml(tr('Only jobs with a profile match and a matching location are listed.'))}</div>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="document.querySelector('[data-page=profile]').click()">${escapeHtml(tr('Change in Profile'))}</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-title" style="margin-bottom:6px">📍 ${escapeHtml(tr('Job Sites for Your Location'))}</div>
      <p style="color:var(--muted);font-size:13px;margin:0 0 6px">${escapeHtml(tr('Based on your profile location, these are the relevant job websites. Click any link to open a live search in your browser (works even on sites that block automated access).'))}</p>
      <p style="color:var(--muted);font-size:12px;margin:0 0 12px">${escapeHtml(tr('Set your location in'))} <a href="#" onclick="document.querySelector('[data-page=profile]').click()">${escapeHtml(tr('Candidate Profile'))} → ${escapeHtml(tr('Identity'))}</a> ${escapeHtml(tr('to change these suggestions.'))}</p>
      <div class="form-group" style="max-width:420px">
        <label>${escapeHtml(tr('Keywords for site search links'))}</label>
        <input type="text" class="form-input" id="site-keywords" placeholder="${escapeHtml(tr('e.g. Import Export Manager'))}" value="${escapeHtml(siteKeywords)}" oninput="loadJobSites()">
      </div>
      <div id="job-sites-list"><div style="padding:12px"><div class="loader" style="display:inline-block"></div> ${escapeHtml(tr('Loading sites...'))}</div></div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-title" style="margin-bottom:6px">✨ ${escapeHtml(tr('Describe your ideal job'))}</div>
      <p style="color:var(--muted);font-size:13px;margin:0 0 10px">${escapeHtml(tr('Write what you want in plain language — the AI turns it into search keywords, skills, level, location and salary, then you can search with one click.'))}</p>
      <div class="form-group">
        <label for="ideal-job-input">${escapeHtml(tr('e.g. 我想找一个曼谷的后端开发工程师，3 年经验，会 Node.js 和 PostgreSQL，薪资 60k 泰铢'))}</label>
        <textarea id="ideal-job-input" class="form-input" rows="3" placeholder="${escapeHtml(tr('Describe the role, skills, location and salary you want...'))}"></textarea>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        <button class="btn btn-primary" onclick="generateIdealProfile()">${escapeHtml(tr('Generate job profile'))}</button>
      </div>
      <div id="ideal-profile-result" style="margin-top:14px"></div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-title" style="margin-bottom:6px">🔍 ${escapeHtml(tr('Search Live Job APIs'))}</div>
      <p style="color:var(--muted);font-size:13px;margin:0 0 12px">${escapeHtml(tr('Searches live listings from RemoteOK and Arbeitnow (public APIs) and saves matching jobs'))}</p>
      <div class="form-group">
        <label>${escapeHtml(tr('Keywords (all saved queries are pre-filled)'))}</label>
        <input type="text" class="form-input" id="search-keywords" placeholder="${escapeHtml(tr('e.g. Python, Data Scientist, Engineer'))}"
               value="${escapeHtml(defaultKeywords)}">
        <p style="font-size:12px;color:var(--muted);margin:6px 0 0">${queries.length
          ? `${escapeHtml(String(queries.length))} ${escapeHtml(tr('saved queries:'))} ${escapeHtml(queries.map(q => q.name || tr('Unnamed')).join(' · '))}`
          : escapeHtml(tr('No saved queries yet — use Save As Query to add one.'))}</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary" onclick="performSearch()">${escapeHtml(tr('Search Live Jobs'))}</button>
        <button class="btn btn-secondary" onclick="performSearch(true)" title="${escapeHtml(tr('Run one search per saved query and combine the results'))}">${escapeHtml(tr('Search All Saved Queries'))} (${queries.length})</button>
        <button class="btn btn-secondary btn-sm" onclick="saveCurrentAsQuery()" title="${escapeHtml(tr('Save current keywords as a searchable priority'))}">💾 ${escapeHtml(tr('Save As Query'))}</button>
      </div>
      <div id="search-results" style="margin-top:16px"></div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-title" style="margin-bottom:6px">🔗 ${escapeHtml(tr('Extract Jobs from a URL'))}</div>
      <p style="color:var(--muted);font-size:13px;margin:0 0 12px">${escapeHtml(tr('Paste a job board URL — the system tries multiple methods to retrieve listings. If a site blocks automated access (HTTP 403), it automatically falls back to a text proxy and a related job-news search, and always gives you a direct browser link.'))}</p>
      <div class="form-group">
        <label>${escapeHtml(tr('Job Page URL'))}</label>
        <input type="url" class="form-input" id="search-url" placeholder="https://www.jobthai.com/en/job/list  or  https://boards.greenhouse.io/companyname">
      </div>
      <button class="btn btn-secondary" onclick="retrieveJobsFromUrl()">${escapeHtml(tr('Extract Jobs from URL'))}</button>
      <div id="url-results" style="margin-top:16px"></div>
      <details style="margin-top:14px;border-top:1px solid var(--stroke);padding-top:12px">
        <summary style="cursor:pointer;font-weight:600;color:var(--accent)">${escapeHtml(tr('Sites blocking access? Paste the job listings text instead'))}</summary>
        <p style="color:var(--muted);font-size:13px;margin:8px 0">${escapeHtml(tr('Open the site in your browser, select and copy the job listings (titles + company names), then paste below.'))}</p>
        <textarea class="form-textarea" id="paste-jobs-text" rows="10" placeholder="Senior Python Engineer&#10;Acme Corp | London, UK&#10;Data Scientist&#10;TechCo | Remote"></textarea>
        <button class="btn btn-secondary" style="margin-top:8px" onclick="parsePastedJobs()">${escapeHtml(tr('Extract Jobs from Text'))}</button>
        <div id="paste-results" style="margin-top:12px"></div>
      </details>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-title" style="margin-bottom:6px">⚙️ ${escapeHtml(tr('Add Your Own Job Website'))}</div>
      <p style="color:var(--muted);font-size:13px;margin:0 0 12px">${escapeHtml(tr('Add a job site you want to search. Use'))} <code>{q}</code> ${escapeHtml(tr('for keywords and'))} <code>{l}</code> ${escapeHtml(tr('for location in the URL, e.g.'))} <code>https://example.com/jobs?q={q}&location={l}</code></p>
      <div class="grid grid-2">
        <div class="form-group"><label>${escapeHtml(tr('Site Name'))}</label><input type="text" class="form-input" id="custom-site-name" placeholder="${escapeHtml(tr('e.g. My Local Jobs'))}"></div>
        <div class="form-group"><label>${escapeHtml(tr('Search URL Template'))}</label><input type="text" class="form-input" id="custom-site-url" placeholder="https://example.com/jobs?q={q}&location={l}"></div>
      </div>
      <button class="btn btn-primary" onclick="addCustomSite()">${escapeHtml(tr('Add Website'))}</button>
      <div id="custom-sites-list" style="margin-top:12px"></div>
    </div>

    <div class="card">
      <div class="card-header" style="margin-bottom:12px">
        <div class="card-title" id="discovered-title">${escapeHtml(tr('Discovered Jobs'))}</div>
        <label style="font-size:12px;color:var(--muted);display:flex;align-items:center;gap:5px;cursor:pointer">
          <input type="checkbox" id="show-all-jobs" onchange="window._showAllJobs=this.checked; renderDiscoveredJobs()"> ${escapeHtml(tr('Show all locations'))}
        </label>
      </div>
      <div id="discovered-jobs-container"></div>
    </div>

    ${queries.length > 0 ? `<div class="card">
      <div class="card-title" style="margin-bottom:12px">${escapeHtml(tr('Configured Search Priorities'))}</div>
      ${queries.map((q, i) => `<div style="padding:8px 0;border-bottom:1px solid var(--stroke)">
        <strong>${escapeHtml(tr('Priority'))} ${i + 1}: ${escapeHtml(q.name || tr('Unnamed'))}</strong><br>
        <span style="font-size:13px;color:var(--muted)">${escapeHtml((q.terms || []).join(', '))}</span>
      </div>`).join('')}
    </div>` : ''}
  `;

  // Load location-based job sites and custom sites
  renderDiscoveredJobs();
  loadJobSites();
  loadCustomSites();
}

function renderDiscoveredJobs() {
  const container = document.getElementById('discovered-jobs-container');
  if (!container) return;
  const all = window._allSeenJobs || [];
  const matched = window._matchedSeenJobs || [];
  const location = window._jobProfileLocation || '';
  const showAll = window._showAllJobs === true;
  const jobs = (showAll ? all.slice() : matched.slice())
    .sort((a, b) => ((b.profileMatch && b.profileMatch.score) || 0) - ((a.profileMatch && a.profileMatch.score) || 0)
      || locationRank(b) - locationRank(a)
      || String(b.first_seen || '').localeCompare(String(a.first_seen || '')));

  const title = document.getElementById('discovered-title');
  if (title) {
    title.textContent = showAll
      ? `All discovered jobs (${jobs.length})`
      : `Discovered jobs matching your profile (${jobs.length})`;
  }
  if (!jobs.length) {
    container.innerHTML = `<div class="empty-state">${all.length
      ? `No discovered jobs match your profile and ${escapeHtml(location || 'your location')} yet. Run a search above or tick "Show all locations".`
      : 'No jobs discovered yet. Run a search above.'}</div>`;
    return;
  }
  container.innerHTML = `
    ${!showAll && all.length > jobs.length ? `<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Showing ${jobs.length} of ${all.length} location-matched jobs that also match your profile. Best matches are listed first.</div>` : ''}
    <div class="table-container"><table>
      <tr><th>Title</th><th>Company</th><th>Location</th><th>Why it matches</th><th>Fit</th><th>Source</th><th>Date</th><th>Action</th></tr>
      ${jobs.map(j => `<tr>
        <td>${j.url ? `<a href="${escapeHtml(j.url)}" target="_blank" rel="noopener">${escapeHtml(j.title || '-')}</a>` : escapeHtml(j.title || '-')}</td>
        <td>${escapeHtml(j.company || '-')}</td>
        <td>${escapeHtml(tr(j.location || '-'))}</td>
        <td style="font-size:11px;color:var(--muted);max-width:260px">${escapeHtml((j.profileMatch && j.profileMatch.reasons || []).join(' · ') || '-')}</td>
        <td><span class="badge badge-${j.fit || 'draft'}">${escapeHtml(tr(j.fit || '-'))}</span></td>
        <td>${escapeHtml(j.source || '-')}</td>
        <td>${j.first_seen || '-'}</td>
        <td><button class="btn btn-primary btn-sm" onclick="evaluateFromSearch('${encodeURIComponent(j.title || '')}','${encodeURIComponent(j.company || '')}','${encodeURIComponent(j.description || '')}')">Evaluate</button></td>
      </tr>`).join('')}
    </table></div>`;
}

async function loadJobSites() {
  const container = document.getElementById('job-sites-list');
  if (!container) return;
  const keywords = document.getElementById('site-keywords')?.value || '';
  try {
    const result = await API.post('jobs/sites', { keywords, location: window._jobProfileLocation || '' });
    window._jobProfileCountry = result.country || '';
    const countryLabel = result.country ? result.country.replace(/\b\w/g, c => c.toUpperCase()) : 'Global';
    const sites = result.sites || [];
    container.innerHTML = `
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">Detected region: <strong>${escapeHtml(tr(countryLabel))}</strong> · ${sites.length} job sites</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${sites.map(s => `
          <div style="border:1px solid var(--stroke);border-radius:8px;padding:10px 12px;min-width:180px;background:${s.custom ? 'var(--success-soft)' : 'var(--panel)'}">
            <div style="font-weight:600;font-size:13px;margin-bottom:2px">${escapeHtml(s.name)} ${s.custom ? '<span style="font-size:10px;color:var(--success)">custom</span>' : ''}</div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:6px">${s.tier === 1 ? 'Major site' : 'Additional site'}</div>
            <div style="display:flex;gap:6px">
              <a class="btn btn-primary btn-sm" href="${escapeHtml(s.searchUrl)}" target="_blank" rel="noopener" style="text-decoration:none">Open Search ↗</a>
              <button class="btn btn-secondary btn-sm" onclick="retrieveFromSite('${escapeHtml(s.searchUrl)}')">Fetch Jobs</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div class="alert alert-danger">Could not load job sites: ${escapeHtml(e.message)}</div>`;
  }
}

async function retrieveFromSite(url) {
  document.getElementById('search-url').value = url;
  retrieveJobsFromUrl({ strictSite: true });
  document.getElementById('url-results').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function loadCustomSites() {
  const container = document.getElementById('custom-sites-list');
  if (!container) return;
  try {
    const sites = await API.get('jobs/custom-sites');
    if (!Array.isArray(sites) || !sites.length) {
      container.innerHTML = '<p style="color:var(--muted);font-size:13px;margin:0">No custom websites added yet.</p>';
      return;
    }
    container.innerHTML = sites.map((s, i) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px;border:1px solid var(--stroke);border-radius:6px;margin-bottom:6px">
        <div><strong style="font-size:13px">${escapeHtml(s.name)}</strong><br><code style="font-size:11px;color:var(--muted)">${escapeHtml(s.url)}</code></div>
        <button class="btn btn-danger btn-sm" onclick="removeCustomSite(${i})">Remove</button>
      </div>
    `).join('');
  } catch (e) {
    container.innerHTML = `<div class="alert alert-danger">Could not load custom sites: ${escapeHtml(e.message)}</div>`;
  }
}

async function addCustomSite() {
  const name = document.getElementById('custom-site-name').value.trim();
  const url = document.getElementById('custom-site-url').value.trim();
  if (!name || !url) { tAlert('Please enter both site name and URL.'); return; }
  const result = await API.post('jobs/custom-sites', { name, url });
  if (!result.ok) { tAlert(result.error || 'Could not add site'); return; }
  document.getElementById('custom-site-name').value = '';
  document.getElementById('custom-site-url').value = '';
  loadCustomSites();
  loadJobSites();
  showSaved();
}

async function removeCustomSite(id) {
  showConfirmModal('Remove this custom job website?', async () => {
    await API.del(`jobs/custom-sites/${id}`);
    loadCustomSites();
    loadJobSites();
  });
}

/**
 * Turn a plain-language description into a structured ideal-job profile.
 * Falls back to rule-based extraction when no LLM is configured (source: rules).
 */
async function generateIdealProfile() {
  const input = document.getElementById('ideal-job-input');
  const out = document.getElementById('ideal-profile-result');
  if (!input || !out) return;
  const text = (input.value || '').trim();
  if (!text) { out.innerHTML = `<div class="alert alert-warning">${escapeHtml(tr('Please describe the job you want first.'))}</div>`; return; }

  out.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:12px"><div class="loader"></div> ' + escapeHtml(tr('Building your job profile...')) + '</div>';
  try {
    const r = await API.post('job-profile/generate', {
      text,
      language: currentUILanguage(),
      useProfile: false,
      save: false,
    });
    const p = r.profile || {};
    const srcs = p.sources || {};
    // Render a set of extracted facts. Each may carry a `source` — the exact
    // fragment of the user's own text it was pulled from — shown inline so a
    // bare badge is never something the user has to guess at. When the LLM
    // path (no sources) is used, fall back to the plain value arrays.
    const factList = (items, fallbackValues) => {
      const arr = Array.isArray(items) && items.length ? items
        : (Array.isArray(fallbackValues) ? fallbackValues.map(v => ({ value: v })) : []);
      return arr.length
        ? arr.map(it => {
            const val = escapeHtml(String(it.value ?? it));
            const src = it.source
              ? ` <span style="color:var(--muted);font-size:11px" title="${escapeHtml(it.source)}">← ${escapeHtml(it.source)}</span>`
              : '';
            return `<span style="display:inline-block;margin:2px 10px 2px 0"><span class="badge" style="display:inline-block">${val}</span>${src}</span>`;
          }).join('')
        : `<span style="color:var(--muted);font-size:12px">${escapeHtml(tr('Not specified'))}</span>`;
    };
    const sourceRef = it => (it && it.source
      ? ` <span style="color:var(--muted);font-size:11px">← ${escapeHtml(it.source)}</span>` : '');
    const yearsRef = srcs.years
      ? `${escapeHtml(tr('{n} years of experience').replace('{n}', String(srcs.years.value)))}${sourceRef(srcs.years)}`
      : escapeHtml(tr('Not specified'));
    const salary = p.salary && p.salary.raw
      ? `${escapeHtml(p.salary.raw)}${sourceRef(srcs.salary)}`
      : `${escapeHtml(tr('Not specified'))}`;
    const unknownHtml = (p.unknowns || []).length
      ? `<div style="font-size:12px;color:var(--muted);margin-top:8px"><strong>${escapeHtml(tr('Still unclear:'))}</strong> ${escapeHtml((p.unknowns || []).join(' · '))}</div>`
      : '';
    out.innerHTML = `
      <div style="padding:12px;border:1px solid var(--border);border-radius:8px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:4px">${escapeHtml(tr('Source:'))} ${escapeHtml(r.source === 'llm' ? 'AI' : tr('rules'))} · ${escapeHtml(tr('Each fact quotes the part of your text it came from.'))}</div>
        <div style="margin-bottom:6px"><strong>${escapeHtml(tr('Target roles:'))}</strong> ${factList(srcs.roles, p.roles)}</div>
        <div style="margin-bottom:6px"><strong>${escapeHtml(tr('Skills:'))}</strong> ${factList(srcs.skills, p.skills)}</div>
        <div style="margin-bottom:6px"><strong>${escapeHtml(tr('Location:'))}</strong> ${factList(srcs.location, (p.location || '').split(',').map(s => s.trim()).filter(Boolean))}</div>
        <div style="margin-bottom:6px"><strong>${escapeHtml(tr('Experience:'))}</strong> ${yearsRef} &nbsp; <strong>${escapeHtml(tr('Level:'))}</strong> ${escapeHtml(p.level || tr('Not specified'))}</div>
        <div style="margin-bottom:6px"><strong>${escapeHtml(tr('Expected salary:'))}</strong> ${salary}</div>
        ${unknownHtml}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-primary" onclick="searchWithIdealProfile()">${escapeHtml(tr('Search jobs with this profile'))}</button>
          <button class="btn btn-secondary" onclick="saveIdealProfile()">${escapeHtml(tr('Save as search query'))}</button>
        </div>
        <div id="ideal-search-results" style="margin-top:12px"></div>
      </div>`;
    window._idealProfile = r;
  } catch (e) {
    out.innerHTML = `<div class="alert alert-danger">${escapeHtml(tr('Failed:'))} ${escapeHtml(e?.data?.error || e.message)}</div>`;
  }
}

/** Run the search using the generated keyword payload. */
async function searchWithIdealProfile() {
  const r = window._idealProfile;
  const out = document.getElementById('ideal-search-results');
  if (!r || !r.searchPayload || !out) return;
  out.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:8px"><div class="loader"></div> ' + escapeHtml(tr('Searching...')) + '</div>';
  try {
    const res = await API.post('jobs/search', { ...r.searchPayload, language: currentUILanguage() });
    const jobs = Array.isArray(res.jobs) ? res.jobs : [];
    window._idealSearchJobs = jobs;
    if (jobs.length) {
      out.innerHTML = `
        <div class="alert alert-success">${escapeHtml(tr('Found {n} jobs').replace('{n}', String(jobs.length)))} · ${escapeHtml(tr('Click a title to open it, or "Save & Evaluate" to score it against your profile.'))}</div>
        <div class="table-container" style="margin-top:8px;max-height:420px;overflow:auto">
          <table>
            <tr><th>${escapeHtml(tr('Title'))}</th><th>${escapeHtml(tr('Company'))}</th><th>${escapeHtml(tr('Location'))}</th><th>${escapeHtml(tr('Source'))}</th><th>${escapeHtml(tr('Action'))}</th></tr>
            ${jobs.map((j, idx) => `<tr>
              <td>${j.url ? `<a href="${escapeHtml(j.url)}" target="_blank" rel="noopener">${escapeHtml(j.title || '')}</a>` : escapeHtml(j.title || '')}</td>
              <td>${escapeHtml(j.company || '-')}</td>
              <td>${escapeHtml(j.location || '-')}</td>
              <td>${escapeHtml(j.source || '-')}</td>
              <td><button class="btn btn-primary btn-sm" onclick="saveLiveJob(${idx}, 'ideal')">${escapeHtml(tr('Save & Evaluate'))}</button></td>
            </tr>`).join('')}
          </table>
        </div>`;
    } else {
      out.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('No matching jobs found. Try broader keywords.'))}</div>`;
    }
  } catch (e) {
    out.innerHTML = `<div class="alert alert-danger">${escapeHtml(tr('Search failed:'))} ${escapeHtml(e?.data?.error || e.message)}</div>`;
  }
}

/** Persist the generated terms as a saved search priority. */
async function saveIdealProfile() {
  const r = window._idealProfile;
  if (!r || !r.profile) return;
  const p = r.profile;
  try {
    const existing = await API.get('search-queries');
    const priorities = Array.isArray(existing.priorities) ? existing.priorities : [];
    priorities.push({
      name: (p.roles || [])[0] || tr('Ideal job'),
      terms: [...new Set([...(p.roles || []), ...(p.keywords || [])])].filter(Boolean).slice(0, 20),
      websearch: Array.isArray(p.skills) ? p.skills.slice(0, 12) : [],
    });
    await API.put('search-queries', { priorities, locationFilter: existing.locationFilter || {} });
    alert(tr('Saved as a search query.'));
  } catch (e) {
    alert(tr('Failed to save:') + ' ' + (e?.data?.error || e.message));
  }
}

/**
 * Search live job boards. With allQueries=true, every saved priority is run as
 * its own search and the results are combined (deduplicated by URL).
 */
async function performSearch(allQueries = false) {
  const input = document.getElementById('search-keywords');
  const keywords = (input?.value || '').trim();
  const resultsDiv = document.getElementById('search-results');
  if (!resultsDiv) return;
  resultsDiv.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:12px"><div class="loader"></div> Searching live job boards...</div>';

  let searches = [{ label: keywords || 'Current keywords', terms: keywords }];
  if (allQueries) {
    const saved = Array.isArray(window._searchQueries) ? window._searchQueries : [];
    const fromSaved = saved.slice(0, 20).map(q => {
      const terms = [...new Set([
        ...(Array.isArray(q?.terms) ? q.terms : []),
        ...(Array.isArray(q?.websearch) ? q.websearch : []),
      ].map(t => String(t || '').trim()).filter(Boolean))]
        .map(t => cleanKeywordTerm(t, window.profileData)).filter(Boolean);
      return { label: String(q?.name || terms[0] || 'Saved query'), terms: terms.join(', ') };
    }).filter(q => q.terms);
    if (fromSaved.length) searches = fromSaved;
    else if (!keywords) {
      resultsDiv.innerHTML = `<div class="alert alert-warning">No saved queries found. Add one in the Queries page or use Save As Query.</div>`;
      return;
    }
  } else if (!keywords) {
    resultsDiv.innerHTML = `<div class="alert alert-warning">Enter some keywords to search.</div>`;
    return;
  }

  try {
    const responses = await Promise.all(searches.map(async q => {
      try {
        const r = await API.post('jobs/search', { keywords: q.terms, limit: 40, location: window._jobProfileLocation || '', language: currentUILanguage() });
        return { q, r };
      } catch (e) {
        return { q, error: e?.data?.error || e.message };
      }
    }));

    const seen = new Set();
    const jobs = [];
    const allErrors = [];
    const summary = [];
    const aiPayloads = [];
    let searchedLocation = window._jobProfileLocation || '';
    responses.forEach(({ q, r, error }) => {
      if (error) { allErrors.push(`${q.label}: ${error}`); return; }
      if (r.errors && r.errors.length) allErrors.push(...r.errors.map(e => `${q.label}: ${e}`));
      if (r && (r.aiInsight || r.ai)) aiPayloads.push(r);
      searchedLocation = r.location || searchedLocation;
      let added = 0;
      (r.jobs || []).forEach(j => {
        const key = (j.url || `${j.title}|${j.company}`).toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        jobs.push(j);
        added++;
      });
      summary.push(`${escapeHtml(q.label)} (${added})`);
    });

    const aiCombined = aiPayloads.length === 1 ? aiPayloads[0] : aiPayloads.length ? {
      aiInsight: {
        headline: aiPayloads.map(p => p.aiInsight?.headline).filter(Boolean).join(' ').slice(0, 500),
        details: aiPayloads.flatMap(p => p.aiInsight?.details || []).slice(0, 4),
        suggestions: aiPayloads.flatMap(p => p.aiInsight?.suggestions || []).slice(0, 4),
        caveat: '',
      },
      ai: { enabled: true, source: 'ai' },
    } : null;

    if (jobs.length === 0) {
      resultsDiv.innerHTML = `<div class="alert alert-warning">No live jobs from ${searches.length} quer${searches.length === 1 ? 'y' : 'ies'} matched your profile and ${escapeHtml(tr(searchedLocation || 'your location'))}. Try broader keywords or update your profile roles/skills.${allErrors.length ? `<br><span style="font-size:12px">${escapeHtml(allErrors.join('; '))}</span>` : ''}</div>${aiInsightHtml(aiCombined)}`;
      return;
    }
    const scopeNote = allQueries
      ? `<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Searched ${searches.length} saved quer${searches.length === 1 ? 'y' : 'ies'}: ${summary.join(' · ')}</div>`
      : '';
    const errNote = allErrors.length
      ? `<div class="alert alert-warning" style="font-size:12px;margin-top:8px">Some sources were unavailable: ${escapeHtml(allErrors.join('; '))}</div>` : '';
    resultsDiv.innerHTML = `
      <div class="alert alert-success">Found ${jobs.length} live job postings matching your profile and <strong>${escapeHtml(searchedLocation || 'your location')}</strong>. Click "Save & Evaluate" to score a job against your profile.</div>
      ${scopeNote}
      <div class="table-container" style="margin-top:12px;max-height:420px;overflow:auto">
        <table>
          <tr><th>Title</th><th>Company</th><th>Location</th><th>Source</th><th>Action</th></tr>
          ${jobs.map((r, idx) => `<tr>
            <td>${r.url ? `<a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a>` : escapeHtml(r.title)}</td>
            <td>${escapeHtml(r.company)}</td>
            <td>${escapeHtml(r.location || '-')}</td>
            <td>${escapeHtml(r.source || '-')}</td>
            <td><button class="btn btn-primary btn-sm" onclick="saveLiveJob(${idx})">Save & Evaluate</button></td>
          </tr>`).join('')}
        </table>
      </div>
      ${errNote}
      ${aiInsightHtml(aiCombined)}
    `;
    window._liveSearchJobs = jobs;
  } catch (e) {
    resultsDiv.innerHTML = `<div class="alert alert-danger">Search failed: ${escapeHtml(e.message)}</div>`;
  }
}

/** Save the current keyword input as a new search priority. */
async function saveCurrentAsQuery() {
  const keywords = (document.getElementById('search-keywords')?.value || '').trim();
  if (!keywords) { tAlert('Enter keywords first.'); return; }
  const terms = [...new Set(keywords.split(/[,，\n]/).map(s => s.trim()).filter(Boolean))];
  const name = terms.slice(0, 2).join(' / ').slice(0, 60) || 'Saved query';
  try {
    const result = await API.post('search-queries/priorities', { name, terms, websearch: [keywords] });
    if (!result.ok) throw new Error(result.error || 'Save failed');
    window._searchQueries = result.priorities || [];
    tAlert(`Saved query: ${name}`);
    renderSearch();
  } catch (err) {
    tAlert('Save failed: ' + (err?.data?.error || err.message || err));
  }
}
window.saveCurrentAsQuery = saveCurrentAsQuery;

async function retrieveJobsFromUrl(options = {}) {
  const url = document.getElementById('search-url').value.trim();
  const resultsDiv = document.getElementById('url-results');
  if (!url) {
    resultsDiv.innerHTML = '<div class="alert alert-warning">Please enter a URL first.</div>';
    return;
  }
  const keywords = document.getElementById('site-keywords')?.value || document.getElementById('search-keywords')?.value || '';
  resultsDiv.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:12px"><div class="loader"></div> Trying multiple retrieval methods (direct, proxy, fallback)...</div>';

  try {
    const result = await API.post('jobs/retrieve', { url, keywords, location: window._jobProfileLocation || '', strictSite: options.strictSite === true });
    const attemptsHtml = (result.attempts && result.attempts.length)
      ? `<details style="margin-top:10px"><summary style="cursor:pointer;font-size:12px;color:var(--muted)">Retrieval attempts (${result.attempts.length})</summary><ul style="font-size:12px;color:var(--muted);margin:6px 0 0;padding-left:18px">${result.attempts.map(a => `<li>${escapeHtml(a)}</li>`).join('')}</ul></details>` : '';
    const browserLink = result.browserUrl ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(result.browserUrl)}" target="_blank" rel="noopener" style="text-decoration:none;margin-top:8px;display:inline-block">Open Site in Browser ↗</a>` : '';

    if (!result.ok || !result.jobs?.length) {
      resultsDiv.innerHTML = `
        <div class="alert alert-warning">
          <strong>Could not automatically retrieve listings</strong><br>${escapeHtml(result.error || 'Unknown error')}
          <div style="margin-top:8px">${browserLink} ${result.strictSite ? '<button class="btn btn-primary btn-sm" onclick="findSimilarJobs()" style="margin-left:6px">Find similar jobs on public boards</button>' : ''}</div>
          ${attemptsHtml}
        </div>`;
      return;
    }
    const jobs = result.jobs;
    resultsDiv.innerHTML = `
      <div class="alert alert-success">Found ${jobs.length} listing(s) from this site matching your profile and <strong>${escapeHtml(result.location || window._jobProfileLocation || 'your location')}</strong>${result.profileMatched !== undefined ? ` (${result.profileMatched} of ${result.profileTotal} matched)` : ''}. ${result.addedToSeen ? `${result.addedToSeen} new job(s) added to Discovered Jobs.` : ''}
        ${result.note ? `<br><span style="font-size:12px">${escapeHtml(result.note)}</span>` : ''}
      </div>
      <div style="margin-bottom:8px">${browserLink}</div>
      <div class="table-container" style="max-height:360px;overflow:auto">
        <table>
          <tr><th>Title</th><th>Company</th><th>Location</th><th>Source</th><th>Action</th></tr>
          ${jobs.map((r, idx) => `<tr>
            <td>${r.url ? `<a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a>` : escapeHtml(r.title)}</td>
            <td>${escapeHtml(r.company || '-')}</td>
            <td>${escapeHtml(r.location || '-')}</td>
            <td>${escapeHtml(r.source || '-')}</td>
            <td><button class="btn btn-primary btn-sm" onclick="saveLiveJob(${idx}, 'url')">Save & Evaluate</button></td>
          </tr>`).join('')}
        </table>
      </div>
      ${attemptsHtml}
    `;
    window._urlSearchJobs = jobs;
  } catch (e) {
    resultsDiv.innerHTML = `<div class="alert alert-danger">Fetch failed: ${escapeHtml(e.message)}</div>`;
  }
}

// Explicitly generic search — never presented as listings from a specific site.
async function findSimilarJobs() {
  const keywords = document.getElementById('site-keywords')?.value || document.getElementById('search-keywords')?.value || '';
  const input = document.getElementById('search-keywords');
  if (input) input.value = keywords;
  const results = document.getElementById('search-results');
  if (results) results.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  await performSearch();
}

async function fetchJobsFromUrl() {
  const url = document.getElementById('search-url').value.trim();
  const resultsDiv = document.getElementById('url-results');
  if (!url) {
    resultsDiv.innerHTML = '<div class="alert alert-warning">Please enter a URL first.</div>';
    return;
  }
  resultsDiv.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:12px"><div class="loader"></div> Fetching and analyzing the page...</div>';

  try {
    const result = await API.post('jobs/fetch-url', { url, location: window._jobProfileLocation || '' });
    if (!result.ok) {
      resultsDiv.innerHTML = `
        <div class="alert alert-warning">
          <strong>Could not extract jobs</strong><br>${escapeHtml(result.error || 'Unknown error')}
          ${result.blocked ? '<br><span style="font-size:12px">Tip: Sites like JobStreet/Indeed require a browser session. Copy a Greenhouse or Lever careers URL instead, or use the keyword search above.</span>' : ''}
        </div>`;
      return;
    }
    const jobs = result.jobs || [];
    if (!jobs.length) {
      resultsDiv.innerHTML = '<div class="alert alert-warning">The page was fetched but no job listings were detected. This can happen if the site loads jobs dynamically with JavaScript.</div>';
      return;
    }
    resultsDiv.innerHTML = `
      <div class="alert alert-success">Extracted ${jobs.length} job listing(s) matching <strong>${escapeHtml(result.location || window._jobProfileLocation || 'your location')}</strong> from the page. ${result.addedToSeen ? `${result.addedToSeen} new job(s) added to Discovered Jobs.` : 'All jobs were already discovered.'}</div>
      <div class="table-container" style="margin-top:12px;max-height:360px;overflow:auto">
        <table>
          <tr><th>Title</th><th>Company</th><th>Location</th><th>Action</th></tr>
          ${jobs.map((r, idx) => `<tr>
            <td>${r.url ? `<a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a>` : escapeHtml(r.title)}</td>
            <td>${escapeHtml(r.company || '-')}</td>
            <td>${escapeHtml(r.location || '-')}</td>
            <td><button class="btn btn-primary btn-sm" onclick="saveLiveJob(${idx}, 'url')">Save & Evaluate</button></td>
          </tr>`).join('')}
        </table>
      </div>
    `;
    window._urlSearchJobs = jobs;
  } catch (e) {
    resultsDiv.innerHTML = `<div class="alert alert-danger">Fetch failed: ${escapeHtml(e.message)}</div>`;
  }
}

async function saveLiveJob(index, source) {
  const jobs = source === 'url' ? (window._urlSearchJobs || [])
    : source === 'paste' ? (window._pasteSearchJobs || [])
    : source === 'ideal' ? (window._idealSearchJobs || [])
    : (window._liveSearchJobs || []);
  const j = jobs[index];
  if (!j) return;
  await API.post('seen-jobs', {
    title: j.title, company: j.company, location: j.location,
    url: j.url, source: j.source || 'url', fit: j.fit || '',
    status: 'new', description: (j.description || '').substring(0, 2000),
  });
  goEvaluate(j);
}

async function parsePastedJobs() {
  const text = document.getElementById('paste-jobs-text').value.trim();
  const resultsDiv = document.getElementById('paste-results');
  if (!text) { resultsDiv.innerHTML = '<div class="alert alert-warning">Paste some job listings text first.</div>'; return; }
  resultsDiv.innerHTML = '<div style="padding:12px"><div class="loader" style="display:inline-block"></div> Parsing text...</div>';
  try {
    const result = await API.post('jobs/parse-text', { text, location: window._jobProfileLocation || '' });
    if (!result.ok || !result.jobs?.length) {
      resultsDiv.innerHTML = `<div class="alert alert-warning">${escapeHtml(result.error || 'No job listings detected. Try including job titles on their own lines.')}</div>`;
      return;
    }
    const jobs = result.jobs;
    resultsDiv.innerHTML = `
      <div class="alert alert-success">Detected ${jobs.length} job(s) matching your profile and <strong>${escapeHtml(result.location || window._jobProfileLocation || 'your location')}</strong>${result.profileMatched !== undefined ? ` (${result.profileMatched} of ${result.profileTotal} matched)` : ''}. ${result.addedToSeen ? `${result.addedToSeen} new job(s) added.` : ''}</div>
      <div class="table-container" style="margin-top:8px;max-height:300px;overflow:auto">
        <table><tr><th>Title</th><th>Company</th><th>Location</th><th>Action</th></tr>
          ${jobs.map((r, idx) => `<tr>
            <td>${escapeHtml(r.title)}</td><td>${escapeHtml(r.company || '-')}</td><td>${escapeHtml(r.location || '-')}</td>
            <td><button class="btn btn-primary btn-sm" onclick="saveLiveJob(${idx}, 'paste')">Save & Evaluate</button></td>
          </tr>`).join('')}
        </table>
      </div>`;
    window._pasteSearchJobs = jobs;
  } catch (e) {
    resultsDiv.innerHTML = `<div class="alert alert-danger">Parse failed: ${escapeHtml(e.message)}</div>`;
  }
}

function goEvaluate(j) {
  // Remember the structured job so "Proceed to Apply" can carry company/role
  // across without re-keying. Cleared once consumed.
  window._pendingEvalJob = j;
  document.querySelector('[data-page=evaluate]').click();
  setTimeout(() => {
    const ta = document.getElementById('eval-posting');
    if (ta) ta.value = `Job Title: ${j.title || ''}\nCompany: ${j.company || ''}\nLocation: ${j.location || ''}\n\n${(j.description || '').substring(0, 3000)}`;
  }, 120);
}

// Backwards-compatible handler used by the Discovered Jobs table
function evaluateFromSearch(title, company, description) {
  goEvaluate({
    title: decodeURIComponent(title || ''),
    company: decodeURIComponent(company || ''),
    description: decodeURIComponent(description || ''),
  });
}

// ============ Evaluate Fit ============
async function renderEvaluate() {
  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Evaluate Job Fit'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Paste a job posting. Every requirement is checked against your profile, and each conclusion quotes the line of evidence it came from.'))}</p>

    <div class="card">
      <div class="form-group">
        <label>${escapeHtml(tr('Job posting'))}</label>
        <textarea class="form-textarea" id="eval-posting" rows="12" placeholder="${escapeHtml(tr('Paste the full job posting text here...'))}"></textarea>
      </div>
      <button class="btn btn-primary" onclick="runEvaluation()">${escapeHtml(tr('Evaluate Fit'))}</button>
    </div>

    <div id="eval-results"></div>
  `;
  // 从浏览器插件深链导入的 JD（?page=evaluate&jd=...），渲染后填入。
  if (window._pendingImportedJD) {
    const box = document.getElementById('eval-posting');
    if (box) { box.value = window._pendingImportedJD; box.focus(); }
    window._pendingImportedJD = null;
  }
}

async function runEvaluation() {
  const posting = (document.getElementById('eval-posting')?.value || '').trim();
  if (!posting) return;
  const resultsDiv = document.getElementById('eval-results');
  if (!resultsDiv) return;
  resultsDiv.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:20px"><div class="loader"></div> ${escapeHtml(tr('Evaluating fit...'))}</div>`;

  const lang = currentUILanguage();
  // The requirement check is deterministic and returns in milliseconds; the
  // 5-dimension scorecard waits on an LLM review and can take half a minute.
  // Start both, show the verdict as soon as it lands, and append the rest.
  const fitPromise = API.post(`job-fit?ai=0&lang=${encodeURIComponent(lang)}`, { posting, language: lang }).catch(() => null);
  const legacyPromise = API.post('evaluate', { posting, language: lang }).catch(() => null);

  const fit = await fitPromise;
  let html = '';
  if (fit && fit.ok && !fit.needsJob) {
    html += jobFitResultsHtml(fit, { suppressAiNote: true });
  } else {
    html += `<div class="alert alert-warning">${escapeHtml(tr('The requirement-by-requirement check failed, so only the scorecard below is available.'))}</div>`;
  }
  html += `<div id="eval-breakdown"><div style="display:flex;align-items:center;gap:8px;padding:16px"><div class="loader"></div> ${escapeHtml(tr('Loading the detailed scoring breakdown...'))}</div></div>`;
  html += `<div style="margin-top:16px"><button class="btn btn-primary" onclick="proceedToApply()">${escapeHtml(tr('Proceed to Apply Workflow'))}</button></div>`;
  resultsDiv.innerHTML = html;

  const legacy = await legacyPromise;
  const slot = document.getElementById('eval-breakdown');
  if (!slot) return;
  if (!legacy) {
    slot.innerHTML = '';
    return;
  }
  slot.innerHTML = `${aiInsightHtml(legacy)}
    <details class="card" style="margin-top:16px">
      <summary style="cursor:pointer;font-size:14px;font-weight:600">${escapeHtml(tr('Additional dimensions'))}</summary>
      <p style="font-size:12px;color:var(--muted);margin:8px 0 12px">${escapeHtml(tr('Scored separately from the requirement check above — these are not part of the match score.'))}</p>
      ${evaluateBreakdownHtml(legacy)}
    </details>`;
}

// The 5-dimension scorecard is the older framework. It still answers things the
// requirement-by-requirement check does not (behavioural fit, career alignment,
// location gate), so it is kept — but rendered underneath the verdict and
// collapsed, instead of competing with it for the same screen.
function evaluateBreakdownHtml(result) {
  // No overall score here on purpose. The requirement check above already
  // produced one, and this older model ignores hard gaps entirely — showing
  // "65/100, hard gap" and "86/100, Strong Fit" on the same page is worse than
  // showing one number. Only the per-dimension detail is kept.

  // Helper to render reason bullets with color coding
  const reasonList = (reasons) => (reasons && reasons.length)
    ? `<ul style="list-style:none;padding:0;margin:6px 0 0">
        ${reasons.map(r => {
          const icon = r.type === 'fit' ? '✓' : r.type === 'unfit' ? '✗' : 'ℹ';
          const color = r.type === 'fit' ? 'var(--success)' : r.type === 'unfit' ? 'var(--danger)' : 'var(--muted)';
          return `<li style="display:flex;gap:8px;margin-bottom:5px;font-size:13px;line-height:1.4">
            <span style="color:${color};font-weight:700;flex-shrink:0">${icon}</span>
            <span>${escapeHtml(r.text)}</span>
          </li>`;
        }).join('')}
      </ul>`
    : '<p style="font-size:13px;color:var(--muted);margin:6px 0">No specific detail available.</p>';

  const dimCard = (title, score, weight, dim) => `
    <div style="border:1px solid var(--stroke);border-radius:8px;padding:14px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
        <strong style="font-size:14px">${title} <span style="font-weight:400;color:var(--muted);font-size:12px">(${weight})</span></strong>
        <span class="badge ${score >= 70 ? 'badge-hired' : score >= 45 ? 'badge-interview' : 'badge-rejected'}">${score}/100</span>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${escapeHtml(dim.note || '')}</div>
      ${reasonList(dim.reasons)}
    </div>
  `;

  return `
    <div class="card">
      ${result.eligibilityGate.verdict !== 'PASS' ? `<div class="alert alert-warning"><strong>Eligibility ${result.eligibilityGate.verdict}:</strong> ${escapeHtml(result.eligibilityGate.note)}${reasonList(result.eligibilityGate.reasons)}</div>` : ''}
      ${result.languageGate.verdict === 'FAIL' ? `<div class="alert alert-danger"><strong>Language Gate FAILED:</strong> ${escapeHtml(result.languageGate.note)}${reasonList(result.languageGate.reasons)}</div>` : ''}
      ${dimCard('Technical Skills', result.evaluation.technicalSkills.score, '30% weight', result.evaluation.technicalSkills)}
      ${dimCard('Experience Match', result.evaluation.experienceMatch.score, '25% weight', result.evaluation.experienceMatch)}

      <div style="border:1px solid var(--stroke);border-radius:8px;padding:14px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <strong style="font-size:14px">Location <span style="font-weight:400;color:var(--muted);font-size:12px">(Pass/Fail gate)</span></strong>
          <span class="badge ${result.evaluation.location.pass ? 'badge-hired' : 'badge-rejected'}">${result.evaluation.location.pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${escapeHtml(result.evaluation.location.note || '')}</div>
        ${reasonList(result.evaluation.location.reasons)}
      </div>

      ${dimCard('Behavioral Fit', result.evaluation.behavioralFit.score, '15% weight', result.evaluation.behavioralFit)}
      ${dimCard('Career Alignment', result.evaluation.careerAlignment.score, '30% weight', result.evaluation.careerAlignment)}

    </div>
  `;
}

function proceedToApply() {
  const posting = (document.getElementById('eval-posting')?.value || '').trim();
  const job = window._pendingEvalJob || {};
  // Prefer the structured job that goEvaluate() stashed; otherwise parse the
  // "Job Title: / Company: / Location:" header block we itself write into the
  // textarea, so a plain paste still hands company/role forward.
  const hdr = (label) => {
    const m = posting.match(new RegExp('^' + label + ':\\s*(.+)$', 'mi'));
    return m ? m[1].trim() : '';
  };
  window._pendingApplyJob = {
    company: job.company || hdr('Company') || '',
    role: job.title || hdr('Job Title') || '',
    posting: posting,
  };
  window._pendingEvalJob = null;
  document.querySelector('[data-page=apply]').click();
}

// ============ CV Doctor: dual scorecard + parse-first diagnosis ============
let _cvDoctorTracker = [];

async function renderCVDoctor() {
  // Load tracker entries that have a saved job posting, for the JD picker.
  try { _cvDoctorTracker = await API.get('tracker'); } catch (e) { _cvDoctorTracker = []; }
  const withPosting = _cvDoctorTracker.map((t, i) => ({ t, i })).filter(x => x.t.job_posting || x.t.posting);

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('CV Doctor'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Score your CV against this posting — JD match, evidence quality and parse safety — and see the exact bullets to fix.'))}</p>

    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('1. Choose a target job'))}</div></div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 10px">${escapeHtml(tr('Pick a saved application or paste a job posting. We compare it against your profile and cite the exact evidence for every claim.'))}</p>
      <div class="form-group" style="margin-bottom:10px">
        <label>${escapeHtml(tr('Saved application with a job posting'))}</label>
        <select id="cvdoc-job-select" class="form-select" onchange="onCVDoctorJobChange()">
          <option value="">${escapeHtml(tr('— None (select a job below) —'))}</option>
          ${withPosting.map(x => `<option value="${x.i}">${escapeHtml((x.t.company || 'Company') + ' — ' + (x.t.role || x.t.title || 'Role'))}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>${escapeHtml(tr('Or paste a job posting'))}</label>
        <textarea class="form-textarea" id="cvdoc-posting" rows="5" placeholder="${escapeHtml(tr('Paste the job posting text here...'))}"></textarea>
      </div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <button class="btn btn-primary" onclick="runCVDoctor()">${escapeHtml(tr('Analyze This Job'))}</button>
        <button class="btn btn-secondary" onclick="renderCVDoctor()">${escapeHtml(tr('Reset'))}</button>
      </div>
    </div>

    <div id="cvdoctor-results"></div>
  `;
}

function onCVDoctorJobChange() {
  const sel = document.getElementById('cvdoc-job-select');
  const ta = document.getElementById('cvdoc-posting');
  if (!sel || !ta) return;
  const idx = sel.value;
  if (!idx) return;
  const entry = _cvDoctorTracker[parseInt(idx, 10)];
  const raw = entry && (entry.job_posting || entry.posting);
  if (raw) ta.value = typeof raw === 'string' ? raw : [raw.title, raw.company, raw.description].filter(Boolean).join('\n');
}

function jobFitTone(score) {
  if (score === null || score === undefined) return 'poor';
  if (score >= 75) return 'strong';
  if (score >= 55) return 'good';
  if (score >= 35) return 'moderate';
  return 'weak';
}

function jobFitVerdictText(tone) {
  const m = {
    good: 'Overall a strong fit — worth applying; your core experience lines up with this role.',
    mixed: 'A partial fit — you can apply, but strengthen a few points before you do.',
    caution: 'There are hard gaps to confirm before applying — these can filter you out.',
    poor: 'Low fit — your profile differs significantly from what this job asks for.',
    unknown: 'Not enough information in your profile to judge — complete it first for a reliable answer.',
  };
  return m[tone] || m.mixed;
}

async function runCVDoctor() {
  const results = document.getElementById('cvdoctor-results');
  if (!results) return;
  const posting = (document.getElementById('cvdoc-posting')?.value || '').trim();
  const selVal = document.getElementById('cvdoc-job-select')?.value;
  if (!posting && (selVal === undefined || selVal === '')) {
    results.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('Select or paste a job posting first — we cannot judge fit without a specific job.'))}</div>`;
    return;
  }
  const body = { language: currentUILanguage() };
  if (posting) body.posting = posting;
  else body.trackerIndex = selVal;

  results.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:20px"><div class="loader"></div> ${escapeHtml(tr('AI is comparing this job with your profile...'))}</div>`;

  let data;
  const lang = currentUILanguage();
  try { data = await API.post(`cv-doctor?ai=0&lang=${encodeURIComponent(lang)}`, body); }
  catch (e) {
    results.innerHTML = `<div class="alert alert-warning">${escapeHtml(tr('Analysis failed:'))} ${escapeHtml(e.message || tr('unknown error'))}</div>`;
    return;
  }
  window._cvDoctorData = data;

  // Keep the fit verdict next to the saved application. Uses the job-fit
  // engine's score and verdict tone; falls back to the diagnosis score.
  if (selVal !== undefined && selVal !== '') {
    try {
      let score = Number.isFinite(data.jd?.score) ? data.jd.score : null;
      let tone = jobFitTone(score);
      const fit = await API.post(`job-fit?ai=0&lang=${encodeURIComponent(lang)}`, body);
      if (fit && Number.isFinite(fit.score)) {
        score = fit.score;
        tone = fit.verdict?.tone || jobFitTone(score);
      }
      if (score !== null) {
        await API.post('tracker/fit', { trackerIndex: selVal, score, tone });
      }
    } catch (e) { /* persisting the verdict is advisory; keep the analysis visible */ }
  }

  results.innerHTML = cvDoctorResultsHtml(data);
}

// Evidence sources are built on the server as "Experience 1: Role @ Company",
// "Skills → software", "Languages". Translate the structural words so a Chinese
// or Thai page does not show English scaffolding around the quote.
function localizeEvidenceSource(src) {
  const raw = String(src || '');
  return raw
    .replace(/^Experience (\d+):/, (m, n) => `${tr('Experience')} ${n}:`)
    .replace(/^Education (\d+):/, (m, n) => `${tr('Education')} ${n}:`)
    .replace(/^Skills → (\w+)$/, (m, cat) => `${tr('Skills')} → ${tr(cat)}`)
    .replace(/^(Languages|Summary|Target roles|Personal Info|Education|Skills|Experience)$/, (m) => tr(m));
}

// Requirement labels are built on the server ("7+ years of experience",
// "Age 25–35"). Translate the fixed part and keep the number.
function localizeRequirement(req) {
  const raw = String(req || '');
  let m = raw.match(/^(\d+)\+ years of experience$/);
  if (m) return tr('{n}+ years of experience').replace('{n}', m[1]);
  m = raw.match(/^(bachelor|master|phd|diploma) degree$/);
  if (m) return tr('{level} degree').replace('{level}', tr(m[1]));
  m = raw.match(/^Age (.+)$/);
  if (m) return `${tr('Age')} ${m[1]}`;
  return tr(raw);
}

function jobFitEvidenceHtml(ev) {
  if (!ev) return '';
  return `<div style="font-size:12px;color:var(--muted);margin-top:3px">
    ${escapeHtml(tr('Source:'))} ${escapeHtml(localizeEvidenceSource(ev.source))} · ${escapeHtml(tr('Your evidence:'))} <span style="color:var(--text)">“${escapeHtml(ev.quote)}”</span>
  </div>`;
}

// Fourteen days after applying is a useful, non-blocking nudge. Nothing is
// changed in stored data; this only computes a reminder from the entry date.
function followUpCell(t) {
  const base = t.applied_date || t.date || t.last_touched || '';
  const shown = t.next_followup || '-';
  if (!base) return shown;
  const dueDate = new Date(base);
  if (Number.isNaN(dueDate.getTime())) return shown;
  dueDate.setDate(dueDate.getDate() + 14);
  const due = dueDate.toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const nudge = due <= today
    ? `<div style="font-size:11px;margin-top:3px;color:#faad14">⚠ ${escapeHtml(tr('Follow-up overdue'))} ${due}</div>`
    : '';
  return `<div>${escapeHtml(shown)}</div>${nudge}`;
}

function postingWarningsHtml(warnings) {
  if (!Array.isArray(warnings) || !warnings.length) return '';
  const items = warnings.map(w => {
    const detail = Array.isArray(w.detail) && w.detail.length
      ? `<div style="font-size:12px;color:var(--muted);margin-top:2px">${escapeHtml(w.detail.join(' · '))}</div>`
      : '';
    return `<div style="padding:5px 0">⚠ ${escapeHtml(tr(w.message))}${detail}</div>`;
  }).join('');
  return `<div class="alert alert-warning" style="margin-bottom:12px">
    <div style="font-weight:600">${escapeHtml(tr('Job posting check'))}</div>${items}
  </div>`;
}

function jobFitResultsHtml(data, opts) {
  const options = opts || {};
  if (data.needsJob || !data.hasPosting) {
    return `<div class="alert alert-info">${escapeHtml(tr('Select or paste a job posting first — we cannot judge fit without a specific job.'))}</div>`;
  }
  const matches = data.matches || [];
  const gaps = data.gaps || [];
  const unknowns = data.unknowns || [];
  const unchecked = data.unchecked || [];
  const hardGaps = gaps.filter(g => g.severity === 'hard');
  const softGaps = gaps.filter(g => g.severity === 'soft');
  const tone = (data.verdict && data.verdict.tone) || 'mixed';
  // How much of the posting was actually checked. Shown next to the score so a
  // high number on a thin reading cannot be mistaken for a strong match.
  const coverage = data.coverage || null;
  let coverageLine = '';
  if (coverage && coverage.total) {
    // One sentence per language rather than word-by-word concatenation: the
    // piecewise version produced "已核对 11/12 项要求 · 项无法核对 1".
    coverageLine = tr('Checked {judged} of {total} stated requirements')
      .replace('{judged}', String(coverage.judged))
      .replace('{total}', String(coverage.total));
    if (unchecked.length) {
      coverageLine += ' · ' + tr('{n} cannot be verified').replace('{n}', String(unchecked.length));
    }
  }
  const coverageHtml = coverageLine
    ? `<div style="font-size:12px;color:var(--muted);margin-top:6px">${escapeHtml(coverageLine)}</div>`
    : '';
  const verdictHtml = `
    ${postingWarningsHtml(data.postingWarnings)}
    <div class="card" style="border-color:var(--accent);margin-bottom:16px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div style="font-size:16px;font-weight:600">${escapeHtml(tr('Verdict'))}</div>
        <div><span class="stat-num" style="font-size:30px">${data.score === null || data.score === undefined ? '—' : data.score}</span><span style="font-size:14px;color:var(--muted)">/100</span></div>
      </div>
      <p style="font-size:14px;margin:8px 0 0">${escapeHtml(tr(jobFitVerdictText(tone)))}</p>
      ${coverageHtml}
      ${data.postingLabel ? `<div style="font-size:12px;color:var(--muted);margin-top:6px">${escapeHtml(tr('Target:'))} ${escapeHtml(data.postingLabel)}</div>` : ''}
    </div>`;

  // Group matches by tier: hard requirements first, then interview/bonus
  const hardMatches = matches.filter(m => m.type === 'strong' && (m.tier === 'hard' || !m.tier));
  const listedHard = matches.filter(m => m.type === 'listed' && (m.tier === 'hard' || !m.tier));
  const interviewMatches = matches.filter(m => m.tier === 'interview');
  const optionalMatches = matches.filter(m => m.tier === 'wishlist' || m.type === 'optional');

  const matchItem = (m, label, icon) => `
    <div style="padding:10px 0;border-bottom:1px solid var(--stroke)">
      <div style="font-size:14px;font-weight:600">${icon || '✓'} ${escapeHtml(localizeRequirement(m.requirement))} <span class="badge badge-active" style="margin-left:6px">${escapeHtml(tr(label))}</span></div>
      <div style="font-size:12px;color:var(--muted)">${escapeHtml(tr(m.reason))}</div>
      ${jobFitEvidenceHtml(m)}
    </div>`;

  // Hard requirements section - what matters most
  const hardFitsHtml = (hardMatches.length || listedHard.length) ? `
    <div class="card" style="margin-bottom:12px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Core fits — must-have requirements met'))}</div></div>
      ${hardMatches.map(m => matchItem(m, 'Strong match')).join('') + listedHard.map(m => matchItem(m, 'Listed, not proven')).join('')}
    </div>` : '';

  // Interview-ready evidence - soft skills useful for prep
  const interviewFitsHtml = interviewMatches.length ? `
    <div class="card" style="margin-bottom:12px;border-color:var(--neutral)">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Interview-ready evidence'))}</div></div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 8px">${escapeHtml(tr('Soft-skill items shown for interview prep only. These do not affect your match score.'))}</p>
      ${interviewMatches.map(m => matchItem(m, 'Interview item', '🔍')).join('')}
    </div>` : '';

  // Bonus qualifications - wishlist items  
  const bonusFitsHtml = optionalMatches.length ? `
    <div class="card" style="margin-bottom:12px;border-color:var(--accent-soft)">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Bonus qualifications'))}</div></div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 8px">${escapeHtml(tr('Preferred or bonus items — helpful but missing them will not disqualify you.'))}</p>
      ${optionalMatches.map(m => matchItem(m, 'Bonus', '➕')).join('')}
    </div>` : '';

  const gapItem = g => `
    <div style="padding:10px 0;border-bottom:1px solid var(--stroke)">
      <div style="font-size:14px;font-weight:600">✗ ${escapeHtml(localizeRequirement(g.requirement))}
        <span class="badge ${g.severity === 'hard' ? 'badge-rejected' : 'badge-interview'}" style="margin-left:6px">${escapeHtml(tr(g.severity === 'hard' ? 'Hard gap' : 'Weak evidence'))}</span></div>
      <div style="font-size:12px;color:var(--muted)">${escapeHtml(tr(g.reason))}</div>
      <div style="font-size:12px;margin-top:3px"><strong>${escapeHtml(tr('What to do:'))}</strong> ${escapeHtml(tr(g.fix || ''))}</div>
    </div>`;

  const gapsHtml = `
    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('❌ Where you do NOT fit — and why'))}</div></div>
      ${gaps.length
        ? hardGaps.map(gapItem).join('') + softGaps.map(gapItem).join('')
        : `<p style="font-size:13px;color:var(--muted)">${escapeHtml(tr('No gaps found — you meet every stated requirement.'))}</p>`}
    </div>`;

  // Undeterminable items: the JD asks for something the profile has no data
  // for, so no fit judgement is possible. Shown prominently with the reason.
  const unknownItem = u => `
    <div style="padding:10px 0;border-bottom:1px solid var(--stroke)">
      <div style="font-size:14px;font-weight:600">? ${escapeHtml(localizeRequirement(u.requirement))}
        <span class="badge badge-drafted" style="margin-left:6px">${escapeHtml(tr('Cannot judge'))}</span></div>
      <div style="font-size:12px;color:var(--muted)">${escapeHtml(tr(u.reason))}</div>
      <div style="font-size:12px;margin-top:3px"><strong>${escapeHtml(tr('How to make it judgeable:'))}</strong> ${escapeHtml(tr(u.fix || ''))}</div>
    </div>`;
  const unknownsHtml = unknowns.length ? `
    <div class="card" style="margin-bottom:16px;border-color:var(--warning)">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('⚠️ Cannot judge — missing information'))}</div></div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 8px">${escapeHtml(tr('These job requirements could not be checked because your profile has no data for them. They are not counted as a match or a gap.'))}</p>
      ${unknowns.map(unknownItem).join('')}
    </div>` : '';

  // Stated asks that no rule can compare against the profile. Reporting them is
  // the honest alternative to silently judging a fraction of the posting.
  const uncheckedHtml = unchecked.length ? `
    <div class="card" style="margin-bottom:16px;border-color:var(--neutral)">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Requirements this check cannot verify'))}</div></div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 8px">${escapeHtml(tr('These are stated in the posting, but the system has no field to compare them against. They are not counted as a match or a gap — confirm them yourself.'))}</p>
      ${unchecked.map(u => `<div style="padding:8px 0;border-bottom:1px solid var(--stroke);font-size:13px">• ${escapeHtml(u.requirement)}</div>`).join('')}
    </div>` : '';

  // A direct recommendation derived from the hard gaps and unknowns.
  const advice = hardGaps.length
    ? tr('There are hard gaps. If you truly meet them, add the missing information to your profile first. If not, this job is likely not realistic — look for similar roles without those requirements.')
    : unknowns.length
      ? tr('Several points cannot be judged because your profile is missing data. Fill in those details first — then the fit result will be trustworthy.')
      : softGaps.length
        ? tr('You are a reasonable fit. Before applying, add real evidence for the unproven points — only where it is true for you.')
        : tr('You fit this job well. Apply, and tailor your summary to the role.');
  const adviceHtml = `
    <div class="alert ${tone === 'good' ? 'alert-info' : 'alert-warning'}" style="margin-bottom:16px">
      <strong>${escapeHtml(tr('My advice:'))}</strong> ${escapeHtml(advice)}
    </div>`;

  // AI's plain-language review, rendered inline from the same click. If the
  // AI service is unavailable, the local analysis above still stands on its
  // own — show a short neutral note instead of a raw technical error.
  const aiHtml = (data.aiInsight)
    ? aiInsightHtml(data)
    : (options.suppressAiNote
      ? ''
      : `<div style="font-size:12px;color:var(--muted);padding:2px 0 12px">${escapeHtml(tr('AI review is temporarily unavailable — the analysis above is based on your profile and the job posting.'))}</div>`);

  // The old "keyword coverage" card was a bag of single tokens ("end",
  // "experienced", "multi") that read as noise next to the requirement rows.
  // The requirement check now answers the same question properly, so the card
  // is gone rather than kept as filler.
  return verdictHtml + adviceHtml + hardFitsHtml + interviewFitsHtml + bonusFitsHtml + gapsHtml + unknownsHtml + uncheckedHtml + aiHtml;
}

// ============ CV Doctor: three-card scorecard renderer =====================
// Renders the deterministic diagnosis from /api/cv-doctor as three clear
// score cards (JD-Match, Evidence Quality, Parse Safety) plus prioritized actions.
function cvDoctorResultsHtml(data) {
  if (!data || !data.ok) {
    const errMsg = data?.error || 'Unknown error';
    return `<div class="alert alert-warning">${escapeHtml(tr('Analysis failed:'))} ${escapeHtml(errMsg)}</div>`;
  }

  // Build a "loading" fallback in case data arrives incrementally
  if (data.needsJob || !data.hasPosting) {
    return `<div class="alert alert-info">${escapeHtml(tr('Select or paste a job posting first — we cannot judge fit without a specific job.'))}</div>`;
  }

  const jd = data.jd || {};
  const ev = data.evidence || {};
  const ps = data.parse || {};
  const actions = data.actions || [];

  // ---- Card helper ----
  const scoreBadge = (score, max = 100) => {
    // A null score means "not measured" (e.g. no posting to compare against).
    // Showing 0/100 would read as a bad result instead of an absent one.
    if (score === null || score === undefined) {
      return `<span style="color:var(--muted);font-weight:700;font-size:22px">—</span><span style="color:var(--muted)">/${max}</span>`;
    }
    const pct = Math.round(score / max * 100);
    let color = '#52c41a';
    if (pct < 50) color = '#ff4d4f';
    else if (pct < 70) color = '#faad14';
    return `<span style="color:${color};font-weight:700;font-size:22px">${score}</span><span style="color:var(--muted)">/${max}</span>`;
  };

  const cardTitle = (icon, title, subtitle) =>
    `<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
       <span style="font-size:18px">${icon}</span>
       <div>
         <div style="font-size:13px;font-weight:600;color:var(--text)">${title}</div>
         <div style="font-size:11px;color:var(--muted)">${subtitle}</div>
       </div>
     </div>`;

  const bulletIssue = (issue) => {
    const langLabel = issue.language === 'cn' ? '[CN]' : issue.language === 'th' ? '[TH]' : '[EN]';
    return `<li style="font-size:12px;padding:2px 0;border-bottom:1px solid var(--stroke)">
      <strong>${langLabel} ${escapeHtml(issue.text?.slice(0, 60) || '')}${issue.text?.length > 60 ? '…' : ''}</strong>
      ${issue.verb ? ` — ${tr('weak verb:')} <code>${escapeHtml(issue.verb)}</code>` : ''}
      ${issue.type === 'no-outcome' ? ` — ${tr('no outcome/metric')}` : ''}
    </li>`;
  };

  // ---- JD-Match Card ----
  const jdCard = `
    <div class="card" style="margin-bottom:14px;border-left:4px solid #1677ff">
      ${cardTitle('🎯', escapeHtml(tr('JD-Match Score')), escapeHtml(tr('Keyword & skill coverage against this posting')))}
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>${scoreBadge(jd.score)}</div>
        <div><span class="badge ${jd.score >= 75 ? 'badge-active' : jd.score >= 55 ? 'badge-drafted' : 'badge-rejected'}">${escapeHtml(tr(jd.verdict || '?'))}</span></div>
      </div>
      ${(jd.missingSkills?.length || jd.missingKeywords?.length) ? `
      <div style="margin-top:10px;font-size:12px">
        <div style="font-weight:600;margin-bottom:4px;color:var(--text)">${escapeHtml(tr('Missing skills:'))}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px">
          ${(jd.missingSkills || []).map(s => `<span class="badge badge-interview" style="font-size:11px">${escapeHtml(s)}</span>`).join('')}
          ${(jd.missingKeywords || []).map(k => `<span class="badge badge-interview" style="font-size:11px">${escapeHtml(k)}</span>`).join('')}
        </div>
      </div>` : ''}
    </div>`;

  // ---- Evidence-Quality Card ----
  const evBreakdown = ev.breakdown || {};
  const evIssues = ev.issues || [];
  const weakBullets = evIssues.filter(i => i.type === 'weak-verb' || i.type === 'no-outcome');
  const completenessIssues = evIssues.filter(i => i.type === 'completeness');

  const evCard = `
    <div class="card" style="margin-bottom:14px;border-left:4px solid #722ed1">
      ${cardTitle('✨', escapeHtml(tr('Evidence Quality')), escapeHtml(tr('Outcome-oriented writing & profile completeness')))}
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>${scoreBadge(ev.score ?? 0)}</div>
        <div><span class="badge ${ev.score >= 80 ? 'badge-active' : ev.score >= 65 ? 'badge-drafted' : ev.score >= 50 ? 'badge-interview' : 'badge-rejected'}">${escapeHtml(tr(ev.verdict || '?'))}</span></div>
      </div>
      <div style="display:flex;gap:12px;margin-top:8px;font-size:11px;color:var(--muted);flex-wrap:wrap">
        <span>${escapeHtml(tr('Outcomes'))}: ${evBreakdown.outcomes}/35</span>
        <span>${escapeHtml(tr('Verbs'))}: ${evBreakdown.verbs}/20</span>
        <span>${escapeHtml(tr('Quantified'))}: ${evBreakdown.quantification}/15</span>
        <span>${escapeHtml(tr('Attribution'))}: ${evBreakdown.attribution}/10</span>
        <span>${escapeHtml(tr('Complete'))}: ${evBreakdown.completeness}/20</span>
      </div>
      ${weakBullets.length ? `
      <div style="margin-top:8px;font-size:12px">
        <div style="font-weight:600;margin-bottom:4px;color:var(--text)">⚠️ ${escapeHtml(tr('Bullets needing rewrite:'))} (${weakBullets.length})</div>
        <ul style="margin:0;padding-left:16px;list-style:none">
          ${weakBullets.map(bulletIssue).join('')}
        </ul>
      </div>` : ''}
      ${completenessIssues.length ? `
      <div style="margin-top:6px;font-size:12px;color:#faad14">
        ${completenessIssues.map(i => `• ${escapeHtml(tr(i.detail || i.field))}`).join('<br>')}
      </div>` : ''}
    </div>`;

  // ---- Parse Safety Card ----
  const parseIssues = ps.issues || [];
  const criticalIssues = parseIssues.filter(i => i.severity === 'critical');
  const warningIssues = parseIssues.filter(i => i.severity === 'warning');

  // Issue details arrive as English source sentences (some with a {section}
  // placeholder) so one key covers every variant.
  const issueText = (i) => tr(i.detail || i.code).replace('{section}', tr(i.section || ''));

  const parseCard = `
    <div class="card" style="margin-bottom:14px;border-left:4px solid ${criticalIssues.length ? '#ff4d4f' : warningIssues.length ? '#faad14' : '#52c41a'}">
      ${cardTitle('🛡️', escapeHtml(tr('Parse Safety')), escapeHtml(tr('Will your resume pass through ATS parsing?')))}
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>${scoreBadge(ps.score ?? 0)}</div>
        <div>
          <span class="badge ${ps.verdict === 'parse-safe' ? 'badge-active' : ps.verdict === 'parse-risk' ? 'badge-interview' : 'badge-rejected'}">
            ${ps.verdict === 'parse-safe' ? tr('Parse-safe') : ps.verdict === 'parse-risk' ? tr('Parse-risk') : tr('Parse-blocked')}
          </span>
        </div>
      </div>
      ${criticalIssues.length ? `
      <div style="margin-top:8px">
        <div style="font-weight:600;color:#ff4d4f;margin-bottom:4px">🔴 ${escapeHtml(tr('Critical (fix before enhancing):'))}</div>
        ${criticalIssues.map(i => `<div style="font-size:12px;color:#ff4d4f">• ${escapeHtml(issueText(i))}</div>`).join('')}
      </div>` : ''}
      ${warningIssues.length ? `
      <div style="margin-top:6px">
        <div style="font-weight:600;color:#faad14;margin-bottom:4px">🟡 ${escapeHtml(tr('Warnings:'))}</div>
        ${warningIssues.map(i => `<div style="font-size:12px;color:#faad14">• ${escapeHtml(issueText(i))}</div>`).join('')}
      </div>` : ''}
      ${!criticalIssues.length && !warningIssues.length ? `
      <div style="font-size:12px;color:#52c41a;margin-top:6px">✅ ${escapeHtml(tr('No parse issues detected — your resume should pass ATS cleanly.'))}</div>` : ''}
    </div>`;

  // ---- Priority Actions ----
  const actionIcon = (code) => {
    const m = { 'fix-parse': '🔧', 'add-keywords': '🔑', 'rewrite-bullets': '✏️', 'rewrite-summary': '📝' };
    return m[code] || '➤';
  };
  const actionLift = (code) => {
    const m = { 'fix-parse': '+10–18pts', 'add-keywords': '+15–22pts', 'rewrite-bullets': '+7–12pts', 'rewrite-summary': '+5–9pts' };
    return m[code] || '';
  };

  const actionsHtml = actions.length ? `
    <div class="card" style="margin-bottom:14px;border-color:var(--accent)">
      ${cardTitle('📋', escapeHtml(tr('Recommended Actions (by impact)')), escapeHtml(tr('Fix these in order for maximum score improvement.')))}
      <ol style="margin:0;padding-left:20px;font-size:13px">
        ${actions.map(a => `
          <li style="padding:6px 0;border-bottom:1px solid var(--stroke)">
            <strong>${actionIcon(a.code)} ${escapeHtml(tr(a.detail || a.code))}</strong>
            <span class="badge badge-active" style="margin-left:8px;font-size:11px">${a.lift || actionLift(a.code)}</span>
            ${a.count != null ? ` <span style="color:var(--muted)">${escapeHtml(tr('({n} items)').replace('{n}', String(a.count)))}</span>` : ''}
          </li>`).join('')}
      </ol>
    </div>` : '';

  // ---- AI second opinion (optional) ----
  const aiInsight = data.aiInsight;
  const aiHtml = aiInsight
    ? `<div class="card" style="margin-bottom:14px;border-color:var(--accent-soft)">
        <div style="font-size:13px;font-weight:600;margin-bottom:8px">🤖 AI Second Opinion</div>
        <div style="font-size:13px;line-height:1.6">${escapeHtml(aiInsight)}</div>
       </div>`
    : '';

  // aiHtml, not aiInsight: the raw field is undefined when no second opinion was
  // requested, and `+ undefined` printed the word "undefined" under the actions.
  return postingWarningsHtml(data.postingWarnings) + jdCard + evCard + parseCard + actionsHtml + aiHtml;
}

// ============ Apply Workflow ============
async function renderApply() {
  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">Apply Workflow</h1>
    <p class="page-subtitle">HR-tailored workflow: analyze the posting, review the resume edits, then generate a CV + cover letter built for this role</p>

    <div class="card">
      <div class="card-title" style="margin-bottom:12px">Step 1: Job Details</div>
      <div class="grid grid-2">
        <div class="form-group">
          <label>Company Name</label>
          <input type="text" class="form-input" id="apply-company" placeholder="e.g. Acme Corp">
        </div>
        <div class="form-group">
          <label>Role Title</label>
          <input type="text" class="form-input" id="apply-role" placeholder="e.g. Senior Data Scientist">
        </div>
      </div>
      <div class="form-group">
        <label>Job Posting Text (required for tailoring)</label>
        <textarea class="form-textarea" id="apply-posting" rows="8" placeholder="Paste the full job posting here. The more detail you paste, the better the CV can be tailored..."></textarea>
      </div>
      <button class="btn btn-primary" onclick="analyzeAndTailor()">🔍 Analyze Job & Tailor Resume</button>
      <div id="apply-carried-note" style="display:none;margin-top:8px;font-size:12px;color:var(--muted)">
        ${escapeHtml(tr('Carried over from Evaluate Fit — edit any field above before analyzing.'))}
      </div>
    </div>

    <div id="apply-tailoring"></div>
    <div id="apply-results"></div>
  `;

  // If we just came from "Proceed to Apply", pre-fill and kick off the analysis
  // so the user is never asked to re-enter the same job twice.
  const carried = window._pendingApplyJob;
  if (carried && (carried.company || carried.role || carried.posting)) {
    if (carried.company) document.getElementById('apply-company').value = carried.company;
    if (carried.role) document.getElementById('apply-role').value = carried.role;
    if (carried.posting) document.getElementById('apply-posting').value = carried.posting;
    document.getElementById('apply-carried-note').style.display = 'block';
    if (carried.company && carried.role && carried.posting) {
      // All three fields present: auto-run the analysis, no re-click needed.
      setTimeout(() => analyzeAndTailor(), 60);
    }
  }
  window._pendingApplyJob = null;
}

// Step 2: HR tailoring review — shows exactly how the resume was reworked.
async function analyzeAndTailor() {
  const company = document.getElementById('apply-company').value.trim();
  const role = document.getElementById('apply-role').value.trim();
  const posting = document.getElementById('apply-posting').value.trim();

  if (!company || !role) { tAlert('Please enter both company name and role title.'); return; }
  if (!posting) { tAlert('Please paste the job posting text so the resume can be tailored to it.'); return; }

  window._applyContext = { company, role, posting };
  const panel = document.getElementById('apply-tailoring');
  panel.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:20px"><div class="loader"></div> HR manager is tailoring your resume to this posting...</div>';

  const language = currentUILanguage();
  const result = await API.post('tailor-resume', { company, role, posting, language });
  if (!result.ok) { panel.innerHTML = `<div class="alert alert-danger">${escapeHtml(result.error || 'Tailoring failed.')}</div>`; return; }
  const r = result.report;
  const sourceBadge = result.source === 'ai'
    ? '<span class="badge badge-active" style="margin-left:8px">AI</span>'
    : (result.warning ? `<span class="badge badge-rejected" style="margin-left:8px">Local fallback: ${escapeHtml(result.warning)}</span>` : '');
  window._tailoringReport = r;

  const localLanguageNotice = result.source !== 'ai' && language !== 'en'
    ? `<div class="alert alert-warning" style="margin-bottom:12px">${escapeHtml(tr('Local template content is in English. Configure a working AI model to generate content in the selected language.'))}</div>`
    : '';
  const coverageColor = r.coverage >= 70 ? 'var(--success)' : (r.coverage >= 40 ? 'var(--warning)' : 'var(--danger, var(--danger))');
  panel.innerHTML = `${localLanguageNotice}
    <div class="card" style="margin-top:16px;border-left:4px solid var(--accent)">
      <div class="card-header" style="align-items:flex-start">
        <div>
          <div class="card-title">Step 2: HR Tailoring Review ${sourceBadge}</div>
          <p style="font-size:13px;color:var(--muted);margin:2px 0 0">How your resume was adjusted for <strong>${escapeHtml(role)}</strong> at <strong>${escapeHtml(company)}</strong></p>
        </div>
        <div style="text-align:center;min-width:90px">
          <div style="font-size:26px;font-weight:800;color:${coverageColor}">${r.coverage}%</div>
          <div style="font-size:11px;color:var(--muted)">requirements matched</div>
        </div>
      </div>

      <div class="grid grid-2" style="margin-top:8px">
        <div style="border:1px solid rgba(111,240,192,.3);border-radius:8px;padding:12px;background:var(--success-soft)">
          <h3 style="font-size:13px;margin:0 0 8px;color:var(--success)">✓ Competencies highlighted (from your profile)</h3>
          <div style="display:flex;flex-wrap:wrap;gap:5px">
            ${r.matched.length ? r.matched.map(s => `<span class="badge" style="background:var(--accent-soft);color:var(--success)">${escapeHtml(s)}</span>`).join('') : '<span style="font-size:12px;color:var(--muted)">No direct keyword matches — add relevant skills to your profile.</span>'}
          </div>
        </div>
        <div style="border:1px solid rgba(255,128,152,.3);border-radius:8px;padding:12px;background:var(--danger-soft)">
          <h3 style="font-size:13px;margin:0 0 8px;color:var(--danger)">! Requirements to address honestly</h3>
          <p style="font-size:12px;margin:0;color:var(--danger)">${r.missing.length ? escapeHtml(r.missing.join(', ')) : 'All requirements in the posting appear to be covered by your profile.'}</p>
          <p style="font-size:11px;margin:6px 0 0;color:var(--danger)">These were NOT added to your CV as claims — only mention them if they are genuinely true.</p>
        </div>
      </div>

      <div style="margin-top:12px">
        <h3 style="font-size:13px;margin:0 0 6px">What the HR review changed</h3>
        <ul style="font-size:13px;padding-left:18px;margin:0;color:var(--text)">
          ${r.changes.map(c => `<li style="margin-bottom:4px">${escapeHtml(c)}</li>`).join('')}
        </ul>
      </div>

      <div class="form-group" style="margin-top:14px">
        <label>Tailored profile statement <span style="font-weight:normal;color:var(--muted)">(you can refine this before generating)</span></label>
        <textarea class="form-textarea" id="tailor-summary" rows="3">${escapeHtml(r.summary)}</textarea>
      </div>
      <div class="form-group">
        <label>Selected achievements for this role <span style="font-weight:normal;color:var(--muted)">(one per line)</span></label>
        <textarea class="form-textarea" id="tailor-highlights" rows="4">${escapeHtml((r.highlights || []).join('\n'))}</textarea>
      </div>

      <button class="btn btn-primary" onclick="generateDocuments()">Generate Tailored CV & Cover Letter</button>
    </div>
  `;
  document.getElementById('apply-results').innerHTML = '';
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function generateDocuments() {
  const company = document.getElementById('apply-company').value.trim();
  const role = document.getElementById('apply-role').value.trim();
  const posting = document.getElementById('apply-posting').value.trim();

  if (!company || !role || !posting) {
    tAlert('Please complete Step 1 (company, role and job posting) first.');
    return;
  }

  const summaryOverride = document.getElementById('tailor-summary')?.value.trim() || '';
  const highlightsOverride = (document.getElementById('tailor-highlights')?.value || '').split('\n').map(s => s.trim()).filter(Boolean);
  const payload = { company, role, posting, summaryOverride, highlightsOverride };

  const resultsDiv = document.getElementById('apply-results');
  resultsDiv.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:20px"><div class="loader"></div> Generating tailored documents...</div>';

  const [cvResult, clResult, cvPreview, clPreview] = await Promise.all([
    API.post('generate-cv', payload),
    API.post('generate-cover-letter', payload),
    API.post('generate-cv-preview', payload),
    API.post('generate-cover-letter-preview', payload),
  ]);

  // Handle generation errors gracefully
  if (!cvResult.ok || !cvResult.tex || !clResult.ok || !clResult.tex) {
    const errMsg = cvResult.error || clResult.error || 'Unknown error during document generation.';
    resultsDiv.innerHTML = `
      <div class="alert alert-danger">
        <strong>Generation failed:</strong> ${escapeHtml(errMsg)}<br>
        <span style="font-size:13px">Please make sure your Candidate Profile is filled in (at least name), then try again.</span>
      </div>
    `;
    return;
  }

  // Store results for preview interactions
  window._generatedDocs = { company, role, cv: cvResult, cl: clResult, cvHtml: cvPreview.html, clHtml: clPreview.html };

  // Also add to tracker as drafted — keep ALL HR-tailoring details + generated
  // doc metadata so they can be revisited from any page.
  const r = window._tailoringReport || {};
  const cvLatex = cvResult.tex || '';
  const clLatex = clResult.tex || '';
  await API.post('tracker', {
    company, role, sector: '', role_type: '', channel: '',
    status: 'drafted', contact_name: '', fitRating: r.coverage?.toString() || '',
    notes: `HR-tailored to this posting (${r.coverage ?? cov ?? 0}% requirements matched). ${r.missing?.length ? 'Missing: ' + r.missing.join(', ') : ''}. Drafted via web workflow`,
    cv_file: `cv/${cvResult.filename}`,
    cover_letter_file: `cover_letters/${clResult.filename}`,
    source: '', deadline: '',
    job_posting: posting,
    // Full tailoring report for review / re-use later
    tailor_coverage: r.coverage,
    tailor_matched: r.matched || [],
    tailor_missing: r.missing || [],
    tailor_summary: r.summary || '',
    tailor_highlights: r.highlights || [],
    tailor_changes: r.changes || [],
    // Generated document sources (LaTeX + rendered HTML previews)
    cv_latex: cvLatex.slice(0, 5000),
    cl_latex: clLatex.slice(0, 5000),
    cv_preview_html: cvPreview.html?.slice(0, 8000) || '',
    cl_preview_html: clPreview.html?.slice(0, 8000) || '',
  });

  resultsDiv.innerHTML = `
    <div class="alert alert-success">
      <strong>Tailored documents generated!</strong> The CV and cover letter are written for <strong>${escapeHtml(role)}</strong> at <strong>${escapeHtml(company)}</strong> using your real experience, reordered to match the posting. Saved as drafted in your tracker.
    </div>
    <div class="card" style="padding:0;overflow:hidden">
      <div style="display:flex;align-items:center;justify-content:space-between;background:var(--panel);border-bottom:1px solid var(--stroke);padding:8px 14px;flex-wrap:wrap;gap:8px">
        <div style="display:flex;gap:6px">
          <button class="btn btn-primary btn-sm" id="tab-btn-cv" onclick="switchDocPreview('cv')">📄 CV</button>
          <button class="btn btn-secondary btn-sm" id="tab-btn-cl" onclick="switchDocPreview('cl')">✉️ Cover Letter</button>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn btn-secondary btn-sm" onclick="printGeneratedDoc()">🖨️ Print / Save as PDF</button>
          <button class="btn btn-secondary btn-sm" onclick="openGeneratedDoc()">↗️ Open Full Page</button>
          ${isOwner() ? `<button class="btn btn-primary btn-sm" onclick="downloadCurrentDoc('tex')">⬇️ Download .tex</button>` : ''}
        </div>
      </div>
      <iframe id="doc-preview-frame" title="Document Preview" style="width:100%;height:720px;border:0;background:#fff"></iframe>
    </div>
    ${isOwner() ? `
    <details style="margin-top:10px">
      <summary style="cursor:pointer;color:var(--muted);font-size:13px">Advanced: view / copy raw LaTeX source</summary>
      <div class="card" style="margin-top:8px">
        <div class="card-header">
          <div class="card-title">LaTeX Source — ${escapeHtml(cvResult.filename)}</div>
          <button class="btn btn-secondary btn-sm" onclick="copyToClipboard('cv-code')">Copy CV</button>
        </div>
        <div class="code-block" id="cv-code" style="max-height:220px;overflow:auto">${escapeHtml(cvResult.tex)}</div>
      </div>
      <div class="card" style="margin-top:8px">
        <div class="card-header">
          <div class="card-title">LaTeX Source — ${escapeHtml(clResult.filename)}</div>
          <button class="btn btn-secondary btn-sm" onclick="copyToClipboard('cl-code')">Copy Cover Letter</button>
        </div>
        <div class="code-block" id="cl-code" style="max-height:220px;overflow:auto">${escapeHtml(clResult.tex)}</div>
      </div>
      <p style="font-size:12px;color:var(--muted);margin-top:8px">To compile to PDF: save the .tex files into the repo's <code>cv/</code> and <code>cover_letters/</code> folders, then run <code>lualatex</code> (CV) and <code>xelatex</code> (cover letter).</p>
    </details>
    ` : ''}
  `;
  switchDocPreview('cv');
}

let currentDocTab = 'cv';
function switchDocPreview(tab) {
  currentDocTab = tab;
  const d = window._generatedDocs;
  if (!d) return;
  const frame = document.getElementById('doc-preview-frame');
  const html = tab === 'cv' ? d.cvHtml : d.clHtml;
  frame.srcdoc = html;
  const cvBtn = document.getElementById('tab-btn-cv');
  const clBtn = document.getElementById('tab-btn-cl');
  if (cvBtn) cvBtn.className = 'btn btn-sm ' + (tab === 'cv' ? 'btn-primary' : 'btn-secondary');
  if (clBtn) clBtn.className = 'btn btn-sm ' + (tab === 'cl' ? 'btn-primary' : 'btn-secondary');
}

function printGeneratedDoc() {
  const frame = document.getElementById('doc-preview-frame');
  if (frame && frame.contentWindow) {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  }
}

function openGeneratedDoc() {
  const d = window._generatedDocs;
  if (!d) return;
  const html = currentDocTab === 'cv' ? d.cvHtml : d.clHtml;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function downloadCurrentDoc() {
  const d = window._generatedDocs;
  if (!d) return;
  if (currentDocTab === 'cv') {
    downloadFile(d.cv.filename, 'cv-code');
  } else {
    downloadFile(d.cl.filename, 'cl-code');
  }
}

function copyToClipboard(id) {
  const text = document.getElementById(id)?.textContent || '';
  navigator.clipboard.writeText(text).then(() => {
    showToast(tr('Copied to clipboard'), 'success');
  }).catch(() => {
    showToast(tr('Copy failed'), 'error');
  });
}

function downloadFile(filename, codeId) {
  const el = document.getElementById(codeId);
  const content = el ? el.textContent : '';
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'document.tex';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(tr('Downloaded') + ' ' + (filename || 'document.tex'), 'success', tr('Saved to your downloads folder'));
}

// ============ Tracker ============
async function renderTracker() {
  const tracker = await API.get('tracker');

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Application Tracker'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Track every application from drafted to outcome — add new applications via the Apply Workflow page'))}</p>
    ${aiOptInCard('tracker/insights')}

    <div class="table-container">
      ${tracker.length === 0 ? `<div class="empty-state">${escapeHtml(tr('No applications tracked yet.'))}</div>` :
        `<table>
          <tr><th>${escapeHtml(tr('Date'))}</th><th>${escapeHtml(tr('Company'))}</th><th>${escapeHtml(tr('Role'))}</th><th>${escapeHtml(tr('Channel'))}</th><th>${escapeHtml(tr('Contact'))}</th><th>${escapeHtml(tr('Status'))}</th><th>${escapeHtml(tr('Fit'))}</th><th>${escapeHtml(tr('Deadline'))}</th><th>${escapeHtml(tr('Follow-up'))}</th><th>${escapeHtml(tr('Rej. Reason'))}</th><th>${escapeHtml(tr('Actions'))}</th></tr>
          ${tracker.map((t, i) => `<tr>
            <td>${t.date || '-'}</td>
            <td>${t.company || '-'}</td>
            <td>${t.role || '-'}</td>
            <td>${escapeHtml(tr(t.channel || '-'))}</td>
            <td style="font-size:12px;color:var(--muted)">${escapeHtml((t.contact_name||'')+(t.company_email?' '+t.company_email:''))}</td>
            <td><span class="badge badge-${t.status || 'drafted'}">${escapeHtml(tr(t.status || '-'))}</span></td>
            <td>${(() => {
              if (t.fit_score === '' || t.fit_score === undefined || t.fit_score === null) return '-';
              const n = Number(t.fit_score);
              const low = Number.isFinite(n) && n < 35;
              return `<span class="badge ${low ? 'badge-rejected' : 'badge-active'}">${escapeHtml(String(t.fit_score))}/100</span>` +
                `${low ? `<div style="font-size:11px;margin-top:3px;color:#faad14">⚠ ${escapeHtml(tr('Not worth applying'))}</div>` : ''}` +
                `${t.fit_tone ? `<div style="font-size:11px;color:var(--muted)">${escapeHtml(tr(t.fit_tone))}</div>` : ''}`;
            })()}</td>
            <td>${t.deadline || '-'}</td>
            <td>${followUpCell(t)}</td>
            <td style="font-size:11px;color:var(--muted)">${escapeHtml((t.rejection_stage?t.rejection_stage+' | ':'')+(t.rejection_reason||''))}</td>
            <td>
              ${t.cv_latex ? `<button class="btn btn-secondary btn-sm" onclick="viewCV(${i})" title="${escapeHtml(tr('View generated CV'))}">📄</button>` : ''}
              ${t.cl_latex ? `<button class="btn btn-secondary btn-sm" onclick="viewCL(${i})" title="${escapeHtml(tr('View Cover Letter'))}">✉️</button>` : ''}
              ${t.tailor_summary ? `<button class="btn btn-secondary btn-sm" onclick="viewTailoring(${i})" title="${escapeHtml(tr('View HR tailoring details'))}">🔍</button>` : ''}
              ${t.job_posting ? `<button class="btn btn-secondary btn-sm" onclick="viewJobPosting(${i})" title="${escapeHtml(tr('View saved job posting'))}">📝</button>` : ''}
              <button class="btn btn-primary btn-sm" onclick="prepForInterview(${i})">🎤 ${escapeHtml(tr('Prep'))}</button>
              <button class="btn btn-secondary btn-sm" onclick="editTrackerEntry(${i})">${escapeHtml(tr('Edit'))}</button>
              <button class="btn btn-danger btn-sm" onclick="deleteTrackerEntry(${i})">${escapeHtml(tr('Delete'))}</button>
            </td>
          </tr>`).join('')}
        </table>`
      }
    </div>
  `;
}

function showAddTrackerModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal">
      <div class="modal-header sticky">
        <div class="modal-title">Add Application</div>
        <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">&times;</button>
      </div>
      <div class="grid grid-2">
        <div class="form-group"><label>Company</label><input type="text" class="form-input" id="t-company"></div>
        <div class="form-group"><label>Role</label><input type="text" class="form-input" id="t-role"></div>
        <div class="form-group"><label>Sector</label><input type="text" class="form-input" id="t-sector"></div>
        <div class="form-group"><label>Channel</label>
          <select class="form-select" id="t-channel"><option value="">-</option><option value="portal">Portal</option><option value="online">Online</option><option value="referral">Referral</option></select>
        </div>
        <div class="form-group"><label>Contact Person</label><input type="text" class="form-input" id="t-contact" placeholder="e.g. Jane Smith, Recruiter"></div>
        <div class="form-group"><label>Company Email</label><input type="email" class="form-input" id="t-email" placeholder="jane@company.com"></div>
        <div class="form-group"><label>Status</label>
          <select class="form-select" id="t-status">
            <option value="drafted">Drafted</option><option value="applied">Applied</option>
            <option value="interview">Interview</option><option value="offer">Offer</option>
            <option value="hired">Hired</option><option value="rejected">Rejected</option>
            <option value="no_response">No Response</option><option value="withdrawn">Withdrawn</option>
          </select>
        </div>
        <div class="form-group"><label>Fit Rating (0-100)</label><input type="number" class="form-input" id="t-fit" min="0" max="100"></div>
        <div class="form-group"><label>Deadline</label><input type="date" class="form-input" id="t-deadline"></div>
        <div class="form-group"><label>Last Touched</label><input type="date" class="form-input" id="t-last-touched"></div>
        <div class="form-group"><label>Next Follow-up</label><input type="date" class="form-input" id="t-next-followup"></div>
        <div class="form-group"><label>Source URL</label><input type="text" class="form-input" id="t-source"></div>
      </div>
      <div class="grid grid-2" style="margin-top:8px;padding-top:12px;border-top:1px solid var(--stroke)">
        <div class="form-group"><label>Rejection Stage</label>
          <select class="form-select" id="t-rej-stage"><option value="">-</option><option value="application">Application Screen</option><option value="phone">Phone Screen</option><option value="onsite">Onsite Interview</option><option value="final">Final Round</option><option value="offer">Offer Stage</option></select>
        </div>
        <div class="form-group"><label>Rejection Reason</label>
          <input type="text" class="form-input" id="t-rej-reason" placeholder="e.g. Lack of experience in X, Salary mismatch">
        </div>
      </div>
      <button class="btn btn-primary" onclick="saveTrackerEntry()">Save</button>
    </div>
  `;
  document.body.appendChild(modal);
}

async function saveTrackerEntry() {
  const data = {
    company: document.getElementById('t-company').value,
    role: document.getElementById('t-role').value,
    sector: document.getElementById('t-sector').value,
    channel: document.getElementById('t-channel').value,
    contact_name: document.getElementById('t-contact').value,
    company_email: document.getElementById('t-email').value,
    status: document.getElementById('t-status').value,
    fitRating: document.getElementById('t-fit').value,
    deadline: document.getElementById('t-deadline').value,
    last_touched: document.getElementById('t-last-touched').value,
    next_followup: document.getElementById('t-next-followup').value,
    source: document.getElementById('t-source').value,
    rejection_stage: document.getElementById('t-rej-stage').value,
    rejection_reason: document.getElementById('t-rej-reason').value,
    date: new Date().toISOString().split('T')[0],
  };
  await API.post('tracker', data);
  document.querySelector('.modal-overlay').remove();
  renderTracker();
}

async function editTrackerEntry(id) {
  const tracker = await API.get('tracker');
  const t = tracker[id];
  showAddTrackerModal();
  setTimeout(() => {
    document.getElementById('t-company').value = t.company || '';
    document.getElementById('t-role').value = t.role || '';
    document.getElementById('t-sector').value = t.sector || '';
    document.getElementById('t-channel').value = t.channel || '';
    document.getElementById('t-contact').value = t.contact_name || '';
    document.getElementById('t-email').value = t.company_email || '';
    document.getElementById('t-status').value = t.status || 'drafted';
    document.getElementById('t-fit').value = t.fitRating || '';
    document.getElementById('t-deadline').value = t.deadline || '';
    document.getElementById('t-last-touched').value = t.last_touched || '';
    document.getElementById('t-next-followup').value = t.next_followup || '';
    document.getElementById('t-source').value = t.source || '';
    document.getElementById('t-rej-stage').value = t.rejection_stage || '';
    document.getElementById('t-rej-reason').value = t.rejection_reason || '';
    // Change save to update
    const btn = document.querySelector('.modal-overlay .btn-primary');
    btn.onclick = async () => {
      const data = {
        company: document.getElementById('t-company').value,
        role: document.getElementById('t-role').value,
        sector: document.getElementById('t-sector').value,
        channel: document.getElementById('t-channel').value,
        contact_name: document.getElementById('t-contact').value,
        company_email: document.getElementById('t-email').value,
        status: document.getElementById('t-status').value,
        fitRating: document.getElementById('t-fit').value,
        deadline: document.getElementById('t-deadline').value,
        last_touched: document.getElementById('t-last-touched').value,
        next_followup: document.getElementById('t-next-followup').value,
        source: document.getElementById('t-source').value,
        rejection_stage: document.getElementById('t-rej-stage').value,
        rejection_reason: document.getElementById('t-rej-reason').value,
      };
      await API.put(`tracker/${id}`, data);
      document.querySelector('.modal-overlay').remove();
      renderTracker();
    };
  }, 100);
}

async function deleteTrackerEntry(id) {
  showConfirmModal('Delete this tracker entry?', async () => {
    const res = await API.del(`tracker/${id}`);
    if (res.ok) {
      renderTracker();
    } else {
      tAlert('Delete failed: ' + (res.error || 'Unknown error'));
    }
  });
}

/**
 * Show a modal displaying the saved job posting text for a tracker entry.
 * This lets users review the original posting at any time from the Tracker page.
 */
function viewJobPosting(id) {
  API.get('tracker').then(tracker => {
    const t = tracker[id];
    if (!t || !t.job_posting) return;
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal" style="max-width:700px">
        <div class="modal-header sticky">
          <div class="modal-title">Job Posting — ${esc(t.company || '-')}/ ${esc(t.role || '-')}</div>
          <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">&times;</button>
        </div>
        <div class="code-block" style="max-height:50vh;overflow:auto;font-size:13px">${escapeHtml(t.job_posting)}</div>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <button class="btn btn-secondary" onclick="copyToClipboard('job-posting-text')">📋 Copy</button>
          <button class="btn btn-primary" onclick="this.closest('.modal-overlay').remove()">Close</button>
        </div>
        <div id="job-posting-text" style="display:none">${escapeHtml(t.job_posting)}</div>
      </div>
    `;
    document.body.appendChild(modal);
  });
}

/** Show a saved CV / cover letter as a formatted document, with LaTeX source optional. */
function showDocumentModal({ prefix, title, html, latex }) {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  const formatted = html
    ? `<iframe id="${prefix}-formatted" title="${escapeHtml(title)}" srcdoc="${escapeHtml(html)}" style="display:block;width:100%;height:60vh;border:1px solid var(--stroke);border-radius:8px;background:#fff"></iframe>`
    : `<div id="${prefix}-formatted" class="alert alert-info">${escapeHtml(tr('No formatted preview saved for this document. Generate it again to create one.'))}</div>`;
  modal.innerHTML = `
    <div class="modal" style="max-width:920px;width:94%">
      <div class="modal-header sticky">
        <div class="modal-title">${escapeHtml(title)}</div>
        <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">&times;</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <button class="btn btn-secondary btn-sm" id="${prefix}-tab-formatted" onclick="toggleDocumentView('${prefix}','formatted')">${escapeHtml(tr('Formatted'))}</button>
        <button class="btn btn-secondary btn-sm" id="${prefix}-tab-source" onclick="toggleDocumentView('${prefix}','source')">${escapeHtml(tr('LaTeX source'))}</button>
      </div>
      <div id="${prefix}-formatted-wrap">${formatted}</div>
      <div id="${prefix}-source" class="code-block" style="display:none;max-height:55vh;overflow:auto;font-size:12px">${escapeHtml(latex || '')}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button class="btn btn-secondary" onclick="copyToClipboard('${prefix}-text')">📋 ${escapeHtml(tr('Copy LaTeX'))}</button>
        <button class="btn btn-primary" onclick="this.closest('.modal-overlay').remove()">${escapeHtml(tr('Close'))}</button>
      </div>
      <div id="${prefix}-text" style="display:none">${escapeHtml(latex || '')}</div>
    </div>`;
  document.body.appendChild(modal);
  toggleDocumentView(prefix, 'formatted');
}

function toggleDocumentView(prefix, mode) {
  const fmt = document.getElementById(prefix + '-formatted-wrap');
  const src = document.getElementById(prefix + '-source');
  const fmtTab = document.getElementById(prefix + '-tab-formatted');
  const srcTab = document.getElementById(prefix + '-tab-source');
  if (!fmt || !src) return;
  const showFormatted = mode === 'formatted';
  fmt.style.display = showFormatted ? 'block' : 'none';
  src.style.display = showFormatted ? 'none' : 'block';
  if (fmtTab) fmtTab.classList.toggle('btn-primary', showFormatted);
  if (srcTab) srcTab.classList.toggle('btn-primary', !showFormatted);
}

/** Show the saved CV for a tracker entry. */
function viewCV(id) {
  API.get('tracker').then(tracker => {
    const t = tracker[id];
    if (!t || (!t.cv_latex && !t.cv_preview_html)) return;
    showDocumentModal({
      prefix: 'cv-doc',
      title: `CV — ${t.company || '-'}/ ${t.role || '-'}`,
      html: t.cv_preview_html || '',
      latex: t.cv_latex || '',
    });
  });
}

/** Show the saved cover letter for a tracker entry. */
function viewCL(id) {
  API.get('tracker').then(tracker => {
    const t = tracker[id];
    if (!t || (!t.cl_latex && !t.cl_preview_html)) return;
    showDocumentModal({
      prefix: 'cl-doc',
      title: `Cover Letter — ${t.company || '-'}/ ${t.role || '-'}`,
      html: t.cl_preview_html || '',
      latex: t.cl_latex || '',
    });
  });
}

/** Show a modal with the HR tailoring report details for a tracker entry. */
function viewTailoring(id) {
  API.get('tracker').then(tracker => {
    const t = tracker[id];
    if (!t || !t.tailor_summary) return;
    const matched = Array.isArray(t.tailor_matched) ? t.tailor_matched.join(', ') : '';
    const missing = Array.isArray(t.tailor_missing) ? t.tailor_missing.join(', ') : '';
    const highlights = Array.isArray(t.tailor_highlights) ? t.tailor_highlights.join('\n') : '';
    const changes = Array.isArray(t.tailor_changes) ? t.tailor_changes.join('\n') : '';
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal" style="max-width:750px">
        <div class="modal-header sticky">
          <div class="modal-title">HR Tailoring Review — ${esc(t.company || '-')}/ ${esc(t.role || '-')}</div>
          <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">&times;</button>
        </div>
        <div style="padding:4px 8px">
          <p><strong>Coverage:</strong> ${t.tailor_coverage ?? '?'}%</p>
          <p><strong>Matched competencies:</strong> ${esc(matched || '—')}</p>
          <p><strong>Missing (do not fabricate):</strong> ${esc(missing || 'None detected')}</p>
          <p><strong>Tailored summary:</strong></p>
          <div class="code-block" style="max-height:80px;overflow:auto;font-size:13px;margin-bottom:8px">${escapeHtml(t.tailor_summary || '')}</div>
          <p><strong>Selected highlights:</strong></p>
          <div class="code-block" style="max-height:120px;overflow:auto;font-size:13px;margin-bottom:8px">${escapeHtml(highlights || '—')}</div>
          <p><strong>What the HR review changed:</strong></p>
          <div class="code-block" style="max-height:160px;overflow:auto;font-size:13px">${escapeHtml(changes || '—')}</div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <button class="btn btn-primary" onclick="this.closest('.modal-overlay').remove()">Close</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  });
}

// Custom confirmation modal (native confirm() may be blocked in embedded previews)
function showConfirmModal(message, onConfirm) {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal" style="max-width:380px">
      <div class="modal-header sticky">
        <div class="modal-title">Confirm Action</div>
        <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">&times;</button>
      </div>
      <p style="margin:0 0 20px">${escapeHtml(message)}</p>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn btn-secondary" id="confirm-cancel">Cancel</button>
        <button class="btn btn-danger" id="confirm-ok">Delete</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('#confirm-cancel').onclick = () => modal.remove();
  modal.querySelector('#confirm-ok').onclick = async () => {
    modal.remove();
    await onConfirm();
  };
}

/**
 * Pre-populate the Interview Prep page with data from a tracker entry.
 * Switches the user to the interview tab so they can immediately generate
 * a tailored prep pack (STAR examples, likely questions, talking points).
 */
function prepForInterview(id) {
  API.get('tracker').then(tracker => {
    const t = tracker[id];
    if (!t) return;
    // Navigate to the tracker-based tab of Interview Prep.
    interviewMode = 'job';
    interviewDraft.company = t.company || '';
    interviewDraft.role = t.role || '';
    interviewDraft.posting = t.job_posting || '';
    currentPage = 'interview';
    // Activate the Interview Prep sidebar item to match standard navigation behavior.
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    const navItem = document.querySelector('.nav-item[data-page="interview"]');
    if (navItem) navItem.classList.add('active');
    renderPage();
    setTimeout(() => {
      document.getElementById('int-company').value = t.company || '';
      document.getElementById('int-role').value = t.role || '';
      // Pre-populate the saved job posting if available.
      const postingEl = document.getElementById('int-posting');
      if (postingEl && t.job_posting) {
        postingEl.value = t.job_posting;
      }
      // Auto-select the matching entry in the dropdown so the UI reflects where we came from.
      if (document.getElementById('int-tracker-select')) chooseTrackerOption(id);
    }, 150);
  });
}

/**
 * When the user selects an application from the tracker dropdown on the
 * Interview Prep page, fill in Company and Role from the chosen entry.
 * If a saved job_posting exists, it is also pre-populated into the textarea.
 */
function toggleTrackerSelect(event) {
  if (event) event.stopPropagation();
  const menu = document.getElementById('int-tracker-menu');
  if (menu) menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
}

function chooseTrackerOption(index) {
  const menu = document.getElementById('int-tracker-menu');
  const label = document.getElementById('int-tracker-value');
  const chosen = menu?.querySelector(`.custom-select-option[data-index="${index === null ? '' : index}"]`);
  if (label) label.textContent = chosen?.textContent || '-- select none --';
  menu?.querySelectorAll('.custom-select-option').forEach(o => o.classList.remove('selected'));
  chosen?.classList.add('selected');
  if (menu) menu.style.display = 'none';
  onTrackerSelect(index === null ? '' : String(index));
}

function onTrackerSelect(idx) {
  // Clear fields when user selects "-- select none --" or no entry
  if (idx === '' || idx === null || typeof idx === 'undefined') {
    document.getElementById('int-company').value = '';
    document.getElementById('int-role').value = '';
    document.getElementById('int-posting').value = '';
    return;
  }
  API.get('tracker').then(tracker => {
    const t = tracker[parseInt(idx, 10)];
    if (!t) return;
    document.getElementById('int-company').value = t.company || '';
    document.getElementById('int-role').value = t.role || '';
    const postingEl = document.getElementById('int-posting');
    if (postingEl) postingEl.value = t.job_posting || '';
  });
}

document.addEventListener('click', event => {
  const root = event.target.closest?.('#int-tracker-select');
  if (!root) {
    const menu = document.getElementById('int-tracker-menu');
    if (menu) menu.style.display = 'none';
  }
});

// ============ Interview Prep ============
let interviewMode = 'job';
const interviewDraft = {
  company: '', role: '', posting: '',
  customQuestions: '', customCompany: '', customRole: '',
};

const INTERVIEW_FIELDS = {
  company: 'int-company',
  role: 'int-role',
  posting: 'int-posting',
  customQuestions: 'int-custom-questions',
  customCompany: 'int-custom-company',
  customRole: 'int-custom-role',
};

function saveInterviewDraft() {
  Object.entries(INTERVIEW_FIELDS).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (el) interviewDraft[key] = el.value;
  });
}

function restoreInterviewDraft() {
  Object.entries(INTERVIEW_FIELDS).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (el && interviewDraft[key]) el.value = interviewDraft[key];
  });
}

function switchInterviewMode(mode) {
  saveInterviewDraft();
  interviewMode = mode === 'custom' ? 'custom' : 'job';
  const results = document.getElementById('int-results');
  if (results) results.innerHTML = '';
  renderInterview();
}

async function renderInterview() {
  const tracker = await API.get('tracker');
  const hasEntries = tracker.length > 0;
  const options = hasEntries
    ? tracker.map((t, i) => `<div class="custom-select-option" data-index="${i}" onclick="chooseTrackerOption(${i})">${esc(t.company || '-')}/ ${esc(t.role || '-')} (${esc(t.status || 'drafted')})</div>`).join('')
    : '';
  const isCustom = interviewMode === 'custom';

  const jobForm = `
    <div class="card">
      <div class="form-group">
        <label>Select from Tracker (optional)</label>
        <div class="custom-select" id="int-tracker-select">
          <button type="button" class="custom-select-trigger" onclick="toggleTrackerSelect(event)">
            <span id="int-tracker-value">-- select none --</span><span class="custom-select-arrow">▾</span>
          </button>
          <div class="custom-select-menu" id="int-tracker-menu" style="display:none">
            <div class="custom-select-option selected" data-index="" onclick="chooseTrackerOption(null)">-- select none --</div>
            ${options}
          </div>
        </div>
        <p style="font-size:12px;color:var(--muted);margin-top:4px">Choose an application or fill in manually below.</p>
      </div>
      <div class="grid grid-2">
        <div class="form-group"><label>Company</label><input type="text" class="form-input" id="int-company" placeholder="e.g. Acme Corp"></div>
        <div class="form-group"><label>Role</label><input type="text" class="form-input" id="int-role" placeholder="e.g. Senior Data Scientist"></div>
      </div>
      <div class="form-group">
        <label>Job Posting (optional, for tailored questions)</label>
        <textarea class="form-textarea" id="int-posting" rows="6" placeholder="Paste the job posting text..."></textarea>
      </div>
      <button class="btn btn-primary" onclick="generateInterviewPrep()">${escapeHtml(tr('Generate Prep Pack'))}</button>
    </div>
  `;

  const customForm = `
    <div class="card">
      <div class="form-group">
        <label>${escapeHtml(tr('Your Questions (one per line)'))}</label>
        <textarea class="form-textarea" id="int-custom-questions" rows="7" placeholder="${escapeHtml(tr('Type your questions, one per line. Example: Tell me about a time you handled a difficult stakeholder.'))}"></textarea>
        <p style="font-size:12px;color:var(--muted);margin-top:4px">${escapeHtml(tr('We will use your profile to build a tailored prep pack for each question.'))}</p>
      </div>
      <div class="grid grid-2">
        <div class="form-group"><label>${escapeHtml(tr('Company (optional)'))}</label><input type="text" class="form-input" id="int-custom-company" placeholder="e.g. Acme Corp"></div>
        <div class="form-group"><label>${escapeHtml(tr('Role (optional)'))}</label><input type="text" class="form-input" id="int-custom-role" placeholder="e.g. Senior Data Scientist"></div>
      </div>
      <button class="btn btn-primary" onclick="generateCustomInterviewPrep()">${escapeHtml(tr('Generate Prep Pack'))}</button>
    </div>
  `;

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">Interview Preparation</h1>
    <p class="page-subtitle">Generate stage-specific prep pack: STAR examples, likely questions, talking points</p>

    <div class="tabs">
      <button type="button" class="tab ${isCustom ? '' : 'active'}" onclick="switchInterviewMode('job')">${escapeHtml(tr('Job / Tracker'))}</button>
      <button type="button" class="tab ${isCustom ? 'active' : ''}" onclick="switchInterviewMode('custom')">${escapeHtml(tr('Custom Questions'))}</button>
    </div>

    ${isCustom ? customForm : jobForm}
    <div id="int-results"></div>
  `;
  restoreInterviewDraft();
}

function renderPrepError(resultsDiv, error) {
  resultsDiv.innerHTML = `<div class="alert alert-warning">${escapeHtml(error.message || String(error))}</div>`;
}

/** Prep items may be legacy strings or { text, example } objects. */
function prepItemText(item) {
  return typeof item === 'string' ? item : String(item?.text || '');
}

function prepExampleHtml(item) {
  const example = typeof item === 'string' ? '' : String(item?.example || '');
  if (!example) return '';
  return `<div style="font-size:12px;color:var(--muted);margin-top:4px;padding-left:10px;border-left:2px solid var(--stroke)"><strong>${escapeHtml(tr('Example'))}:</strong> ${escapeHtml(example)}</div>`;
}

function renderPrepPack(prep, options = {}) {
  const resultsDiv = document.getElementById('int-results');
  if (!resultsDiv) return;
  const custom = !!options.custom;
  const sourceBadge = prep.source === 'ai'
    ? `<span class="badge badge-active" style="margin-left:8px">AI</span>${prep.servedFromCache ? `<span class="badge" style="margin-left:4px;font-size:11px" title="${escapeHtml(tr('This answer was saved locally the first time and is now served without re-calling the AI.'))}">${escapeHtml(tr('from local cache'))}</span>` : ''}`
    : (prep.warning ? `<span class="badge badge-interview" style="margin-left:8px">📋 ${escapeHtml(tr('Template version'))}</span>` : '');
  // Friendly, non-alarming note when the AI layer fell back to templates.
  const fallbackNote = (prep.source !== 'ai' && prep.warning)
    ? `<div class="alert alert-info" style="font-size:12px;margin:10px 0 0">${escapeHtml(prep.warning)}</div>` : '';

  const answersHtml = custom ? `
    <div class="card">
      <div class="card-title">${escapeHtml(tr('Your Questions & Suggested Answers'))} ${sourceBadge}</div>
      ${(prep.answers || []).map((a, i) => `
        <div style="padding:12px;border:1px solid var(--stroke);border-radius:8px;margin-bottom:10px">
          <strong>${i + 1}. ${escapeHtml(a.question)}</strong>
          ${a.approach ? `<div style="font-size:13px;margin-top:6px"><strong>${escapeHtml(tr('Approach'))}:</strong> ${escapeHtml(a.approach)}</div>` : ''}
          ${(a.talkingPoints || []).length ? `<div style="font-size:13px;margin-top:6px"><strong>${escapeHtml(tr('Talking points'))}:</strong><ul style="padding-left:20px;margin:4px 0">${a.talkingPoints.map(t => `<li>${escapeHtml(prepItemText(t))}${prepExampleHtml(t)}</li>`).join('')}</ul></div>` : ''}
          ${a.example ? `<div style="font-size:13px;margin-top:6px"><strong>${escapeHtml(tr('Example'))}:</strong> ${escapeHtml(a.example)}</div>` : ''}
          ${(a.pitfalls || []).length ? `<div style="font-size:13px;margin-top:6px"><strong>${escapeHtml(tr('Watch out for'))}:</strong><ul style="padding-left:20px;margin:4px 0">${a.pitfalls.map(p => `<li>${escapeHtml(prepItemText(p))}${prepExampleHtml(p)}</li>`).join('')}</ul></div>` : ''}
        </div>
      `).join('')}
    </div>
  ` : '';

  const likelyQuestionsHtml = custom ? '' : `
    <div class="card">
      <div class="card-title">${escapeHtml(tr('Likely Interview Questions'))}</div>
      <ol style="font-size:14px;padding-left:20px">
        ${(prep.likelyQuestions || []).map(q => `<li style="margin-bottom:10px">${escapeHtml(prepItemText(q))}${prepExampleHtml(q)}</li>`).join('')}
      </ol>
    </div>
  `;
  const talkingPointsHtml = (!custom || (prep.talkingPoints || []).length) ? `
    <div class="card">
      <div class="card-title">${escapeHtml(tr('Talking Points'))}</div>
      <ul style="font-size:14px;padding-left:20px">
        ${(prep.talkingPoints || []).map(t => `<li style="margin-bottom:10px">${escapeHtml(prepItemText(t))}${prepExampleHtml(t)}</li>`).join('')}
      </ul>
    </div>
  ` : '';
  const questionsToAskHtml = (!custom || (prep.questionsToAsk || []).length) ? `
    <div class="card">
      <div class="card-title">${escapeHtml(tr('Questions to Ask the Interviewer'))}</div>
      <ul style="font-size:14px;padding-left:20px">
        ${(prep.questionsToAsk || []).map(q => `<li style="margin-bottom:10px">${escapeHtml(prepItemText(q))}${prepExampleHtml(q)}</li>`).join('')}
      </ul>
    </div>
  ` : '';

  resultsDiv.innerHTML = `
    ${fallbackNote}
    ${answersHtml}
    <div class="card">
      <div class="card-title">${escapeHtml(tr('STAR Examples'))} ${custom ? '' : sourceBadge}</div>
      ${(prep.starExamples || []).map(s => `
        <div style="padding:12px;border:1px solid var(--stroke);border-radius:8px;margin-bottom:8px">
          <strong>${escapeHtml(s.title)}</strong>
          <div style="font-size:13px;margin-top:4px"><strong>S:</strong> ${escapeHtml(s.situation)}</div>
          <div style="font-size:13px"><strong>T:</strong> ${escapeHtml(s.task)}</div>
          <div style="font-size:13px"><strong>A:</strong> ${escapeHtml(s.action)}</div>
          <div style="font-size:13px"><strong>R:</strong> ${escapeHtml(s.result)}</div>
        </div>
      `).join('')}
    </div>

    ${likelyQuestionsHtml}
    ${talkingPointsHtml}
    ${questionsToAskHtml}
  `;
}

async function generateInterviewPrep() {
  const company = document.getElementById('int-company').value.trim();
  const role = document.getElementById('int-role').value.trim();
  const posting = document.getElementById('int-posting').value.trim();

  if (!company || !role) return;

  const resultsDiv = document.getElementById('int-results');
  resultsDiv.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:20px"><div class="loader"></div> ${escapeHtml(tr('Building prep pack...'))}</div>`;

  try {
    const prep = await API.post('interview-prep', {
      company, role, posting, language: currentUILanguage(),
    });
    renderPrepPack(prep, { custom: false });
  } catch (e) {
    renderPrepError(resultsDiv, e);
  }
}

async function generateCustomInterviewPrep() {
  const raw = document.getElementById('int-custom-questions')?.value || '';
  const questions = raw.split(/\r?\n/).map(q => q.trim()).filter(Boolean);
  if (!questions.length) {
    tAlert('Enter at least one question.');
    return;
  }
  const company = document.getElementById('int-custom-company')?.value.trim() || '';
  const role = document.getElementById('int-custom-role')?.value.trim() || '';

  const resultsDiv = document.getElementById('int-results');
  resultsDiv.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:20px"><div class="loader"></div> ${escapeHtml(tr('Building prep pack for your questions...'))}</div>`;

  try {
    const prep = await API.post('interview-prep', {
      mode: 'custom', questions, company, role, language: currentUILanguage(),
    });
    renderPrepPack(prep, { custom: true });
  } catch (e) {
    renderPrepError(resultsDiv, e);
  }
}

// ============ LLM Configuration ============
let llmTestSeq = 0;

function llmModelStatusHtml(model) {
  const status = model.lastError
    ? `<span class="badge badge-rejected">${escapeHtml(tr('Failed'))}</span>`
    : (model.lastSuccess ? `<span class="badge badge-active">OK</span>` : `<span class="badge badge-draft">${escapeHtml(tr('Untested'))}</span>`);
  const disabled = model.enabled === false ? `<span class="badge badge-draft">${escapeHtml(tr('Disabled'))}</span>` : '';
  const error = model.lastError
    ? `<div style="font-size:11px;color:var(--danger);margin-top:4px">${escapeHtml(model.lastError)}</div>`
    : '';
  return `${status} ${disabled}${error}`;
}

async function renderLLMConfig() {
  const config = await API.get('llm-config');
  window._llmConfig = config;
  const models = config.models || [];
  const active = config.activeModelId || 'auto';

  // A private model cannot be the workspace-wide active model: other members
  // would not be allowed to use it. Keep those options visible but disabled.
  const options = `<option value="auto"${active === 'auto' ? ' selected' : ''}>${escapeHtml(tr('AUTO - try models in order'))}</option>` +
    models.map(m => `<option value="${escapeHtml(m.id)}"${active === m.id ? ' selected' : ''}${m.visibility === 'private' ? ' disabled' : ''}>${escapeHtml(m.label || m.model)}${m.visibility === 'private' ? ' — ' + escapeHtml(tr('Private')) : ''}</option>`).join('');

  const rows = models.length ? models.map(m => {
    const canManage = m.canManage === true;
    const owner = m.ownerName || (m.ownerId === config.currentUserId ? tr('You') : '');
    const visibility = m.visibility === 'private'
      ? `<span class="badge badge-drafted" title="${escapeHtml(tr('Only you and the owner can see this model'))}">${escapeHtml(tr('Private'))}</span>`
      : `<span class="badge badge-active" title="${escapeHtml(tr('Every member can see this model'))}">${escapeHtml(tr('Shared'))}</span>`;
    const actions = canManage
      ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
           <button class="btn btn-secondary btn-sm" onclick="editLLMModel('${escapeHtml(m.id)}')">${escapeHtml(tr('Edit'))}</button>
           <button class="btn btn-secondary btn-sm" onclick="testLLMModel('${escapeHtml(m.id)}')">${escapeHtml(tr('Test'))}</button>
           <button class="btn btn-danger btn-sm" onclick="removeLLMModel('${escapeHtml(m.id)}')">${escapeHtml(tr('Remove'))}</button>
         </div>`
      : `<span class="badge badge-drafted" title="${escapeHtml(tr('Only the creator can edit, test or remove this model'))}">${escapeHtml(tr('View only'))}</span>`;
    return `
      <div class="llm-model-card" data-model-id="${escapeHtml(m.id)}" style="padding:12px;margin-bottom:8px;background:var(--bg);border-radius:6px">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">
          <div><strong>${escapeHtml(m.label || m.model)}</strong> ${visibility} <span class="llm-model-status">${llmModelStatusHtml(m)}</span>
            <div style="font-size:12px;color:var(--muted)">${escapeHtml(m.provider)} · ${escapeHtml(m.model)}${m.baseUrl ? ' · ' + escapeHtml(m.baseUrl) : ''}</div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">${escapeHtml(tr('Added by:'))} ${escapeHtml(owner || tr('Unknown'))}${m.keyMasked ? ' · ' + escapeHtml(tr('API key hidden')) : ''}</div>
          </div>
          ${actions}
        </div>
        <div class="llm-model-test-result" style="margin-top:8px"></div>
      </div>`;
  }).join('') : `<p style="color:var(--muted)">${escapeHtml(tr('No models saved yet'))}</p>`;

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">LLM Config <span id="llm-health-badge"><span class="badge badge-draft" style="margin-left:8px">${escapeHtml(tr('Checking...'))}</span></span></h1>
    <p class="page-subtitle">${escapeHtml(tr('Models added by the owner are visible to everyone. Models added by other members are visible only to that member and the owner. Only the creator can edit, test or remove a model.'))}</p>

    <div class="card">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Active Model'))}</div></div>
      <div style="padding:16px">
        <select class="form-select" id="llm-active-model" onchange="setActiveLLMModel(this.value)">${options}</select>
        <p style="font-size:12px;color:var(--muted);margin-top:8px">${escapeHtml(tr('AUTO mode tries each enabled model in order and uses the first one that responds.'))}</p>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Saved Models'))}</div></div>
      <div style="padding:0 16px 8px">
        <button class="btn btn-secondary btn-sm" onclick="testLLMConnection()">${escapeHtml(tr('Test All Models'))}</button>
      </div>
      <div style="padding:16px">${rows}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Add / Edit Model'))}</div></div>
      <div style="padding:16px">
        <div class="grid grid-2">
          <div class="form-group"><label>${escapeHtml(tr('Model Label'))}</label><input class="form-input" id="llm-label" placeholder="BigModel GLM / OpenAI gpt-4o-mini"></div>
          <div class="form-group"><label>${escapeHtml(tr('Provider'))}</label><input class="form-input" id="llm-provider" placeholder="OpenAI, Azure, Anthropic, OpenRouter..."></div>
          <div class="form-group"><label>${escapeHtml(tr('API Key'))}</label><input type="password" class="form-input" id="llm-api-key" placeholder="sk-... or your API key"></div>
          <div class="form-group"><label>${escapeHtml(tr('Model Name'))}</label><input class="form-input" id="llm-model" placeholder="gpt-4o-mini, glm-4.7-flash..."></div>
          <div class="form-group"><label>${escapeHtml(tr('Base URL (optional)'))}</label><input class="form-input" id="llm-base-url" placeholder="https://api.openai.com/v1 (leave blank for default)"></div>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn btn-primary" onclick="saveLLMModel()">${escapeHtml(tr('Save Model'))}</button>
          <button class="btn btn-secondary" onclick="testCurrentLLMModel()">${escapeHtml(tr('Test Current Model'))}</button>
          <button class="btn btn-secondary" onclick="fillLLMForm(null)">${escapeHtml(tr('New Model'))}</button>
        </div>
        <div id="llm-status"></div>
        <div id="llm-test-results" style="margin-top:12px"></div>
      </div>
    </div>

    ${isOwner() ? `
    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Saved Configurations'))}</div></div>
      <div style="padding:16px">
        <p style="font-size:12px;color:var(--muted);margin:0">${escapeHtml(tr('Configuration storage path:'))} <code>${escapeHtml(config.storagePath || 'data/llm-config.json')}</code></p>
        <p style="font-size:12px;color:var(--muted);margin:8px 0 0">${escapeHtml(tr('Models you add are shared with every member. Private models added by other members are visible only to their creator and to you. Only the creator can edit, test or remove a model, and other users’ API keys are hidden.'))}</p>
      </div>
    </div>` : ''}
  `;
  const myModel = models.find(m => m.canManage) || null;
  fillLLMForm(myModel);
  if (config.configured) runLLMHealthCheck(true);
  else updateLLMBadge(false);
}

function fillLLMForm(model) {
  window._editingLLMModelId = model ? model.id : '';
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value || ''; };
  set('llm-label', model?.label);
  set('llm-provider', model?.provider);
  set('llm-api-key', model?.apiKey);
  set('llm-model', model?.model);
  set('llm-base-url', model?.baseUrl);
}

function llmFormData() {
  return {
    provider: document.getElementById('llm-provider')?.value.trim() || '',
    apiKey: document.getElementById('llm-api-key')?.value.trim() || '',
    model: document.getElementById('llm-model')?.value.trim() || '',
    baseUrl: document.getElementById('llm-base-url')?.value.trim() || '',
    label: document.getElementById('llm-label')?.value.trim() || '',
  };
}

function updateLLMBadge(ok, text) {
  const badge = document.getElementById('llm-health-badge');
  if (!badge) return;
  const label = text || (ok ? tr('Connected') : tr('Not connected'));
  badge.innerHTML = `<span class="badge ${ok ? 'badge-active' : 'badge-rejected'}" style="margin-left:8px">${escapeHtml(label)}</span>`;
}

async function saveLLMModel() {
  const form = llmFormData();
  if (!form.provider || !form.apiKey || !form.model) {
    showLLMStatus(tr('Please fill in all required fields'), 'error');
    return;
  }
  const config = window._llmConfig || { models: [], activeModelId: 'auto' };
  const models = (config.models || []).map(m => ({ ...m }));
  const id = window._editingLLMModelId || ('model_' + Date.now());
  const entry = { id, label: form.label || `${form.provider} / ${form.model}`, ...form, enabled: true };
  const index = models.findIndex(m => m.id === id);
  if (index >= 0) models[index] = { ...models[index], ...entry };
  else models.push(entry);
  try {
    const result = await API.post('llm-config', { models, activeModelId: config.activeModelId || 'auto' });
    if (!result.ok) throw new Error(result.error || tr('Save failed'));
    showLLMStatus(tr('Configuration saved successfully'), 'success');
    renderLLMConfig();
  } catch (err) {
    showLLMStatus(`${escapeHtml(tr('Save failed:'))} ${escapeHtml(err.message)}`, 'error');
  }
}

async function editLLMModel(id) {
  const model = (window._llmConfig?.models || []).find(m => m.id === id);
  if (!model) return;
  if (!model.canManage) {
    showLLMStatus(tr('You can only edit models you created'), 'error');
    return;
  }
  fillLLMForm(model);
}

async function removeLLMModel(id) {
  const config = window._llmConfig || { models: [], activeModelId: 'auto' };
  const target = (config.models || []).find(m => m.id === id);
  if (target && !target.canManage) {
    showLLMStatus(tr('You can only remove models you created'), 'error');
    return;
  }
  const models = (config.models || []).filter(m => m.id !== id);
  let active = config.activeModelId || 'auto';
  if (active !== 'auto' && !models.some(m => m.id === active)) active = 'auto';
  try {
    const result = await API.post('llm-config', { models, activeModelId: active });
    if (!result.ok) throw new Error(result.error || tr('Save failed'));
    showLLMStatus(tr('Configuration saved successfully'), 'success');
    renderLLMConfig();
  } catch (err) {
    showLLMStatus(`${escapeHtml(tr('Save failed:'))} ${escapeHtml(err.message)}`, 'error');
  }
}

async function setActiveLLMModel(value) {
  const config = window._llmConfig || { models: [], activeModelId: 'auto' };
  try {
    const result = await API.post('llm-config', { models: config.models || [], activeModelId: value });
    if (!result.ok) throw new Error(result.error || tr('Save failed'));
    window._llmConfig = result;
    showLLMStatus(`${escapeHtml(tr('Active Model'))}: ${escapeHtml(value === 'auto' ? tr('AUTO - try models in order') : value)}`, 'success');
  } catch (err) {
    showLLMStatus(`${escapeHtml(tr('Save failed:'))} ${escapeHtml(err.message)}`, 'error');
  }
}

function llmModelCard(id) {
  return [...document.querySelectorAll('.llm-model-card')].find(el => el.dataset.modelId === id) || null;
}

function llmTestMessage(result) {
  const errors = (result.results || []).map(r => r.error).filter(Boolean);
  return result.ok
    ? escapeHtml(tr('Connection test successful! Your provider configuration looks good.'))
    : `${escapeHtml(tr('Connection test failed:'))} ${escapeHtml(errors.join(' | '))}`;
}

async function refreshLLMModelStatus(id) {
  try {
    const config = await API.get('llm-config');
    window._llmConfig = config;
    const model = (config.models || []).find(m => m.id === id);
    const card = llmModelCard(id);
    if (model && card) {
      const statusEl = card.querySelector('.llm-model-status');
      if (statusEl) statusEl.innerHTML = llmModelStatusHtml(model);
    }
  } catch (e) { /* refreshing the badge is cosmetic; keep the test result visible */ }
}

async function testLLMModel(id) {
  const seq = ++llmTestSeq;
  const card = llmModelCard(id);
  const inline = card?.querySelector('.llm-model-test-result');
  const model = (window._llmConfig?.models || []).find(m => m.id === id);
  const label = model?.label || model?.model || id;
  if (inline) inline.innerHTML = `<div style="font-size:12px;color:var(--muted)">${escapeHtml(tr('Checking...'))}</div>`;
  showLLMStatus(`<strong>${escapeHtml(label)}</strong> — ${escapeHtml(tr('Checking...'))}`, 'info');
  try {
    const result = await API.post('llm-test', { modelId: id });
    if (seq !== llmTestSeq) return;
    renderLLMTestResults(result, inline);
    updateLLMBadge(result.ok, result.ok ? tr('Connected') : tr('Not connected'));
    showLLMStatus(llmTestMessage(result), result.ok ? 'success' : 'error');
    await refreshLLMModelStatus(id);
    if (inline) inline.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    if (seq !== llmTestSeq) return;
    if (inline) inline.innerHTML = `<div style="font-size:12px;color:var(--danger)">${escapeHtml(err.message)}</div>`;
    showLLMStatus(`${escapeHtml(tr('Connection test failed:'))} ${escapeHtml(err.message)}`, 'error');
  }
}

async function testCurrentLLMModel() {
  const form = llmFormData();
  if (!form.provider || !form.apiKey || !form.model) {
    showLLMStatus(escapeHtml(tr('Please fill in all required fields')), 'error');
    return;
  }
  const seq = ++llmTestSeq;
  showLLMStatus(escapeHtml(tr('Checking...')), 'info');
  try {
    const result = await API.post('llm-test', form);
    if (seq !== llmTestSeq) return;
    renderLLMTestResults(result);
    showLLMStatus(llmTestMessage(result), result.ok ? 'success' : 'error');
    document.getElementById('llm-test-results')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    if (seq !== llmTestSeq) return;
    showLLMStatus(`${escapeHtml(tr('Connection test failed:'))} ${escapeHtml(err.message)}`, 'error');
  }
}

function renderLLMTestResults(result, box) {
  const target = box || document.getElementById('llm-test-results');
  if (!target) return;
  const rows = (result.results || []).map(r => `
    <div style="font-size:13px;margin-bottom:4px">
      <strong>${escapeHtml(r.label || r.model || '')}</strong>:
      ${r.ok ? `<span style="color:var(--success)">${escapeHtml(tr('Connected'))} ${escapeHtml(r.reply || '')}</span>` : `<span style="color:var(--danger)">${escapeHtml(r.error || '')}</span>`}
    </div>`).join('');
  target.innerHTML = rows ? `<div style="padding:8px;background:var(--bg);border-radius:6px">${rows}</div>` : '';
}

async function runLLMHealthCheck(silent = false) {
  const seq = ++llmTestSeq;
  if (!silent) showLLMStatus('<div style="display:flex;align-items:center;gap:8px"><div class="loader"></div> ' + escapeHtml(tr('Checking...')) + '</div>', 'info');
  try {
    const result = await API.post('llm-test', {});
    if (seq !== llmTestSeq) return;
    updateLLMBadge(result.ok, result.ok ? tr('Connected') : tr('Not connected'));
    if (!silent) {
      renderLLMTestResults(result);
      showLLMStatus(llmTestMessage(result), result.ok ? 'success' : 'error');
    }
  } catch (err) {
    if (seq !== llmTestSeq) return;
    updateLLMBadge(false);
    if (!silent) showLLMStatus(`${escapeHtml(tr('Connection test failed:'))} ${escapeHtml(err.message)}`, 'error');
  }
}

async function testLLMConnection() {
  await runLLMHealthCheck(false);
}

function showLLMStatus(html, type) {
  const statusEl = document.getElementById('llm-status');
  if (!statusEl) return;

  const colors = { success: 'var(--success)', error: 'var(--danger)', info: 'var(--info)' };
  const color = colors[type] || colors.info;

  statusEl.innerHTML = '<p style="color:' + color + ';margin-top:12px;font-size:14px">' + html + '</p>';
}

/** Shared renderer for the optional AI insight attached to API responses. */
function aiInsightHtml(payload) {
  const insight = payload && payload.aiInsight;
  const ai = (payload && payload.ai) || {};
  if (!insight) {
    return ai.enabled === false
      ? `<div class="alert alert-warning" style="font-size:12px;margin-top:10px">${escapeHtml(tr('AI insight unavailable:'))} ${escapeHtml(ai.reason || tr('unknown error'))}</div>`
      : '';
  }
  const list = items => (items || []).map(x => `<li>${escapeHtml(x)}</li>`).join('');
  return `
    <div class="card" style="margin-top:14px;border-color:var(--accent)">
      <div class="card-header"><div class="card-title">✨ ${escapeHtml(tr('AI Insight'))} <span class="badge badge-active">AI</span>${ai.source === 'ai-cache' ? `<span class="badge" style="margin-left:4px;font-size:11px" title="${escapeHtml(tr('This answer was saved locally the first time and is now served without re-calling the AI.'))}">${escapeHtml(tr('from local cache'))}</span>` : ''}</div></div>
      <div style="padding:14px">
        ${insight.headline ? `<p style="margin-top:0;font-weight:600">${escapeHtml(insight.headline)}</p>` : ''}
        ${(insight.details || []).length ? `<ul style="margin:6px 0;padding-left:18px;font-size:13px">${list(insight.details)}</ul>` : ''}
        ${(insight.suggestions || []).length ? `<p style="font-size:13px;margin:10px 0 4px"><strong>${escapeHtml(tr('Suggestions'))}:</strong></p><ul style="margin:0 0 6px;padding-left:18px;font-size:13px">${list(insight.suggestions)}</ul>` : ''}
        ${insight.caveat ? `<p style="font-size:12px;color:var(--muted);margin-bottom:0">${escapeHtml(insight.caveat)}</p>` : ''}
      </div>
    </div>`;
}
window.aiInsightHtml = aiInsightHtml;

/**
 * Opt-in AI insight card. AI analysis on Dashboard / Job Search / Tracker is
 * NOT run on page load — the user explicitly requests it by clicking the
 * button. This avoids spending AI tokens and blocking first paint.
 * `endpoint` is an API path relative to /api/ (e.g. 'stats', 'tracker/insights').
 */
function aiOptInCard(endpoint) {
  const slotId = `ai-optin-${endpoint.replace(/[^a-z0-9]/gi, '-')}`;
  return `
    <div class="card ai-optin-card" data-slot="${slotId}" style="margin-top:14px;border-color:var(--neutral)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:2px 0">
        <div style="font-size:13px;color:var(--muted)">${escapeHtml(tr('AI analysis is off by default. Run it only when you need it.'))}</div>
        <button class="btn btn-secondary btn-sm" onclick="runOptInInsight('${endpoint}', '${slotId}', this)">✨ ${escapeHtml(tr('Analyze with AI'))}</button>
      </div>
      <div id="${slotId}" style="display:none"></div>
    </div>`;
}

async function runOptInInsight(endpoint, slotId, btn) {
  const slot = document.getElementById(slotId);
  if (!slot) return;
  const originalHtml = btn.innerHTML;
  let finishedLabel = null;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> ${escapeHtml(tr('Analyzing...'))}`;
  slot.style.display = 'block';
  slot.innerHTML = `<div style="font-size:13px;color:var(--muted);padding:10px 0">${escapeHtml(tr('AI is analyzing your data...'))}</div>`;
  try {
    const sep = endpoint.includes('?') ? '&' : '?';
    const lang = (typeof currentUILanguage === 'function') ? currentUILanguage() : 'en';
    const data = await API.get(`${endpoint}${sep}ai=1&lang=${encodeURIComponent(lang)}`);
    slot.innerHTML = aiInsightHtml(data);
    finishedLabel = `🔄 ${escapeHtml(tr('Analyze again'))}`;
  } catch (e) {
    slot.innerHTML = `<div class="alert alert-warning" style="font-size:12px;margin:0">${escapeHtml(tr('AI insight unavailable:'))} ${escapeHtml(e.message || tr('unknown error'))}</div>`;
    finishedLabel = originalHtml;
  } finally {
    btn.disabled = false;
    btn.innerHTML = finishedLabel || originalHtml;
  }
}
window.aiOptInCard = aiOptInCard;
window.runOptInInsight = runOptInInsight;

// ============ Salary Lookup ============
const CURRENCY_SYMBOLS = { THB: '฿', MYR: 'RM', VND: '₫', CNY: '¥' };

function prettyCategoryKey(key) {
  return String(key || '')
    .replace(/_(thb|myr|vnd|cny)_per_year$/i, ' /year')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function salaryValue(value) {
  if (typeof value === 'number') return value.toLocaleString();
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => escapeHtml(tr(prettyCategoryKey(k))) + ': ' + escapeHtml(typeof v === 'number' ? v.toLocaleString() : String(v)))
      .join(' &middot; ');
  }
  return escapeHtml(String(value ?? '-'));
}

function renderSalaryValue(value, currency) {
  const sym = currency ? CURRENCY_SYMBOLS[currency.toUpperCase()] || currency.toUpperCase() : '';
  if (typeof value === 'number') return sym + value.toLocaleString();
  if (value && typeof value === 'object') {
    const parts = Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => escapeHtml(tr(prettyCategoryKey(k))) + ': ' + escapeHtml(typeof v === 'number' ? (sym + v.toLocaleString()) : String(v)))
      .join(' &middot; ');
    return parts;
  }
  return escapeHtml(String(value ?? '-'));
}

async function renderSalary() {
  const [data, profile] = await Promise.all([API.get('salary/all'), API.get('profile')]);
  const companies = data.companies || [];
  const meta = data.metadata || {};
  const salaryLookup = profile.salaryLookup || {};

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Salary Lookup'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Compare salaries across Thailand, Malaysia, China, Vietnam'))}</p>

    <div class="card">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Salary Lookup'))}</div></div>
      <div style="padding:16px">
        <div class="form-group"><label>${escapeHtml(tr('Company or role'))}</label><input class="form-input" id="salary-company" placeholder="${escapeHtml(tr('e.g. Software Engineer, Marketing Manager, Thailand'))}" value="${escapeHtml(salaryLookup.company || '')}"></div>
        <div class="form-group"><label>${escapeHtml(tr('Country / City'))}</label><input class="form-input" id="salary-city" placeholder="${escapeHtml(tr('e.g. Thailand, Malaysia, Bangkok (blank = all countries)'))}" value="${escapeHtml(salaryLookup.city || '')}"></div>
        <p style="font-size:12px;color:var(--muted);margin:-4px 0 12px">${escapeHtml(tr('Search by role, country or city. Leave the country/city blank to search all configured countries; enter a country or city to limit results to that location. Examples:'))} <strong>Software Engineer</strong>, <strong>Marketing Manager</strong>, <strong>Thailand</strong> ${escapeHtml(tr('or'))} <strong>Bangkok</strong>.</p>
        ${salaryLookup.currency ? `<p style="font-size:12px;color:var(--muted);margin-top:-8px">${escapeHtml(tr('Detected currency:'))} ${escapeHtml(salaryLookup.currency)}</p>` : ''}
        <div style="display:flex;gap:8px">
          <button class="btn btn-primary" onclick="lookupSalary()">${escapeHtml(tr('Look Up'))}</button>
          <button class="btn btn-secondary" onclick="renderSalary()">${escapeHtml(tr('List All'))}</button>
        </div>
      </div>
    </div>

    <div id="salary-results" style="margin-top:16px"></div>
    ${aiInsightHtml(data)}

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Salary Data'))} (${companies.length})</div></div>
      <div class="table-container">
        <table><thead><tr><th>${escapeHtml(tr('Company'))}</th><th>${escapeHtml(tr('City'))}</th><th>${escapeHtml(tr('Salary Data'))}</th></tr></thead>
        <tbody>${companies.length ? companies.map(c => `
          <tr><td><strong>${escapeHtml(c.company || c.name || '-')}</strong></td><td>${escapeHtml(c.city || '-')}</td><td>${Object.entries(c.categories || {}).map(([k, v]) => `<div style="margin-bottom:3px"><span class="tag">${escapeHtml(tr(prettyCategoryKey(k)))}</span> ${renderSalaryValue(v, c.currency)}</div>`).join('') || '-'}</td></tr>
        `).join('') : `<tr><td colspan="3">${escapeHtml(tr('No salary data configured yet.'))}</td></tr>`}</tbody></table>
      </div>
    </div>`;
}

async function lookupSalary() {
  const company = (document.getElementById('salary-company')?.value || '').trim();
  const city = (document.getElementById('salary-city')?.value || '').trim();
  const target = document.getElementById('salary-results');
  if (!target) return;
  if (!company) { target.innerHTML = `<div class="alert alert-warning">${escapeHtml(tr('Enter a role, country or city'))}</div>`; return; }
  target.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('Loading...'))}</div>`;
  try {
    const result = await API.get(`salary?company=${encodeURIComponent(company)}&city=${encodeURIComponent(city)}`);
    const results = result.results || [];
    const hasLocal = results.length > 0;
    const insight = result.aiInsight;
    const hasInsight = !!(insight && (insight.headline || (insight.details || []).length || (insight.suggestions || []).length));
    // Unified answer: show the local benchmark table when present, and the
    // (local-or-AI) insight as one clean card. No source badges, no "the local
    // set has no entry" split — the user just wants the answer.
    const tableHtml = hasLocal ? `
      <div class="card">
        <div class="card-header"><div class="card-title">${escapeHtml(tr('Results'))} (${results.length})</div></div>
        <div class="table-container"><table><thead><tr><th>${escapeHtml(tr('Company'))}</th><th>${escapeHtml(tr('City'))}</th><th>${escapeHtml(tr('Salary Data'))}</th></tr></thead><tbody>
          ${results.map(c => {
            const matched = new Set(c.matchedCategories || []);
            const cats = Object.entries(c.categories || {}).map(([k, v]) => `<div style="margin-bottom:3px"><span class="tag"${matched.has(k) ? ' style="outline:2px solid var(--success)"' : ''}>${escapeHtml(tr(prettyCategoryKey(k)))}</span> ${renderSalaryValue(v, c.currency)}${matched.has(k) ? ` <span class="badge badge-active">${escapeHtml(tr('matched'))}</span>` : ''}</div>`).join('') || '-';
            return `<tr><td><strong>${escapeHtml(c.company || '-')}</strong>${c.matchScore ? ` <span class="badge badge-active">${escapeHtml(String(c.matchScore))}</span>` : ''}${c.matchType ? `<div style="font-size:11px;color:var(--muted)">${escapeHtml(tr('Matched by'))}: ${escapeHtml(c.matchType)}</div>` : ''}</td><td>${escapeHtml(c.city || '-')}</td><td>${cats}</td></tr>`;
          }).join('')}
        </tbody></table></div>
      </div>` : '';
    const insightHtml = hasInsight ? salaryInsightHtml(insight) : '';
    const emptyHtml = (!hasLocal && !hasInsight)
      ? `<div class="alert alert-info">${escapeHtml(tr('No results'))}. ${escapeHtml(tr('Try a role such as Software Engineer, a country such as Thailand, or a city such as Bangkok.'))}</div>`
      : '';
    target.innerHTML = `${tableHtml}${insightHtml}${emptyHtml}`;
  } catch (err) {
    target.innerHTML = `<div class="alert alert-danger">${escapeHtml(String(err && err.message ? err.message : err))}</div>`;
  }
}

/** Salary answer card — one clean block with no source/origin labelling. */
function salaryInsightHtml(insight) {
  const list = items => (items || []).map(x => `<li>${escapeHtml(x)}</li>`).join('');
  return `
    <div class="card" style="margin-top:14px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Salary answer'))}</div></div>
      <div style="padding:14px">
        ${insight.headline ? `<p style="margin-top:0;font-weight:600">${escapeHtml(insight.headline)}</p>` : ''}
        ${(insight.details || []).length ? `<ul style="margin:6px 0;padding-left:18px;font-size:13px">${list(insight.details)}</ul>` : ''}
        ${(insight.suggestions || []).length ? `<p style="font-size:13px;margin:10px 0 4px"><strong>${escapeHtml(tr('Suggestions'))}:</strong></p><ul style="margin:0 0 6px;padding-left:18px;font-size:13px">${list(insight.suggestions)}</ul>` : ''}
        ${insight.caveat ? `<p style="font-size:12px;color:var(--muted);margin-bottom:0">${escapeHtml(insight.caveat)}</p>` : ''}
      </div>
    </div>`;
}

// ============ Profile ============
function toCommaText(value) {
  return Array.isArray(value) ? value.join(', ') : (value || '');
}

function profileRows(items, render) {
  return (items || []).map((item, i) => render(item, i)).join('');
}

async function renderProfile() {
  const p = await API.get('profile');
  profileData = p;
  const id = p.identity || {};
  const skills = p.skills || {};
  const goals = p.careerGoals || {};

  const langRows = profileRows(p.languages, (l, i) => `
    <div style="display:flex;gap:8px;margin-bottom:6px">
      <input class="form-input" data-lang-name="${i}" value="${escapeHtml(l.language || '')}" placeholder="${escapeHtml(tr('Language'))}">
      <input class="form-input" data-lang-level="${i}" value="${escapeHtml(l.level || '')}" placeholder="${escapeHtml(tr('Level'))}" style="max-width:140px">
      <button class="btn btn-danger btn-sm" onclick="removeProfileRow('languages',${i})">${escapeHtml(tr('Remove'))}</button>
    </div>`) || `<p style="color:var(--muted)">${escapeHtml(tr('None'))}</p>`;

  const expRows = profileRows(p.experience, (e, i) => `
    <div style="padding:12px;margin-bottom:10px;background:var(--bg);border-radius:6px">
      <div style="display:flex;gap:8px;margin-bottom:6px">
        <input class="form-input" data-exp-title="${i}" value="${escapeHtml(e.title || '')}" placeholder="${escapeHtml(tr('Role'))}">
        <input class="form-input" data-exp-company="${i}" value="${escapeHtml(e.company || '')}" placeholder="${escapeHtml(tr('Company'))}">
      </div>
      <div style="display:flex;gap:8px;margin-bottom:6px">
        <input class="form-input" data-exp-start="${i}" value="${escapeHtml(e.start || '')}" placeholder="${escapeHtml(tr('Start'))}">
        <input class="form-input" data-exp-end="${i}" value="${escapeHtml(e.end || '')}" placeholder="${escapeHtml(tr('End'))}">
        <input class="form-input" data-exp-location="${i}" value="${escapeHtml(e.location || '')}" placeholder="${escapeHtml(tr('Location'))}">
      </div>
      <textarea class="form-textarea" data-exp-bullets="${i}" rows="4" placeholder="${escapeHtml(tr('Bullets (one per line)'))}">${escapeHtml((e.bullets || []).join('\n'))}</textarea>
      <button class="btn btn-danger btn-sm" style="margin-top:6px" onclick="removeProfileRow('experience',${i})">${escapeHtml(tr('Remove'))}</button>
    </div>`) || `<p style="color:var(--muted)">${escapeHtml(tr('No experience added'))}</p>`;

  const eduRows = profileRows(p.education, (e, i) => `
    <div style="padding:12px;margin-bottom:10px;background:var(--bg);border-radius:6px">
      <div style="display:flex;gap:8px;margin-bottom:6px">
        <input class="form-input" data-edu-degree="${i}" value="${escapeHtml(e.degree || '')}" placeholder="${escapeHtml(tr('Degree'))}">
        <input class="form-input" data-edu-institution="${i}" value="${escapeHtml(e.institution || '')}" placeholder="${escapeHtml(tr('Institution'))}">
      </div>
      <div style="display:flex;gap:8px;margin-bottom:6px">
        <input class="form-input" data-edu-start="${i}" value="${escapeHtml(e.start || '')}" placeholder="${escapeHtml(tr('Start'))}">
        <input class="form-input" data-edu-end="${i}" value="${escapeHtml(e.end || '')}" placeholder="${escapeHtml(tr('End'))}">
      </div>
      <input class="form-input" data-edu-topics="${i}" value="${escapeHtml(e.topics || '')}" placeholder="${escapeHtml(tr('Topics'))}">
      <button class="btn btn-danger btn-sm" style="margin-top:6px" onclick="removeProfileRow('education',${i})">${escapeHtml(tr('Remove'))}</button>
    </div>`) || `<p style="color:var(--muted)">${escapeHtml(tr('None'))}</p>`;

  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Profile'))}</h1>
    <p class="page-subtitle">${escapeHtml(id.name || tr('Profile'))}</p>

    ${window._enhanceResult ? `
    <div class="card" style="margin-bottom:16px;border-color:var(--accent)">
      <div class="card-header"><div class="card-title">✨ ${escapeHtml(tr('AI Enhancement Ready for Review'))}</div></div>
      <div style="padding:16px">
        <p style="margin-top:0;color:var(--muted);font-size:13px">${escapeHtml(tr('Your original CV is unchanged. Compare existing details with AI suggestions, then apply or discard.'))}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" onclick="showEnhanceComparisonModal()">${escapeHtml(tr('Compare Changes'))}</button>
          <button class="btn btn-secondary" onclick="applyEnhanceSuggestions()">${escapeHtml(tr('Apply All'))}</button>
          <button class="btn btn-danger" onclick="keepMyOriginal()">${escapeHtml(tr('Discard'))}</button>
        </div>
      </div>
    </div>` : ''}

    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Profile Photo'))}</div></div>
      <div style="padding:16px;display:flex;gap:16px;align-items:center;flex-wrap:wrap">
        <div id="profile-photo-placeholder" style="width:88px;height:88px;border-radius:50%;background:var(--fill);display:none;align-items:center;justify-content:center;font-size:28px;color:var(--muted)">${escapeHtml((id.name || '?').trim().charAt(0).toUpperCase())}</div>
        <img id="profile-photo-preview" src="/api/profile-photo?v=${Date.now()}" alt="${escapeHtml(tr('Profile Photo'))}" style="width:88px;height:88px;border-radius:50%;object-fit:cover;border:1px solid var(--stroke)" onerror="this.style.display='none';var p=document.getElementById('profile-photo-placeholder');if(p)p.style.display='flex'">
        <div style="flex:1;min-width:240px">
          <input type="file" id="profile-photo-file" class="form-input" accept="image/png,image/jpeg,image/gif,image/webp" style="max-width:380px">
          <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
            <button class="btn btn-primary btn-sm" onclick="uploadProfilePhoto()">${escapeHtml(tr('Upload Photo'))}</button>
            <button class="btn btn-secondary btn-sm" onclick="removeProfilePhoto()">${escapeHtml(tr('Remove Photo'))}</button>
          </div>
          <p style="font-size:12px;color:var(--muted);margin-top:6px">${escapeHtml(tr('PNG, JPG, GIF or WEBP, up to 5 MB.'))}</p>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Upload Resume'))}</div></div>
      <div style="padding:16px">
        <p style="font-size:13px;color:var(--muted);margin-top:0">${escapeHtml(tr('Upload a PDF, DOCX, TXT or HTML resume. The system reads the file directly and extracts profile fields for review.'))}</p>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input type="file" id="resume-file" class="form-input" accept=".pdf,.docx,.doc,.txt,.html" style="max-width:420px">
          <button class="btn btn-primary" onclick="uploadResumeFile()">${escapeHtml(tr('Read Resume File'))}</button>
        </div>
        <details style="margin-top:12px">
          <summary style="cursor:pointer;font-size:13px">${escapeHtml(tr('Or paste resume text'))}</summary>
          <textarea class="form-textarea" id="resume-paste" rows="6" style="margin-top:8px" placeholder="${escapeHtml(tr('Paste resume text here'))}"></textarea>
          <button class="btn btn-secondary btn-sm" style="margin-top:8px" onclick="analyzePastedResume()">${escapeHtml(tr('Analyze Pasted Text'))}</button>
        </details>
        <div id="resume-review" style="margin-top:12px">${window._uploadedProfile ? resumeReviewHtml(window._uploadedProfile) : ''}</div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Personal Info'))}</div></div>
      <div style="padding:16px">
        <div class="grid grid-2">
          <div class="form-group"><label>${escapeHtml(tr('Name'))}</label><input class="form-input" id="profile-name" value="${escapeHtml(id.name || '')}"></div>
          <div class="form-group"><label>${escapeHtml(tr('Age'))}</label><input class="form-input" id="profile-age" type="number" min="1" max="120" value="${escapeHtml(id.age || '')}" placeholder="${escapeHtml(tr('e.g. 35'))}"></div>
          <div class="form-group"><label>${escapeHtml(tr('Email'))}</label><input class="form-input" id="profile-email" value="${escapeHtml(id.email || '')}"></div>
          <div class="form-group"><label>${escapeHtml(tr('Phone'))}</label><input class="form-input" id="profile-phone" value="${escapeHtml(id.phone || '')}"></div>
          <div class="form-group"><label>${escapeHtml(tr('Location'))}</label><input class="form-input" id="profile-location" value="${escapeHtml(id.location || '')}"></div>
          <div class="form-group"><label>LinkedIn</label><input class="form-input" id="profile-linkedin" value="${escapeHtml(id.linkedin || '')}"></div>
          <div class="form-group"><label>GitHub</label><input class="form-input" id="profile-github" value="${escapeHtml(id.github || '')}"></div>
          <div class="form-group"><label>${escapeHtml(tr('CV Language'))}</label><input class="form-input" id="profile-cv-language" value="${escapeHtml(id.cvLanguage || 'English')}"></div>
          <div class="form-group"><label>${escapeHtml(tr('Status'))}</label><input class="form-input" id="profile-status" value="${escapeHtml(id.status || '')}"></div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Skills'))}</div></div>
      <div style="padding:16px">
        <div class="grid grid-2">
          <div class="form-group"><label>${escapeHtml(tr('Primary'))}</label><textarea class="form-textarea" id="profile-skills-primary" rows="4">${escapeHtml(toCommaText(skills.primary))}</textarea></div>
          <div class="form-group"><label>${escapeHtml(tr('Secondary'))}</label><textarea class="form-textarea" id="profile-skills-secondary" rows="4">${escapeHtml(toCommaText(skills.secondary))}</textarea></div>
          <div class="form-group"><label>${escapeHtml(tr('Domain'))}</label><textarea class="form-textarea" id="profile-skills-domain" rows="4">${escapeHtml(toCommaText(skills.domain))}</textarea></div>
          <div class="form-group"><label>${escapeHtml(tr('Software'))}</label><textarea class="form-textarea" id="profile-skills-software" rows="4">${escapeHtml(toCommaText(skills.software))}</textarea></div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Languages'))}</div></div>
      <div style="padding:16px">${langRows}<button class="btn btn-secondary btn-sm" onclick="addProfileRow('languages')">${escapeHtml(tr('Add Language'))}</button></div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Experience'))}</div></div>
      <div style="padding:16px">${expRows}<button class="btn btn-secondary btn-sm" onclick="addProfileRow('experience')">${escapeHtml(tr('Add Experience'))}</button></div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Education'))}</div></div>
      <div style="padding:16px">${eduRows}<button class="btn btn-secondary btn-sm" onclick="addProfileRow('education')">${escapeHtml(tr('Add Education'))}</button></div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Career Goals'))}</div></div>
      <div style="padding:16px">
        <div class="form-group"><label>${escapeHtml(tr('Target Roles'))}</label><textarea class="form-textarea" id="profile-target-roles" rows="3">${escapeHtml(toCommaText(goals.targetRoles))}</textarea></div>
      </div>
    </div>

    <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btn-primary" onclick="saveProfileFromForm()">${escapeHtml(tr('Save Profile'))}</button>
      <button class="btn btn-secondary" id="enhance-profile-btn" onclick="enhanceProfileWithAI()">✨ ${escapeHtml(tr('Enhance with AI'))}</button>
      <button class="btn btn-secondary" onclick="downloadProfilePdf()">⬇ ${escapeHtml(tr('Download CV PDF'))}</button>
    </div>`;
}

function resumeReviewHtml(profile) {
  const id = profile.identity || {};
  const exp = (profile.experience || []).length;
  const edu = (profile.education || []).length;
  const skills = Object.values(profile.skills || {}).reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0);
  const meta = window._uploadedParseMeta || {};
  const sourceBadge = meta.source === 'ai'
    ? '<span class="badge badge-active">AI</span>'
    : '<span class="badge badge-draft">Local parser</span>';
  const lang = meta.detectedLanguage;
  const langBadge = lang
    ? `<span class="badge badge-active">${escapeHtml(tr('Detected language:'))} ${escapeHtml(lang.label)}${lang.code === 'zh' ? ' (中文)' : ''}</span>`
    : '';
  const salaryLookup = profile.salaryLookup || {};
  const suggested = profile.suggestedSearchQueries || {};
  const priorities = Array.isArray(suggested.priorities) ? suggested.priorities : [];
  const priorityCount = priorities.length;
  const highlights = Array.isArray(suggested.highlights) ? suggested.highlights : (Array.isArray(profile.highlights) ? profile.highlights : []);
  const priorityNames = priorities.map(pp => pp && pp.name).filter(Boolean);
  const salaryLine = salaryLookup.company
    ? escapeHtml(tr('Salary filter:')) + ' ' + escapeHtml(salaryLookup.company)
      + (salaryLookup.city ? ' · ' + escapeHtml(salaryLookup.city) : '')
      + (salaryLookup.currency ? ' (' + escapeHtml(salaryLookup.currency) + ')' : '')
    : '';
  const areaLine = priorityCount
    ? escapeHtml(tr('Suggested search areas:')) + ' ' + priorityNames.map(escapeHtml).join(' · ')
    : '';
  const derivedSummary = [salaryLine, areaLine].filter(Boolean).join('<br>');
  const highlightsBlock = highlights.length
    ? `<div class="alert alert-success" style="margin-top:8px">
        <strong>✨ ${escapeHtml(tr('Your strengths, read from this resume'))}</strong>
        <ul style="margin:6px 0 0 18px;padding:0;list-style:disc">${highlights.map(h => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
      </div>`
    : '';
  return `
    <div class="alert alert-success">
      <strong>${escapeHtml(tr('Resume read successfully'))}</strong> ${sourceBadge} ${langBadge}<br>
      ${meta.warning ? `<span style="color:var(--muted);font-size:12px">${escapeHtml(tr(meta.warning))}</span><br>` : ''}
      ${escapeHtml(tr('Name'))}: ${escapeHtml(id.name || '-')} &middot;
      ${escapeHtml(tr('Email'))}: ${escapeHtml(id.email || '-')} &middot;
      ${escapeHtml(tr('Location'))}: ${escapeHtml(id.location || '-')}<br>
      ${escapeHtml(tr('Experience'))}: ${exp} &middot;
      ${escapeHtml(tr('Education'))}: ${edu} &middot;
      ${escapeHtml(tr('Skills'))}: ${skills}
    </div>
    ${highlightsBlock}
    ${derivedSummary ? `<div class="alert alert-info" style="margin-top:8px">${derivedSummary}</div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btn-primary btn-sm" onclick="applyUploadedProfile('replace')">${escapeHtml(tr('Replace Profile With Resume'))}</button>
      <button class="btn btn-secondary btn-sm" onclick="applyUploadedProfile('merge')">${escapeHtml(tr('Merge Into Profile'))}</button>
      ${priorityCount ? `<button class="btn btn-secondary btn-sm" onclick="applySuggestedFilters()">${escapeHtml(tr('Apply Suggested Filters'))}</button>` : ''}
    </div>`;
}

async function applySuggestedFilters() {
  const parsed = window._uploadedProfile;
  if (!parsed || !parsed.suggestedSearchQueries) return;
  try {
    const result = await API.put('search-queries', parsed.suggestedSearchQueries);
    if (!result.ok) throw new Error(result.error || 'Save failed');
    tAlert(tr('Search filters applied'));
  } catch (err) {
    tAlert('Filter save failed: ' + (err && err.message ? err.message : err));
  }
}

async function downloadProfilePdf() {
  try {
    const response = await fetch('/api/generate-cv-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({}),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || 'PDF generation failed');
    }
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const filename = match ? match[1] : 'CV.pdf';
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    tAlert(tr('PDF downloaded'));
  } catch (err) {
    tAlert('Download failed: ' + (err && err.message ? err.message : err));
  }
}

async function uploadProfilePhoto() {
  const input = document.getElementById('profile-photo-file');
  const file = input?.files?.[0];
  if (!file) { tAlert(tr('Please choose an image first.')); return; }
  const form = new FormData();
  form.append('file', file, file.name);
  try {
    const response = await fetch('/api/profile-photo', { method: 'POST', body: form, credentials: 'same-origin' });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Upload failed');
    const img = document.getElementById('profile-photo-preview');
    const placeholder = document.getElementById('profile-photo-placeholder');
    if (img) { img.src = result.photoUrl; img.style.display = 'block'; }
    if (placeholder) placeholder.style.display = 'none';
    if (profileData?.identity) {
      profileData.identity.photoUrl = result.photoUrl;
      try { await API.put('profile', profileData); } catch (e) { /* photo still saved */ }
    }
    tAlert(tr('Photo saved'));
  } catch (err) {
    tAlert('Upload failed: ' + (err && err.message ? err.message : err));
  }
}

async function removeProfilePhoto() {
  if (!confirm(tr('Remove profile photo?'))) return;
  try {
    const result = await API.del('profile-photo');
    if (!result.ok) throw new Error(result.error || 'Remove failed');
    const img = document.getElementById('profile-photo-preview');
    const placeholder = document.getElementById('profile-photo-placeholder');
    if (img) { img.removeAttribute('src'); img.style.display = 'none'; }
    if (placeholder) placeholder.style.display = 'flex';
    const input = document.getElementById('profile-photo-file');
    if (input) input.value = '';
    if (profileData?.identity) {
      delete profileData.identity.photoUrl;
      try { await API.put('profile', profileData); } catch (e) { /* photo still removed */ }
    }
    tAlert(tr('Photo removed'));
  } catch (err) {
    tAlert('Remove failed: ' + (err && err.message ? err.message : err));
  }
}

async function uploadResumeFile() {
  const input = document.getElementById('resume-file');
  const file = input?.files?.[0];
  const box = document.getElementById('resume-review');
  if (!file) { tAlert('Please choose a resume file first.'); return; }
  if (box) box.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('Reading resume file...'))}</div>`;
  try {
    const form = new FormData();
    form.append('file', file, file.name);
    const response = await fetch('/api/upload-resume', { method: 'POST', body: form, credentials: 'same-origin' });
    if (response.status === 401) { showAuthScreen(tr('Session expired. Please sign in again.')); return; }
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Upload failed');
    window._uploadedProfile = result.profile;
    window._uploadedParseMeta = { source: result.source, warning: result.warning, detectedLanguage: result.detectedLanguage };
    if (box) box.innerHTML = resumeReviewHtml(result.profile);
  } catch (err) {
    if (box) box.innerHTML = `<div class="alert alert-danger">${escapeHtml(String(err && err.message ? err.message : err))}</div>`;
  }
}

async function analyzePastedResume() {
  const text = (document.getElementById('resume-paste')?.value || '').trim();
  const box = document.getElementById('resume-review');
  if (!text) { tAlert('Please paste resume text first.'); return; }
  if (box) box.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('Analyzing resume text...'))}</div>`;
  try {
    const result = await API.post('analyze-resume', { text, fileName: 'pasted resume' });
    if (!result.ok) throw new Error(result.error || 'Analysis failed');
    window._uploadedProfile = result.profile;
    window._uploadedParseMeta = { source: result.source, warning: result.warning, detectedLanguage: result.detectedLanguage };
    if (box) box.innerHTML = resumeReviewHtml(result.profile);
  } catch (err) {
    if (box) box.innerHTML = `<div class="alert alert-danger">${escapeHtml(String(err && err.message ? err.message : err))}</div>`;
  }
}

function mergeObject(base, incoming) {
  const out = { ...(base || {}) };
  Object.entries(incoming || {}).forEach(([key, value]) => {
    if (value === '' || value === null || value === undefined) return;
    if (Array.isArray(value)) out[key] = mergeList(out[key], value);
    else if (value && typeof value === 'object') out[key] = mergeObject(out[key], value);
    else out[key] = value;
  });
  return out;
}

function mergeList(base, incoming) {
  const out = Array.isArray(base) ? base.slice() : [];
  incoming.forEach(item => {
    const key = typeof item === 'object' ? JSON.stringify(item) : String(item);
    if (!out.some(existing => (typeof existing === 'object' ? JSON.stringify(existing) : String(existing)) === key)) out.push(item);
  });
  return out;
}

function mergeQuerySuggestions(suggested, current) {
  const priorities = Array.isArray(current?.priorities) ? current.priorities.slice() : [];
  const names = new Set(priorities.map(p => String(p.name || '').toLowerCase()));
  (suggested?.priorities || []).forEach(priority => {
    const name = String(priority.name || '').toLowerCase();
    if (name && !names.has(name)) {
      priorities.push(priority);
      names.add(name);
    }
  });
  const currentAreas = Array.isArray(current?.locationFilter?.areas) ? current.locationFilter.areas : [];
  const newAreas = Array.isArray(suggested?.locationFilter?.areas) ? suggested.locationFilter.areas : [];
  const areas = [...new Set([...currentAreas, ...newAreas].map(String).filter(Boolean))];
  return {
    priorities,
    locationFilter: { ...(current?.locationFilter || {}), areas },
  };
}

async function applyUploadedProfile(mode) {
  const parsed = window._uploadedProfile;
  if (!parsed) return;
  const next = mode === 'merge' ? mergeObject(profileData, parsed) : parsed;
  try {
    const result = await API.put('profile', next);
    if (!result.ok) throw new Error(result.error || 'Save failed');
    if (parsed.suggestedSearchQueries) {
      const current = await API.get('search-queries').catch(() => ({}));
      const merged = mergeQuerySuggestions(parsed.suggestedSearchQueries, current);
      await API.put('search-queries', merged);
    }
    tAlert('Profile saved');
    profileData = next;
    renderProfile();
  } catch (err) {
    tAlert('Save failed: ' + (err && err.message ? err.message : err));
  }
}

function addProfileRow(kind) {
  if (!profileData) return;
  profileData[kind] = profileData[kind] || [];
  if (kind === 'languages') profileData.languages.push({ language: '', level: '' });
  if (kind === 'experience') profileData.experience.push({ title: '', company: '', start: '', end: '', location: '', bullets: [] });
  if (kind === 'education') profileData.education.push({ degree: '', institution: '', start: '', end: '', topics: '' });
  renderProfile();
}

function removeProfileRow(kind, index) {
  if (!profileData || !Array.isArray(profileData[kind])) return;
  profileData[kind].splice(index, 1);
  renderProfile();
}

/** Safe form read: tolerates missing elements, duplicate IDs, and non-input nodes. */
function formFieldValue(elementId) {
  const nodes = document.querySelectorAll(`[id="${elementId}"]`);
  const el = Array.from(nodes).find(node => typeof node.value === 'string');
  return el ? el.value.trim() : '';
}

function collectProfileForm() {
  if (!profileData) return null;
  const updated = JSON.parse(JSON.stringify(profileData));
  updated.identity = updated.identity || {};
  const identityMap = {
    name: 'profile-name', age: 'profile-age', email: 'profile-email', phone: 'profile-phone',
    location: 'profile-location', linkedin: 'profile-linkedin', github: 'profile-github',
    cvLanguage: 'profile-cv-language', status: 'profile-status',
  };
  Object.entries(identityMap).forEach(([key, elementId]) => {
    updated.identity[key] = formFieldValue(elementId);
  });

  const split = value => (value || '').split(',').map(s => s.trim()).filter(Boolean);
  updated.skills = updated.skills || {};
  ['primary', 'secondary', 'domain', 'software'].forEach(key => {
    updated.skills[key] = split(formFieldValue('profile-skills-' + key));
  });

  updated.languages = Array.from(document.querySelectorAll('[data-lang-name]')).map((el, i) => ({
    language: String(el?.value || '').trim(),
    level: document.querySelector(`[data-lang-level="${i}"]`)?.value.trim() || '',
  })).filter(l => l.language || l.level);

  updated.experience = Array.from(document.querySelectorAll('[data-exp-title]')).map((el, i) => ({
    title: String(el?.value || '').trim(),
    company: document.querySelector(`[data-exp-company="${i}"]`)?.value.trim() || '',
    start: document.querySelector(`[data-exp-start="${i}"]`)?.value.trim() || '',
    end: document.querySelector(`[data-exp-end="${i}"]`)?.value.trim() || '',
    location: document.querySelector(`[data-exp-location="${i}"]`)?.value.trim() || '',
    bullets: textLines(document.querySelector(`[data-exp-bullets="${i}"]`)?.value),
  })).filter(e => e.title || e.company || e.bullets.length);

  updated.education = Array.from(document.querySelectorAll('[data-edu-degree]')).map((el, i) => ({
    degree: String(el?.value || '').trim(),
    institution: document.querySelector(`[data-edu-institution="${i}"]`)?.value.trim() || '',
    start: document.querySelector(`[data-edu-start="${i}"]`)?.value.trim() || '',
    end: document.querySelector(`[data-edu-end="${i}"]`)?.value.trim() || '',
    topics: document.querySelector(`[data-edu-topics="${i}"]`)?.value.trim() || '',
  })).filter(e => e.degree || e.institution);

  updated.careerGoals = updated.careerGoals || {};
  updated.careerGoals.targetRoles = split(formFieldValue('profile-target-roles'));
  return updated;
}

async function saveProfileFromForm() {
  const updated = collectProfileForm();
  if (!updated) return;
  try {
    const result = await API.put('profile', updated);
    if (result.ok) {
      profileData = updated;
      tAlert('Profile saved');
      renderProfile();
    } else {
      tAlert('Save failed');
    }
  } catch (err) {
    tAlert('Save failed: ' + (err && err.message ? err.message : err));
  }
}

function profileFieldLabel(key) {
  const labels = {
    summary: 'Summary', headline: 'Headline', name: 'Name', email: 'Email', phone: 'Phone',
    location: 'Location', website: 'Website', linkedin: 'LinkedIn', github: 'GitHub',
    primary: 'Primary skills', secondary: 'Secondary skills', domain: 'Domain skills',
    software: 'Software skills', targetRoles: 'Target roles', targetSectors: 'Target sectors',
    bullets: 'Bullets', title: 'Job title', company: 'Company', start: 'Start', end: 'End',
    degree: 'Degree', institution: 'Institution', topics: 'Topics',
  };
  return labels[key] || String(key || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

const ENHANCE_SCALAR_SECTIONS = ['identity', 'skills', 'careerGoals'];
const ENHANCE_LIST_SECTIONS = ['experience', 'education'];
const ENHANCE_LIST_ITEM_LABELS = { experience: 'Experience', education: 'Education' };

function enhanceText(value) {
  if (Array.isArray(value)) return value.map(v => String(v == null ? '' : v)).join(', ');
  return value == null ? '' : String(value);
}

/**
 * Field-level comparison of the current CV and the AI-enhanced version.
 * Values are kept raw (no coercion) so accepting a change can write back the exact type.
 */
function diffProfileDetails(original, enhanced) {
  const o = original || {};
  const e = enhanced || {};
  const out = [];
  const add = (field, before, after, path) => {
    const b = enhanceText(before);
    const a = enhanceText(after);
    if (!a.trim() || b.trim() === a.trim()) return;
    out.push({ field, before: b, after: a, beforeRaw: before, afterRaw: after, path });
  };
  ENHANCE_SCALAR_SECTIONS.forEach(section => {
    const keys = [...new Set([...Object.keys(o[section] || {}), ...Object.keys(e[section] || {})])];
    keys.forEach(k => add(`${profileFieldLabel(section)} — ${profileFieldLabel(k)}`, o[section]?.[k], e[section]?.[k], [section, k]));
  });
  ENHANCE_LIST_SECTIONS.forEach(section => {
    const count = Math.max((Array.isArray(o[section]) ? o[section] : []).length, (Array.isArray(e[section]) ? e[section] : []).length);
    for (let i = 0; i < count; i++) {
      const keys = [...new Set([...Object.keys(o[section]?.[i] || {}), ...Object.keys(e[section]?.[i] || {})])];
      keys.forEach(k => add(`${profileFieldLabel(section)} ${i + 1} — ${profileFieldLabel(k)}`, o[section]?.[i]?.[k], e[section]?.[i]?.[k], [section, i, k]));
    }
  });
  (Array.isArray(e.languages) ? e.languages : []).forEach((lang, i) => {
    const before = o.languages?.[i] || {};
    if (String(before.language || '') !== String(lang?.language || '')) {
      add(`${profileFieldLabel('languages')} ${i + 1} — Language`, before.language, lang?.language, ['languages', i, 'language']);
    }
    if (String(before.level || '') !== String(lang?.level || '')) {
      add(`${profileFieldLabel('languages')} ${i + 1} — Level`, before.level, lang?.level, ['languages', i, 'level']);
    }
  });
  return out;
}

/** True when the section key holds a per-item list (experience, education...). */
function isEnhanceListSection(path) {
  return ENHANCE_LIST_SECTIONS.includes(path[0]) && path.length > 1;
}

function enhanceSectionKey(path) {
  if (isEnhanceListSection(path)) return `${path[0]}:${path[1]}`;
  return `${path[0]}:${path.length > 1 ? path[1] : '*'}`;
}

function enhanceSectionLabel(path) {
  if (isEnhanceListSection(path)) {
    const item = window._enhanceResult?.enhanced?.[path[0]]?.[path[1]] || {};
    const name = item.title || item.company || item.degree || item.institution || '';
    return `${tr(ENHANCE_LIST_ITEM_LABELS[path[0]] || path[0])} ${Number(path[1]) + 1}${name ? ' · ' + name : ''}`;
  }
  if (path[0] === 'identity') return tr('Personal Info');
  if (path[0] === 'skills') return tr('Skills');
  if (path[0] === 'careerGoals') return tr('Career Goals');
  if (path[0] === 'languages') return tr('Languages');
  return profileFieldLabel(path[0]);
}

/** Short label of a changed field, used inside a comparison row. */
function enhanceFieldLabel(path) {
  return profileFieldLabel(path[path.length - 1]);
}

function ensureEnhanceDecisions() {
  const pending = window._enhanceResult;
  if (!pending) return [];
  if (!pending.diffs) pending.diffs = diffProfileDetails(pending.original, pending.enhanced);
  if (!pending.decisions) pending.decisions = pending.diffs.map(() => true);
  if (pending.decisions.length !== pending.diffs.length) {
    pending.decisions = pending.diffs.map((_, i) => pending.decisions[i] !== false);
  }
  return pending.diffs;
}

function enhanceWhyFor(diff) {
  const list = window._enhanceResult?.changes || [];
  const target = String(diff.after || '').trim();
  const exact = list.find(c => String(c.after || '').trim() === target);
  if (exact?.why) return exact.why;
  const loose = list.find(c => {
    const after = String(c.after || '').trim();
    return after && (target.includes(after) || after.includes(target.slice(0, 40)));
  });
  return loose?.why || '';
}

function enhanceDiffCounts(diffs) {
  const decisions = window._enhanceResult?.decisions || [];
  const accepted = diffs.filter((_, i) => decisions[i]).length;
  return { accepted, rejected: diffs.length - accepted, total: diffs.length };
}

function enhanceRowHtml(diff, index) {
  const pending = window._enhanceResult;
  const accepted = !!pending?.decisions?.[index];
  const label = enhanceFieldLabel(diff.path);
  const why = enhanceWhyFor(diff);
  const beforeText = diff.before.trim() ? diff.before : `(${tr('Empty')})`;
  return `
    <div class="cmp-row ${accepted ? 'is-accepted' : 'is-rejected'}" data-cmp-row="${index}">
      <div class="cmp-row-head">
        <div class="cmp-row-field">${escapeHtml(label)}</div>
        <div class="cmp-row-actions">
          <button class="cmp-toggle ${accepted ? 'on' : ''}" onclick="toggleEnhanceDecision(${index})" aria-pressed="${accepted}">
            ${accepted ? '✓ ' + escapeHtml(tr('Use enhanced')) : escapeHtml(tr('Keep current'))}
          </button>
        </div>
      </div>
      <div class="cmp-sides">
        <div class="cmp-side cmp-side--current">
          <div class="cmp-side-tag">${escapeHtml(tr('Current CV'))}</div>
          <div class="cmp-side-text">${escapeHtml(beforeText)}</div>
        </div>
        <div class="cmp-side cmp-side--enhanced" onclick="toggleEnhanceDecision(${index})" title="${escapeHtml(tr('Click to toggle this suggestion'))}">
          <div class="cmp-side-tag">${escapeHtml(tr('Enhanced CV'))} <span class="cmp-chip">${escapeHtml(tr('AI suggestion'))}</span></div>
          <div class="cmp-side-text">${escapeHtml(diff.after)}</div>
          ${why ? `<div class="cmp-why">${escapeHtml(tr('Why'))}: ${escapeHtml(why)}</div>` : ''}
        </div>
      </div>
    </div>`;
}

function enhanceBlockHtml(block) {
  const diffs = ensureEnhanceDecisions();
  const rows = block.diffs.map(d => enhanceRowHtml(d, d.index)).join('');
  const accepted = block.diffs.filter(d => window._enhanceResult.decisions[d.index]).length;
  return `
    <details class="cmp-block" open>
      <summary>
        <span class="cmp-block-title">${escapeHtml(block.label)}</span>
        <span class="cmp-block-meta">${accepted}/${block.diffs.length} ${escapeHtml(tr('accepted'))}</span>
      </summary>
      ${rows}
    </details>`;
}

function enhanceComparisonBodyHtml() {
  const pending = window._enhanceResult;
  const diffs = ensureEnhanceDecisions();
  const { accepted, rejected, total } = enhanceDiffCounts(diffs);
  if (!diffs.length) {
    return `<div class="alert alert-warning">${escapeHtml(tr('No changes detected.'))}</div>`;
  }
  const blocks = [];
  const byKey = new Map();
  diffs.forEach((d, index) => {
    const key = enhanceSectionKey(d.path);
    if (!byKey.has(key)) {
      const block = { key, label: enhanceSectionLabel(d.path), diffs: [] };
      byKey.set(key, block);
      blocks.push(block);
    }
    byKey.get(key).diffs.push({ ...d, index });
  });
  return `
    <div class="cmp-summary">
      <span class="cmp-pill cmp-pill--new">${accepted} ${escapeHtml(tr('to apply'))}</span>
      <span class="cmp-pill cmp-pill--old">${rejected} ${escapeHtml(tr('kept as current'))}</span>
      <span class="cmp-pill">${total} ${escapeHtml(tr('field(s) changed'))}</span>
    </div>
    <div class="cmp-columns-head">
      <div class="cmp-columns-head-item cmp-columns-head-item--current">${escapeHtml(tr('Current CV'))}<span>${escapeHtml(tr('saved / unchanged'))}</span></div>
      <div class="cmp-columns-head-item cmp-columns-head-item--enhanced">${escapeHtml(tr('Enhanced CV'))}<span>${escapeHtml(tr('AI suggestion'))}</span></div>
    </div>
    <div class="cmp-legend">
      <span class="cmp-legend-item"><span class="cmp-swatch cmp-swatch--current"></span>${escapeHtml(tr('Current CV (saved / unchanged)'))}</span>
      <span class="cmp-legend-item"><span class="cmp-swatch cmp-swatch--enhanced"></span>${escapeHtml(tr('Enhanced CV (AI suggestion)'))}</span>
      <span class="cmp-legend-hint">${escapeHtml(tr('Click a suggestion to accept or reject it. Nothing is saved until you apply.'))}</span>
    </div>
    ${blocks.map(enhanceBlockHtml).join('')}`;
}

function refreshEnhanceComparison() {
  const body = document.getElementById('enhance-compare-body');
  if (body && window._enhanceResult) body.innerHTML = enhanceComparisonBodyHtml();
  const footer = document.getElementById('enhance-compare-actions');
  if (footer && window._enhanceResult) {
    const { accepted } = enhanceDiffCounts(ensureEnhanceDecisions());
    footer.innerHTML = `
      <button class="btn btn-primary" onclick="applyEnhanceSuggestions()" ${accepted ? '' : 'disabled'}>
        ${escapeHtml(accepted === ensureEnhanceDecisions().length ? tr('Apply All Changes') : `${tr('Apply')} ${accepted} ${tr('selected change(s)')}`)}
      </button>
      <button class="btn btn-secondary" onclick="acceptAllEnhanceChanges()">${escapeHtml(tr('Accept All'))}</button>
      <button class="btn btn-secondary" onclick="rejectAllEnhanceChanges()">${escapeHtml(tr('Reject All'))}</button>
      <button class="btn btn-secondary" onclick="keepMyOriginal()">${escapeHtml(tr('Keep My Original'))}</button>
      <button class="btn btn-secondary" onclick="closeEnhanceComparison()">${escapeHtml(tr('Review Later'))}</button>`;
  }
}

function toggleEnhanceDecision(index) {
  const pending = window._enhanceResult;
  if (!pending?.decisions || pending.decisions[index] === undefined) return;
  pending.decisions[index] = !pending.decisions[index];
  refreshEnhanceComparison();
}

function acceptAllEnhanceChanges() {
  const pending = window._enhanceResult;
  if (!pending) return;
  ensureEnhanceDecisions();
  pending.decisions = pending.decisions.map(() => true);
  refreshEnhanceComparison();
  showToast(`${pending.diffs.length} ${tr('suggestion(s) accepted')}`, 'success');
}

function rejectAllEnhanceChanges() {
  const pending = window._enhanceResult;
  if (!pending) return;
  ensureEnhanceDecisions();
  pending.decisions = pending.decisions.map(() => false);
  refreshEnhanceComparison();
  showToast(tr('All suggestions rejected — keeping your current CV.'), 'info');
}

function showEnhanceComparisonModal() {
  const pending = window._enhanceResult;
  if (!pending) return;
  document.getElementById('enhance-compare-modal')?.remove();
  ensureEnhanceDecisions();

  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'enhance-compare-modal';
  modal.innerHTML = `
    <div class="modal cmp-modal">
      <div class="modal-header sticky">
        <div>
          <div class="modal-title">${escapeHtml(tr('CV Enhancement — Compare Current vs Enhanced'))}</div>
          <div class="cmp-modal-sub">${escapeHtml(tr('Current CV on the left, enhanced version on the right.'))}</div>
        </div>
        <button class="modal-close" onclick="closeEnhanceComparison()">&times;</button>
      </div>
      <div class="cmp-modal-meta">
        <span class="badge ${pending.source === 'ai' ? 'badge-active' : 'badge-draft'}">${escapeHtml(pending.source === 'ai' ? tr('AI Suggested') : tr('Local Improvement'))}</span>
        ${pending.warning ? `<span class="cmp-warning">${escapeHtml(pending.warning)}</span>` : ''}
        ${(pending.unverified || []).length ? `
        <div class="cmp-warning" style="margin-top:8px">
          <div style="font-weight:600">⚠ ${escapeHtml(tr('Unverified additions — accept only if they are true'))}</div>
          <ul style="margin:6px 0 0;padding-left:18px;font-size:12px">
            ${pending.unverified.map(u => `<li>${escapeHtml(u.field)}: <strong>${escapeHtml(u.text)}</strong> — ${escapeHtml(tr(u.reason))}${u.kind === 'number' ? `<div class="cmp-metric-hint" style="margin-top:5px;padding-left:10px;border-left:2px solid #faad14;font-size:11px;line-height:1.6;color:var(--muted)"><div>${escapeHtml(tr('Quantifiable dimensions you could add: volume (users / orders / tickets), time saved (hours / days), money (cost / revenue / budget), rate (conversion / error / SLA), scope (team / region).'))}</div><div>${escapeHtml(tr('Basis: use your own records, or state the assumption (e.g. weekly average × weeks). If you cannot verify the number, leave it out — never keep a model-invented figure.'))}</div></div>` : ''}</li>`).join('')}
          </ul>
        </div>` : ''}
      </div>
      <div id="enhance-compare-body" class="cmp-body">${enhanceComparisonBodyHtml()}</div>
      <div class="cmp-footer" id="enhance-compare-actions"></div>
    </div>`;
  document.body.appendChild(modal);
  refreshEnhanceComparison();
}

function closeEnhanceComparison() {
  document.getElementById('enhance-compare-modal')?.remove();
}

/** Build the profile to save: current CV values with only the accepted suggestions applied. */
function buildAcceptedEnhanceProfile() {
  const pending = window._enhanceResult;
  if (!pending) return null;
  const diffs = ensureEnhanceDecisions();
  const out = JSON.parse(JSON.stringify(pending.original || {}));
  diffs.forEach((diff, i) => {
    if (!pending.decisions[i]) return;
    const path = diff.path;
    if (isEnhanceListSection(path)) {
      const [section, itemIndex, key] = path;
      out[section] = Array.isArray(out[section]) ? out[section] : [];
      out[section][itemIndex] = out[section][itemIndex] || {};
      out[section][itemIndex][key] = Array.isArray(diff.afterRaw) ? diff.afterRaw.slice() : diff.afterRaw;
      return;
    }
    out[path[0]] = out[path[0]] || {};
    out[path[0]][path[1]] = Array.isArray(diff.afterRaw) ? diff.afterRaw.slice() : diff.afterRaw;
  });
  return out;
}

async function applyEnhanceSuggestions() {
  const pending = window._enhanceResult;
  if (!pending) return;
  const { accepted } = enhanceDiffCounts(ensureEnhanceDecisions());
  if (!accepted) { tAlert(tr('No changes selected. Choose at least one suggestion or keep your original CV.')); return; }
  const next = buildAcceptedEnhanceProfile();
  try {
    const result = await API.put('profile', next);
    if (!result.ok) throw new Error(result.error || 'Save failed');
    profileData = next;
    window._enhanceResult = null;
    closeEnhanceComparison();
    tAlert(`${tr('Applied')} ${accepted} ${tr('change(s) to your CV')}`);
    renderProfile();
  } catch (err) {
    tAlert(tr('Apply failed:') + ' ' + (err?.data?.error || err.message || err));
  }
}

function keepMyOriginal() {
  window._enhanceResult = null;
  closeEnhanceComparison();
  tAlert(tr('Original CV kept'));
  renderProfile();
}

function discardEnhanceSuggestions() {
  keepMyOriginal();
}

window.showEnhanceComparisonModal = showEnhanceComparisonModal;
window.closeEnhanceComparison = closeEnhanceComparison;
window.applyEnhanceSuggestions = applyEnhanceSuggestions;
window.keepMyOriginal = keepMyOriginal;
window.toggleEnhanceDecision = toggleEnhanceDecision;
window.acceptAllEnhanceChanges = acceptAllEnhanceChanges;
window.rejectAllEnhanceChanges = rejectAllEnhanceChanges;
window.discardEnhanceSuggestions = keepMyOriginal;

async function enhanceProfileWithAI() {
  const original = collectProfileForm();
  if (!original) return;
  const button = document.getElementById('enhance-profile-btn');
  if (button) {
    button.disabled = true;
    button.textContent = tr('Enhancing CV...');
  }
  try {
    const result = await API.post('profile/enhance', { profile: original, language: currentUILanguage() });
    if (!result.ok) throw new Error(result.error || 'Enhance failed');
    // Keep unsaved form edits in memory, but do not write to the server yet.
    profileData = original;
    // Do not overwrite the saved CV yet: keep both versions for comparison.
    window._enhanceResult = {
      original,
      enhanced: result.profile,
      changes: result.changes || [],
      source: result.source,
      warning: result.warning || '',
      unverified: result.unverified || [],
    };
    const count = diffProfileDetails(original, result.profile).length;
    if (count) {
      // Show the current-vs-enhanced comparison immediately instead of leaving
      // the user on a "ready for review" card that needs another click.
      renderProfile();
      showEnhanceComparisonModal();
      tAlert(`${tr('CV enhanced')} — ${count} ${tr('suggestion(s)')}. ${tr('The comparison is open; accept the ones you want, then apply.')}`);
    } else {
      tAlert(`${tr('CV enhanced')} — ${tr('no changes needed; your CV already looks solid.')}`);
      renderProfile();
    }
  } catch (err) {
    const message = err?.data?.error || (err && err.message ? err.message : err);
    tAlert(tr('Enhance failed:') + ' ' + message);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = tr('Enhance with AI');
    }
  }
}

// ============ Search Queries ============
let searchQueriesState = { priorities: [], locationFilter: {} };
let editingPriorityId = null; // null | 'new' | priority id
let editingLocation = null; // null | { category, index: number|'new', value }

function textLines(value) {
  return (value || '').split('\n').map(s => s.trim()).filter(Boolean);
}

async function renderQueries() {
  const q = await API.get('search-queries');
  searchQueriesState = {
    priorities: Array.isArray(q.priorities) ? q.priorities : [],
    locationFilter: q.locationFilter || {},
  };
  window._queriesAI = q;
  editingPriorityId = null;
  editingLocation = null;
  drawQueries();
}

function priorityEditorHtml(priority, isNew) {
  const p = priority || {};
  return `
    <div class="card" style="margin-bottom:12px;border-color:var(--accent)">
      <div class="card-header"><div class="card-title">${escapeHtml(tr(isNew ? 'Add Priority' : 'Edit'))}</div></div>
      <div style="padding:16px">
        <div class="form-group"><label>${escapeHtml(tr('Name'))}</label><input class="form-input" id="q-edit-name" value="${escapeHtml(p.name || '')}"></div>
        <div class="form-group"><label>${escapeHtml(tr('Keywords'))}</label><textarea class="form-textarea" id="q-edit-terms" rows="3" placeholder="${escapeHtml(tr('One keyword per line'))}">${escapeHtml((p.terms || []).join('\n'))}</textarea></div>
        <div class="form-group"><label>${escapeHtml(tr('Web search'))}</label><textarea class="form-textarea" id="q-edit-websearch" rows="3" placeholder="${escapeHtml(tr('One search query per line'))}">${escapeHtml((p.websearch || []).join('\n'))}</textarea></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" onclick="savePriorityEditor()">${escapeHtml(tr(isNew ? 'Create Priority' : 'Save'))}</button>
          <button class="btn btn-secondary" onclick="cancelPriorityEditor()">${escapeHtml(tr('Cancel'))}</button>
        </div>
      </div>
    </div>`;
}

function locationEditorHtml(isNew) {
  return `
    <div style="padding:10px;background:var(--bg);border:1px solid var(--accent);border-radius:6px;margin-bottom:8px">
      <input class="form-input" id="q-location-value" value="${escapeHtml(editingLocation?.value || '')}" placeholder="${escapeHtml(tr('Location name'))}">
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn btn-primary btn-sm" onclick="saveLocationEditor()">${escapeHtml(tr(isNew ? 'Add Location' : 'Save'))}</button>
        <button class="btn btn-secondary btn-sm" onclick="cancelLocationEditor()">${escapeHtml(tr('Cancel'))}</button>
      </div>
    </div>`;
}

function locationSectionHtml(category, label) {
  const items = Array.isArray(searchQueriesState.locationFilter?.[category])
    ? searchQueriesState.locationFilter[category] : [];
  const isEditing = editingLocation && editingLocation.category === category;
  const rows = items.map((value, i) => {
    if (isEditing && editingLocation.index === i) return locationEditorHtml(false);
    return `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--bg);border-radius:6px;margin-bottom:6px">
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(value)}</span>
        <button class="btn btn-secondary btn-sm" onclick="moveLocation('${category}',${i},'up')" ${i === 0 ? 'disabled' : ''} title="${escapeHtml(tr('Move Up'))}">↑</button>
        <button class="btn btn-secondary btn-sm" onclick="moveLocation('${category}',${i},'down')" ${i === items.length - 1 ? 'disabled' : ''} title="${escapeHtml(tr('Move Down'))}">↓</button>
        <button class="btn btn-secondary btn-sm" onclick="editLocation('${category}',${i})">${escapeHtml(tr('Edit'))}</button>
        <button class="btn btn-danger btn-sm" onclick="deleteLocation('${category}',${i})">${escapeHtml(tr('Delete'))}</button>
      </div>`;
  }).join('');
  const empty = !items.length && !(isEditing && editingLocation.index === 'new')
    ? `<p style="color:var(--muted);font-size:13px">${escapeHtml(tr('No locations configured'))}</p>` : '';
  const addEditor = isEditing && editingLocation.index === 'new' ? locationEditorHtml(true) : '';
  return `
    <div style="margin-bottom:18px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
        <strong>${escapeHtml(label)} (${items.length})</strong>
        <button class="btn btn-secondary btn-sm" onclick="startNewLocation('${category}')">${escapeHtml(tr('Add Location'))}</button>
      </div>
      ${empty}${rows}${addEditor}
    </div>`;
}

function drawQueries() {
  const target = document.getElementById('page-content');
  if (!target) return;
  const priorities = searchQueriesState.priorities || [];

  const rows = priorities.map((p, i) => {
    if (editingPriorityId === p.id) return priorityEditorHtml(p, false);
    const terms = Array.isArray(p.terms) ? p.terms : [];
    const web = Array.isArray(p.websearch) ? p.websearch : [];
    const preview = [...terms.slice(0, 3), ...web.slice(0, 2)].map(s => escapeHtml(s)).join(' · ');
    return `
      <div class="card" style="margin-bottom:10px">
        <div class="card-header">
          <div class="card-title">#${i + 1} ${escapeHtml(p.name || tr('Untitled'))}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-secondary btn-sm" onclick="movePriority('${escapeHtml(p.id)}','up')" ${i === 0 ? 'disabled' : ''} title="${escapeHtml(tr('Move Up'))}">↑</button>
            <button class="btn btn-secondary btn-sm" onclick="movePriority('${escapeHtml(p.id)}','down')" ${i === priorities.length - 1 ? 'disabled' : ''} title="${escapeHtml(tr('Move Down'))}">↓</button>
            <button class="btn btn-secondary btn-sm" onclick="editPriority('${escapeHtml(p.id)}')">${escapeHtml(tr('Edit'))}</button>
            <button class="btn btn-danger btn-sm" onclick="deletePriority('${escapeHtml(p.id)}')">${escapeHtml(tr('Delete'))}</button>
          </div>
        </div>
        <div style="padding:12px">
          <div style="font-size:13px;color:var(--muted)">${escapeHtml(tr('Keywords'))}: ${terms.length} &middot; ${escapeHtml(tr('Web search'))}: ${web.length}</div>
          ${preview ? `<div style="font-size:12px;color:var(--muted);margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${preview}</div>` : ''}
        </div>
      </div>`;
  }).join('');

  const newEditor = editingPriorityId === 'new' ? priorityEditorHtml(null, true) : '';
  const empty = !priorities.length && editingPriorityId !== 'new'
    ? `<p style="color:var(--muted)">${escapeHtml(tr('No priorities configured'))}</p>` : '';

  target.innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Search Queries'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Configure job search priorities'))}</p>
    ${aiInsightHtml(window._queriesAI)}
    <div class="card">
      <div class="card-header">
        <div class="card-title">${escapeHtml(tr('Priorities'))} (${priorities.length})</div>
        <button class="btn btn-primary btn-sm" onclick="startNewPriority()">${escapeHtml(tr('Add Priority'))}</button>
      </div>
      <div style="padding:16px">${empty}${rows}${newEditor}</div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Location Filter'))}</div></div>
      <div style="padding:16px">
        ${locationSectionHtml('areas', tr('Acceptable'))}
        ${locationSectionHtml('borderline', tr('Borderline'))}
        ${locationSectionHtml('tooFar', tr('Too Far'))}
      </div>
    </div>`;
}

function startNewPriority() {
  editingPriorityId = 'new';
  drawQueries();
  document.getElementById('q-edit-name')?.focus();
}

function editPriority(id) {
  editingPriorityId = id;
  drawQueries();
  document.getElementById('q-edit-name')?.focus();
}

function cancelPriorityEditor() {
  editingPriorityId = null;
  drawQueries();
}

async function savePriorityEditor() {
  const name = document.getElementById('q-edit-name')?.value.trim() || '';
  if (!name) { tAlert(tr('Please enter a priority name')); return; }
  const payload = {
    name,
    terms: textLines(document.getElementById('q-edit-terms')?.value),
    websearch: textLines(document.getElementById('q-edit-websearch')?.value),
  };
  const isNew = editingPriorityId === 'new';
  try {
    const result = isNew
      ? await API.post('search-queries/priorities', payload)
      : await API.put('search-queries/priorities/' + encodeURIComponent(editingPriorityId), payload);
    if (!result.ok || !result.priorities) throw new Error(result.error || 'Save failed');
    searchQueriesState.priorities = result.priorities;
    editingPriorityId = null;
    drawQueries();
    tAlert(tr('Saved'));
  } catch (err) {
    tAlert('Save failed: ' + (err && err.message ? err.message : err));
  }
}

async function deletePriority(id) {
  if (!confirm(tr('Delete this priority?'))) return;
  try {
    const result = await API.del('search-queries/priorities/' + encodeURIComponent(id));
    if (!result.ok || !result.priorities) throw new Error(result.error || 'Delete failed');
    searchQueriesState.priorities = result.priorities;
    if (editingPriorityId === id) editingPriorityId = null;
    drawQueries();
    tAlert(tr('Deleted'));
  } catch (err) {
    tAlert('Delete failed: ' + (err && err.message ? err.message : err));
  }
}

async function movePriority(id, direction) {
  try {
    const result = await API.post('search-queries/priorities/' + encodeURIComponent(id) + '/move', { direction });
    if (!result.ok || !result.priorities) throw new Error(result.error || 'Move failed');
    searchQueriesState.priorities = result.priorities;
    drawQueries();
  } catch (err) {
    tAlert('Move failed: ' + (err && err.message ? err.message : err));
  }
}

function startNewLocation(category) {
  editingLocation = { category, index: 'new', value: '' };
  drawQueries();
  document.getElementById('q-location-value')?.focus();
}

function editLocation(category, index) {
  const value = searchQueriesState.locationFilter?.[category]?.[index] || '';
  editingLocation = { category, index, value };
  drawQueries();
  document.getElementById('q-location-value')?.focus();
}

function cancelLocationEditor() {
  editingLocation = null;
  drawQueries();
}

async function saveLocationEditor() {
  if (!editingLocation) return;
  const value = document.getElementById('q-location-value')?.value.trim() || '';
  if (!value) { tAlert(tr('Please enter a location')); return; }
  const base = 'search-queries/locations/' + encodeURIComponent(editingLocation.category);
  const isNew = editingLocation.index === 'new';
  try {
    const result = isNew
      ? await API.post(base, { value })
      : await API.put(base + '/' + editingLocation.index, { value });
    if (!result.ok || !result.locationFilter) throw new Error(result.error || 'Save failed');
    searchQueriesState.locationFilter = result.locationFilter;
    editingLocation = null;
    drawQueries();
    tAlert(tr('Saved'));
  } catch (err) {
    tAlert('Save failed: ' + (err && err.message ? err.message : err));
  }
}

async function deleteLocation(category, index) {
  if (!confirm(tr('Delete this location?'))) return;
  try {
    const result = await API.del('search-queries/locations/' + encodeURIComponent(category) + '/' + index);
    if (!result.ok || !result.locationFilter) throw new Error(result.error || 'Delete failed');
    searchQueriesState.locationFilter = result.locationFilter;
    if (editingLocation && editingLocation.category === category && editingLocation.index === index) editingLocation = null;
    drawQueries();
    tAlert(tr('Deleted'));
  } catch (err) {
    tAlert('Delete failed: ' + (err && err.message ? err.message : err));
  }
}

async function moveLocation(category, index, direction) {
  try {
    const result = await API.post('search-queries/locations/' + encodeURIComponent(category) + '/' + index + '/move', { direction });
    if (!result.ok || !result.locationFilter) throw new Error(result.error || 'Move failed');
    searchQueriesState.locationFilter = result.locationFilter;
    drawQueries();
  } catch (err) {
    tAlert('Move failed: ' + (err && err.message ? err.message : err));
  }
}

// ============ Repo Browser ============
async function renderRepo(relPath = '') {
  try { relPath = decodeURIComponent(relPath || ''); } catch (e) { /* already decoded */ }
  const data = await API.get('repo-files?path=' + encodeURIComponent(relPath));
  const target = document.getElementById('page-content');
  if (!target) return;
  if (data.error) {
    target.innerHTML = `<h1 class="page-title">${escapeHtml(tr('Repo Browser'))}</h1><div class="alert alert-danger">${escapeHtml(data.error)}</div>`;
    return;
  }
  if (data.type === 'file') {
    target.innerHTML = `
      <h1 class="page-title">${escapeHtml(data.name || '')}</h1>
      <button class="btn btn-secondary btn-sm" onclick="renderRepo('')">${escapeHtml(tr('Repositories'))}</button>
      <pre class="code-block" style="margin-top:16px;white-space:pre-wrap">${escapeHtml(data.content || '')}</pre>`;
    return;
  }
  const items = data.items || [];
  const go = value => "renderRepo('" + encodeURIComponent(value).replace(/'/g, '%27') + "')";
  const folderIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="var(--accent)" aria-hidden="true"><path d="M2 6h7l2 2h11v11H2z"/></svg>';
  const fileIcon = '<svg width="12" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="var(--accent)" d="M5 2h9l5 5v15H5z"/><path fill="var(--panel)" d="M14 2v6h5z"/></svg>';
  const rows = items.map(item => {
    const child = relPath ? relPath + '/' + item.name : item.name;
    return `<div class="file-item" onclick="${go(child)}" title="${escapeHtml(child)}"><span class="file-icon">${item.isDirectory ? folderIcon : fileIcon}</span><span class="file-name">${escapeHtml(item.name)}</span><span class="file-size">${item.isDirectory ? '' : item.size + ' B'}</span></div>`;
  }).join('') || `<div class="empty-state">${escapeHtml(tr('No results'))}</div>`;
  const parent = relPath.split('/').slice(0, -1).join('/');
  target.innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Repo Browser'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Browse repository files'))}${relPath ? ' &middot; ' + escapeHtml(relPath) : ''}</p>
    ${relPath ? `<button class="btn btn-secondary btn-sm" onclick="${go(parent)}">..</button>` : ''}
    <div class="card" style="margin-top:12px"><div class="file-browser">${rows}</div></div>`;
}

// ============ HTML Report ============
// ============ Ad Video ============
// Automatically analyze the app and produce a 16:9 product explainer video.
let adVideoPollTimer = null;
let adVideoScript = null;

async function renderAdVideo() {
  const content = document.getElementById('page-content');
  content.innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('Ad Video'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Automatically analyze this app and generate a product demo advertising video (16:9, narrated, subtitled).'))}</p>

    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('How it works'))}</div></div>
      <div style="padding:16px">
        <ol style="margin:0 0 4px 20px;line-height:1.9;color:var(--muted)">
          <li>${escapeHtml(tr('Reads the app features and your profile to write a script'))}</li>
          <li>${escapeHtml(tr('Captures real UI screens inside the running app'))}</li>
          <li>${escapeHtml(tr('Adds AI voiceover + subtitles and renders an MP4'))}</li>
        </ol>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Generate video'))}</div></div>
      <div style="padding:16px">
        <div style="display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px">
          <div class="form-group" style="margin:0;min-width:180px">
            <label>${escapeHtml(tr('Narration language'))}</label>
            <select id="ad-video-lang" class="form-select">
              <option value="cn">中文（普通话）</option>
              <option value="en">English</option>
            </select>
          </div>
          <div class="form-group" style="margin:0;min-width:180px">
            <label>${escapeHtml(tr('Aspect ratio'))}</label>
            <select id="ad-video-orientation" class="form-select">
              <option value="portrait">竖屏 9:16（抖音/Reels）</option>
              <option value="landscape">横屏 16:9（官网/演示）</option>
            </select>
          </div>
          <button class="btn btn-primary" id="ad-video-gen-btn" onclick="startAdVideo()">${escapeHtml(tr('Generate Ad Video'))}</button>
          <button class="btn btn-secondary" onclick="previewAdVideoScript()">${escapeHtml(tr('Preview Script'))}</button>
        </div>
        <div id="ad-video-script" style="margin-bottom:12px"></div>
        <div id="ad-video-progress" style="display:none;margin-top:8px">
          <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:6px">
            <span id="ad-video-stage">${escapeHtml(tr('Starting...'))}</span>
            <span id="ad-video-pct">0%</span>
          </div>
          <div style="background:var(--stroke);border-radius:6px;height:10px;overflow:hidden">
            <div id="ad-video-bar" style="height:100%;width:0%;background:var(--accent-3);transition:width .3s"></div>
          </div>
          <div id="ad-video-detail" style="font-size:11px;color:var(--muted);margin-top:6px"></div>
        </div>
        <div id="ad-video-result" style="margin-top:14px"></div>
      </div>
    </div>`;
}

async function previewAdVideoScript() {
  const box = document.getElementById('ad-video-script');
  if (!box) return;
  box.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('Analyzing app features...'))}</div>`;
  try {
    const data = await API.get('ad-video/script');
    adVideoScript = data;
    const langs = currentUILanguage();
    box.innerHTML = `
      <div style="background:var(--surface-2);border:1px solid var(--stroke);border-radius:8px;padding:14px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:8px">
          ${escapeHtml(tr('Detected features'))}: ${data.features.length} ·
          ${escapeHtml(tr('Target roles'))}: ${escapeHtml(data.targetRoles || '-')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${data.scenes.map((s, i) => `<span class="badge" style="font-size:11px">${i + 1}. ${escapeHtml(s.title)}</span>`).join('')}
        </div>
      </div>`;
  } catch (err) {
    box.innerHTML = `<div class="alert alert-danger">${escapeHtml(String(err && err.message ? err.message : err))}</div>`;
  }
}

async function startAdVideo() {
  const btn = document.getElementById('ad-video-gen-btn');
  const lang = (document.getElementById('ad-video-lang') || {}).value || 'cn';
  const orientation = (document.getElementById('ad-video-orientation') || {}).value || 'landscape';
  const progressBox = document.getElementById('ad-video-progress');
  const resultBox = document.getElementById('ad-video-result');
  if (!btn || !progressBox || !resultBox) return;

  if (adVideoPollTimer) { clearInterval(adVideoPollTimer); adVideoPollTimer = null; }
  btn.disabled = true;
  resultBox.innerHTML = '';
  progressBox.style.display = 'block';
  document.getElementById('ad-video-stage').textContent = tr('Starting...');
  document.getElementById('ad-video-pct').textContent = '0%';
  document.getElementById('ad-video-bar').style.width = '0%';
  document.getElementById('ad-video-detail').textContent = '';

  try {
    const started = await API.post('ad-video/generate', { language: lang, orientation });
    if (!started.jobId) throw new Error(started.error || tr('Failed to start'));
    const jobId = started.jobId;
    adVideoPollTimer = setInterval(async () => {
      try {
        const s = await API.get(`ad-video/status/${encodeURIComponent(jobId)}`);
        document.getElementById('ad-video-stage').textContent = s.stage || tr('Processing');
        document.getElementById('ad-video-pct').textContent = `${s.pct || 0}%`;
        document.getElementById('ad-video-bar').style.width = `${s.pct || 0}%`;
        document.getElementById('ad-video-detail').textContent = s.detail || '';
        if (s.status === 'done') {
          clearInterval(adVideoPollTimer); adVideoPollTimer = null;
          btn.disabled = false;
          progressBox.style.display = 'none';
          const dur = s.duration ? `${s.duration}s` : '';
          resultBox.innerHTML = `
            <div class="card" style="border-color:var(--success)">
              <div style="padding:16px">
                <div style="font-weight:600;margin-bottom:10px">${escapeHtml(tr('Your ad video is ready'))} ${dur ? `(${escapeHtml(dur)})` : ''}</div>
                <video controls style="width:100%;max-width:720px;border-radius:8px;background:#000" src="${escapeHtml(s.downloadUrl)}"></video>
                <div style="margin-top:12px">
                  <a class="btn btn-primary" href="${escapeHtml(s.downloadUrl)}" download>${escapeHtml(tr('Download MP4'))}</a>
                </div>
              </div>
            </div>`;
        } else if (s.status === 'error') {
          clearInterval(adVideoPollTimer); adVideoPollTimer = null;
          btn.disabled = false;
          progressBox.style.display = 'none';
          resultBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(s.detail || tr('Video generation failed'))}</div>`;
        }
      } catch (e) {
        // transient poll error; keep trying
      }
    }, 1500);
  } catch (err) {
    btn.disabled = false;
    progressBox.style.display = 'none';
    resultBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(String(err && err.message ? err.message : err))}</div>`;
  }
}

async function renderReport() {
  document.getElementById('page-content').innerHTML = `
    <h1 class="page-title">${escapeHtml(tr('HTML Report'))}</h1>
    <p class="page-subtitle">${escapeHtml(tr('Generate a comprehensive HTML report from your tracker data including:'))}</p>
    <div class="card">
      <div class="card-header"><div class="card-title">${escapeHtml(tr('Report Options'))}</div></div>
      <div style="padding:16px">
        <ul style="margin-left:20px">
          <li>${escapeHtml(tr('Application Funnel'))}</li>
          <li>${escapeHtml(tr('By Sector'))} / ${escapeHtml(tr('By Channel'))}</li>
          <li>${escapeHtml(tr('Application Tracker'))}</li>
        </ul>
      </div>
      <div style="padding:0 16px 16px"><button class="btn btn-primary" onclick="generateReport()">${escapeHtml(tr('Generate Report'))}</button></div>
    </div>
    <div id="report-result" style="margin-top:16px"></div>`;
}

async function generateReport() {
  const target = document.getElementById('report-result');
  if (!target) return;
  target.innerHTML = `<div class="alert alert-info">${escapeHtml(tr('Generating...'))}</div>`;
  try {
    const result = await API.post('html-report', {});
    if (!result.ok || !result.html) throw new Error(result.error || tr('Unknown error'));
    window._reportData = result.html;
    target.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div class="card-title">${escapeHtml(tr('Report Generated'))}</div>
          <button class="btn btn-primary btn-sm" onclick="downloadReport()">${escapeHtml(tr('Download'))}</button>
        </div>
        <div style="padding:16px"><iframe srcdoc="${escapeHtml(result.html)}" style="width:100%;height:600px;border:1px solid var(--stroke);border-radius:6px"></iframe></div>
      </div>`;
  } catch (err) {
    target.innerHTML = `<div class="alert alert-danger">${escapeHtml(String(err && err.message ? err.message : err))}</div>`;
  }
}

function downloadReport() {
  if (!window._reportData) return;
  const blob = new Blob([window._reportData], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'job-report.html';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

let authMode = 'login';

function renderAuthMode() {
  const isRegister = authMode === 'register';
  const title = document.getElementById('auth-title');
  const submit = document.getElementById('auth-submit');
  const nameGroup = document.getElementById('auth-name-group');
  const switchLink = document.getElementById('auth-switch');
  if (title) title.textContent = tr(isRegister ? 'Create account' : 'Sign in');
  if (submit) submit.textContent = tr(isRegister ? 'Create account' : 'Sign in');
  if (nameGroup) nameGroup.style.display = isRegister ? '' : 'none';
  if (switchLink) switchLink.textContent = tr(isRegister ? 'Already have an account? Sign in' : 'Need an account? Register');
}

function toggleAuthMode() {
  authMode = authMode === 'login' ? 'register' : 'login';
  const error = document.getElementById('auth-error');
  if (error) error.style.display = 'none';
  if (window.FormValidation) {
    FormValidation.clearErrors(document.getElementById('auth-form'), document.getElementById('authErrorSummary'));
  }
  renderAuthMode();
}

function showAuthScreen(message) {
  // Unauthenticated state always lands on the index page, which offers the
  // sign-in / register buttons — never a forced sign-in screen. A notice (e.g.
  // "session expired") is kept in sessionStorage and can be surfaced on the
  // sign-in page later, but the user is not stranded on /login.
  if (message) {
    try { sessionStorage.setItem('authNotice', message); } catch (e) { /* ignore */ }
  }
  if (!location.pathname.startsWith('/login') && !location.pathname.startsWith('/register')) {
    window.location.replace('/');
  }
}

function hideAuthScreen() {
  const overlay = document.getElementById('auth-overlay');
  if (overlay) overlay.style.display = 'none';
  const app = document.getElementById('app');
  if (app) app.style.display = '';
}

function applyAuth(data) {
  currentUser = data.user || null;
  entitlements = data.entitlements || null;
  sessionRemembered = !!data.remember;
  renderAccountPanel();
  applyAccessRules();
  if (currentUser) { startIdleWatchdog(); startSessionHeartbeat(); }
}

function renderAccountPanel() {
  const panel = document.getElementById('account-panel');
  if (!panel) return;
  panel.style.display = currentUser ? 'flex' : 'none';
  if (!currentUser) return;
  const email = document.getElementById('account-email');
  const plan = document.getElementById('account-plan');
  if (email) email.textContent = currentUser.email || '';
  if (plan) plan.textContent = (entitlements && entitlements.label) || currentUser.plan || '';
}

async function submitAuth(event) {
  if (event) event.preventDefault();
  const error = document.getElementById('auth-error');
  if (error) error.style.display = 'none';
  const form = document.getElementById('auth-form');
  const summary = document.getElementById('authErrorSummary');
  if (window.FormValidation) FormValidation.clearErrors(form, summary);
  const emailInput = document.getElementById('auth-email');
  const passwordInput = document.getElementById('auth-password');
  const nameInput = document.getElementById('auth-name');
  const email = (emailInput?.value || '').trim();
  const password = passwordInput?.value || '';
  const name = (nameInput?.value || '').trim();
  const errors = [];
  if (window.FormValidation) {
    if (!FormValidation.EMAIL_RE.test(email)) errors.push({ input: emailInput, message: 'Please enter a valid email address.' });
    if (password.length < 8) errors.push({ input: passwordInput, message: 'Password must be at least 8 characters.' });
    if (authMode === 'register' && name.length < 2) errors.push({ input: nameInput, message: 'Please enter your name.' });
    if (errors.length) {
      FormValidation.showErrors(form, errors, summary);
      return;
    }
  }
  try {
    const result = await API.post(`auth/${authMode}`, authMode === 'register' ? { email, password, name } : { email, password });
    applyAuth(result);
    hideAuthScreen();
    currentPage = 'dashboard';
    renderPage();
  } catch (err) {
    if (error) {
      error.textContent = err.message || 'Authentication failed';
      error.style.display = '';
    }
  }
}

async function logoutUser() {
  clearInterval(idleTimer);
  if (_sessionHeartbeat) { clearInterval(_sessionHeartbeat); _sessionHeartbeat = null; }
  try { await API.post('auth/logout', {}); } catch (e) { /* ignore */ }
  currentUser = null;
  entitlements = null;
  sessionRemembered = false;
  renderAccountPanel();
  applyAccessRules();
  // Replace the current history entry so the browser Back button cannot return
  // to a cached, still-previously-authenticated workbench page.
  window.location.replace('/login');
}

/**
 * Deep-link handler: ?page=evaluate&jd=<encoded job posting> opens the fit
 * evaluation page with the posting pre-filled. Used by the browser extension.
 */
function applyDeepLink() {
  try {
    const params = new URLSearchParams(window.location.search);
    const page = params.get('page');
    const jd = params.get('jd');
    if (!page && !jd) return false;
    const allowed = ['evaluate', 'search', 'cvdoctor', 'interview'];
    if (page && allowed.includes(page)) {
      currentPage = page;
      document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === page));
      updateMobilePageLabel(page);
    }
    if (jd && page === 'evaluate') {
      // 兼容短 JD 的 URL 传递；长 JD 走 sessionStorage（见下方）。
      window._pendingImportedJD = jd;
    }
    // 浏览器插件导入：长 JD 不能塞进 URL（>8KB 会触发服务器 431），
    // 改为插件把 JD 写入 sessionStorage，这里读取。
    try {
      const stored = sessionStorage.getItem('ofm_imported_jd');
      if (stored && page === 'evaluate') {
        window._pendingImportedJD = stored;
        sessionStorage.removeItem('ofm_imported_jd');
      }
    } catch (e) { /* sessionStorage 不可用时忽略 */ }
    // Clean the URL so refresh/refresh doesn't keep re-importing.
    window.history.replaceState({}, document.title, window.location.pathname);
    return true;
  } catch (e) {
    return false;
  }
}

async function bootstrapAuth() {
  try {
    const result = await API.get('auth/me');
    if (result.user) {
      applyAuth(result);
      hideAuthScreen();
      applyDeepLink();
      renderPage();
      startSessionHeartbeat();
      return;
    }
  } catch (e) { /* show login below */ }
  showAuthScreen();
}

// Keep the session alive while the user is actually on the page. The server
// signs out after N minutes of no activity; without this ping, someone who
// just reads the results for a while (no new API calls) would be dropped even
// though they're still working. We ping /auth/me every 60s — but only while
// signed in and the tab is visible, so a background tab costs nothing and a
// genuine logout still takes effect right away.
let _sessionHeartbeat = null;
const SESSION_HEARTBEAT_MS = 60 * 1000;
function sessionHeartbeatTick() {
  API.get('auth/me').catch(() => { /* 401 / logout is handled by the API layer */ });
}
function startSessionHeartbeat() {
  if (_sessionHeartbeat) return;
  if (document.visibilityState === 'visible') {
    _sessionHeartbeat = setInterval(sessionHeartbeatTick, SESSION_HEARTBEAT_MS);
  }
}
function onSessionVisibility() {
  if (document.visibilityState === 'visible') {
    if (!_sessionHeartbeat) _sessionHeartbeat = setInterval(sessionHeartbeatTick, SESSION_HEARTBEAT_MS);
  } else if (_sessionHeartbeat) {
    clearInterval(_sessionHeartbeat);
    _sessionHeartbeat = null;
  }
}

function bootApp() {
  if (window.initI18n) initI18n();
  updateMobilePageLabel(currentPage);
  renderAuthMode();
  document.addEventListener('visibilitychange', onSessionVisibility, { once: false });
  bootstrapAuth();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApp);
} else {
  bootApp();
}

// ============ Admin Panel (owner-only SPA page) ============
async function renderAdminPanel() {
  const content = document.getElementById('page-content');
  if (!isOwner()) {
    content.innerHTML = '<div class="empty-state">Admin access is restricted to Owner accounts.</div>';
    return;
  }
  content.innerHTML = `
    <header class="admin-panel-head">
      <h1 class="page-title">${escapeHtml(tr('Admin'))}</h1>
      <div class="admin-panel-meta" id="adminMeta"></div>
    </header>
    <section class="admin-panel-body">
      <div class="admin-panel-toolbar">
        <input type="search" id="adminSearch" class="form-input" placeholder="${escapeHtml(tr('Search users...'))}" autocomplete="off" />
        <button class="btn btn-secondary btn-sm" id="adminRefresh">${escapeHtml(tr('Refresh'))}</button>
        <button class="btn btn-primary btn-sm" id="adminNewUser">${escapeHtml(tr('New user'))}</button>
        <button class="btn btn-secondary btn-sm" id="adminExport">${escapeHtml(tr('Download Excel'))}</button>
      </div>
      <div class="table-container">
        <table>
          <thead><tr>
            <th>${escapeHtml(tr('Login ID'))}</th>
            <th>${escapeHtml(tr('Name'))}</th>
            <th>${escapeHtml(tr('Email'))}</th>
            <th>${escapeHtml(tr('Level'))}</th>
            <th>${escapeHtml(tr('Registered at'))}</th>
            <th>${escapeHtml(tr('Status'))}</th>
            <th style="width:120px">${escapeHtml(tr('Actions'))}</th>
          </tr></thead>
          <tbody id="adminTableBody"><tr><td colspan="7" class="empty-state">${escapeHtml(tr('Loading users...'))}</td></tr></tbody>
        </table>
      </div>
    </section>
  `;
  window.adminLoad().catch(() => { /* handled inside */ });
}

const API_PREFIX = '/api';
window.adminLoad = async function () {
  try {
    const res = await fetch(API_PREFIX + '/admin/users', { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Forbidden');
    const data = await res.json();
    if (!Array.isArray(data.users)) throw new Error('Bad response');
    window.adminUsers = data.users;
    renderAdminTable();
    const meta = document.getElementById('adminMeta');
    if (meta) meta.textContent = data.users.length + ' registered users';
  } catch (e) {
    const body = document.getElementById('adminTableBody');
    if (body) body.innerHTML = `<tr><td colspan="6" class="empty-state">Cannot load users. ${escapeHtml(String(e.message || ''))}</td></tr>`;
    const meta = document.getElementById('adminMeta');
    if (meta) meta.textContent = 'Offline';
  }
};

function renderAdminTable() {
  const query = String((window.adminSearch || {}).value || '').toLowerCase();
  const users = Array.isArray(window.adminUsers) ? window.adminUsers : [];
  const visible = query ? users.filter(u => !query || u.name?.toLowerCase().includes(query) || u.email?.toLowerCase().includes(query)) : users;
  const tbody = document.getElementById('adminTableBody');
  if (!tbody) return;
  if (!visible.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No users found.</td></tr>`;
    return;
  }
  tbody.innerHTML = visible.map(user => {
    const level = String(user.level || 'free').toUpperCase();
    const status = String(user.status || 'Active');
    const id = encodeURIComponent(user.id);
    return `<tr>
      <td><code style="font-size:11px;color:var(--muted)">${escapeHtml(user.loginId || '-')}</code></td>
      <td>${escapeHtml(user.name || '')}</td>
      <td>${escapeHtml(user.email)}</td>
      <td><span class="badge badge-active">${level}</span></td>
      <td>${escapeHtml(user.registeredAt || '')}</td>
      <td><span class="badge ${status === 'Active' ? 'badge-applied' : 'badge-drafted'}">${status}</span></td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="window.adminOpenModal('${escapeHtml(user.loginId || '')}')">${escapeHtml(tr('Edit'))}</button>
        <button class="btn btn-danger btn-sm" onclick="window.adminDelete(this)" data-id="${id}">${escapeHtml(tr('Delete'))}</button>
      </td>
    </tr>`;
  }).join('');
}

function showAdminModal(loginId) {
  const user = loginId ? (Array.isArray(window.adminUsers) ? window.adminUsers.find(u => u.loginId === loginId) : null) : null;
  const id = document.createElement('div');
  id.className = 'modal-overlay';
  id.dataset.userId = user ? user.id : '';
  id.innerHTML = `
    <div class="modal">
      <div class="modal-header sticky">
        <div class="modal-title">${user ? escapeHtml(tr('Edit user')) : escapeHtml(tr('New user'))}</div>
        <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">&times;</button>
      </div>
      <form onsubmit="window.adminSaveModal(event, this)">
        <div class="field-group">
          <label>${escapeHtml(tr('Name'))}</label>
          <input name="name" type="text" required value="${escapeHtml(user?.name || '')}" />
        </div>
        <div class="field-group">
          <label>${escapeHtml(tr('Email'))}</label>
          <input name="email" type="email" required ${user ? 'disabled' : ''} value="${escapeHtml(user?.email || '')}" />
        </div>
        <div class="field-group">
          <label>${escapeHtml(tr('Password'))} <span style="color:var(--muted);font-weight:400">${user ? '(' + escapeHtml(tr('leave blank to keep')) + ')' : ''}</span></label>
          <input name="password" type="password" minlength="8" ${user ? '' : 'required'} />
        </div>
        <div class="field-group">
          <label>${escapeHtml(tr('User level'))}</label>
          <select name="level" ${user ? '' : 'required'}>
            <option value="free"${(user?.level||'')==='free'?' selected':''}>Free</option>
            <option value="pro"${(user?.level||'')==='pro'?' selected':''}>Pro</option>
            <option value="team"${(user?.level||'')==='team'?' selected':''}>Team</option>
            <option value="owner"${(user?.level||'')==='owner'?' selected':''}>Owner</option>
          </select>
        </div>
        <div class="field-group">
          <label>${escapeHtml(tr('Status'))}</label>
          <select name="status">
            <option value="Active"${(user?.status||'')==='Active'?' selected':''}>Active</option>
            <option value="Disabled"${(user?.status||'')==='Disabled'?' selected':''}>Disabled</option>
          </select>
        </div>
        <p class="status-msg" aria-live="polite"></p>
        <div class="field-actions">
          <button type="button" class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">${escapeHtml(tr('Cancel'))}</button>
          <button type="submit" class="btn btn-primary">${user ? escapeHtml(tr('Save changes')) : escapeHtml(tr('Create user'))}</button>
        </div>
      </form>
    </div>
  `;
  id.addEventListener('click', e => { if (e.target === id) id.remove(); });
  document.body.appendChild(id);
  id.querySelector('[name="name"]').focus();
}
window.adminOpenModal = showAdminModal;

async function saveAdminModal(form) {
  const msg = form.querySelector('.status-msg');
  msg.textContent = '';
  msg.style.color = 'var(--muted)';
  try {
    const payload = {
      name: form.name.value.trim(),
      email: form.email.value.trim().toLowerCase(),
      password: form.password.value,
      level: form.level.value,
      status: form.status.value,
    };
    const overlay = form.closest('.modal-overlay');
    const userId = overlay ? overlay.dataset.userId : '';
    const url = API_PREFIX + '/admin/users' + (userId ? '/' + encodeURIComponent(userId) : '');
    const res = await fetch(url, {
      method: userId ? 'PUT' : 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Failed to save.');
    form.closest('.modal-overlay').remove();
    await window.adminLoad();
  } catch (e) {
    msg.textContent = e.message;
    msg.style.color = 'var(--danger)';
  }
}
window.adminSaveModal = saveAdminModal;

async function deleteAdminUser(button) {
  const id = button.dataset.id;
  if (!confirm(tr('Are you sure you want to remove this user? This cannot be undone.'))) return;
  try {
    const res = await fetch(API_PREFIX + '/admin/users/' + id, { method: 'DELETE', credentials: 'same-origin' });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Failed to delete.');
    await window.adminLoad();
  } catch (e) {
    alert(e.message);
  }
}
window.adminDelete = deleteAdminUser;

// Expose search input for live filtering.
document.addEventListener('click', e => {
  const box = document.getElementById('adminSearch');
  if (!box) return;
  box.addEventListener('input', () => renderAdminTable());
  document.getElementById('adminRefresh')?.addEventListener('click', window.adminLoad);
  document.getElementById('adminNewUser')?.addEventListener('click', () => showAdminModal(null));
  document.getElementById('adminExport')?.addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = API_PREFIX + '/admin/users.xlsx';
    link.download = 'registered_users.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
});
