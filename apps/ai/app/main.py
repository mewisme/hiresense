from fastapi import FastAPI

from app.api.router import router, v2_router

app = FastAPI(title="HireSense AI", version="0.1.0")
app.include_router(router)
app.include_router(v2_router)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
async def ready() -> dict[str, str]:
    return {"status": "ready"}
