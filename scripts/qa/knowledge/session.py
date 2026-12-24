"""Loopback-only synthetic sessions for the knowledge browser checks."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
from urllib.parse import parse_qs, urlparse
from uuid import uuid4


def key():
    return str(uuid4())


class Trial:
    def __init__(self, pw, name="Parcel desk"):
        port = int(os.environ["SET_TEST_PORT"])
        if not __debug__ or os.getenv("SET_DISPOSABLE_TEST") != "1" or not 1024 <= port <= 65535:
            raise RuntimeError("Use a disposable loopback test stack")
        self.base = f"http://127.0.0.1:{port}"
        self.api = pw.request.new_context()
        assert self.call(None, "/ready")["ok"]
        self.owner = self.account("Sam")
        self.viewer = self.account("Riley")
        self.other = self.account("Robin")
        self.id = self.call(self.owner, "/spaces", {"name": name})["space"]["id"]
        self.space = "/spaces/" + self.id
        self.call(self.owner, self.space + "/invite", {"email": self.viewer["user"]["email"], "role": "viewer"})
        self.browser = pw.chromium.launch()
        self.errors = []

    def account(self, name):
        user = self.call(None, "/auth/register", dict(name=name, email=key() + "@example.test", password=key()))
        self.call(user, "/users/onboarding", {"welcomed": True}, method="PUT")
        return user

    def call(self, user, path, data=None, status=200, method=None, upload=None, raw=False):
        res = self.api.fetch(self.base + "/api" + path, data=data, max_redirects=0,
                             multipart={"files": upload} if upload else None,
                             headers={"authorization": "Bearer " + user["token"]} if user else {},
                             method=method or ("POST" if data is not None or upload else "GET"))
        assert res.status == status, (path, res.status, status)
        return res.body() if raw else res.json()

    def agent(self, name, user=None, client=None, scope="mcp:read mcp:write"):
        uri = self.base + "/fixture-callback"
        client = client or self.call(None, "/oauth/register", dict(client_name=name, redirect_uris=[uri]))["client_id"]
        verifier = secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = key()
        consent = self.call(user or self.owner, "/oauth/consent", dict(spaceId=self.id, clientId=client,
                            scope=scope, codeChallenge=challenge, redirectUri=uri, state=state))
        params = parse_qs(urlparse(consent["redirect_to"]).query)
        assert params["state"] == [state]
        auth = self.call(None, "/oauth/token", dict(grant_type="authorization_code", client_id=client,
                         redirect_uri=uri, code=params["code"][0], code_verifier=verifier))
        return dict(token=auth["access_token"], client=client, refresh=auth.get("refresh_token"))

    def tool(self, agent, name, args, denied=False, status=200):
        res = self.call(agent, "/mcp", dict(jsonrpc="2.0", id=key(), method="tools/call",
                        params=dict(name=name, arguments=args)), status)
        if status != 200:
            assert "result" not in res
            return
        result = res["result"]
        assert result["isError"] == denied, (name, "unexpected tool result")
        return result.get("structuredContent")

    def tab(self, route, actor=None, width=1400, height=920):
        tab = self.browser.new_page(service_workers="block", viewport=dict(width=width, height=height),
                                    reduced_motion="reduce")
        tab.add_init_script('localStorage.setItem("set_token", ' + json.dumps((actor or self.owner)["token"]) + ')')
        tab.route("**/*", lambda r: r.continue_() if r.request.url.startswith(self.base + "/") else r.abort())
        tab.on("pageerror", lambda error: self.errors.append(error.name))
        tab.goto(self.base + "/app/space/" + self.id + route)
        return tab

    def capture(self, tab, name):
        assert not self.errors, self.errors
        tab.evaluate("document.fonts.ready")
        if (images := os.getenv("SET_DESIGN_SCREENSHOTS")):
            Path(images).mkdir(exist_ok=True, parents=True)
            tab.screenshot(path=Path(images) / (name + ".png"), animations="disabled")

    def close(self):
        self.browser.close()
        self.api.dispose()
        assert not self.errors, self.errors
