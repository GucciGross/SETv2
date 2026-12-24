"""SET research worker — FastAPI service wrapping the CrewAI deep-research flow.

The Node API creates a research_runs row, then POSTs the run here with the
space's provider config + Firecrawl key. We execute the flow in a background
task, streaming progress into the run row; Node polls and handles ingestion
(chunk/embed) + report-page creation on its side.
"""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import logging
import os
import time

from fastapi import FastAPI
from pydantic import BaseModel

from . import db
from .endpoints import firecrawl_options
from .flow import DeepResearchFlow, ResearchCancelled, ResearchState
from .weblayer import WebLayer

log = logging.getLogger("set-research")
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))

app = FastAPI(title="SET Research Worker", version="0.1.0")


class RunRequest(BaseModel):
    run_id: str
    attempt: str
    question: str
    crawl_url: str | None = None
    notebook_id: str | None = None
    max_pages: int = 40
    max_minutes: int = 25  # 5 min … 72 h; long runs are legitimate
    # enum ('ste'|'professional'|'executive'|'study') or 'tpl:<id>' — the
    # server always sends it; dropping the field made req.style raise AFTER
    # pydantic silently ignored the extra key, leaving runs stuck 'pending'
    style: str = "ste"
    llm_config: dict = {}          # {base_url, api_key, chat_model}
    style_instructions: str | None = None  # workspace-defined report template (overrides style enum)
    # optional Firecrawl-compatible override (self-hosted or cloud); the
    # in-stack SearXNG + Playwright services are the default, no keys needed
    firecrawl_key: str | None = None
    firecrawl_url: str | None = None


@app.get("/health")
def health() -> dict:
    return {"ok": True, "service": "set-research"}


# CrewAI tools share module-level run state. Keep one active flow per worker process.
_runs = ThreadPoolExecutor(max_workers=1)


@app.post("/runs")
async def create_run(req: RunRequest) -> dict:
    row = db.fetch_run(req.run_id)
    if row is None:
        return {"ok": False, "error": "run not found"}
    if row["status"] not in ("pending",):
        return {"ok": False, "error": f"run is {row['status']}, not pending"}
    asyncio.get_event_loop().run_in_executor(_runs, _execute, req)
    return {"ok": True, "accepted": req.run_id}


def _execute(req: RunRequest) -> None:
    with db.claim(req.run_id, req.attempt) as job:
        if job:
            _run(req, job)


def _run(req: RunRequest, job: dict) -> None:
    """Runs in a worker thread; owns status transitions around the flow.
    Everything up to kickoff sits inside the try: any construction failure
    must mark the run errored, not leave it pending forever."""
    from . import flow as flow_mod

    import os
    llm_cfg = dict(req.llm_config)
    layer = None
    try:
        worker = db.Worker(req.run_id, req.attempt)
        if job["deadline"].timestamp() <= time.time():
            worker.fail()
            return
        layer = WebLayer(
            searxng_url=os.environ.get("SEARXNG_URL", ""),
            chrome_url=os.environ.get("CHROME_CDP_URL", ""),
            playwright_url=os.environ.get("PLAYWRIGHT_URL", ""),
            **firecrawl_options(req.firecrawl_url, req.firecrawl_key, os.environ.get("SET_FIRECRAWL_URL", "")),
            # vision-tuned model reads unextractable pages by eye (mixed-model crews)
            vision_config=(
                {"base_url": llm_cfg.get("base_url"), "api_key": llm_cfg.get("api_key"),
                 "model": llm_cfg["vision_model"]}
                if llm_cfg.get("base_url") and llm_cfg.get("vision_model") else None
            ),
        )
        state = ResearchState(
            run_id=req.run_id,
            attempt=req.attempt,
            question=job["question"],
            crawl_url=job["seed_url"] or "",
            llm_config=req.llm_config,
            style_instructions=job["instructions"] or "",
            style=job["style"],
            pages_budget=job["page_limit"],
            pages_visited=len(job["sources"]),
            subquestions=job["outline"],
            sources=job["sources"],
            findings=job["findings"],
            round_no=job["progress"].get("rounds", 0),
            deadline=job["deadline"].timestamp(),
            search_enabled=layer.has_search,
        )
        flow_mod.WEB = layer
        flow_mod.STATE = None  # bound to the flow's live state inside @start
        worker.log_event("start", "Research worker picked up the run",
                     search_enabled=state.search_enabled, pages_budget=state.pages_budget)
        DeepResearchFlow().kickoff(inputs=state.model_dump())
    except ResearchCancelled:
        return
    except Exception as exc:
        log.warning("Research worker stopped (%s)", type(exc).__name__)
        try:
            worker.fail()
        except ResearchCancelled:
            return
    finally:
        flow_mod.STATE = None
        flow_mod.WEB = WebLayer()
        if layer is not None:
            layer.shutdown()
