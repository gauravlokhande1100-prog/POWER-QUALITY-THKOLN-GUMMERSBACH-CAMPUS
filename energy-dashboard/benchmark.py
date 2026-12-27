
import os
import csv
import time
import hashlib
import threading
import statistics
from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor

import requests
import pandas as pd
from dotenv import load_dotenv

# Load environment variables first
load_dotenv()

# ==========================================
# 1. CONFIGURATION
# ==========================================

WEBDAV_URL = os.getenv("WEBDAV_URL", "")
WEBDAV_USER = os.getenv("WEBDAV_USER", "")
WEBDAV_PASSWORD = os.getenv("WEBDAV_PASSWORD", "")

LOCAL_CSV = os.getenv("LOCAL_CSV", "")

TIMESTAMP_COLUMN = os.getenv(
    "TIMESTAMP_COLUMN", "time_utc"
)

CSV_ENCODING = os.getenv("CSV_ENCODING", "utf-8-sig")
CSV_SEPARATOR = os.getenv("CSV_SEPARATOR", ",")

POLL_SECONDS = int(os.getenv("POLL_SECONDS", "15"))

FRESHNESS_LIMIT_SECONDS = int(
    os.getenv("FRESHNESS_LIMIT_SECONDS", "180")
)

RESULT_FILE = os.getenv(
    "RESULT_FILE", "results/benchmark_results.csv"
)

os.makedirs(os.path.dirname(RESULT_FILE) or ".", exist_ok=True)

CSV_FIELDS = [
    "timestamp",
    "source",
    "success",
    "retrieval_latency_ms",
    "processing_latency_ms",
    "data_age_seconds",
    "file_size_bytes",
    "content_hash",
    "content_changed",
    "fresh",
    "error"
]

previous_hash = {
    "WebDAV": None,
    "Local": None
}

lock = threading.Lock()

# ==========================================
# 2. CSV PROCESSING
# ==========================================

def extract_latest_timestamp(content):

    start = time.perf_counter()

    # Read CSV into DataFrame
    df = pd.read_csv(
        pd.io.common.BytesIO(content),
        encoding=CSV_ENCODING,
        sep=CSV_SEPARATOR
    )

    if TIMESTAMP_COLUMN not in df.columns:
        raise ValueError(
            f"Timestamp column '{TIMESTAMP_COLUMN}' not found. "
            f"Available columns: {df.columns.tolist()}"
        )

    # Parse timestamps as UTC
    timestamps = pd.to_datetime(
        df[TIMESTAMP_COLUMN],
        utc=True,
        errors="coerce"
    )

    latest_timestamp = timestamps.max()

    if pd.isna(latest_timestamp):
        raise ValueError(
            f"No valid timestamps in column '{TIMESTAMP_COLUMN}'"
        )

    # Calculate age of newest measurement
    now = datetime.now(timezone.utc)

    age = (
        now - latest_timestamp.to_pydatetime()
    ).total_seconds()

    processing_ms = (
        time.perf_counter() - start
    ) * 1000

    return age, processing_ms


# ==========================================
# 3. FILE RETRIEVAL
# ==========================================

def read_webdav():

    response = requests.get(
        WEBDAV_URL,
        auth=(WEBDAV_USER, WEBDAV_PASSWORD),
        timeout=(5, 30)
    )

    response.raise_for_status()

    return response.content


def read_local():

    with open(LOCAL_CSV, "rb") as file:
        return file.read()


# ==========================================
# 4. BENCHMARK ONE SOURCE
# ==========================================

