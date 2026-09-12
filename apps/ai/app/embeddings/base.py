from dataclasses import dataclass
from typing import Literal, Protocol

EmbeddingTask = Literal["generic", "retrieval_query", "retrieval_document"]


@dataclass(frozen=True, slots=True)
class EmbeddingProviderResult:
    vectors: list[list[float]]


class EmbeddingProvider(Protocol):
    def load(self) -> None: ...

    def encode(
        self,
        texts: list[str],
        *,
        task: EmbeddingTask,
        batch_size: int,
        max_length: int,
        output_dimension: int,
        normalize: bool,
    ) -> EmbeddingProviderResult: ...
