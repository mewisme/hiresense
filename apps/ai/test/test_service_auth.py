import os
import unittest
from unittest.mock import patch

from app.application import create_app
from app.core.service_auth import authorize_service_call
from app.core.settings import ServiceAuthSettings
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import SecretStr
from support import make_settings

VALID_TEST_KEY = "test-service-key-32-bytes-minimum-length-requirement"
PRIVATE_TEXT = "PRIVATE CANDIDATE TEXT"
TOKEN_COUNT_PAYLOAD = {"messages": [{"role": "user", "content": PRIVATE_TEXT}]}
UNAUTHORIZED = {
    "detail": {"code": "AI_UNAUTHORIZED", "message": "Invalid service credentials"}
}


class ServiceAuthTests(unittest.TestCase):
    def test_production_fails_startup_when_api_key_is_missing_or_short(self) -> None:
        with patch.dict(os.environ, {"NODE_ENV": "production"}, clear=True):
            settings_missing = ServiceAuthSettings(api_key=None)
            with self.assertRaisesRegex(
                ValueError, "AI_SERVICE_API_KEY is required in production"
            ):
                settings_missing.validate_for_runtime()

            settings_short = ServiceAuthSettings(api_key=SecretStr("too-short"))
            with self.assertRaisesRegex(
                ValueError, "AI_SERVICE_API_KEY must be at least 32 UTF-8 bytes"
            ):
                settings_short.validate_for_runtime()

    def test_production_name_is_normalized_before_requiring_a_key(self) -> None:
        with (
            patch.dict(os.environ, {"NODE_ENV": " Production "}, clear=True),
            self.assertRaisesRegex(
                ValueError, "AI_SERVICE_API_KEY is required in production"
            ),
        ):
            ServiceAuthSettings().validate_for_runtime()
        with patch.dict(
            os.environ,
            {"NODE_ENV": " development ", "AI_ALLOW_UNAUTHENTICATED": "true"},
            clear=True,
        ):
            ServiceAuthSettings().validate_for_runtime()

    def test_missing_key_fails_startup_unless_unauthenticated_is_explicit(self) -> None:
        with (
            patch.dict(os.environ, {"NODE_ENV": "development"}, clear=True),
            self.assertRaisesRegex(ValueError, "AI_SERVICE_API_KEY is required"),
        ):
            ServiceAuthSettings().validate_for_runtime()
        with patch.dict(
            os.environ,
            {"NODE_ENV": "development", "AI_ALLOW_UNAUTHENTICATED": "true"},
            clear=True,
        ):
            settings = ServiceAuthSettings()
            self.assertTrue(settings.allow_unauthenticated)
            settings.validate_for_runtime()

    def test_production_requires_a_key_even_when_unauthenticated_is_allowed(
        self,
    ) -> None:
        with (
            patch.dict(
                os.environ,
                {"NODE_ENV": "production", "AI_ALLOW_UNAUTHENTICATED": "true"},
                clear=True,
            ),
            self.assertRaisesRegex(
                ValueError, "AI_SERVICE_API_KEY is required in production"
            ),
        ):
            ServiceAuthSettings().validate_for_runtime()

    def test_missing_key_without_explicit_opt_in_rejects_every_call(self) -> None:
        settings = make_settings(api_key=None, allow_unauthenticated=False)
        with self.assertRaises(ValueError), TestClient(create_app(settings)):
            pass
        with self.assertRaises(HTTPException) as raised:
            authorize_service_call(settings.service_auth, None)
        self.assertEqual(raised.exception.status_code, 401)

    def test_explicit_opt_in_bypasses_auth_when_no_key_configured(self) -> None:
        with TestClient(
            create_app(make_settings()), raise_server_exceptions=False
        ) as client:
            response = client.get("/v2/inference/profile")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["state"], "DISABLED")

    def test_invalid_key_fails_startup_before_any_service_exists(self) -> None:
        app = create_app(make_settings(api_key="too-short"))
        with (
            self.assertRaisesRegex(ValueError, "at least 32 UTF-8 bytes"),
            TestClient(app),
        ):
            pass
        self.assertFalse(hasattr(app.state, "services"))

    def test_each_app_enforces_its_own_key(self) -> None:
        other_key = "other-service-key-32-bytes-minimum-length-requirement"
        with (
            TestClient(create_app(make_settings(api_key=VALID_TEST_KEY))) as first,
            TestClient(create_app(make_settings(api_key=other_key))) as second,
        ):
            profile = "/v2/inference/profile"
            self.assertEqual(
                first.get(
                    profile, headers={"Authorization": f"Bearer {VALID_TEST_KEY}"}
                ).status_code,
                200,
            )
            self.assertEqual(
                first.get(
                    profile, headers={"Authorization": f"Bearer {other_key}"}
                ).status_code,
                401,
            )
            self.assertEqual(
                second.get(
                    profile, headers={"Authorization": f"Bearer {VALID_TEST_KEY}"}
                ).status_code,
                401,
            )
            self.assertEqual(
                second.get(
                    profile, headers={"Authorization": f"Bearer {other_key}"}
                ).status_code,
                200,
            )

    def test_enforces_bearer_authentication_when_key_configured(self) -> None:
        with TestClient(
            create_app(make_settings(api_key=VALID_TEST_KEY)),
            raise_server_exceptions=False,
        ) as client:
            # 1. /health is always public
            health_res = client.get("/health")
            self.assertEqual(health_res.status_code, 200)
            self.assertEqual(health_res.json(), {"status": "ok"})

            # 2. Missing authorization header -> 401, and the input is never echoed
            unauth_res = client.post(
                "/v2/inference/token-count", json=TOKEN_COUNT_PAYLOAD
            )
            self.assertEqual(unauth_res.status_code, 401)
            self.assertEqual(unauth_res.headers.get("WWW-Authenticate"), "Bearer")
            self.assertEqual(unauth_res.json(), UNAUTHORIZED)
            self.assertNotIn(PRIVATE_TEXT, unauth_res.text)

            # 3. Invalid key or scheme -> 401
            wrong_res = client.post(
                "/v2/inference/token-count",
                json=TOKEN_COUNT_PAYLOAD,
                headers={"Authorization": "Bearer wrong-key-value-still-invalid"},
            )
            self.assertEqual(wrong_res.status_code, 401)
            self.assertEqual(wrong_res.json(), UNAUTHORIZED)
            self.assertNotIn(PRIVATE_TEXT, wrong_res.text)

            # 4. Valid key -> routed (the local LLM is disabled in this test)
            valid_res = client.get(
                "/v2/inference/profile",
                headers={"Authorization": f"Bearer {VALID_TEST_KEY}"},
            )
            self.assertEqual(valid_res.status_code, 200)
            self.assertEqual(valid_res.json()["state"], "DISABLED")

            # 5. Every other route is protected too
            for method, path in [
                ("GET", "/ready"),
                ("GET", "/metrics"),
                ("GET", "/v2/embeddings/profile"),
                ("GET", "/v2/inference/profile"),
                ("POST", "/v2/inference/generate"),
                ("POST", "/v2/tools/pdf/extract-native"),
                ("POST", "/v2/tools/pdf/image-manifest"),
                ("POST", "/v2/tools/pdf/image"),
                ("POST", "/v2/tools/ocr/pdf"),
            ]:
                res_missing = client.request(method, path)
                self.assertEqual(
                    res_missing.status_code,
                    401,
                    f"Expected 401 for {method} {path} without credentials",
                )
                self.assertEqual(res_missing.headers.get("WWW-Authenticate"), "Bearer")


if __name__ == "__main__":
    unittest.main()
