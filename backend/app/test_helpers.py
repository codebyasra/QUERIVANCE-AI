import uuid
from fastapi.testclient import TestClient


def create_auth_headers(
    client: TestClient,
    email: str | None = None,
    password: str = "Password123",
    full_name: str = "Test Analyst",
) -> dict[str, str]:
    mail = email or f"user-{uuid.uuid4().hex[:10]}@queryvance.test"
    res = client.post(
        "/api/auth/register",
        json={"full_name": full_name, "email": mail, "password": password},
    )
    if res.status_code == 200:
        token = res.json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    login = client.post(
        "/api/auth/login",
        json={"email": mail, "password": password},
    )
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['access_token']}"}
