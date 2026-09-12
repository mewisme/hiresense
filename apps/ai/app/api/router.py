from fastapi import APIRouter

from app.api.embeddings import router as embeddings_router
from app.api.job_intelligence import router as job_intelligence_router
from app.api.resume_educations import router as resume_educations_router
from app.api.resume_experiences import router as resume_experiences_router
from app.api.resume_intelligence import router as resume_intelligence_router
from app.api.resume_skills import router as resume_skills_router
from app.api.resume_text import router as resume_text_router
from app.api.semantic_matching import router as semantic_matching_router

router = APIRouter(prefix="/v1")
router.include_router(resume_text_router)
router.include_router(resume_skills_router)
router.include_router(resume_experiences_router)
router.include_router(resume_educations_router)

v2_router = APIRouter(prefix="/v2")
v2_router.include_router(resume_intelligence_router)
v2_router.include_router(job_intelligence_router)
v2_router.include_router(embeddings_router)
v2_router.include_router(semantic_matching_router)
