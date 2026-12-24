"""Private DNS, temporary CA, two independent operators and a real self-host connector.
Run from a fresh checkout initialized with scripts/init-env.sh. No published ports.
"""
from pathlib import Path
import argparse
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import tarfile
import time

here = Path(__file__).resolve().parent
root = here.parents[2]
if not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1':
    raise RuntimeError('Requires SET_DISPOSABLE_TEST=1 in a clean disposable checkout')
parser = argparse.ArgumentParser()
parser.add_argument('--kit', type=Path, help='Use a prepared recovery kit inside a second, offline x86_64 Docker host')
kit = parser.parse_args().kit
project = 'set-training-test-route-' + secrets.token_hex(5)
env = {k: v for k, v in os.environ.items() if k.upper() in
       {'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'TEMP', 'TMP', 'PROGRAMFILES'}}
env.update(DRILL_NET='10.214.' + str(secrets.randbelow(220) + 10), DRILL_IMAGE=project + '-relay',
           DRILL_API=project + '-api', COMPOSE_PROFILES='', MSYS_NO_PATHCONV='1')
compose = ['docker', 'compose', '-p', project, '--env-file', str(root / '.env'), '-f', str(here / 'compose.yml')]
if kit:
    compose.extend(['-f', str(here / 'guest.yml')])
    env['DRILL_GUEST'] = project + '-guest'
openssl = shutil.which('openssl') or 'C:/Program Files/Git/usr/bin/openssl.exe'


def command(*args, data=None, timeout=180):
    p = subprocess.run(args, env=env, input=data, capture_output=True, timeout=timeout, cwd=root)
    if p.returncode:
        # Commands can receive ephemeral codes. Never log their arguments, input or environment.
        reason = next((s for s in p.stderr.decode(errors='replace').splitlines() if s.startswith('Failed during ')), '')
        raise RuntimeError(reason or ('Local ' + Path(args[0]).name + ' command failed at ' + phase))
    return p.stdout.decode().strip()


def dc(*args, data=None):
    return command(*compose, *args, data=data)


def operator(service, *args):
    if kit and service == 'beta':
        return command(*compose, 'exec', '-T', 'beta', 'python3', '/guestctl.py', *args, timeout=370)
    return dc('exec', '-T', service, 'node', 'dist/relay/standalone.js', *args)


def recover():
    global phase
    phase = 'send verified offline kit'
    dc('up', '--no-build', '--pull', 'never', '-d', 'beta')
    with tempfile.TemporaryFile() as file:
        with tarfile.open(fileobj=file, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name in ['Caddyfile.example', 'README.md', 'SHA256SUMS', 'docker-compose.relay-standalone.yml',
                         'recover.mjs', 'relay-image.tar', 'relay-kit.json', 'relay.mjs']:
                archive.add(kit / name, arcname=name, recursive=False)
        file.seek(0)
        dc('exec', '-T', 'beta', 'sh', '-ec', 'cat > /tmp/incoming && mv /tmp/incoming /tmp/kit.tar', data=file.read())
    phase = 'boot second Docker host'
    for _ in range(100):
        log = dc('logs', '--no-log-prefix', 'beta')
        if 'Ready for offline load' in log:
            assert 'Empty image store, fresh volumes, registry pull blocked' in log
            print('PASS second Docker host, empty storage, registry pull blocked', flush=True)
            break
        time.sleep(2)
    else:
        raise RuntimeError('Second host failed to start')
    phase = 'load verified kit without a build or registry'
    assert operator('beta', 'up') == 'OK'
    print('PASS verified archive, pinned image, offline load and startup', flush=True)


def trial(stage):
    global phase
    phase = stage
    pairing = stage in ['alpha', 'beta']
    # Each new code replaces the previous one on that operator.
    for index in range(2 if pairing else 1):
        code = operator(stage, 'code').encode() if pairing else None
        print(dc('exec', '-T', '-e', 'NODE_EXTRA_CA_CERTS=/trust/ca.crt', 'proxy', 'node', '/private/flow.mjs',
                 stage, str(index), data=code), flush=True)


def workspace(domain):
    global phase
    phase = 'configure ' + domain
    env['DRILL_DOMAIN'] = domain + '.example.test' if domain else ''
    env['DRILL_ORIGIN'] = 'https://' + env['DRILL_DOMAIN'] if domain else ''
    dc('up', '-d', '--no-build', '--no-deps', 'workspace')


def certificates(path):
    # Only the public CA certificate leaves this temporary directory for the workspace.
    key, ca = str(path / 'root.key'), str(path / 'ca.crt')
    command(openssl, 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=SET drill',
            '-keyout', key, '-out', ca, '-addext', 'basicConstraints=critical,CA:TRUE')
    request, site = str(path / 'site.csr'), str(path / 'site.key')
    command(openssl, 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=alpha.example.test',
            '-keyout', site, '-out', request)
    (path / 'ext').write_text('subjectAltName=DNS:alpha.example.test,DNS:*.alpha.example.test,'
                             'DNS:beta.example.test,DNS:*.beta.example.test\nextendedKeyUsage=serverAuth\n')
    command(openssl, 'x509', '-req', '-days', '1', '-in', request, '-CA', ca, '-CAkey', key,
            '-CAcreateserial', '-extfile', str(path / 'ext'), '-out', str(path / 'site.crt'))
    for src, dst in [(path / 'ca.crt', '/trust/ca.crt'), (path / 'site.crt', '/private/site.crt'),
                     (path / 'site.key', '/private/site.key'), (here / 'proxy.mjs', '/private/proxy.mjs'),
                     (here / 'flow.mjs', '/private/flow.mjs'), (root / 'scripts/ops/relay.mjs', '/private/relay.mjs')]:
        dc('exec', '-T', 'proxy', 'sh', '-ec', 'umask 077; cat > "$1"', 'sh', dst, data=src.read_bytes())


phase = 'preflight'
assert (root / '.env').is_file() and not (root / '.env').is_symlink()
assert not command('docker', 'ps', '-a', '--filter', 'name=' + project, '--format', '{{.Names}}')
assert not command('docker', 'volume', 'ls', '--filter', 'name=' + project, '--format', '{{.Name}}')
print('Source', command('git', 'rev-parse', 'HEAD'), flush=True)
if kit:
    phase = 'verify offline kit'
    command('node', '--input-type=module', '-e',
            "import {verify} from './scripts/ops/recover.mjs'; await verify(process.argv[1])", str(kit.resolve()))
    phase = 'prepare empty offline host'
    command('docker', 'build', '-t', env['DRILL_GUEST'], '-f', str(here / 'guest.Dockerfile'), str(here), timeout=600)
phase = 'build workspace'
command('docker', 'build', '-t', env['DRILL_API'], '--target', 'runtime', 'server', timeout=600)
phase = 'build relay'
command('docker', 'build', '-t', env['DRILL_IMAGE'], '-f', 'server/relay.Dockerfile', 'server', timeout=600)
try:
    phase = 'create isolated network'
    dc('up', '-d', '--no-build', '--wait', 'db', 'proxy', 'alpha', *([] if kit else ['beta']))
    phase = 'generate local certificates'
    with tempfile.TemporaryDirectory() as tmp:
        certificates(Path(tmp))
    dc('exec', '-T', '-d', 'proxy', 'node', '/private/proxy.mjs')
    workspace('alpha')
    trial('alpha')
    then = time.monotonic()
    dc('stop', '-t', '1', 'alpha')
    if kit:
        recover()
    phase = 'check DNS and trusted TLS from the original workspace'
    dc('exec', '-T', 'workspace', 'node', '--input-type=module', '-e',
       """import {lookup} from 'node:dns/promises';
       if(await lookup('trainwithset.com').catch(()=>null)) process.exit(1);
       const status=await fetch('https://beta.example.test/api/relay/status',{signal:AbortSignal.timeout(15000)});
       if(!status.ok || (await status.json()).domain!=='beta.example.test') process.exit(1);""")
    trial('outage')
    workspace('beta')
    trial('beta')
    print('Outage to validated recovery in %.1f seconds' % (time.monotonic() - then), flush=True)
    if kit:
        assert operator('beta', 'restart') == 'OK'
    else:
        dc('restart', '-t', '1', 'beta')
    trial('restart')
    dc('up', '-d', '--no-build', 'alpha')
    phase = 'remove old operator routes'
    routes = re.findall(r'^([0-9a-f]{32}) ', operator('alpha', 'list'), flags=re.M)
    assert len(routes) == 2
    for route in routes:
        operator('alpha', 'revoke', route)
    trial('return')
    trial('off')
    workspace('')
    trial('local')
    if kit:
        assert operator('beta', 'stop') == 'OK'
        print('PASS stopped only the recovery operator', flush=True)
finally:
    phase = 'stop disposable drill'
    dc('stop', '-t', '2')
