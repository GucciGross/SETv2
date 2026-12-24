#!/bin/sh
# PID 1 of the disposable VM only. All guest storage disappears on exit.
set -eu
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t devtmpfs devtmpfs /dev
mkdir -p /dev/pts /sys/fs/cgroup
mount -t devpts devpts /dev/pts
mount -t cgroup2 none /sys/fs/cgroup
mount -t tmpfs -o size=1800m tmpfs /var/lib/docker
hostname recovery
echo '127.0.0.1 localhost recovery' > /etc/hosts
echo 'nameserver 127.0.0.1' > /etc/resolv.conf
for module in virtio_pci virtio_blk virtio_net bridge br_netfilter overlay veth ip_tables iptable_nat nf_nat; do
  modprobe "$module" 2>/dev/null || true
done
ip link set lo up
ip link set eth0 up
ip addr add 10.0.2.15/24 dev eth0
# No default route or DNS. Only QEMU's isolated subnet is reachable.
cd /kit
tar -xf /dev/vda
echo 'Kit received, starting empty Docker engine'
dockerd --host=unix:///run/docker.sock >/tmp/engine.log 2>&1 &
for i in $(seq 1 100); do
  test -S /run/docker.sock && grep -q 'API listen' /tmp/engine.log && break
  sleep 1
done
docker version --format '{{.Server.Version}}' || { tail -20 /tmp/engine.log; exit 1; }
test -z "$(docker image ls -q)"
test -z "$(docker volume ls -q)"
test -z "$(ip route show default)"
if docker pull registry-1.docker.io/library/hello-world >/tmp/registry-test 2>&1; then exit 1; fi
echo 'Empty image store, fresh volumes, registry pull blocked'
stty -F /dev/ttyS1 raw -echo
# Forward requests from the private trial proxy to the kit's loopback port.
socat TCP-LISTEN:8791,bind=10.0.2.15,reuseaddr,fork TCP:127.0.0.1:8790 &
echo 'Ready for offline load'
while read -r cmd arg; do
  case "$cmd" in
    up) node recover.mjs up beta.example.test > /tmp/start 2>&1 && echo OK || { cat /tmp/start > /dev/ttyS0; echo FAIL; } ;;
    restart) docker restart -t 1 set-relay-recovery-relay-1 >/dev/null && echo OK || echo FAIL ;;
    code|list) node recover.mjs "$cmd" | base64 -w 0; echo ;;
    revoke) node recover.mjs revoke "$arg" >/dev/null && echo OK || echo FAIL ;;
    stop) node recover.mjs stop >/dev/null && echo OK || echo FAIL ;;
    *) echo FAIL ;;
  esac
done </dev/ttyS1 >/dev/ttyS1
