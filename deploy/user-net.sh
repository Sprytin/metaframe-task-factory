#!/bin/sh
# Network for SDLC user containers: out to the internet only. No private nets, tailnet, link-local or this host.
# Install: copy to /usr/local/sbin/sdlc-net.sh, run once from a systemd oneshot after docker.service (sdlc-net.service).
# DNS under gVisor: Docker's 127.0.0.11 does not work there, so boxes mount /etc/sdlc-resolv.conf (1.1.1.1, 8.8.8.8).
set -e
NET=sdlc-users SUB=10.213.0.0/16
# Docker restores containers during startup. Its pre-start hook needs only iptables.
if [ "${1:-}" != rules ]; then
  docker network inspect $NET >/dev/null 2>&1 || docker network create --driver bridge --subnet $SUB \
  -o com.docker.network.bridge.name=sdlc-users -o com.docker.network.bridge.enable_icc=false $NET >/dev/null
fi
# in raw PREROUTING, before any routing: Tailscale puts its own "accept all into tailscale0" ahead of DOCKER-USER, so a drop
# there never saw the tailnet. By the bridge, not the sender's address, so a made-up one does not help.
for d in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 127.0.0.0/8 224.0.0.0/4 0.0.0.0/8; do
  iptables -t raw -C PREROUTING -i $NET -d $d -j DROP 2>/dev/null || iptables -t raw -A PREROUTING -i $NET -d $d -j DROP
done
iptables -t raw -C PREROUTING -i $NET -d 10.213.0.1 -p tcp --dport 5190 -j ACCEPT 2>/dev/null || iptables -t raw -I PREROUTING -i $NET -d 10.213.0.1 -p tcp --dport 5190 -j ACCEPT
# this host on any of its addresses, public one included (on the bridge only: the host's own talk to 10.213.0.1 goes by lo)
iptables -C INPUT -i $NET -s $SUB -j DROP 2>/dev/null || iptables -I INPUT -i $NET -s $SUB -j DROP
# except the SDLC server for outsiders on the bridge: the boxes' runtimes talk to it; inserted after the drop, so it comes first
iptables -C INPUT -i $NET -s $SUB -d 10.213.0.1 -p tcp --dport 5190 -j ACCEPT 2>/dev/null || iptables -I INPUT -i $NET -s $SUB -d 10.213.0.1 -p tcp --dport 5190 -j ACCEPT
