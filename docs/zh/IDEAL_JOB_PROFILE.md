# 理想岗位画像生成器

把求职者的大白话描述转成结构化的岗位搜索条件。这是一个面向**求职者**的功能（不是招聘方写 JD），解决"不知道自己要什么、不知道怎么搜准"的问题。

## 用法

在应用里进入 **Job Search** 页面，顶部有「Describe your ideal job」卡片：

1. 用自然语言描述你想找的工作，例如：
   - `我想找一个曼谷的后端开发工程师，3 年经验，会 Node.js 和 PostgreSQL，薪资 60k-80k 泰铢`
   - `I want a senior product designer role in Singapore, must know Figma, salary 8000-12000 SGD`
2. 点 **Generate job profile**
3. 查看生成的：目标职位、技能、级别、地点、薪资、以及"还不清楚"的字段
4. 点 **Search jobs with this profile** 直接用这些条件搜索
5. 或点 **Save as search query** 存成常用搜索条件

## API

```
POST /api/job-profile/generate
```

请求体：

| 字段 | 类型 | 说明 |
|---|---|---|
| `text` | string | 必填，自然语言描述（最多 4000 字） |
| `language` | string | `en` / `zh` / `th`，影响 unknowns 提示语言 |
| `useLLM` | boolean | 可选，默认 false。设为 true 时用已配置的 LLM 做更精细的解析 |
| `useProfile` | boolean | 可选，是否把用户现有档案一起发给 LLM 参考 |
| `save` | boolean | 可选，服务端直接保存为 search query（前端已用客户端方式实现，一般不用） |

响应：

```json
{
  "ok": true,
  "source": "rules",
  "profile": {
    "summary": "...",
    "roles": ["后端开发工程师"],
    "keywords": ["后端开发工程师", "node.js"],
    "skills": ["node.js", "postgresql"],
    "level": "",
    "location": "曼谷",
    "remote": false,
    "salary": { "min": "60k", "max": "80k", "currency": "泰铢", "period": "month", "raw": "60k-80k 泰铢" },
    "mustHaves": ["node.js"],
    "niceToHaves": [],
    "dealBreakers": [],
    "unknowns": []
  },
  "searchPayload": { "keywords": "后端开发工程师, node.js, postgresql", "location": "曼谷", "limit": 40 },
  "idealPosting": "Target role: ...\nLocation: ...\nExpected salary: ...\nRequired skills: ...",
  "saved": false
}
```

## 设计说明

1. **默认用规则解析，不用 LLM**：更快、零成本、不受模型限流影响。规则能识别中英文常见职位名、技能词、城市、薪资区间和级别。
2. **LLM 是可选增强**：`useLLM: true` 时调用共享的 BYOK 模型配置，做语义理解。如果模型失败或返回无效 JSON，自动回退到规则解析。
3. **不编造**：规则只提取用户明确说出的内容；LLM 提示词明确要求不编造技能/薪资/地点，缺的信息放进 `unknowns` 让用户补充。
4. **可直接使用**：`searchPayload` 就是 `/api/jobs/search` 的入参，`idealPosting` 可以喂给 `/api/job-fit`。

## 文件

- `server/job-profile.js` — 解析、规范化、转换为搜索参数的核心逻辑
- `server/index.js` — 新增 `POST /api/job-profile/generate` 路由
- `public/js/app.js` — 搜索页的 UI 卡片和三个前端函数：
  - `generateIdealProfile()` — 生成画像
  - `searchWithIdealProfile()` — 用画像搜索
  - `saveIdealProfile()` — 存为搜索条件

## 验证记录

- 语法检查：`server/index.js`、`server/job-profile.js`、`public/js/app.js` 全部通过
- 端到端：登录会话调用接口，中英文输入均正确返回结构化画像
- 规则解析测试：
  - 中文「曼谷的后端开发工程师 + Node.js/PostgreSQL + 60k-80k 泰铢」→ 正确提取职位、技能、地点、薪资区间
  - 英文「senior product designer in Singapore + Figma + 8000-12000 SGD」→ 正确提取
  - 降级：LLM 返回空代码块或 429 限流时，自动回退规则解析，接口仍返回 200
