from dataclasses import dataclass, replace

from app.core.settings import EmbeddingSettings


@dataclass(frozen=True, slots=True)
class EmbeddingModelProfile:
    model: str
    revision: str | None
    default_dimension: int
    supported_dimensions: tuple[int, ...] | None
    max_length: int
    trust_remote_code: bool
    license_name: str
    commercial_use_note: str | None = None
    query_prompt_name: str | None = None
    document_prompt_name: str | None = None


@dataclass(frozen=True, slots=True)
class ResolvedEmbeddingProfile:
    provider: str
    model: str
    revision: str
    device: str
    dtype: str
    batch_size: int
    max_length: int
    output_dimension: int
    normalize: bool
    model_cache_dir: str
    trust_remote_code: bool
    license_name: str
    commercial_use_note: str | None
    query_prompt_name: str | None
    document_prompt_name: str | None


BGE_M3 = EmbeddingModelProfile(
    model="BAAI/bge-m3",
    revision="e1f456861c4ba62db1cf7fc31093d04e66b5040f",
    default_dimension=1024,
    supported_dimensions=(1024,),
    max_length=8192,
    trust_remote_code=False,
    license_name="MIT",
)

JINA_EMBEDDINGS_V3 = EmbeddingModelProfile(
    model="jinaai/jina-embeddings-v3",
    revision="ab036b023d30b4d1138c4c3bfa9f0c445ab455d6",
    default_dimension=1024,
    supported_dimensions=(32, 64, 128, 256, 512, 768, 1024),
    max_length=8192,
    trust_remote_code=True,
    license_name="CC-BY-NC-4.0",
    commercial_use_note=(
        "Public model license is non-commercial; production/commercial deployment "
        "requires appropriate licensing rights."
    ),
    query_prompt_name="retrieval.query",
    document_prompt_name="retrieval.passage",
)

KNOWN_PROFILES = {
    BGE_M3.model.casefold(): BGE_M3,
    JINA_EMBEDDINGS_V3.model.casefold(): JINA_EMBEDDINGS_V3,
}


class EmbeddingProfileError(ValueError):
    pass


def resolve_embedding_profile(settings: EmbeddingSettings) -> ResolvedEmbeddingProfile:
    known = KNOWN_PROFILES.get(settings.model.casefold())
    if known is None:
        if not settings.revision:
            raise EmbeddingProfileError(
                "Custom embedding models require an explicit pinned revision"
            )
        if settings.output_dimension is None:
            raise EmbeddingProfileError(
                "Custom embedding models require an explicit output dimension"
            )
        if settings.max_length is None:
            raise EmbeddingProfileError(
                "Custom embedding models require an explicit maximum input length"
            )
        known = EmbeddingModelProfile(
            model=settings.model,
            revision=settings.revision,
            default_dimension=settings.output_dimension,
            supported_dimensions=None,
            max_length=settings.max_length,
            trust_remote_code=False,
            license_name="UNKNOWN",
            commercial_use_note=(
                "Custom model licensing must be reviewed before production use."
            ),
        )

    revision = settings.revision or known.revision
    if not revision:
        raise EmbeddingProfileError(
            f"Embedding model {known.model} requires an explicit pinned revision"
        )

    dimension = settings.output_dimension or known.default_dimension
    if (
        known.supported_dimensions is not None
        and dimension not in known.supported_dimensions
    ):
        supported = ", ".join(str(item) for item in known.supported_dimensions)
        raise EmbeddingProfileError(
            f"Embedding dimension {dimension} is not supported by {known.model}; "
            f"supported dimensions: {supported}"
        )

    max_length = settings.max_length or known.max_length
    if max_length > known.max_length:
        raise EmbeddingProfileError(
            f"Embedding max length {max_length} exceeds {known.model} profile limit "
            f"of {known.max_length}"
        )

    # Remote code runs only for profiles that require it, and the operator can
    # still switch it off; a setting alone never enables it for other models.
    trust_remote_code = (
        known.trust_remote_code and settings.trust_remote_code is not False
    )
    if known is JINA_EMBEDDINGS_V3:
        if not trust_remote_code:
            raise EmbeddingProfileError(
                "jinaai/jina-embeddings-v3 currently requires trust_remote_code=true"
            )
        if not settings.allow_restricted_license:
            raise EmbeddingProfileError(
                "jinaai/jina-embeddings-v3 requires explicit restricted-license acknowledgement"
            )

    profile = replace(known, revision=revision)
    return ResolvedEmbeddingProfile(
        provider="sentence-transformers"
        if settings.provider == "auto"
        else settings.provider,
        model=profile.model,
        revision=revision,
        device=settings.device,
        dtype=settings.dtype,
        batch_size=settings.batch_size,
        max_length=max_length,
        output_dimension=dimension,
        normalize=settings.normalize,
        model_cache_dir=str(settings.model_cache_dir),
        trust_remote_code=trust_remote_code,
        license_name=profile.license_name,
        commercial_use_note=profile.commercial_use_note,
        query_prompt_name=profile.query_prompt_name,
        document_prompt_name=profile.document_prompt_name,
    )
