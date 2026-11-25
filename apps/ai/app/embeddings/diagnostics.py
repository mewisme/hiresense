import argparse
import asyncio
import json
import math
import statistics
import threading
import time
from dataclasses import asdict

import psutil
import torch
from app.core.settings import EmbeddingSettings
from app.embeddings.runtime import EmbeddingRuntime

MIB = 1024 * 1024
DEFAULT_TEXT = (
    "Kế toán tổng hợp có kinh nghiệm lập báo cáo tài chính và đối soát công nợ."
)


class PeakRssSampler:
    def __init__(self, interval_seconds: float = 0.02) -> None:
        self.interval_seconds = interval_seconds
        self.process = psutil.Process()
        self.peak_bytes = self.process.memory_info().rss
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._sample, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join()
        self.peak_bytes = max(self.peak_bytes, self.process.memory_info().rss)

    def _sample(self) -> None:
        while not self._stop.wait(self.interval_seconds):
            self.peak_bytes = max(self.peak_bytes, self.process.memory_info().rss)


async def profile_embeddings(
    repeats: int, batch_items: int, text: str, text_repetitions: int = 1
) -> dict[str, object]:
    settings = EmbeddingSettings(enabled=True, eager_load=False)
    runtime = EmbeddingRuntime(settings)
    process = psutil.Process()
    rss_before = process.memory_info().rss
    sampler = PeakRssSampler()
    sampler.start()

    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

    started = time.perf_counter()
    try:
        await runtime.initialize()
        cold_load_ms = (time.perf_counter() - started) * 1000
        if runtime.profile is None:
            raise RuntimeError(
                "Embedding runtime initialized without a resolved profile"
            )

        input_text = " ".join([text] * text_repetitions)
        started = time.perf_counter()
        await runtime.embed([input_text], "retrieval_document")
        first_inference_ms = (time.perf_counter() - started) * 1000

        warm_ms: list[float] = []
        for _ in range(repeats):
            started = time.perf_counter()
            await runtime.embed([input_text], "retrieval_document")
            warm_ms.append((time.perf_counter() - started) * 1000)

        batch = [f"{input_text} #{index}" for index in range(batch_items)]
        started = time.perf_counter()
        batch_result = await runtime.embed(batch, "retrieval_document")
        batch_ms = (time.perf_counter() - started) * 1000
        norms = [
            math.sqrt(sum(value * value for value in vector))
            for vector in batch_result.vectors
        ]
    finally:
        sampler.stop()
        await runtime.aclose()

    rss_after = process.memory_info().rss
    cuda_peak = torch.cuda.max_memory_allocated() if torch.cuda.is_available() else 0
    return {
        "profile": asdict(runtime.profile),
        "torch": {
            "version": torch.__version__,
            "cudaRuntime": torch.version.cuda,
            "cudaAvailable": torch.cuda.is_available(),
            "deviceName": torch.cuda.get_device_name(0)
            if torch.cuda.is_available()
            else None,
        },
        "timing": {
            "coldLoadMs": round(cold_load_ms, 2),
            "firstInferenceMs": round(first_inference_ms, 2),
            "warmSingleMedianMs": round(statistics.median(warm_ms), 2),
            "warmSingleSamplesMs": [round(value, 2) for value in warm_ms],
            "batchItems": batch_items,
            "batchMs": round(batch_ms, 2),
            "itemsPerSecond": round(batch_items / (batch_ms / 1000), 2),
            "textRepetitions": text_repetitions,
        },
        "memory": {
            "rssBeforeMiB": round(rss_before / MIB, 2),
            "rssAfterMiB": round(rss_after / MIB, 2),
            "peakRssMiB": round(sampler.peak_bytes / MIB, 2),
            "peakCudaAllocatedMiB": round(cuda_peak / MIB, 2),
        },
        "output": {
            "dimension": runtime.profile.output_dimension,
            "normalized": runtime.profile.normalize,
            "minNorm": round(min(norms), 6),
            "maxNorm": round(max(norms), 6),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Profile the configured HireSense embedding runtime"
    )
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--batch-items", type=int, default=8)
    parser.add_argument("--text", default=DEFAULT_TEXT)
    parser.add_argument("--text-repetitions", type=int, default=1)
    args = parser.parse_args()
    if args.repeats < 1 or args.batch_items < 1 or args.text_repetitions < 1:
        parser.error("--repeats, --batch-items and --text-repetitions must be positive")
    result = asyncio.run(
        profile_embeddings(
            args.repeats,
            args.batch_items,
            args.text,
            text_repetitions=args.text_repetitions,
        )
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
