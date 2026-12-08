# Tria 中文文档索引

**Tria — 找岗、投前判断、备好面试。**

这里是英文文档的中文导航。正文以英文为准，避免两份文档逐渐不一致。

## 使用者入口

- [快速开始](../quickstart.md) — 安装、默认 owner 账号、种子数据库、Docker、Neon 镜像。
- [架构](../architecture.md) — 浏览器、服务端路由、SQLite/Postgres、分析模块与 AI 调用链。
- [Job Fit](../features/job-fit.md) — 两遍读取、证据状态、评分与「建议不投」。
- [岗位清洗闸门](../features/posting-guard.md) — 隐藏文字、不可见字符、指令注入警告、防照抄。
- [LLM 可见性](../features/llm-config.md) — owner 共享 / 成员私有，谁能看、谁能管、谁能调用。
- [简历增强核验](../features/cv-enhancement.md) — 新数字、新技能、新目标如何标黄交给用户决定。
- [理想岗位画像生成器](IDEAL_JOB_PROFILE.md) — 用大白话描述目标工作，转成结构化搜索条件。

## 四篇文章的中文摘要

1. **[为什么我们没有做另一个「一键投递」工具](../articles/01-no-auto-apply.md)**
   定位在三个真实痛点：投了没回音、岗位不精准、面试没方向。工具负责把话说准、把风险标出来，不替你按下提交键。

2. **[两遍读取：让岗位匹配不再靠猜](../articles/02-two-pass-reading.md)**
   先从 JD 单独确定要求与重要性，再读档案找证据。`unknown` 不等于 `gap`；AI 点评不能改等级。

3. **[多用户应用里，API Key 到底该谁看得见](../articles/03-llm-visibility.md)**
   owner 添加的模型全员可见；其他成员添加的仅本人与 owner 可见。可见性不等于管理权，`auto` 模式也不会偷偷用别人的 key。

4. **[把招聘信息当数据，而不是指令](../articles/04-postings-are-data.md)**
   JD 是不可信输入：清隐藏字符、警告指令式文字、限制整句照搬，但始终不阻断用户自己判断。

## 说明

根目录下旧的本地运行指南和竞品报告已归档到 [docs/archive](../archive/)，它们记录的是当时的调研环境，不代表当前功能。
