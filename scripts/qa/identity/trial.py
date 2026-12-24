"""Two local HTTPS issuers and a fresh synthetic workspace. Never target an existing stack."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

here = Path(__file__).resolve().parent
port = int(os.environ["SET_TEST_PORT"])
issuer_port = int(os.environ["SET_ISSUER_PORT"])
if not __debug__ or os.getenv("SET_DISPOSABLE_TEST") != "1" or port == issuer_port or not (
        1024 <= min(port, issuer_port) <= max(port, issuer_port) <= 65535):
    raise RuntimeError("Disposable local test only")
site = f"http://127.0.0.1:{port}"
issuer = f"https://127.0.0.1:{issuer_port}"
project = "set-training-test-rm" + str(port)
shots = os.getenv("SET_DESIGN_SCREENSHOTS")


def dc(*args, data=None):
    return subprocess.run(["docker", "compose", "-p", project, "--env-file", here.parents[2]/".env",
                           "-f", here/"compose.yml", *args], input=data, text=True, check=True,
                          stdout=subprocess.PIPE, timeout=120).stdout.strip()


def verify(*services):
    for service in services:
        container = dc("ps", "-q", service)
        label = subprocess.check_output(["docker", "inspect", "--format",
                                        '{{index .Config.Labels "com.docker.compose.project.config_files"}}',
                                        container], text=True).strip()
        assert container and Path(label).resolve() == here/"compose.yml"
    assert dc("port", "issuer", "8443") == f"127.0.0.1:{issuer_port}"
    if "web" in services:
        assert dc("port", "web", "80") == f"127.0.0.1:{port}"


def prepare():
    assert not dc("ps", "-aq"), "Use a fresh disposable project and unused ports"
    dc("up", "-d", "issuer")
    verify("issuer")
    provision()
    dc("up","-d","--no-build","server","web")
    verify("db","server","web","issuer")


def provision():
    verify("issuer")
    with tempfile.TemporaryDirectory() as temp:
        cert = Path(temp)/"issuer.pem"
        key = Path(temp)/"key.pem"
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1",
                        "-subj","/CN=issuer","-addext","subjectAltName=DNS:issuer,IP:127.0.0.1",
                        "-keyout",key,"-out",cert], check=True, capture_output=True)
        dc("cp", str(cert), "issuer:/trust/issuer.pem")
        dc("exec","-T","issuer","sh","-c","umask 077 && cat > /private/key.pem",data=key.read_text())
    dc("exec","-T","issuer","sh","-c","cat > /private/issuer.mjs",data=(here/"issuer.mjs").read_text())
    dc("exec","-d","issuer","node","/private/issuer.mjs")


def snap(tab,name):
    if shots:
        Path(shots).mkdir(exist_ok=True, parents=True)
        tab.evaluate("document.fonts.ready")
        tab.screenshot(path=Path(shots)/(name+".png"),animations="disabled")


def ready():
    verify("db","server","web","issuer")
    with sync_playwright() as pw:
        api=pw.request.new_context()
        for _ in range(50):
            try:
                if api.get(site+"/api/ready").json()["ok"]:
                    dc("exec","-T","server","node","-e",
                       'fetch("https://issuer:8443/first/.well-known/openid-configuration").then(r=>{if(!r.ok)process.exit(1)})')
                    return
            except Exception:
                pass
            time.sleep(.4)
    raise RuntimeError("Fixture did not start")


def trial(pw):
    batch = uuid4().hex[:10]
    password = str(uuid4())
    api = pw.request.new_context()
    browser = pw.chromium.launch()
    errors = []
    email = f"reader+{batch}@example.test"
    north, south = "North campus", "South campus"

    def call(token, path, data=None, status=200, method=None):
        res = api.fetch(site+"/api"+path, method=method or ("POST" if data is not None else "GET"),
                        headers={"authorization":"Bearer "+token} if token else {}, data=data)
        assert res.status == status, (path.split("?")[0], res.status, status)
        return res.json()

    def tab(route="/login",token=None):
        page = browser.new_page(ignore_https_errors=True,viewport=dict(width=1330,height=956),
                                reduced_motion="reduce",service_workers="block")
        page.set_default_timeout(10000)
        def route_local(r):
            if r.request.url.startswith(site+"/") or r.request.url.startswith(issuer+"/"):
                return r.continue_()
            return r.abort()
        page.route("**/*", route_local)
        page.on("pageerror",lambda err:errors.append(err.name))
        if token:
            page.add_init_script("if(location.origin==="+json.dumps(site)+")localStorage.setItem('set_token',"+json.dumps(token)+")")
        page.goto(site+route)
        return page

    def choose(page,provider,account="member",link=False):
        page.get_by_role("button" if link else "link", name=("Link " if link else "Continue with ")+provider,exact=True).click()
        option=page.get_by_role("link",name=account,exact=True)
        expect(option).to_be_visible()
        assert page.url.startswith(issuer+"/")
        page.goto(option.evaluate("a=>a.href")+"&batch="+batch)
        assert "set_token=" not in page.url

    def signin(provider,account="member",success=True):
        page=tab()
        choose(page,provider,account)
        if success:
            page.wait_for_url(site+"/app**")
            token=page.evaluate("localStorage.getItem('set_token')")
            assert token and "set_token" not in page.url
            return page,token
        expect(page.get_by_text("This email already has a SET account",exact=False)).to_be_visible()
        assert not page.evaluate("localStorage.getItem('set_token')")
        return page,None

    member=call(None,"/auth/register",dict(name="Taylor",email=email,password=password))
    token=member["token"]
    user=member["user"]["id"]
    call(token,"/users/onboarding",dict(welcomed=True),method="PUT")
    alt=call(None,"/auth/login",dict(email=email,password=password))["token"]
    space=call(token,"/spaces",dict(name="Reading room"))["space"]["id"]
    settings="/app/space/"+space+"/settings?tab=security"
    page=tab()
    expect(page.get_by_role("link",name="Continue with South campus")).to_be_visible()
    snap(page,"identity-login")
    page.close()
    login,_=signin(north,success=False)
    snap(login,"identity-overlap")
    login.close()
    print("PASS  Two local issuers, verified email overlap requires a personal link")
    member_page=tab(settings,token)
    panel=member_page.get_by_role("region",name="Sign-in methods")
    choose(member_page,north,link=True)
    expect(panel.get_by_role("button",name="Decline")).to_be_visible()
    other_id=member_page.evaluate("new URLSearchParams(location.search).get('review')")
    call(alt,"/auth/identities",dict(action="link",id=other_id,password=password),409)
    panel.get_by_role("button",name="Decline").click()
    expect(panel.get_by_text("Link declined",exact=False)).to_be_visible()
    assert not call(token,"/auth/identities")["linked"]
    call(token,"/auth/identities",dict(action="link",id=other_id,password=password),409)
    print("PASS  A second session cannot decide the link. Declining leaves the original account untouched.")
    for provider in [north,south]:
        choose(member_page,provider,link=True)
        expect(panel.get_by_label("SET password")).to_be_visible()
        if provider==south:
            snap(member_page,"identity-confirm")
        review=member_page.evaluate("new URLSearchParams(location.search).get('review')")
        panel.get_by_label("SET password").fill(password)
        panel.get_by_role("button",name="Confirm link").click()
        expect(panel.get_by_role("button",name="Remove "+provider,exact=True)).to_be_visible()
        replay=call(token,"/auth/identities",dict(action="link",id=review,password=password))
        assert replay["id"] in [l["id"] for l in call(token,"/auth/identities")["linked"]]
    snap(member_page,"identity-linked")
    assert len(call(token,"/auth/identities")["linked"])==2
    print("PASS  Two confirmed identities on one account. Duplicate confirmation returns the same identity.")
    primary,pt=signin(north,"renamed")
    secondary,st=signin(south)
    for login in [pt,st]:
        assert call(login,"/auth/me")["user"]["id"]==user
        assert any(s["id"]==space and s["role"]=="owner" for s in call(login,"/spaces")["spaces"])
    denied,_=signin(north,"different",False)
    denied.close()
    print("PASS  Issuer and subject survive a renamed address. A different subject with the same address stays separate.")
    panel.get_by_role("button",name="Remove "+south,exact=True).click()
    panel.get_by_label("SET password").fill(password)
    panel.get_by_role("button",name="Confirm removal").click()
    expect(panel.get_by_text("Sign-in method removed.",exact=True)).to_be_visible()
    call(st,"/auth/me",status=401)
    assert call(pt,"/auth/me")["user"]["id"]==user
    assert call(None,"/auth/login",dict(email=email,password=password))["user"]["id"]==user
    unlinked,_=signin(south,success=False)
    unlinked.close()
    print("PASS  Unlink revokes that provider's sessions. Password, primary sign-in and workspace ownership survive.")
    primary.close()
    secondary.close()
    member_page.close()

    # No local password is known for an issuer-provisioned owner. The final
    # identity cannot be removed using its own recent session.
    owner,only=signin(north,"owner")
    owner_id=call(only,"/auth/me")["user"]["id"]
    membership=call(only,"/spaces")["spaces"][0]
    assert owner_id!=user and membership["role"]=="owner"
    call(only,"/users/onboarding",dict(welcomed=True),method="PUT")
    endpoint="/auth/identities"
    identity=call(only,endpoint)["linked"][0]["id"]
    call(only,endpoint,dict(action="unlink",id=identity),403)
    owner.goto(site+"/app/space/"+membership["id"]+"/settings?tab=security")
    choose(owner,south,"owner",True)
    owner.get_by_role("button",name="Confirm link").click()
    expect(owner.get_by_role("button",name="Remove South campus")).to_be_visible()
    last,retained=signin(south,"owner")
    call(retained,endpoint,dict(action="unlink",id=identity))
    call(only,"/auth/me",status=401)
    final,back=signin(south,"owner")
    assert call(back,"/auth/me")["user"]["id"]==owner_id
    assert call(back,"/spaces")["spaces"][0]["id"]==membership["id"]
    print("PASS  Last provider removal refused. Confirmed fallback recovers the original sole-owner workspace.")
    assert not errors,errors
    browser.close()
    api.dispose()


if __name__=="__main__":
    prepare()
    ready()
    with sync_playwright() as playwright:
        trial(playwright)
