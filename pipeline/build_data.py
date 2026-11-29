"""
Build the dashboard data from CMS "Timely and Effective Care - Hospital".

Steps
1. Resolve the current CSV download URL from the CMS Provider Data metastore.
2. Download the CSV and keep only the emergency-department measures we use.
3. Reshape to one row per hospital and write small JSON files for the site.

Run locally:  python pipeline/build_data.py
In CI:        .github/workflows/build-data.yml runs this and commits docs/data/.
"""

from __future__ import annotations

import io
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

DATASET_ID = "yv7e-xc69"  # Timely and Effective Care - Hospital
METASTORE_URL = (
    "https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/"
    f"{DATASET_ID}?show-reference-ids=false"
)

# Measures used in the dashboard (see pipeline/kpi_dictionary.json)
MEASURES = {
    "OP_23": "op23",    # % stroke patients with head CT/MRI read within 45 min of arrival
    "OP_18b": "op18b",  # median minutes from ED arrival to departure (discharged patients)
    "OP_22": "op22",    # % patients who left the ED before being seen
    "EDV": "edv",       # ED volume category
}

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "docs" / "data"


def resolve_download_url() -> tuple[str, str | None]:
    meta = requests.get(METASTORE_URL, timeout=60)
    meta.raise_for_status()
    item = meta.json()
    for dist in item.get("distribution", []):
        url = dist.get("downloadURL") or dist.get("data", {}).get("downloadURL")
        if url and url.lower().endswith(".csv"):
            return url, item.get("modified")
    raise RuntimeError("No CSV distribution found in CMS metastore response")


def snake(name: str) -> str:
    return re.sub(r"[^0-9a-z]+", "_", name.strip().lower()).strip("_")


def load_raw(url: str) -> pd.DataFrame:
    resp = requests.get(url, timeout=300)
    resp.raise_for_status()
    df = pd.read_csv(io.BytesIO(resp.content), dtype=str)
    df.columns = [snake(c) for c in df.columns]
    return df


def pick(df: pd.DataFrame, *candidates: str) -> str:
    """Return the first column name that exists (CMS renames columns now and then)."""
    for c in candidates:
        if c in df.columns:
            return c
    raise KeyError(f"None of {candidates} in columns: {list(df.columns)}")


def reshape(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    col = {
        "id": pick(df, "facility_id", "provider_id"),
        "name": pick(df, "facility_name", "hospital_name"),
        "city": pick(df, "city_town", "city"),
        "state": pick(df, "state"),
        "measure": pick(df, "measure_id"),
        "score": pick(df, "score"),
        "sample": pick(df, "sample"),
        "start": pick(df, "start_date", "measure_start_date"),
        "end": pick(df, "end_date", "measure_end_date"),
    }
    ed = df[df[col["measure"]].isin(MEASURES.keys())].copy()

    periods = (
        ed.groupby(col["measure"])[[col["start"], col["end"]]]
        .agg(lambda s: s.mode().iat[0] if not s.mode().empty else None)
        .to_dict(orient="index")
    )

    ed["key"] = ed[col["measure"]].map(MEASURES)

    # hospital attributes: one row per facility id
    attrs = (
        ed.groupby(col["id"])[[col["name"], col["city"], col["state"]]].first()
        .rename(columns={col["name"]: "name", col["city"]: "city", col["state"]: "state"})
    )
    wide_score = ed.pivot_table(index=col["id"], columns="key", values=col["score"], aggfunc="first")
    wide_sample = (
        ed[ed["key"] != "edv"]
        .pivot_table(index=col["id"], columns="key", values=col["sample"], aggfunc="first")
        .add_suffix("_n")
    )

    wide = attrs.join(wide_score).join(wide_sample).reset_index().rename(columns={col["id"]: "id"})
    wide.columns.name = None

    for k in ("op23", "op18b", "op22", "op23_n", "op18b_n", "op22_n"):
        if k in wide.columns:
            wide[k] = pd.to_numeric(wide[k], errors="coerce")

    # keep hospitals that report at least one numeric ED timing measure
    numeric = [k for k in ("op23", "op18b", "op22") if k in wide.columns]
    wide = wide.dropna(subset=numeric, how="all")

    # derived: stroke patients whose scan was NOT read within 45 minutes
    wide["op23_delayed"] = (wide["op23_n"] * (1 - wide["op23"] / 100)).round(1)
    return wide, periods


def summarize(wide: pd.DataFrame) -> dict:
    def stats(s: pd.Series) -> dict:
        s = s.dropna()
        if s.empty:
            return {"n": 0}
        return {
            "n": int(s.size),
            "median": float(s.median()),
            "p25": float(s.quantile(0.25)),
            "p75": float(s.quantile(0.75)),
        }

    out = {k: stats(wide[k]) for k in ("op23", "op18b", "op22") if k in wide.columns}

    s = wide.dropna(subset=["op23", "op23_n"]).sort_values("op23_delayed", ascending=False)
    patients = float(s["op23_n"].sum())
    delayed = float(s["op23_delayed"].sum())
    cum = s["op23_delayed"].cumsum() / delayed
    out["patients"] = {
        "hospitals": int(len(s)),
        "stroke_patients": round(patients),
        "delayed": round(delayed),
        "delayed_share": round(delayed / patients * 100, 1),
        # share of all delayed reads held by the top X% of hospitals
        "concentration": {
            str(q): round(float(cum.iloc[max(int(len(s) * q / 100) - 1, 0)]) * 100, 1)
            for q in (10, 20, 30, 50)
        },
        "corr_op23_op18b": round(float(s[["op23", "op18b"]].corr().iloc[0, 1]), 2),
    }

    by_state = (
        s.groupby("state")
        .agg(hospitals=("op23", "count"), patients=("op23_n", "sum"),
             delayed=("op23_delayed", "sum"), op23_median=("op23", "median"))
        .reset_index()
    )
    by_state["delayed_share"] = (by_state["delayed"] / by_state["patients"] * 100).round(1)
    by_state["delayed"] = by_state["delayed"].round(1)
    out["by_state"] = json.loads(
        by_state.sort_values("delayed", ascending=False).to_json(orient="records")
    )
    return out


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    url, modified = resolve_download_url()
    raw = load_raw(url)
    wide, periods = reshape(raw)

    (OUT_DIR / "hospitals.json").write_text(
        wide.to_json(orient="records", double_precision=2), encoding="utf-8"
    )
    (OUT_DIR / "summary.json").write_text(
        json.dumps(summarize(wide), indent=1), encoding="utf-8"
    )
    (OUT_DIR / "metadata.json").write_text(json.dumps({
        "source": "CMS Provider Data Catalog - Timely and Effective Care - Hospital",
        "dataset_id": DATASET_ID,
        "download_url": url,
        "dataset_modified": modified,
        "measure_periods": periods,
        "hospitals": int(len(wide)),
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }, indent=1), encoding="utf-8")
    # the site reads the KPI dictionary from docs/data as well
    kpis = json.loads((ROOT / "pipeline" / "kpi_dictionary.json").read_text(encoding="utf-8"))
    (OUT_DIR / "kpi_dictionary.json").write_text(json.dumps(kpis, indent=1), encoding="utf-8")
    print(f"Wrote {len(wide)} hospitals to {OUT_DIR}")


if __name__ == "__main__":
    main()
