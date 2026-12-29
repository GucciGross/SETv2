"""Run the connected-workspace journeys against one disposable Compose origin."""
import argparse
from pathlib import Path
import subprocess
import sys
import time

from lab import Client, origin

journeys = {
    'notes': ('notes', 'writing', 'notion', 'attachments', 'library', 'note_export', 'meaning', 'note_latency', 'quick_capture', 'import_review'),
    'learning': ('illustration', 'learner', 'approval', 'evidence', 'evidence_ui'),
    'work': ('work', 'work_ui', 'review', 'work_retry', 'canvas', 'canvas_ui', 'canvas_sources', 'handoffs'),
    'access': ('switching', 'private_updates', 'pages', 'capture', 'linked_notes', 'graph', 'agents', 'excerpts', 'transport'),
    'memory': ('memory', 'memory_ui', 'memory_export', 'proposals'),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('journey', choices=['all', *journeys], default='all', nargs='?')
    args = parser.parse_args()
    if not Client().request('/ready')['ok'] or Client().request('/meta').get('mobilePush'):
        raise SystemExit('Use a ready disposable installation with push off.')
    print('Synthetic data will be written to', origin, flush=True)
    root = Path(__file__).resolve().parent
    failed = []
    total = 0
    started = time.monotonic()
    for group, scripts in journeys.items():
        if args.journey not in ('all', group):
            continue
        for script in scripts:
            print(f'\n[{group}] {script}', flush=True)
            total += 1
            cmd = [sys.executable, '-B', '-X', 'utf8', '-u', str(root / (script + '.py'))]
            if subprocess.run(cmd, cwd=root).returncode:
                failed.append(script)
    print(f'\n{total - len(failed)}/{total} journeys passed in {time.monotonic() - started:.1f} seconds.')
    if failed:
        raise SystemExit('Failed journeys: ' + ', '.join(failed))


if __name__ == '__main__':
    main()