def benchmark_source(source):

    global previous_hash

    result = {
        "timestamp": datetime.now(
            timezone.utc
        ).isoformat(),
        "source": source,
        "success": False,
        "retrieval_latency_ms": None,
        "processing_latency_ms": None,
        "data_age_seconds": None,
        "file_size_bytes": None,
        "content_hash": None,
        "content_changed": None,
        "fresh": False,
        "error": ""
    }

    try:

        # Measure complete file retrieval
        start = time.perf_counter()

        if source == "WebDAV":
            content = read_webdav()

        elif source == "Local":
            content = read_local()

        else:
            raise ValueError("Unknown source")

        retrieval_ms = (
            time.perf_counter() - start
        ) * 1000

        result["retrieval_latency_ms"] = retrieval_ms
        result["file_size_bytes"] = len(content)

        # Calculate content hash
        content_hash = hashlib.sha256(
            content
        ).hexdigest()

        result["content_hash"] = content_hash

        with lock:

            result["content_changed"] = (
                content_hash != previous_hash[source]
            )

            previous_hash[source] = content_hash

        # Extract latest measurement timestamp
        age, processing_ms = extract_latest_timestamp(content)

        result["processing_latency_ms"] = processing_ms
        result["data_age_seconds"] = age

        result["fresh"] = (
            0 <= age <= FRESHNESS_LIMIT_SECONDS
        )

        result["success"] = True

    except Exception as error:

        result["error"] = (
            f"{type(error).__name__}: {error}"
        )

    return result


# ==========================================
# 5. SAVE RESULTS
# ==========================================

def save_result(result):

    file_exists = os.path.exists(RESULT_FILE)

    with open(
        RESULT_FILE,
        "a",
        newline="",
        encoding="utf-8"
    ) as file:

        writer = csv.DictWriter(
            file,
            fieldnames=CSV_FIELDS
        )

        if not file_exists:
            writer.writeheader()

        writer.writerow(result)


# ==========================================
# 6. STATISTICS
# ==========================================

history = {
    "WebDAV": [],
    "Local": []
}


def show_statistics():

    print("\n" + "=" * 65)
    print("SCIEBO BENCHMARK - LIVE STATISTICS")
    print("=" * 65)

    for source, results in history.items():

        if not results:
            continue

        successful = [
            r for r in results if r["success"]
        ]

        fresh = [
            r for r in successful if r["fresh"]
        ]

        latencies = [
            r["retrieval_latency_ms"]
            for r in successful
        ]

        success_rate = (
            len(successful) / len(results) * 100
        )

        freshness_rate = (
            len(fresh) / len(results) * 100
        )

        print(f"\n{source}")
        print(f"Attempts: {len(results)}")

        print(
            f"Success rate: {success_rate:.2f}%"
        )

        print(
            f"Freshness rate: {freshness_rate:.2f}%"
        )

        if latencies:

            print(
                f"Mean latency: "
                f"{statistics.mean(latencies):.2f} ms"
            )

            print(
                f"Median latency: "
                f"{statistics.median(latencies):.2f} ms"
            )

            print(
                f"Max latency: "
                f"{max(latencies):.2f} ms"
            )

        print(
            f"Errors: "
            f"{len(results) - len(successful)}"
        )


# ==========================================
# 7. MAIN BENCHMARK LOOP
# ==========================================

def main():

    sources = []

    if WEBDAV_URL:
        sources.append("WebDAV")

    if LOCAL_CSV:
        sources.append("Local")

    if not sources:
        raise RuntimeError(
            "Configure at least one data source."
        )

    print("Starting Sciebo benchmark...")
    print(f"Sources: {sources}")
    print(f"Polling interval: {POLL_SECONDS}s")
    print(f"Timestamp column: {TIMESTAMP_COLUMN}")

    iteration = 0

    with ThreadPoolExecutor(
        max_workers=len(sources)
    ) as executor:

        while True:

            iteration += 1

            print(f"\n--- Iteration {iteration} ---")

            futures = {
                source: executor.submit(
                    benchmark_source, source
                )
                for source in sources
            }

            for source, future in futures.items():

                result = future.result()

                save_result(result)
                history[source].append(result)

                status = (
                    "OK" if result["success"]
                    else "ERROR"
                )

                print(
                    f"{source}: {status} | "
                    f"Latency: "
                    f"{result['retrieval_latency_ms']} ms | "
                    f"Age: "
                    f"{result['data_age_seconds']} s"
                )

                if result["error"]:
                    print(f"  Error: {result['error']}")

            if iteration % 20 == 0:
                show_statistics()

            time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
