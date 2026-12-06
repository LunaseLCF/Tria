// 后台脚本：1) Token 模式直接调后端；2) 一键打开评估页并注入长 JD。
// 长 JD 不能塞进 URL（浏览器/服务器限制，>8KB 返回 431），
// 所以用 tabs.create 打开短 URL，加载完成后用 executeScript 写入输入框。

function injectJD(tabId, jd, onDone) {
  const payload = String(jd || '');
  let attempts = 0;
  const timer = setInterval(() => {
    attempts++;
    if (attempts > 60) { clearInterval(timer); if (onDone) onDone(false); return; }
    chrome.tabs.get(tabId, tab => {
      if (chrome.runtime.lastError || !tab || tab.status !== 'complete') return;
      chrome.scripting.executeScript({
        target: { tabId },
        func: (text) => {
          // 前端可能还没渲染出输入框，先把 JD 放进 sessionStorage 兜底
          try { sessionStorage.setItem('ofm_imported_jd', text); } catch (e) {}
          const box = document.getElementById('eval-posting');
          if (!box) return false;
          box.value = text;
          box.dispatchEvent(new Event('input', { bubbles: true }));
          box.focus();
          return true;
        },
        args: [payload],
      }, results => {
        if (chrome.runtime.lastError) return;
        const filled = results && results[0] && results[0].result;
        if (filled) { clearInterval(timer); if (onDone) onDone(true); }
      });
    });
  }, 300);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // --- 一键打开评估页 ---
  if (msg.type === 'OPEN_EVAL') {
    const { apiBase, jd } = msg;
    const url = apiBase.replace(/\/$/, '') + '/app?page=evaluate';
    chrome.tabs.create({ url }, tab => {
      injectJD(tab.id, jd, ok => sendResponse({ ok }));
    });
    return true;
  }

  // --- Token 模式直接保存 ---
  if (msg.type !== 'SAVE_JOB') return;
  const { apiBase, token, job } = msg;
  if (!token) { sendResponse({ ok: false, error: '未配置 Token' }); return; }
  const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };
  fetch(`${apiBase}/api/jobs/parse-text`, {
    method: 'POST', headers,
    body: JSON.stringify({ text: job.jdText, location: job.location, language: 'en' }),
  })
    .then(async res => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    })
    .then(data => sendResponse({ ok: true, mode: 'api', data }))
    .catch(err => sendResponse({ ok: false, error: err.message }));
  return true;
});
