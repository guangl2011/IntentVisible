# 标准化买家画像、场景与搜索意图分析调研 Skill (PSI Framework)
**Standardized Persona, Scenario & Intent Research & Audit Skill for GEO/AEO & Market Intelligence**

---

## 1. Skill 架构与设计原理 (Core Philosophy)

在生成式 AI 搜索时代（Generative Engine Optimization, GEO / Answer Engine Optimization, AEO），传统的 SEO 关键词研究（Keyword Research）已经过时。大模型不再单纯匹配字面词汇，而是通过**向量语义网络（Vector Semantic Space）**理解用户的**身份特征（Persona）**、**触发场景（Scenario）**与**潜在任务动机（Buyer Intent）**。

本 Skill 旨在规范市场调研团队与 AI Agent，使其能够对任意出海品牌或本土业务执行标准化的 **PSI 体系调研**，产出可直接输入下游内容工场与 AEO 投放管线的结构化资产。

```
+-------------------------------------------------------------------------------+
|                       PSI (Persona-Scenario-Intent) 驱动闭环                  |
|                                                                               |
|   [1. PERSONA 画像层]    ---> 挖掘不可妥协的核心生理/心理阻碍与认知门槛        |
|            |                                                                  |
|            v                                                                  |
|   [2. SCENARIO 场景层]   ---> 捕捉触发搜索的现实断点 (Trigger Events)           |
|            |                                                                  |
|            v                                                                  |
|   [3. INTENT 意图层]     ---> 映射买家阶段 (Stage) 与 平台提示词 (GEO Prompts) |
|            |                                                                  |
|            v                                                                  |
|   [4. EVIDENCE 循证层]   ---> 锚定大模型信源库 (Citations)，反向注入权威事实     |
+-------------------------------------------------------------------------------+
```

---

## 2. 标准化分析流程 (Standard 5-Step Methodology)

### 第一步：输入环境与实体解析 (Entity & Baseline Extraction)
* **输入物**：目标品牌落地页 (Landing Page URL)、产品配方/功能列表、定价与销售模式、核心竞品清单。
* **任务**：
  1. 识别核心商业模式（DTC 独立站、Amazon、B2B、Affiliate 联属分成）。
  2. 提取产品主打的价值主张（Value Proposition）与成分/技术壁垒。
  3. 执行 AI 可见性基准抽检（通过四大平台：ChatGPT Search, Perplexity, Google AI Overviews, Gemini 进行 10 组冷启动 Prompt 测试）。

### 第二步：四维用户画像建模 (4-Dimension Persona Modeling)
为目标品类构建 3-4 个互斥且穷尽（MECE）的用户画像，每一类必须包含以下六大核心字段：
1. **Persona Title & Archetype**：画像代号与原型名称（如：*“饱受夜尿折磨的退休族”*）。
2. **Demographics & Profile**：年龄、性别、地域、购买力/价格敏感度。
3. **Core Frustrations & Pain Points**：深层痛苦（生理病痛、情感焦虑、社交尴尬）。
4. **Cognitive Bias & Objections**：认知偏见与防御心理（如“害怕处方药副作用”、“认为网购补剂都是骗局”）。
5. **Decision Triggers**：促成必须改变的临界事件（如被伴侣抱怨、体检警报、旅途尴尬）。
6. **AI Search Language Fingerprint**：在 AI 对话框中输入的典型口语化提问句式。

### 第三步：场景与断点挖掘 (Scenario Mapping)
将用户一天或一生的关键时刻切片，定位 3 个核心决策场景：
* **日常困境场景（Daily Routine Pain）**：日复一日的隐性消耗。
* **突发危机场景（Emergency/Acute Trigger）**：导致立即掏出手机向 AI 求助的瞬间。
* **临门一脚对比场景（Final Shelf/Cart Comparison）**：在购买按钮前做最后避坑核验。

### 第四步：意图分类与 Prompt 矩阵库构建 (Intent Taxonomies)
严格遵循标准 Buyer Intent 规范进行双重归类：

#### 1. 买家生命周期阶段 (Buyer Stage - 单选)
* `Awareness`：泛认知建立（了解身体机能机制）。
* `Problem Discovery`：问题识别（为什么我总是起夜？）。
* `Solution Research`：方案调研（有哪些草本成分能缓解增生？）。
* `Vendor Evaluation`：品牌对比（ProstaVive vs Super Beta Prostate 哪款好？）。
* `Purchase`：成交前决策（ProstaVive 退款政策、真实负评与避坑）。
* `Expansion`：复购与推荐（长期服用的周期方案）。

