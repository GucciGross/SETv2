"""Delayed local model responses for scripts/qa/research/trial.py only."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import time
from urllib.parse import urlparse


def serve():
    if (not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1'
            or urlparse(os.environ['DATABASE_URL']).hostname != 'db'):
        raise RuntimeError('Use the disposable research fixture')
    from app import db, flow, main

    class LocalFlow:
        def kickoff(self, inputs):
            st = flow.ResearchState(**inputs)
            w = db.Worker(st.run_id, st.attempt)
            w.set_status('researching')
            mode = st.question.split()[0]
            if mode == 'evidence':
                assert flow.add_source(st, 'https://fixture.invalid/manual.pdf', 'Parcel manual',
                                       '## Page 7\nUse the green tray.\nPack each kit in 3 minutes.')
                assert flow.add_source(st, 'https://fixture.invalid/film', 'Packing demonstration',
                                       '[01:12] Pack each kit in 5 minutes.\n[01:30] The desk opens at 9.')
                flow.blocked(st, 'https://closed.invalid/example?token=hidden')
                assert not w.capture('https://fixture.invalid/overflow', 'Extra', 'One source too many.')
                w.set_status('synthesizing')
                w.handoff('# Parcel desk instructions\n\n## Checklist\nUse the green tray [S1].\n'
                          'Pack each kit in 3 minutes [S1].\nThe desk opens at 9 [S2].\n'
                          'The desk opens only on Friday [S2].\nWear a blue badge.\nUse the lift [S7].', 2)
                return
            if not st.sources:
                flow.add_source(st, 'https://fixture.invalid/tray', 'Tray', 'Use the green tray. ' + mode)
            assert not flow.add_source(st, 'https://fixture.invalid/tray', 'Tray', 'Duplicate.')
            if mode == 'interrupted' and not st.round_no:
                w.save_outline([{'id': 'one', 'question': 'Which tray?', 'status': 'open'}], [], 1)
                w.fail()
                return
            if mode == 'interrupted':
                assert st.round_no == 1 and st.subquestions[0]['id'] == 'one' and st.pages_visited == 1
            if mode != 'collection':
                w.set_status('synthesizing')
            if mode in ('collection', 'synthesis'):
                for _ in range(800):
                    if w.cancelled():
                        break
                    time.sleep(.1)
                else:
                    raise RuntimeError('Expected cancellation')
                for write in [lambda: w.log_event('late', 'late update'), lambda: w.set_status('researching'),
                              lambda: w.capture('https://fixture.invalid/b', 'B', 'late source'),
                              lambda: w.handoff('late report', 1), w.fail]:
                    try:
                        write()
                    except db.ResearchCancelled:
                        continue
                    raise RuntimeError('Late write accepted')
                Path('/tmp/' + mode + '-guarded').touch()
                return
            flow.add_source(st, 'https://fixture.invalid/desk', 'Desk', 'Use the second desk. ' + mode)
            assert not w.capture('https://fixture.invalid/overflow', 'Extra', 'One source too many.')
            assert st.pages_visited == 2
            w.handoff('# Trial ' + mode + '\n\nUse the green tray [S1].\n\nUse the second desk [S2].', 2)

    main.DeepResearchFlow = LocalFlow

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send(self, data, status=200):
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header('content-type', 'application/json')
            self.send_header('content-length', str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            self.send({'ok': True})

        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers['content-length'])))
            if self.path == '/runs':
                req = main.RunRequest(**data)
                threading.Thread(target=main._execute, args=(req,), daemon=True).start()
                self.send({'ok': True})
            elif self.path == '/v1/embeddings':
                for text in data['input']:
                    if 'second desk' not in text:
                        continue
                    for mode in ['ingestion', 'restart']:
                        if mode in text and not Path('/tmp/' + mode + '-held').exists():
                            Path('/tmp/' + mode + '-held').touch()
                            for _ in range(160):
                                if Path('/tmp/release-' + mode).exists():
                                    break
                                time.sleep(.1)
                self.send({'data': [{'index': i, 'embedding': [0.1, 0.9]} for i, _ in enumerate(data['input'])]})
            elif self.path == '/v1/chat/completions':
                prompt = data['messages'][1]['content']
                assert 'green tray' in prompt and 'second desk' in prompt
                result = {'cards': [{'front': 'Which tray?', 'back': 'Green.'}]}
                self.send({'choices': [{'message': {'content': json.dumps(result)}}]})
            else:
                self.send({}, 404)

    ThreadingHTTPServer(('0.0.0.0', 8000), Handler).serve_forever()


if __name__ == '__main__':
    serve()
