
import os
from pathlib import Path

import pandas as pd
import plotly.express as px
import streamlit as st
from dotenv import load_dotenv
from streamlit_autorefresh import st_autorefresh

# ==========================================
# 1. CONFIGURATION
# ==========================================

load_dotenv()

RESULT_FILE = os.getenv(
    "RESULT_FILE",
    "results/benchmark_results.csv"
)

FRESHNESS_LIMIT = int(
    os.getenv("FRESHNESS_LIMIT_SECONDS", "180")
)

REFRESH_INTERVAL = 15_000  # milliseconds

st.set_page_config(
    page_title="Sciebo Benchmark",
    page_icon="📊",
    layout="wide"
)

# Automatically refresh dashboard every 15 seconds
st_autorefresh(
    interval=REFRESH_INTERVAL,
    key="benchmark_refresh"
)

# ==========================================
# 2. LOAD DATA
# ==========================================

@st.cache_data(ttl=5)
def load_data(file_path):

    path = Path(file_path)

    if not path.exists():
        return pd.DataFrame()

    df = pd.read_csv(path)

    if df.empty:
        return df

    df["timestamp"] = pd.to_datetime(
        df["timestamp"],
        utc=True,
        errors="coerce"
    )

    numeric_columns = [
        "retrieval_latency_ms",
        "processing_latency_ms",
        "data_age_seconds",
        "file_size_bytes"
    ]

    for column in numeric_columns:
        if column in df.columns:
            df[column] = pd.to_numeric(
                df[column],
                errors="coerce"
            )

    df["success"] = (
        df["success"]
        .astype(str)
        .str.lower()
        .eq("true")
    )

    df["fresh"] = (
        df["fresh"]
        .astype(str)
        .str.lower()
        .eq("true")
    )

    df["content_changed"] = (
        df["content_changed"]
        .astype(str)
        .str.lower()
        .eq("true")
    )

    return df.dropna(subset=["timestamp"])


df = load_data(RESULT_FILE)

# ==========================================
# 3. HEADER
# ==========================================

st.title("📊 Sciebo Access Benchmark")

st.caption(
    "Comparison of WebDAV access and local Sciebo synchronization"
)

col1, col2 = st.columns([3, 1])

with col1:
    st.write(
        "Monitoring file retrieval performance, "
        "data freshness and connection reliability."
    )

with col2:
    if st.button("🔄 Refresh data"):
        st.cache_data.clear()
        st.rerun()

if df.empty:
    st.warning(
        "No benchmark data available. "
        "Start benchmark.py first."
    )
    st.stop()

# ==========================================
# 4. FILTERS
# ==========================================

sources = sorted(df["source"].dropna().unique())

selected_sources = st.multiselect(
    "Select data sources",
    options=sources,
    default=sources
)

df = df[df["source"].isin(selected_sources)].copy()

if df.empty:
    st.info("No data for the selected sources.")
    st.stop()

# ==========================================
# 5. KPI OVERVIEW
# ==========================================

st.subheader("Performance overview")

latest = (
    df.sort_values("timestamp")
    .groupby("source")
    .tail(1)
)

kpi_columns = st.columns(len(selected_sources) * 2)

for index, source in enumerate(selected_sources):

    source_df = df[df["source"] == source]

    successful = source_df[source_df["success"]]

    success_rate = (
        source_df["success"].mean() * 100
    )

    freshness_rate = (
        source_df["fresh"].mean() * 100
    )

    mean_latency = (
        successful["retrieval_latency_ms"].mean()
        if not successful.empty else float("nan")
    )

    latest_row = (
        source_df.sort_values("timestamp").iloc[-1]
    )

    with kpi_columns[index * 2]:
        st.metric(
            f"{source} – Mean latency",
            f"{mean_latency:.2f} ms"
            if pd.notna(mean_latency) else "N/A"
        )

    with kpi_columns[index * 2 + 1]:
        st.metric(
            f"{source} – Success rate",
            f"{success_rate:.1f}%",
            delta=f"Fresh: {freshness_rate:.1f}%"
        )

# ==========================================
# 6. RETRIEVAL LATENCY
# ==========================================

st.divider()
st.subheader("1. File retrieval latency")

latency_df = df[
    df["success"]
    & df["retrieval_latency_ms"].notna()
]

