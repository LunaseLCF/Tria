const $ = id => document.getElementById(id);
const DEFAULT_API = 'http://localhost:3900';

function getCfg() {
  return new Promise(resolve => {
    chrome.storage.sync.get(['apiBase', 'token', 'cfgVersion'], cfg => {
      const stale = cfg.apiBase && /localhost:3000|onrender\.com/.test(cfg.apiBase) && cfg.cfgVersion !== 4;
      resolve({
        apiBase: (stale || !cfg.apiBase ? DEFAULT_API : cfg.apiBase).replace(/\/$/, ''),
        token: cfg.token || '',
      });
    });
  });
}

$('saveCfg').addEventListener('click', () => {
  chrome.storage.sync.set({
    apiBase: $('apiBase').value.trim(),
    token: $('token').value.trim(),
    cfgVersion: 4,
  }, () => { $('status').textContent = '设置已保存。'; });
});

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function capture(tabId) {
  // 每次都重新注入；content.js 里的 __ofmV4Loaded 保证不重复注册。
  // 用 V4 消息类型，页面里若残留旧脚本也不会抢答。
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  } catch (e) {
    throw new Error('无法在当前页面抓取（浏览器内部页或商店页不支持）。请打开招聘网站的岗位详情页。');
  }
  await new Promise(r => setTimeout(r, 120));
  const res = await chrome.tabs.sendMessage(tabId, { type: 'CAPTURE_JOB_V4' });
  if (!res || !res.ok) throw new Error(res?.error || '抓取失败');
  return res;
}

(async function init() {
  const cfg = await getCfg();
  $('apiBase').value = cfg.apiBase;
  $('token').value = cfg.token;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error('找不到当前标签页');

    $('status').textContent = '正在抓取岗位…';
    const job = await capture(tab.id);

    $('fields').innerHTML = `<strong>${escapeHtml(job.title || '岗位')}</strong><br>` +
      `<span style="color:#666">${escapeHtml(job.method || '-')} · JD ${(job.description || '').length} 字</span>`;
    $('diag').textContent = [
      '提取方式: ' + (job.method || '-'),
      '页面标题: ' + (job.diagnostics?.documentTitle || '-'),
      '抓到的职位: ' + (job.title || '(空)'),
      '公司: ' + (job.company || '(空)') + ' | 地点: ' + (job.location || '(空)'),
      '正文开头: ' + (job.diagnostics?.bodyStart || '').slice(0, 300),
      '--- 送进评估的 JD 开头 ---',
      (job.jdText || '').slice(0, 500),
    ].join('\n');

    // 一键：抓到即打开评估页并预填 JD，无需任何额外点击
    if (!job.jdText || job.jdText.length < 30) {
      $('status').innerHTML = '<span class="warn">抓到的内容太少，可能不在岗位详情页。展开下方「抓取详情」看看，把内容发我。</span>';
      return;
    }

    // 长 JD 不能进 URL（>8KB 服务器返回 431），交给后台打开短 URL 后注入。
    $('status').textContent = '已抓取，正在打开评估页…';
    const res = await chrome.runtime.sendMessage({ type: 'OPEN_EVAL', apiBase: cfg.apiBase, jd: job.jdText });
    $('status').textContent = res && res.ok
      ? '已打开 ' + escapeHtml(cfg.apiBase) + ' 的评估页，JD 已填好。'
      : '评估页已打开，但 JD 自动填入可能未完成，请检查输入框。';
  } catch (e) {
    $('status').innerHTML = '<span class="warn">' + escapeHtml(e.message || '抓取失败') + '</span>';
  }
})();
