"""Render the real Compose configuration without starting services or printing secrets."""
import json
import os
import subprocess
from pathlib import Path

env = {**os.environ, "APP_URL": "https://set.example", "WEB_ORIGIN": "https://set.example",
       "JWT_SECRET": "test-only-secret-that-is-at-least-32-characters", "POSTGRES_PASSWORD": "test-only-db-password",
       "SMTP_HOST": "smtp.example", "REGISTRATION_OPEN": "0", "STRIPE_SECRET_KEY": "test-only-stripe",
       "SET_CLOUD_PRICE_ID": "price_team", "SET_CLOUD_MULTI_PRICE_ID": "price_multi",
       "SET_CLOUD_MULTI_WORKSPACE_LIMIT": "7",
       "SET_GOOGLE_CLIENT_ID": "1234-demo.apps.googleusercontent.com",
       "SET_GOOGLE_API_KEY": "AIza-browser-fixture", "SET_GOOGLE_APP_ID": "1234",
       "LLM_BASE_URL": "https://upstream.example/v1", "LLM_API_KEY": "test-only-upstream",
       "SET_TLS_CERT_DIR": "", "SET_TLS": "0"}


def certificate_mount(config):
    mounts = config["services"]["web"]["volumes"]
    mount, = [entry for entry in mounts if entry["target"] == "/etc/nginx/certs"]
    return mount


for edition in ("private", "hosted", "cloud"):
    args = ["docker", "compose", "-f", "docker-compose.yml"]
    if edition != "private":
        args += ["-f", f"docker-compose.{edition}.yml"]
    if edition == "cloud":
        args += ["--profile", "cloud"]
    result = subprocess.run(args + ["config", "--format", "json"], env=env, check=True, capture_output=True, text=True)
    config = json.loads(result.stdout)
    mount = certificate_mount(config)
    assert mount["type"] == "volume" and mount["source"] == "web_certs"
    assert "web_certs" in config["volumes"]
    server = config["services"]["server"]
    values = server["environment"]
    assert values["SET_DEPLOYMENT_MODE"] == ("cloud" if edition == "cloud" else "self-hosted")
    assert str(values["SET_CODEX_OAUTH_ENABLED"]) == ("0" if edition == "cloud" else "1")
    for key in ("SET_GOOGLE_CLIENT_ID", "SET_GOOGLE_API_KEY", "SET_GOOGLE_APP_ID"):
        assert str(values[key]) == env[key]
    assert "SET_GOOGLE_CLIENT_SECRET" not in values
    assert server["build"]["target"] == ("runtime" if edition == "cloud" else "codex-self-hosted")
    if edition != "private":
        assert values["SET_EXPOSURE"] == "public"
        assert values["APP_URL"] == values["WEB_ORIGIN"] == "https://set.example"
        assert values["SMTP_HOST"] == "smtp.example"
        assert str(values["REGISTRATION_OPEN"]) == "0"
        assert str(values["SEED_DEMO"]) == "0"
    if edition == "cloud":
        assert values["STRIPE_SECRET_KEY"] == "test-only-stripe"
        assert values["SET_CLOUD_PRICE_ID"] == "price_team"
        assert values["SET_CLOUD_MULTI_PRICE_ID"] == "price_multi"
        assert str(values["SET_CLOUD_MULTI_WORKSPACE_LIMIT"]) == "7"
        assert str(values["GATEWAY_ENABLED"]) == "0"
        assert not values["LLM_API_KEY"] and not values["LLM_BASE_URL"]
        assert not config["services"]["gateway"]["environment"]["GATEWAY_UPSTREAM_KEY"]
    else:
        assert not any(k.startswith(("STRIPE_", "GATEWAY_", "SET_CLOUD_")) for k in values)
    print(f"PASS: {edition} edition/exposure/provider contract")

for directory in ("", "./web/certs", "./web/certs-not-mounted"):
    result = subprocess.run(
        ["docker", "compose", "-f", "docker-compose.yml", "config", "--format", "json"],
        env={**env, "SET_TLS": "1", "SET_TLS_CERT_DIR": directory},
        check=True, capture_output=True, text=True)
    mount = certificate_mount(json.loads(result.stdout))
    if directory:
        assert mount["type"] == "bind" and Path(mount["source"]) == Path(directory).resolve()
    else:
        assert mount["type"] == "volume" and mount["source"] == "web_certs"
print("PASS: generated and existing TLS certificate storage")
