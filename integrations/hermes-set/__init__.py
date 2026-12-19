"""SET cards for the existing Hermes Slack gateway. No second Slack token or socket."""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import time
import uuid
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

log = logging.getLogger(__name__)
_task = None
_wake = None
_WORKSPACE = ("workspace_0", "workspace_1", "workspace_2")
_ACTIONS = ("open", "approve", "reject", "accept", "decline", "complete", *_WORKSPACE)


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def envelope(binding, secret, event):
    now, nonce = int(time.time()), str(uuid.uuid4())
    body = json.dumps(event, separators=(",", ":"), ensure_ascii=False)
    data = f"{binding}\n{now}\n{nonce}\n{body}".encode()
    signature = hmac.new(secret.encode(), data, hashlib.sha256).hexdigest()
    return dict(binding=binding, time=now, nonce=nonce, body=body, signature=signature)


def _request(event):
    origin = os.environ["SET_ORIGIN"].rstrip("/")
    parsed = urlsplit(origin)
    if (parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost", "::1"))) or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        raise ValueError("Configure the HTTPS SET origin or loopback.")
    signed = envelope(os.environ["SET_BINDING"], os.environ["SET_CONNECTOR_KEY"], event)
    req = Request(origin + "/api/hermes/relay", json.dumps(signed).encode(),
                  headers={"Content-Type": "application/json"})
    with build_opener(_NoRedirect()).open(req, timeout=12) as response:
        return json.load(response)


async def relay(**event):
    return await asyncio.to_thread(_request, event)


async def dispatch(client, team, card):
    channel = card["channel"]
    if channel != os.environ["SET_SLACK_CHANNEL"] or card["member"] != os.environ["SET_SLACK_MEMBER"]:
        raise ValueError("Unapproved destination")
    if channel.startswith("D"):
        dm = await client.conversations_open(users=card["member"])
        if dm["channel"]["id"] != channel:
            raise ValueError("Mismatched DM")
    payload = {k: card[k] for k in ("channel", "text", "blocks")}
    if card["ts"]:
        sent = await client.chat_update(**payload, ts=card["ts"], parse="none", link_names=False)
    else:
        if card["thread_ts"]:
            payload["thread_ts"] = card["thread_ts"]
        sent = await client.chat_postMessage(**payload, client_msg_id=card["id"],
                                              mrkdwn=False, unfurl_links=False, unfurl_media=False)
    if not sent.get("ok") or sent.get("channel") != channel or not sent.get("ts"):
        raise ValueError("Slack did not confirm delivery")
    await relay(type="sent", team=team, id=card["id"], lease=card["lease"],
                version=card["version"], ts=sent["ts"])


async def _listen(native, adapter):
    team = os.environ["SET_SLACK_TEAM"]
    while getattr(adapter, "_app", native) is native:
        try:
            client = getattr(adapter, "_team_clients", {}).get(team) or native.client
            if (await client.auth_test()).get("team_id") != team:
                raise ValueError("Wrong Slack workspace")
            while getattr(adapter, "_app", native) is native:
                item = (await relay(type="next", team=team))["delivery"]
                if item:
                    blocked = getattr(adapter, "_outbound_blocked", None)
                    if blocked and blocked(item["channel"], "SET card"):
                        raise PermissionError("Blocked by adapter policy")
                    await dispatch(client, team, item)
                # A click queues a new message version. Wake the poller immediately
                # instead of making the learner wait five seconds per question.
                try:
                    await asyncio.wait_for(_wake.wait(), timeout=1 if item else 5)
                except asyncio.TimeoutError:
                    pass
                _wake.clear()
        except Exception as exc:
            log.warning("SET delivery deferred (%s)", type(exc).__name__)
            await asyncio.sleep(20)


async def _clicked(ack, body, action):
    await ack()
    verb = action["action_id"].removeprefix("set_")
    if verb not in _ACTIONS or verb == "open":
        return
    team, channel, member = body["team"]["id"], body["channel"]["id"], body["user"]["id"]
    if team != os.environ["SET_SLACK_TEAM"] or channel != os.environ["SET_SLACK_CHANNEL"] or member != os.environ["SET_SLACK_MEMBER"]:
        return
    try:
        if verb in _WORKSPACE:
            if not channel.startswith("D"):
                return
            card, version, choice = action["value"].split(":")
            fields = body.get("state", {}).get("values", {}).get("set_input_" + version, {})
            value = fields.get("set_text", {}).get("value")
            extra = {"input": value} if isinstance(value, str) else {}
            await relay(type="workspace", team=team, member=member, channel=channel,
                        ts=body["message"]["ts"], id=card, version=int(version),
                        choice=int(choice), **extra)
            if _wake:
                _wake.set()
            return
        work, version = action["value"].split(":")
        await relay(type="action", team=team, member=member, channel=channel, workId=work,
                    version=int(version), action=verb, ts=body["message"]["ts"])
        if _wake:
            _wake.set()
    except Exception as exc:
        log.warning("SET action rejected or unconfirmed (%s). Check SET before retrying.", type(exc).__name__)


def _wire(native, adapter):
    global _task, _wake
    if _task and not _task.done():
        _task.cancel()
    _wake = asyncio.Event()
    _task = asyncio.get_running_loop().create_task(_listen(native, adapter))


def register(ctx):
    required = ("SET_BINDING", "SET_CONNECTOR_KEY", "SET_ORIGIN", "SET_SLACK_TEAM",
                "SET_SLACK_MEMBER", "SET_SLACK_CHANNEL")
    if not all(os.getenv(key) for key in required):
        log.warning("SET delivery disabled. Complete the connector settings first.")
        return
    for action in _ACTIONS:
        ctx.register_slack_action_handler("set_" + action, _clicked)
    ctx.register_platform_handler("slack", _wire)
