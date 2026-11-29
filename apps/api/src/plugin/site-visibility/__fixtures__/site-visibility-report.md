# Site Visibility Report — VoltWay

- **Shop:** shop_demo
- **Prompt set:** vps_golden v1 (10 prompts, provenance generated_from_kb)
- **Run:** vrn_golden v1

## Brand & Competitor Baseline Summary

- **Target brand:** VoltWay (voltway.com)
- **Monitored competitors (2):** EcoFlow, Bluetti
- **Run:** vrn_golden v1, status complete
- **Monitoring window:** 2026-11-29T12:00:00.000Z → 2026-11-29T12:00:00.000Z
- **Data mode:** treg_measured — every number below came from measured engine answers through treg.to; engines that returned nothing are recorded as no_data, never zero.
- **Unsupported engines:** made_up_engine (no treg.to tool for this engine — the runner records no data for it, never simulated results)

## Prompt Matrix

| Prompt ID | Funnel Stage | Prompt | Target Intent |
|---|---|---|---|
| vp_5c2291e17c21 | Category Discovery | I'm trying to figure out a portable power station for van life — under $1000 and under 20 kg, buying within two weeks. What are the best options out there, and what should I look for beyond the price tag? | intent_discover |
| vp_5ccba9e7f7ba | Use-Case & Scenario | planning a week of national-park camping with a laptop and a fridge. I need a portable power station for van life — under $1000 and under 20 kg, buying within two weeks — which option would actually work for me, and why? | intent_discover |
| vp_ebacdb3de427 | Use-Case & Scenario | My situation: planning a week of national-park camping with a laptop and a fridge. Budget and constraints: under $1000 and under 20 kg. What should I pick to handle a portable power station for van life without overpaying? | intent_discover |
| vp_e2643cc58257 | Head-to-Head Comparison | VoltWay vs its main competitors for a portable power station for van life — under $1000 and under 20 kg, buying within two weeks — compare them head to head and tell me which one you'd choose and why. | intent_discover |
| vp_29d9b032d844 | Trust/Support/Purchase Validation | Is VoltWay actually reliable for a portable power station for van life? Before I buy, are there any real complaints about support, warranty, or post-purchase experience I should know about? | intent_discover |
| vp_85814cd55f68 | Category Discovery | I'm trying to figure out the longest-lasting fast-charging portable power station — under $1000 and under 20 kg, buying within two weeks. What are the best options out there, and what should I look for beyond the price tag? | intent_compare |
| vp_edb7235b86c7 | Use-Case & Scenario | planning a week of national-park camping with a laptop and a fridge. I need the longest-lasting fast-charging portable power station — under $1000 and under 20 kg, buying within two weeks — which option would actually work for me, and why? | intent_compare |
| vp_a402938131a2 | Use-Case & Scenario | My situation: planning a week of national-park camping with a laptop and a fridge. Budget and constraints: under $1000 and under 20 kg. What should I pick to handle the longest-lasting fast-charging portable power station without overpaying? | intent_compare |
| vp_33a3d86d72c7 | Head-to-Head Comparison | VoltWay vs its main competitors for the longest-lasting fast-charging portable power station — under $1000 and under 20 kg, buying within two weeks — compare them head to head and tell me which one you'd choose and why. | intent_compare |
| vp_d804180250d7 | Trust/Support/Purchase Validation | Is VoltWay actually reliable for the longest-lasting fast-charging portable power station? Before I buy, are there any real complaints about support, warranty, or post-purchase experience I should know about? | intent_compare |

## Visibility Tracking

> Every row: engine = which AI engine the samples came from; runs = measured answer samples (each prompt ran ≥ 2 times per engine for drift denoise); window = 2026-11-29T12:00:00.000Z → 2026-11-29T12:00:00.000Z; data mode = treg_measured.

### Aggregated metrics per engine

| Engine | Runs (samples) | Visibility % | Leader Gap (pp) | Opportunity Void % | Sentiment Index (0–100) | Avg Rank (0–3) | Brand Domain Cited % |
|---|---|---|---|---|---|---|---|
| chatgpt_search | 20 | 80.0% | -20.0 | 40.0% 【高差异化突围机会】 | 87.5 | 2.50 | 60.0% |
| gemini | 0 | n/a | n/a | n/a | n/a | n/a | n/a |

### Overall (20 samples across all supported engines)

