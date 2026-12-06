// v0.4 一键抓取器：不猜 CSS class，用「正文密度」找页面主体。
// 消息类型带版本号（CAPTURE_JOB_V4），避免页面里残留的旧脚本抢答。
(function () {
  if (window.__ofmV4Loaded) return;
  window.__ofmV4Loaded = true;

  function clean(s) {
    return String(s || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
  }

  var TITLE_HINT = /(工程师|经理|开发|设计|运营|销售|会计|招聘|专员|主管|总监|分析师|架构师|实习|教师|护士|翻译|助理|顾问|代表|财务|人事|行政|客服|产品|技术|job|engineer|developer|manager|designer|analyst|director|specialist|consultant|intern|sales|accountant|recruiter|executive)/i;
  var SITE_NOISE = /^(外聘网|官网|首页|招聘|职位|职位列表|登录|注册|home|jobs?|careers?|job search|login|register|中国|海外招聘)$/i;

  function looksLikeTitle(t) {
    if (!t) return false;
    if (SITE_NOISE.test(t)) return false;
    if (t.length < 2 || t.length > 100) return false;
    return TITLE_HINT.test(t);
  }

  function fromJsonLd() {
    var scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      var data;
      try { data = JSON.parse(scripts[i].textContent); } catch (e) { continue; }
      var nodes = Array.isArray(data) ? data : (data['@graph'] || [data]);
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        if (!n || typeof n !== 'object') continue;
        var type = n['@type'];
        if (!type || !/JobPosting/i.test(Array.isArray(type) ? type.join(' ') : type)) continue;
        var org = n.hiringOrganization || {};
        var place = n.jobLocation || {};
        var addr = place.address || {};
        var desc = clean(String(n.description || '').replace(/<[^>]+>/g, ' '));
        return {
          method: 'JSON-LD',
          title: clean(n.title),
          company: clean(org.name || ''),
          location: clean([addr.addressLocality, addr.addressRegion, addr.addressCountry].filter(Boolean).join(', ')),
          description: desc.slice(0, 12000),
          salaryRaw: clean((n.baseSalary && n.baseSalary.text) || ''),
        };
      }
    }
    return null;
  }

  // 正文密度提取：选文本多、链接少、换行多的容器。不依赖 class。
  function extractMainText() {
    var body = document.body;
    if (!body) return '';
    var nodes = body.querySelectorAll('article, main, section, div, td, dd');
    var best = null, bestScore = -1;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var text = (el.innerText || el.textContent || '').trim();
      if (text.length < 120 || text.length > 40000) continue;
      var linkLen = 0;
      var links = el.querySelectorAll('a');
      for (var k = 0; k < links.length; k++) linkLen += clean(links[k].textContent).length;
      var ratio = linkLen / Math.max(text.length, 1);
      if (ratio > 0.45) continue; // 链接太密 = 导航/列表页
      var lines = text.split('\n').filter(function (l) { return clean(l).length > 12; }).length;
      var score = Math.min(text.length, 12000) * (1 - ratio) + lines * 25;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    if (!best) return clean((body.innerText || body.textContent || '').slice(0, 12000));
    return clean((best.innerText || best.textContent || '').slice(0, 12000));
  }

  function detectTitle(mainText) {
    var sels = ['h1', 'h2', '[class*="job-title" i]', '[class*="jobTitle" i]', '[class*="job_name" i]', '[data-automation*="title" i]', '[itemprop="title"]'];
    for (var s = 0; s < sels.length; s++) {
      var els = document.querySelectorAll(sels[s]);
      for (var i = 0; i < els.length; i++) {
        var t = clean(els[i].textContent);
        if (looksLikeTitle(t)) return t;
      }
    }
    var lines = mainText.split('\n');
    for (var j = 0; j < Math.min(lines.length, 8); j++) {
      var line = clean(lines[j]);
      if (line.length >= 2 && line.length <= 60 && looksLikeTitle(line)) return line;
    }
    var dt = clean(document.title).split(/\s*[|–—-]\s*/)[0].trim();
    return looksLikeTitle(dt) ? dt : '';
  }

  function extract() {
    var structured = fromJsonLd();
    var data;
    if (structured && structured.title && structured.description) {
      data = structured;
    } else {
      var mainText = extractMainText();
      var title = detectTitle(mainText);
      data = {
        method: '正文密度',
        title: title,
        company: '',
        location: '',
        description: mainText,
        salaryRaw: '',
      };
    }
    var text = [data.title, data.company, data.location, data.description].filter(Boolean).join('\n').slice(0, 12000);
    return {
      ok: true,
      method: data.method,
      title: data.title || '岗位',
      company: data.company || '',
      location: data.location || '',
      salaryRaw: data.salaryRaw || '',
      description: data.description,
      jdText: text,
      url: location.href,
      diagnostics: {
        documentTitle: clean(document.title),
        bodyStart: clean((document.body && (document.body.innerText || document.body.textContent) || '').slice(0, 400)),
      },
    };
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (msg.type === 'CAPTURE_JOB_V4') {
      try { sendResponse(extract()); }
      catch (e) { sendResponse({ ok: false, error: e.message }); }
    }
    // 后台用它判断评估页是否就绪（评估框已渲染）
    if (msg.type === 'PING_EVAL') {
      sendResponse({ ok: !!document.getElementById('eval-posting') });
    }
  });
})();
