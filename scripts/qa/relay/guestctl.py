"""Private VM serial port, never a remote administration endpoint."""
import base64
import socket
import sys

args = sys.argv[1:]
with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(350)
    client.connect('/tmp/control')
    client.sendall((' '.join(args) + '\n').encode())
    result = client.makefile('rb').readline().strip()
    if args[0] in ('code', 'list'):
        sys.stdout.buffer.write(base64.b64decode(result, validate=True))
    elif result != b'OK':
        raise RuntimeError('Offline operator command failed')
    else:
        print('OK')
