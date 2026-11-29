# Where is the biggest opportunity to speed up stroke imaging?

**Live dashboard → https://ortwito1220-jpg.github.io/ed-stroke-care-dashboard/**

An opportunity analysis of delayed stroke scan reads across US hospitals, built on public CMS *Timely and Effective Care* data with a Python pipeline and custom D3 visuals.

[![Dashboard overview](docs/assets/dashboard-overview.png)](https://ortwito1220-jpg.github.io/ed-stroke-care-dashboard/)

<details>
<summary>More: where improvement would reach the most patients, and the scenario controls</summary>

![Opportunity sizing and scenario](docs/assets/dashboard-opportunity.png)

</details>

## The question

For a stroke patient, minutes matter: guidelines call for the brain scan to be interpreted within 45 minutes of ED arrival. CMS publishes, for each hospital, the share of stroke patients who met that window (**OP-23**) and how many patients the measure covers.

Instead of ranking hospitals by percentage, this project counts **patients who missed the 45-minute window** (patients × share not read in time) and asks where they concentrate:

- How many stroke patients a year miss the 45-minute window, nationally and by state?
- How concentrated are the delays — how few hospitals hold most of them?
- Which hospitals combine high stroke volume with below-median timeliness?
- How large is the addressable pool at the top hospitals, and what would different effect sizes mean (sensitivity table instead of a single guess)?

## Key findings (latest data)

- About **8,700** stroke patients in the 12-month reporting period did not get their scan read within 45 minutes (28.5% of the 30,699 in the measure).
- The top **20%** of hospitals hold **43%** of the patients who missed the window; the top 30% hold 56%.
- Read timeliness is essentially unrelated to general ED crowding (correlation with median ED time ≈ 0), which points to stroke-specific workflow rather than overall load. This is a correlation, not a causal finding.

## What the data can't tell us

Hospital-level aggregates only; OP-23 runs from ED arrival to read and can't separate scanner wait from read wait; it covers patients arriving within 2 hours of last known well; there is no information on which hospitals use AI triage or any other technology.

## How it works

```
CMS Provider Data Catalog ──► GitHub Actions (monthly) ──► Python / pandas ──► docs/data/*.json ──► D3 page on GitHub Pages
```

| Layer | What it does | Where |
| --- | --- | --- |
| Ingestion | Resolves the current CSV from the CMS metastore API and downloads it | `pipeline/build_data.py` |
| Transformation | Keeps ED measures, cleans scores, reshapes to one row per hospital, computes summary stats | `pipeline/build_data.py` |
| Orchestration | Runs on a monthly schedule and on pipeline changes; commits refreshed data | `.github/workflows/build-data.yml` |
| Metric definitions | Single source of truth for every KPI on the page | `pipeline/kpi_dictionary.json` |
| Presentation | Custom D3 visuals, KPI cards, scenario controls | `docs/` |

## KPI dictionary

| Metric | CMS ID | Definition | Better |
| --- | --- | --- | --- |
| Stroke scans read within 45 minutes | OP-23 | Share of ED stroke patients whose head CT/MRI was interpreted within 45 minutes of arrival | Higher |
| Stroke patients in the measure | OP-23 sample | Patients in the hospital's OP-23 population for the period | – |
| Patients who missed the 45-minute window | Derived | patients × (1 − OP-23 share); main ranking metric | Lower |
| Median time in the ED | OP-18b | Median minutes from ED arrival to departure, discharged patients | Lower |
| Left without being seen | OP-22 | Share of ED patients who left before being evaluated | Lower |
| ED volume | EDV | Annual ED volume category | – |

## Run it locally

```bash
pip install -r pipeline/requirements.txt
python pipeline/build_data.py        # writes docs/data/*.json
python -m http.server -d docs 8000   # open http://localhost:8000
```

## Notes

- Data: [CMS Provider Data Catalog – Timely and Effective Care – Hospital](https://data.cms.gov/provider-data/dataset/yv7e-xc69). Public, aggregated, hospital-level; no patient-level data.
- The scenario view is an illustration, not a clinical estimate and not a claim about any product.

Built by [Or Shilo](https://www.linkedin.com/in/or-shilo).
