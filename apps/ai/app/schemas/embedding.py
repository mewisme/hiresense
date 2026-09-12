from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

EmbeddingTask = Literal["generic", "retrieval_query", "retrieval_document"]
EmbeddingText = Annotated[str, Field(min_length=1, max_length=100_000)]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class EmbeddingRequest(CamelModel):
    texts: list[EmbeddingText] = Field(min_length=1, max_length=128)
    task: EmbeddingTask = "generic"


class EmbeddingProfileIdentity(CamelModel):
    provider: str
    model: str
    revision: str
    device: str
    dtype: str
    output_dimension: int = Field(ge=1)
    max_length: int = Field(ge=1)
    normalized: bool
    config_hash: str = Field(min_length=64, max_length=64)


class EmbeddingItem(CamelModel):
    input_hash: str = Field(min_length=64, max_length=64)
    vector: list[float]


class EmbeddingResponse(CamelModel):
    profile: EmbeddingProfileIdentity
    task: EmbeddingTask
    embeddings: list[EmbeddingItem]
