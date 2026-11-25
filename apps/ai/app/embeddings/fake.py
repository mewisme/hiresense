import hashlib
import math

from app.embeddings.base import EmbeddingProviderResult, EmbeddingTask


class FakeEmbeddingProvider:
    def load(self) -> None:
        return None

    def close(self) -> None:
        return None

    def encode(
        self,
        texts: list[str],
        *,
        task: EmbeddingTask,
        batch_size: int,
        max_length: int,
        output_dimension: int,
        normalize: bool,
    ) -> EmbeddingProviderResult:
        del batch_size, max_length
        vectors = [
            self._vector(text, task, output_dimension, normalize) for text in texts
        ]
        return EmbeddingProviderResult(vectors=vectors)

    def _vector(
        self,
        text: str,
        task: EmbeddingTask,
        dimension: int,
        normalize: bool,
    ) -> list[float]:
        values: list[float] = []
        counter = 0
        while len(values) < dimension:
            digest = hashlib.sha256(f"{task}\0{text}\0{counter}".encode()).digest()
            values.extend((byte / 127.5) - 1.0 for byte in digest)
            counter += 1
        vector = values[:dimension]
        if not normalize:
            return vector
        norm = math.sqrt(sum(value * value for value in vector))
        if norm == 0:
            return vector
        return [value / norm for value in vector]
