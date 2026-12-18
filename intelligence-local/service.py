"""SET internal CPU inference. No network calls, persistent data or request logs."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

EMBED = "all-MiniLM-L6-v2"
RANK = "ms-marco-MiniLM-L-6-v2"


class Model:
    def __init__(self, name, length):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        self.net = ort.InferenceSession(name + '.onnx', opts, providers=['CPUExecutionProvider'])
        self.tokenizer = Tokenizer.from_file(name + '.json')
        self.tokenizer.enable_truncation(max_length=length)
        self.tokenizer.enable_padding()

    def run(self, inputs):
        enc = self.tokenizer.encode_batch(inputs)
        arrays = {key: np.array([getattr(e, attr) for e in enc], dtype=np.int64)
                  for key, attr in [('input_ids', 'ids'), ('attention_mask', 'attention_mask'),
                                    ('token_type_ids', 'type_ids')]}
        output = self.net.run(None, {i.name: arrays[i.name] for i in self.net.get_inputs()})[0]
        if output.ndim == 2:
            return (1 / (1 + np.exp(-output[:, 0]))).tolist()
        mask = arrays['attention_mask'][:, :, None]
        pooled = (output * mask).sum(axis=1) / mask.sum(axis=1)
        return (pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)).tolist()


embed, rank = Model('embed', 256), Model('rank', 512)


def inference(path, data):
    ranking = path == '/v1/rerank'
    if path not in ['/v1/embeddings', '/v1/rerank'] or data['model'] != (RANK if ranking else EMBED):
        raise ValueError()
    docs = data['documents' if ranking else 'input']
    if not isinstance(docs, list) or not 0 < len(docs) <= 64 or any(not isinstance(s, str) for s in docs):
        raise ValueError()
    items = [(data['query'][:1000], s[:3000]) for s in docs] if ranking else [s[:4000] for s in docs]
    model = rank if ranking else embed
    results = [v for i in range(0, len(items), 4) for v in model.run(items[i:i+4])]
    field = 'relevance_score' if ranking else 'embedding'
    return {'results' if ranking else 'data': [{'index': i, field: v} for i, v in enumerate(results)]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_json(self, obj, status=200):
        body = json.dumps(obj, allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != '/v1/models':
            return self.send_json({}, 404)
        cap = Path('/sys/fs/cgroup/memory.max')
        memory = cap.read_text().strip() if cap.exists() else ''
        self.send_json({'data': [{'id': EMBED}, {'id': RANK}], 'cpu': len(os.sched_getaffinity(0)),
                        'memoryMiB': int(memory)//1048576 if memory.isdigit() else None})

    def do_POST(self):
        try:
            size = int(self.headers['Content-Length'])
            if not 0 < size <= 1000000:
                raise ValueError()
            self.send_json(inference(self.path, json.loads(self.rfile.read(size))))
        except (KeyError, ValueError, TypeError, AttributeError):
            self.send_json({'error': 'Invalid inference request'}, 400)
        except Exception:
            self.send_json({'error': 'Inference unavailable'}, 503)


HTTPServer(('0.0.0.0', 8080), Handler).serve_forever()