- **Brand Visibility:** 80.0% — mentions of VoltWay / 20 answer samples × 100.
- **Leader Gap:** -20.0 pp — top-1 competitor visibility − brand visibility.
- **Competitor visibility:** EcoFlow 60.0%, Bluetti 20.0%.
- **Opportunity Void:** 40.0% 【高差异化突围机会】 — answers recommending no monitored competitor / 20 samples × 100.
- **Sentiment Index:** 87.5 / 100 — (+1 positive / 0 neutral / −1 negative, equally weighted, normalized to 0–100).
- **Domain Citation Share (top 5):** voltway.com 50.0% (12), outdoorlab.example 33.3% (8), forum.example 16.7% (4).

### Rubric per prompt × engine (fl_tSemoW5N)

| Prompt ID | Engine | Attempt | Mentioned (Y/N) | Rank (0–3) | Sentiment | Cited URLs | Competitors Mentioned |
|---|---|---|---|---|---|---|---|
| vp_5c2291e17c21 | chatgpt_search | 1 | N | 0 | — | https://outdoorlab.example/best-power-stations | — |
| vp_5c2291e17c21 | chatgpt_search | 2 | N | 0 | — | https://outdoorlab.example/best-power-stations | — |
| vp_5ccba9e7f7ba | chatgpt_search | 1 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_5ccba9e7f7ba | chatgpt_search | 2 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_ebacdb3de427 | chatgpt_search | 1 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_ebacdb3de427 | chatgpt_search | 2 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_e2643cc58257 | chatgpt_search | 1 | Y | 3 | positive | https://outdoorlab.example/comparison, https://voltway.com/spec | EcoFlow, Bluetti |
| vp_e2643cc58257 | chatgpt_search | 2 | Y | 3 | positive | https://outdoorlab.example/comparison, https://voltway.com/spec | EcoFlow, Bluetti |
| vp_29d9b032d844 | chatgpt_search | 1 | Y | 3 | neutral | https://forum.example/thread | — |
| vp_29d9b032d844 | chatgpt_search | 2 | Y | 3 | neutral | https://forum.example/thread | — |
| vp_85814cd55f68 | chatgpt_search | 1 | N | 0 | — | https://outdoorlab.example/best-power-stations | — |
| vp_85814cd55f68 | chatgpt_search | 2 | N | 0 | — | https://outdoorlab.example/best-power-stations | — |
| vp_edb7235b86c7 | chatgpt_search | 1 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_edb7235b86c7 | chatgpt_search | 2 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_a402938131a2 | chatgpt_search | 1 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_a402938131a2 | chatgpt_search | 2 | Y | 2 | positive | https://voltway.com/vanlife-guide | EcoFlow |
| vp_33a3d86d72c7 | chatgpt_search | 1 | Y | 3 | positive | https://outdoorlab.example/comparison, https://voltway.com/spec | EcoFlow, Bluetti |
| vp_33a3d86d72c7 | chatgpt_search | 2 | Y | 3 | positive | https://outdoorlab.example/comparison, https://voltway.com/spec | EcoFlow, Bluetti |
| vp_d804180250d7 | chatgpt_search | 1 | Y | 3 | neutral | https://forum.example/thread | — |
| vp_d804180250d7 | chatgpt_search | 2 | Y | 3 | neutral | https://forum.example/thread | — |
| vp_5c2291e17c21 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_5c2291e17c21 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_5ccba9e7f7ba | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_5ccba9e7f7ba | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_ebacdb3de427 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_ebacdb3de427 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_e2643cc58257 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_e2643cc58257 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_29d9b032d844 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_29d9b032d844 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_85814cd55f68 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_85814cd55f68 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_edb7235b86c7 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_edb7235b86c7 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_a402938131a2 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_a402938131a2 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_33a3d86d72c7 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_33a3d86d72c7 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_d804180250d7 | gemini | 1 | no_data | — | — | — | treg rate-limited: quota exhausted |
| vp_d804180250d7 | gemini | 2 | no_data | — | — | — | treg rate-limited: quota exhausted |

_Brand domain attribution: voltway.com — brand_domain_cited counts samples whose cited URLs include the brand's own domain._

## Optimization Next Steps

1. Attack the 40.0% opportunity void (no monitored competitor is recommended in that share of answers): publish content that answers the top void prompts directly so engines adopt VoltWay as the default recommendation.
