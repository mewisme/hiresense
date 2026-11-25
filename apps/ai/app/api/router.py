from fastapi import APIRouter

from app.api.embeddings import router as embeddings_router
from app.api.inference import router as inference_router
from app.api.limits import router as limits_router
from app.api.pdf_tools import router as pdf_tools_router

# The service exposes only generic local inference, PDF/OCR tools and local
# embeddings. Recruitment orchestration lives in the NestJS backend.
v2_router = APIRouter(prefix="/v2")
v2_router.include_router(inference_router)
v2_router.include_router(pdf_tools_router)
v2_router.include_router(limits_router)
v2_router.include_router(embeddings_router)
