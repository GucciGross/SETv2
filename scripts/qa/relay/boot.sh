#!/bin/sh
set -eu
until test -s /tmp/kit.tar; do sleep 1; done
# Give QEMU a loopback peer so even replies from the guest need no route
# beyond its restricted virtual subnet.
socat TCP-LISTEN:8790,reuseaddr,fork TCP:127.0.0.1:8792 &
# Only inbound test traffic can cross the guest boundary. QEMU runs under
# software emulation without host devices, elevated privileges or mounts.
exec qemu-system-x86_64 -nodefaults -display none -no-reboot -m 3584 -smp 3 -cpu max \
  -kernel /vmlinuz -initrd /guest.cpio -append 'quiet console=ttyS0 panic=-1' \
  -serial stdio -serial unix:/tmp/control,server=on,wait=off \
  -drive file=/tmp/kit.tar,format=raw,if=virtio,readonly=on \
  -netdev user,id=lab,restrict=on,hostfwd=tcp:127.0.0.1:8792-:8791 -device virtio-net-pci,netdev=lab