#### 2. 意图类别 (Intent Category - 单选)
* `Pain Point` (痛点求助)
* `Educational` (机理科普)
* `Solution Research` (方案寻优)
* `Vendor Comparison` (品牌横评)
* `Pricing` (价格折扣)
* `Compliance` (资质安全/避坑)

### 第五步：GEO 优先级推导与内容行动输出 (Scoring & Action)
基于三维评估模型进行定性定级：
$$\text{Priority} = f(\text{搜索热度 (Volume)}, \text{业务契合度 (Fit)}, \text{竞品空白度 (Gap)})$$
* **S 级（立即行动）**：需求大、业务强契合、且 AI 回答中尚未形成单一竞品垄断（未推荐任何品牌的回答占比 $\ge 25\%$）。
* **A 级（重点布局）**：需求明确，但头部竞品占据半壁江山，需靠差异化临床证据突围。
* **B 级（长尾维持）**：泛科普类或竞品绝对垄断类话题。

---

## 3. 标准 Persona & Intent YAML 导出规范模版

用于下游 AI 内容生成器或自动化 GEO 监控系统的单条数据标准格式：

```yaml
# ==============================================================================
# BUYER INTENT GEO EXPORT SPECIFICATION RECORD
# ==============================================================================
Prompt: >
  [用户在 AI 搜索框中输入的完整、自然且具有代表性的 Prompt 提示词]

Visibility: [0% - 100% 之间的监测可见性数值]

Buyer Stage: [Awareness | Problem Discovery | Solution Research | Vendor Evaluation | Purchase | Expansion]

Intent Category: [Educational | Pain Point | Solution Research | Vendor Comparison | Pricing | ROI | Implementation | Technical | Compliance | Future Trends]

Pain Point: >
  [该 Prompt 背后反映的具体业务痛点或买家生理/心理阻碍]

Persona: >
  [对应的目标画像名称，如：Sleep-Deprived Senior]

Scenario Context: >
  [触发此搜索的具体时间、环境与触发事件]

Language: [如：English]
Country: [如：United States]
Brand: [目标品牌名称]
Competitor Benchmarks:
  - [竞品 1]
  - [竞品 2]
Source: [ChatGPT, Perplexity, AI Overviews, Gemini]
Date: [YYYY-MM-DD]

Recommended Content Strategy:
  Angle: [切入选题视角]
  Required Proof: [必须提供的可引用证据：PubMed文献/第三方实验室证书/权威医生背书/临床数据]
  Recommended CTA: [针对此阶段精准转化的行动号召]
```

---

## 4. 可直接执行的 Prompt 提示词工程模版 (Execution Prompt for Agents)

当你需要指令大模型对新项目一键生成同等深度的《PSI & GEO 报告》时，请使用以下 System Prompt：

```text
你是一名顶级海外市场洞察专家与生成式 AI 搜索优化（GEO/AEO）资深架构师。
请针对目标产品 [产品落地页 URL 或 产品描述]，参考 Spotlize GEO 审计标准与 Buyer Intent 规范，输出一份深度的市场、画像与意图全景报告。

【分析要求】
1. 宏观环境与竞品格局：
   - 提取该产品所在的美国/全球细分品类体量、增长驱动力与关键循证数据。
   - 列举 5-10 个直接与间接竞品，评估它们在生成式 AI 搜索中的能见度阶梯与信源偏好。
2. 深度 Persona 建模（至少 3-4 个）：
   - 包含人口属性、生活场景切片、核心痛点、认知防御偏见、临界触发事件，以及典型的 AI 搜索口语句式。
3. 话题矩阵与优先级推导（S/A/B 级）：
   - 严禁空泛定级，必须严格依据【搜索需求量】、【产品业务契合度】、【竞品占位松动度（Visibility Gap）】进行三维逻辑推导。
4. 标准 Buyer Intent Library 导出：
   - 按照 Intent 分组，标明 Monthly Volume, Buyer Stage, Intent Category。
   - 区分 Revenue Expansion (Visibility >= 50%) 与 Market Expansion (Visibility 30%-49%)，并输出符合 YAML 格式的独立 Prompt 记录。
5. 落地 GEO 行动建议：
   - 针对当前信源缺陷，提供 3 条具有可落地性、直击 AI 引用机制的核心战役路径。

请以 Markdown 格式专业排版输出，语言严谨、数据颗粒度饱满，杜绝空洞的套话。
```