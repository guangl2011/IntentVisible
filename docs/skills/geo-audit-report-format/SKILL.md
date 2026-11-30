---
name: geo-search-visibility-audit-report
description: >-
  Standard format for the initial AI search visibility (GEO) audit report.
  Structures multi-engine AI answer data, citation distribution, and
  competitor rankings into the mandated 11 sections (§00–§11), each with
  fixed core metrics and semantic templates. Missing data is stated
  explicitly (no_data), never invented.
version: 1.0.0
applies_to: /plugin/site-audit
source: "AI 搜索可见性审计报告标准格式 Skill (GEO_Audit_Report_Format_Skill.md), v1.0.0 — ingested verbatim"
---

# AI 搜索可见性审计报告标准格式 (GEO Audit Report Format)

## 1. 元数据定义

- **Skill 名称**：`geo-search-visibility-audit-report`
- **版本**：`1.0.0`
- **适用场景**：将多引擎 AI 抓取数据、信源分布及竞品排名结构化转化为标准化 GEO 审计报告。

## 2. 报告标准视觉骨架与章节规范

生成的报告必须严格包含以下 11 个标准章节，每个章节拥有固定的核心指标与语义模板：

### § 00 封面与报告元信息 (Cover & Metadata)

- **Title 格式**：`[品牌名称] AI 搜索可见性审计报告 - [目标市场] · [监测轮次/首次监控] · [出品方]`
- **Kicker**：包含标签（如 `GEO 审计报告`、`监测日期 YYYY-MM-DD`、`样本环境`）
- **Cover Meta 核心磁贴**：
  - `监测窗口`：具体日期范围及样本有效性说明。
  - `监测平台`：包含的具体 AI 引擎（如 ChatGPT, Perplexity, Google AI Overviews, Gemini）。
  - `样本回复`：`[追踪 Prompt 数量] × [监测平台数]`。

### § 01 核心指标总览 (Executive Overview)

- **主指标大数值 (Big Value)**：`整体品牌可见性 (Overall Brand Visibility %)`。
- **辅助指标矩阵**：
  - `全市场排名`：No. X / Y 个品牌
  - `监测竞品总数`：N 个
  - `距首位差距`：-X.X pp
  - `AI 好感度 (Sentiment)`：0–100 分（或暂无数据说明）
- **样本支撑指标条**：追踪 Prompt 数、AI 回复总数、引用来源去重域名数。

### § 02 监控覆盖范围 (Scope)

- **4 项指标平铺条**：`优化单元数`、`追踪 Prompt 数`、`监测平台数`、`覆盖话题数`。
- **说明文字**：列明覆盖的核心业务线与暂未纳入的单元。

### § 03 市场与行业背景 (Market Context)

- **市场信号 (Market Signals)**：宏观体量、品类增长率、目标市场准入壁垒。
- **对品牌的启示 (Implications)**：业务线下/线上进度与 AI 认知现状的割裂点。
- **数据来源对照表 (Data & Sources Table)**：
  - 字段：`数据项` | `数值` | `年份/属性` | `地域/范围` | `信源与外部链接`。

### § 04 目标用户画像 (Audience & Personas)

- **四维卡片网格**（每卡包含）：
  - 核心画像原型代号
  - 年龄与受众特征、预算区间、核心焦虑
  - 典型 AI 搜索提问特征（1-2 条英文 Prompt）
  - 品牌针对该人群的机会突破点与标签

### § 05 话题覆盖一览 (Topic Coverage)

- **表格列**：`话题名称 (Topic)` | `代表性 Prompt (1–2 条英文原生自然语言)`。

### § 06 竞争格局与分层 (Competition & Tiers)

- **全局品牌可见性条形排行**：所有品牌可见性百分比，标明领先者与自身品牌位置。
- **T1/T2/T3 分层卡片**：
  - `T1 领跑者 (≥25%)`：垄断成因与主要信源。
  - `T2 中场 (5%–25%)`：专长优势话题与突围方向。
  - `T3 掉队 (<5%)`：样本特征与原因诊断。

### § 07 平台表现拆解 (Cross-Platform Matrix)

- **平台对比矩阵表**：列出每个 AI 平台下，自身品牌与主要竞争对手的可见性对比。
- **平台特征解读**：
  - ChatGPT：头部集中度分析。
  - Perplexity：实时网页引用偏好。
  - Google AI Overviews：答案直接提供度 vs 品牌推荐度。
  - Gemini：细分品类可见性差异。

### § 08 品牌感知与情感倾向 (Brand Perception)

- **好感度打分表 (0–100 分)**：竞品好感度分值与形容词画像。
- **情感分布说明**：若未被提及，必须明确定义为“未建立认知（空白）”，而非“负面评价”。

### § 09 引用来源透视 (Citation Analysis)

- **Top 10 域名榜单**：序号、域名、引用占比（柱状占比）、属性（编辑媒体/零售商/专业机构/UGC）。
- **AI 深度洞察 (AI Insight)**：
  - 揭示主导 AI 答案的内容形态（如：编辑榜单、测评清单、零售评价、学术背书）。
  - 首位来源占比与 Top 10 合计占比。

### § 10 优化优先级推导 (Optimization Priorities)

- **三维评估推导模型**：

  $$\text{Priority} = f(\text{搜索热度 A}, \text{业务契合度 B}, \text{可见性差距与竞品松动度 C})$$

- **分级呈现**：
  - `S 级 (立即行动)`：逐个阐述 A/B/C 三项证据，标注追踪 Prompt。
  - `A 级 (重点布局)`
  - `B 级 (综合评分有限/长尾维持)`
- **S+A 加权可见性总计**。

### § 11 优先行动建议 (Actionable Recommendations)

- **3 大主线战役卡片**（每张卡片必须包含）：
  - `战役命名与优先级代号 (P0/P1/P2)`
  - `战略行动拆解`
  - `数据依据 (Data Evidence)`：严格锚定报告前述的数据支撑。
  - `预估影响与执行成本`（高/中/低）。
