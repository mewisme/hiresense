from app.main import app
from fastapi.testclient import TestClient

client = TestClient(app)


def test_preserves_valid_request_id() -> None:
    response = client.get("/health", headers={"x-request-id": "req-123.trace"})
    assert response.status_code == 200
    assert response.headers["x-request-id"] == "req-123.trace"


def test_replaces_unsafe_request_id() -> None:
    response = client.get("/health", headers={"x-request-id": "bad value"})
    assert response.status_code == 200
    request_id = response.headers["x-request-id"]
    assert request_id != "bad value"
    assert len(request_id) == 36
