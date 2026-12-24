# Build the test appliance online. The guest gets no registry or host socket.
FROM node:22-alpine AS node
FROM docker:29-dind AS guest
RUN apk add --no-cache linux-virt socat iproute2 libstdc++ cpio
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY guest-init.sh /init
RUN chmod +x /init && mkdir -p /kit /var/lib/docker && cd / \
  && find init bin dev etc home lib opt proc root run sbin sys tmp usr var kit -xdev \
  ! -path 'dev/*' ! -path 'proc/*' ! -path 'sys/*' ! -path 'etc/resolv.conf' ! -path 'etc/hosts' \
  ! -path 'etc/hostname' ! -name 'docker-buildx' -print0 | cpio -0 -o -H newc > /guest.cpio

FROM alpine:3.23
RUN apk add --no-cache qemu-system-x86_64 python3 socat
COPY --from=guest /boot/vmlinuz-virt /vmlinuz
COPY --from=guest /guest.cpio /guest.cpio
COPY guestctl.py /guestctl.py
COPY boot.sh /boot.sh
USER 65534:65534
CMD ["sh", "/boot.sh"]
