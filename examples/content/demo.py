"""A local-only integration host for synthetic users. Never point it at a shared service."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request
from uuid import uuid4


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Client:
    def __init__(self, origin, token=None):
        self.origin = origin
        self.token = token
        self.http = build_opener(ProxyHandler({}), NoRedirect())

    def request(self, path, body=None, method=None):
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        data = json.dumps(body).encode() if body is not None else None
        req = Request(self.origin + "/api" + path, data, headers, method=method)
        with self.http.open(req, timeout=20) as response:
            return json.load(response)


def fixture():
    if os.getenv("SET_DISPOSABLE_TEST") != "1":
        raise RuntimeError("Requires SET_DISPOSABLE_TEST=1 and an isolated test port.")
    port = int(os.environ["SET_TEST_PORT"])
    if not 1 <= port <= 65535:
        raise ValueError("Invalid test port")
    origin = f"http://127.0.0.1:{port}"
    anonymous = Client(origin)
    if not anonymous.request("/ready").get("ok"):
        raise RuntimeError("SET is not ready")

    def register(name):
        return anonymous.request("/auth/register", {
            "name": name, "email": f"{uuid4()}@example.test", "password": str(uuid4())})

    teacher = Client(origin, register("Print tutor")["token"])
    member = register("Print learner")
    student = Client(origin, member["token"])
    space_id = teacher.request("/spaces", {"name": "Paper room"})["space"]["id"]
    workspace = "/spaces/" + space_id
    teacher.request(workspace + "/settings", {"settings": {"surfaces": {"paths": True}}}, "PATCH")
    teacher.request(workspace + "/invite", {"email": member["user"]["email"], "role": "viewer"})
    base = "/v1" + workspace
    author = Client(origin, teacher.request(base + "/grants", {
        "scopes": ["courses:create", "courses:publish"]})["token"])
    # This synthetic course is reviewed in source. Never auto-publish unreviewed input.
    course = author.request(base + "/courses", {
        "requestId": str(uuid4()), "title": "First impressions", "lessons": [
            {"title": "Ink the plate", "markdown": "Roll out a thin layer of ink. Listen for a faint hiss as the roller moves.",
             "recall": {"question": "What should you hear?", "answer": "A faint hiss."}},
            {"title": "Lift the paper", "markdown": "Lift one corner slowly. Leave the print flat to dry."}]})
    path_id, page_id = course["id"], course["items"][0]["pageId"]
    path = base + "/courses/" + path_id
    review = author.request(path + "/review")
    edition = author.request(path + "/editions", {"digest": review["digest"]})["edition"]
    editor = teacher.request(base + "/grants", {
        "scopes": ["documents:read", "documents:write"], "resourceId": page_id})
    learner = student.request(base + "/grants", {
        "scopes": ["courses:read", "progress:write"], "resourceId": path_id})
    return {"origin": origin, "spaceId": space_id, "pageId": page_id, "pathId": path_id,
            "editionId": edition["id"], "editor": editor["token"], "learner": learner["token"]}


def demo_server():
    class Handler(BaseHTTPRequestHandler):
        def send(self, body, mime):
            self.send_response(200)
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            files = {"/": "index.html", "/elements.mjs": "elements.mjs", "/set.mjs": "set.mjs"}
            if self.path not in files:
                return self.send_error(404)
            self.send((Path(__file__).parent / files[self.path]).read_bytes(),
                      "text/html" if self.path == "/" else "text/javascript")

        def do_POST(self):
            if (self.path != "/session" or self.headers.get("Host") != "127.0.0.1:18286"
                    or self.headers.get("Origin") != "http://127.0.0.1:18286"):
                return self.send_error(403)
            self.send(json.dumps(session).encode(), "application/json")

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 18286), Handler)
    try:
        session = fixture()
    except Exception:
        server.server_close()
        raise
    return server


if __name__ == "__main__":
    with demo_server() as host:
        print("Open http://127.0.0.1:18286 on this computer. Grants expire in 15 minutes.")
        host.serve_forever()
