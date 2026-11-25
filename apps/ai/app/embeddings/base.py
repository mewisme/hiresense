from dataclasses import dataclass
from typing import Literal, Protocol

EmbeddingTask = Literal["generic", "retrieval_query", "retrieval_document"]


@dataclass(frozen=True, slots=True)
class EmbeddingProviderResult:
    vectors: list[list[float]]
    # provider/model/revision/device/dtype of the backend that really produced the
    # vectors; None means the runtime profile already describes it.
    identity: dict[str, str] | None = None


class EmbeddingProvider(Protocol):
    def load(self) -> None: ...

    def close(self) -> None:
        """Release the model. Called only after the last encode has finished."""
        ...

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
