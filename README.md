# Stroke imaging & ED timeliness across US hospitals

**Live dashboard → https://ortwito1220-jpg.github.io/ed-stroke-care-dashboard/**

How quickly do US emergency departments get suspected-stroke patients imaged and read, and how does that relate to overall ED flow? This project turns the public CMS *Timely and Effective Care* data into an executive-style dashboard with custom D3 visuals and a what-if scenario.

> Screenshot coming soon.

## The question

For a stroke patient, minutes matter: guidelines call for brain imaging to be interpreted within 45 minutes of arrival. CMS tracks this per hospital as **OP-23**. The dashboard shows how hospitals spread on this measure, where they cluster against a benchmark, and how ED crowding indicators (time in ED, patients leaving before being seen) sit alongside it.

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
| Stroke imaging within 45 minutes | OP-23 | Share of ED stroke patients whose head CT/MRI was interpreted within 45 minutes of arrival | Higher |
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
- The scenario view is an illustration of how a faster read time would shift the distribution, not a clinical or product estimate.

Built by [Or Shilo](https://www.linkedin.com/in/or-shilo).
