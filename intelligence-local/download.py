"""Build-time only. Keep model revisions and checksums together."""
from pathlib import Path
import hashlib
import urllib.request
import time

MODELS = [
    ("embed", "sentence-transformers/all-MiniLM-L6-v2", "1110a243fdf4706b3f48f1d95db1a4f5529b4d41",
     "b941bf19f1f1283680f449fa6a7336bb5600bdcd5f84d10ddc5cd72218a0fd21",
     "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037"),
    ("rank", "cross-encoder/ms-marco-MiniLM-L-6-v2", "233902d25c440f23af6f7d6e94d2946bac0bee0a",
     "c80a8b34256ea453093d612e3ac48d3d965a0c0a48c7906709af8b8e28461bf9",
     "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66"),
]

for name, repo, revision, model, tokenizer in MODELS:
    for path, dest, sha in [('onnx/model_quint8_avx2.onnx', name+'.onnx', model), ('tokenizer.json', name+'.json', tokenizer)]:
        url = f'https://huggingface.co/{repo}/resolve/{revision}/{path}'
        for attempt in range(3):
            try:
                with urllib.request.urlopen(url, timeout=90) as response:
                    data = response.read(100_000_000)
                if hashlib.sha256(data).hexdigest() != sha:
                    raise ValueError('Unexpected model digest')
                Path(dest).write_bytes(data)
                break
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(2)
