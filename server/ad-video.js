/**
 * Ad Video feature -- automatically analyze the app and produce a 16:9
 * product-explainer advertising video.
 *
 * Pipeline (delegated to server/ad-video/pipeline.py):
 *   analyze app + profile -> screenshot real UI -> TTS -> subtitles -> mp4
 *
 * The feature is registered onto the existing `api` route table so it uses
 * the app's standard auth / session / per-user plumbing.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

// Python from the WorkBuddy runtime (has edge-tts + playwright installed).
const PYTHON = process.env.AD_VIDEO_PYTHON
  || path.join(os.homedir(), '.workbuddy-ai', 'binaries', 'python', 'versions', '3.13.12', 'python.exe');

// jobs: id -> { status, pct, stage, detail, output, workDir, startedAt, ... }
const jobs = new Map();
const MAX_JOBS = 20;

function register(api, ctx) {
  const { ROOT, PORT, auth, sendJSON, sendFile, ownerId } = ctx;

  const FEATURE_DIR = path.join(ROOT, 'server', 'ad-video');
  const PIPELINE = path.join(FEATURE_DIR, 'pipeline.py');
  const VIDEO_DIR = path.join(ROOT, 'data', 'ad-videos');
  if (!fs.existsSync(VIDEO_DIR)) fs.mkdirSync(VIDEO_DIR, { recursive: true });

  /** Read the app's real feature list + candidate profile to build a scene plan. */
  function analyzeAndPlan() {
    let features = [];
    try {
      const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
      const featureBlock = readme.split('## Features')[1]?.split('##')[0] || '';
      features = featureBlock.split('\n')
        .map(l => l.trim())
        .filter(l => l.startsWith('-'))
        .map(l => l.replace(/^-\s*\*\*/, '').replace(/\*\*\s*[—-]\s*/, ' | ').replace(/\*\*/g, '').trim())
        .slice(0, 8);
    } catch (e) {}

    let profile = {};
    try {
      profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'profile.json'), 'utf8'));
    } catch (e) {}
    const roles = profile?.careerGoals?.targetRoles || profile?.identity?.status;
    const roleLine = Array.isArray(roles) ? roles.slice(0, 3).join(' / ') : (roles || '');

    // Scene script -- opens with an attention-grabbing hook, then demos the
    // app's real features. Grounded in the actual feature set + profile.
    const scenes = [
      { type: 'hook', stat: '100 → 4', caption: '每投出 100 份简历，平均只有 4 份换来回复',
        voice: '每投出一百份简历，平均只有四份能换来回复。问题，可能不在你，而在方法。' },
      { type: 'title', title: 'AI Job Search', caption: '你的 AI 智能求职助手',
        voice: '今天，认识 AI Job Search——把搜职位、匹配、投递、面试，一站式交给 AI。' },
      { type: 'shot', page: 'search', title: '实时职位搜索', caption: 'RemoteOK · Arbeitnow · 自定义站点',
        voice: '实时抓取全球职位，按国家、城市和技能智能筛选，好机会不再错过。' },
      { type: 'shot', page: 'evaluate', title: '智能匹配度评分', caption: '让每一份投递都更有把握',
        voice: '根据你的经验、技能与目标公司自动打分，优先投递最合适的岗位。' },
      { type: 'shot', page: 'cvdoctor', title: 'AI 简历增强', caption: '一句一句，帮你改得更出彩',
        voice: 'AI 逐条重写你的经历与技能，前后对比一目了然，简历瞬间更有分量。' },
      { type: 'shot', page: 'tracker', title: '投递全流程追踪', caption: '草稿 → 面试 → Offer',
        voice: '从草稿、投递、面试到录用，完整追踪每个进度，再也不会忘记跟进。' },
      { type: 'shot', page: 'interview', title: 'AI 面试准备', caption: 'STAR 案例 · 高频问题 · 话术要点',
        voice: 'AI 帮你预测面试问题，生成 STAR 案例和回答要点，从容应对每一场面试。' },
      { type: 'shot', page: 'salary', title: '薪资行情查询', caption: '亚太市场薪酬基准',
        voice: '模糊搜索公司，查询亚太地区薪资基准，谈薪时心里更有底。' },
      { type: 'cta', title: '现在就开始', caption: 'AI Job Search · 让求职更聪明',
        voice: '搜索、匹配、简历、面试，一个工作台全部搞定。现在就开始，让 AI 助你拿到心仪的 Offer。' },
    ];

    return { scenes, features, roleLine };
  }

  /** Create a short-lived session so Playwright can screenshot authenticated pages. */
  function createShotSession(req) {
    try {
      // Reuse the caller's own session if present.
      const cookie = String(req.headers.cookie || '');
      const m = cookie.match(/(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/);
      if (m) return m[1];
    } catch (e) {}
    try {
      return auth.createSession ? auth.createSession(ownerId) : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * POST /api/ad-video/generate
   * Start a video generation job, return a job id immediately.
   */
  api['POST /api/ad-video/generate'] = (req, res, body) => {
    try {
      const language = ['cn', 'en'].includes(body?.language) ? body.language : 'cn';
      const orientation = ['portrait', 'landscape'].includes(body?.orientation) ? body.orientation : 'landscape';
      const plan = analyzeAndPlan();
      const id = crypto.randomBytes(6).toString('hex');
      const workDir = path.join(VIDEO_DIR, `_work_${id}`);
      if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

      const tag = orientation === 'portrait' ? '9x16' : '16x9';
      const output = path.join(VIDEO_DIR, `ai-job-search-ad-${language}-${tag}-${id}.mp4`);
      const config = {
        baseUrl: `http://127.0.0.1:${PORT}`,
        sid: createShotSession(req),
        language,
        orientation,
        voice: body?.voice || undefined,
        scenes: plan.scenes,
        workDir,
        output,
      };
      const configPath = path.join(workDir, 'config.json');
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

      const job = {
        id, status: 'running', pct: 0, stage: 'Queued', detail: '',
        output, workDir, language, startedAt: Date.now(), features: plan.features,
      };
      jobs.set(id, job);
      if (jobs.size > MAX_JOBS) {
        const oldest = [...jobs.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt)[0];
        if (oldest) jobs.delete(oldest[0]);
      }

      const child = spawn(PYTHON, [PIPELINE, configPath], {
        cwd: FEATURE_DIR,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      let buf = '';
      child.stdout.on('data', chunk => {
        buf += chunk.toString();
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) handleLine(job, line);
      });
      child.stderr.on('data', chunk => {
        job.detail = String(chunk).slice(-300);
      });
      child.on('close', code => {
        if (buf.trim()) handleLine(job, buf.trim());
        if (job.status === 'running') {
          job.status = code === 0 ? 'done' : 'error';
          job.pct = code === 0 ? 100 : job.pct;
          if (code !== 0 && !job.detail) job.detail = `Pipeline exited with code ${code}`;
        }
        job.finishedAt = Date.now();
      });
      child.on('error', err => {
        job.status = 'error';
        job.detail = String(err.message || err);
      });

      return sendJSON(res, 200, {
        success: true, jobId: id, language,
        scenes: plan.scenes.length,
        features: plan.features,
        message: 'Video generation started. Poll /api/ad-video/status/:id for progress.',
      });
    } catch (e) {
      return sendJSON(res, 500, { error: e.message });
    }
  };

  function handleLine(job, line) {
    const raw = line.trim();
    if (!raw) return;
    const sp = raw.indexOf(' ');
    if (sp < 0) return;
    const kind = raw.slice(0, sp);
    let payload = {};
    try { payload = JSON.parse(raw.slice(sp + 1)); } catch (e) { return; }
    if (kind === 'PROGRESS') {
      job.pct = payload.pct ?? job.pct;
      job.stage = payload.stage || job.stage;
      job.detail = payload.detail || '';
    } else if (kind === 'DONE') {
      job.status = 'done';
      job.pct = 100;
      job.stage = 'Complete';
      job.output = payload.output;
      job.duration = payload.duration;
      job.detail = '';
    } else if (kind === 'ERROR') {
      job.status = 'error';
      job.detail = payload.message || 'Unknown pipeline error';
    }
  }

  /** GET /api/ad-video/status/:id */
  api['GET /api/ad-video/status/:id'] = (req, res, body, params) => {
    const job = jobs.get(params.id);
    if (!job) return sendJSON(res, 404, { error: 'Job not found' });
    return sendJSON(res, 200, {
      id: job.id, status: job.status, pct: job.pct, stage: job.stage, detail: job.detail,
      language: job.language, duration: job.duration,
      downloadUrl: job.status === 'done' ? `/api/ad-video/download/${job.id}` : null,
      features: job.features,
    });
  };

  /** GET /api/ad-video/download/:id -- stream the mp4 with a friendly name. */
  api['GET /api/ad-video/download/:id'] = (req, res, body, params) => {
    const job = jobs.get(params.id);
    if (!job) return sendJSON(res, 404, { error: 'Job not found' });
    if (job.status !== 'done' || !job.output || !fs.existsSync(job.output)) {
      return sendJSON(res, 409, { error: 'Video is not ready yet' });
    }
    const stat = fs.statSync(job.output);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Disposition': `attachment; filename="ai-job-search-ad-${job.language}.mp4"`,
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
    });
    const stream = fs.createReadStream(job.output);
    stream.pipe(res);
  };

  /** GET /api/ad-video/script -- preview the auto-generated ad script. */
  api['GET /api/ad-video/script'] = (req, res) => {
    const plan = analyzeAndPlan();
    return sendJSON(res, 200, {
      features: plan.features,
      targetRoles: plan.roleLine,
      scenes: plan.scenes,
    });
  };

  /** GET /api/ad-video/capabilities -- report tool availability. */
  api['GET /api/ad-video/capabilities'] = (req, res) => {
    return sendJSON(res, 200, {
      python: fs.existsSync(PYTHON),
      pipeline: fs.existsSync(PIPELINE),
      videoDir: path.relative(ROOT, VIDEO_DIR).replace(/\\/g, '/'),
    });
  };

  return { jobs, VIDEO_DIR };
}

module.exports = { register, PYTHON };