if not latency_df.empty:

    fig_latency = px.line(
        latency_df,
        x="timestamp",
        y="retrieval_latency_ms",
        color="source",
        markers=True,
        title="Retrieval latency over time",
        labels={
            "timestamp": "Time",
            "retrieval_latency_ms": "Latency (ms)",
            "source": "Source"
        }
    )

    fig_latency.update_layout(
        hovermode="x unified",
        height=400
    )

    st.plotly_chart(
        fig_latency,
        use_container_width=True
    )

else:
    st.info("No successful retrieval measurements available.")

# ==========================================
# 7. DATA FRESHNESS
# ==========================================

st.subheader("2. Data freshness")

freshness_df = df[
    df["data_age_seconds"].notna()
]

if not freshness_df.empty:

    fig_freshness = px.line(
        freshness_df,
        x="timestamp",
        y="data_age_seconds",
        color="source",
        markers=True,
        title="Age of newest measurement",
        labels={
            "timestamp": "Time",
            "data_age_seconds": "Data age (seconds)",
            "source": "Source"
        }
    )

    fig_freshness.add_hline(
        y=FRESHNESS_LIMIT,
        line_dash="dash",
        annotation_text=f"Freshness limit: {FRESHNESS_LIMIT}s"
    )

    fig_freshness.update_layout(
        hovermode="x unified",
        height=400
    )

    st.plotly_chart(
        fig_freshness,
        use_container_width=True
    )

# ==========================================
# 8. PROCESSING LATENCY
# ==========================================

st.subheader("3. CSV processing latency")

processing_df = df[
    df["success"]
    & df["processing_latency_ms"].notna()
]

if not processing_df.empty:

    fig_processing = px.line(
        processing_df,
        x="timestamp",
        y="processing_latency_ms",
        color="source",
        title="CSV processing time",
        labels={
            "timestamp": "Time",
            "processing_latency_ms": "Processing time (ms)",
            "source": "Source"
        }
    )

    st.plotly_chart(
        fig_processing,
        use_container_width=True
    )

# ==========================================
# 9. RELIABILITY
# ==========================================

st.divider()
st.subheader("4. Connection reliability")

reliability = (
    df.groupby("source")
    .agg(
        attempts=("success", "count"),
        successful=("success", "sum"),
        fresh=("fresh", "sum")
    )
    .reset_index()
)

reliability["failed"] = (
    reliability["attempts"]
    - reliability["successful"]
)

reliability["success_rate"] = (
    reliability["successful"]
    / reliability["attempts"] * 100
)

reliability["freshness_rate"] = (
    reliability["fresh"]
    / reliability["attempts"] * 100
)

fig_reliability = px.bar(
    reliability,
    x="source",
    y=["success_rate", "freshness_rate"],
    barmode="group",
    title="Success rate vs. freshness rate",
    labels={
        "value": "Rate (%)",
        "source": "Source",
        "variable": "Metric"
    },
    range_y=[0, 100]
)

st.plotly_chart(
    fig_reliability,
    use_container_width=True
)

st.dataframe(
    reliability,
    use_container_width=True,
    hide_index=True
)

# ==========================================
# 10. CONTENT CHANGES
# ==========================================

st.subheader("5. File updates")

changes = (
    df.groupby("source")
    .agg(
        measurements=("content_changed", "count"),
        file_updates=("content_changed", "sum"),
        avg_file_size=("file_size_bytes", "mean")
    )
    .reset_index()
)

st.dataframe(
    changes,
    use_container_width=True,
    hide_index=True
)

# ==========================================
# 11. ERROR LOG
# ==========================================

st.divider()
st.subheader("6. Error log")

errors = df[
    ~df["success"]
    & df["error"].notna()
    & (df["error"].astype(str) != "")
].sort_values(
    "timestamp",
    ascending=False
)

if errors.empty:
    st.success("No errors recorded.")
else:
    st.dataframe(
        errors[
            ["timestamp", "source", "error"]
        ],
        use_container_width=True,
        hide_index=True
    )

# ==========================================
# 12. RAW DATA
# ==========================================

with st.expander("Show raw benchmark data"):

    st.dataframe(
        df.sort_values(
            "timestamp",
            ascending=False
        ),
        use_container_width=True,
        hide_index=True
    )

st.caption(
    f"Last dashboard data refresh: "
    f"{pd.Timestamp.now(tz='UTC').strftime('%Y-%m-%d %H:%M:%S UTC')}"
)
