import unittest

from app.application import create_app
from fastapi.testclient import TestClient
from support import make_settings


class RequestContextTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(create_app(make_settings()))
        self.addCleanup(self.client.close)

    def test_preserves_valid_request_id(self) -> None:
        with self.client as client:
            response = client.get("/health", headers={"x-request-id": "req-123.trace"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["x-request-id"], "req-123.trace")

    def test_replaces_unsafe_request_id(self) -> None:
        with self.client as client:
            response = client.get("/health", headers={"x-request-id": "bad value"})
        self.assertEqual(response.status_code, 200)
        request_id = response.headers["x-request-id"]
        self.assertNotEqual(request_id, "bad value")
        self.assertEqual(len(request_id), 36)
