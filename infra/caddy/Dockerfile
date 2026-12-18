# Upstream caddy:2.11.7 ships a binary built with Go 1.26.8 and
# golang.org/x/net v0.59.0 (CVE-2026-78667, CVE-2026-78669, CVE-2026-97031);
# Go 1.26.10 also fixes CVE-2026-111943 in crypto/x509, and go-jose v4.1.6
# fixes CVE-2026-116587 (DoS via crafted RSA parameters in JWKs).
# Go 1.26.12 and x/net v0.64.0 fix CVE-2026-78661, CVE-2026-97044/97047/
# 97048/97049/97053; klauspost/compress v1.20.2 fixes CVE-2026-116591 (zstd).
# Rebuild the same Caddy release with patched toolchain and x/net until an
# upstream image includes the fixes, then drop this stage.
FROM golang:1.26.12-alpine3.24@sha256:331a6c8bb44067c328e5bf9b1dece056b1583432ece8f14fd160166c12fc98ef AS builder

ENV CGO_ENABLED=0 \
    GOTOOLCHAIN=local

RUN apk add --no-cache git \
    && go install github.com/caddyserver/xcaddy/cmd/xcaddy@v0.4.7

RUN xcaddy build v2.11.7 \
        --output /usr/bin/caddy \
        --replace golang.org/x/net=golang.org/x/net@v0.64.0 \
        --replace github.com/klauspost/compress=github.com/klauspost/compress@v1.20.2 \
        --replace github.com/go-jose/go-jose/v4=github.com/go-jose/go-jose/v4@v4.1.6 \
    && /usr/bin/caddy version

FROM caddy:2.11.7-alpine@sha256:d8542f48d34a9cf4e4c11a478865229840e87e4c96ea3f439101f31a5d35f75f

COPY --from=builder /usr/bin/caddy /usr/bin/caddy

# The base image's brotli-libs 1.2.0-r0 has CVE-2026-111497 (out-of-bounds
# write in the decoder) and its curl 8.22.0-r0 has CVE-2026-92392 (HTTP/2
# upload use-after-free); take the fixed Alpine packages until upstream does,
# and upgrade the rest of the base (BusyBox, musl, zlib...) the same way.
# COPY drops file capabilities; restore the one upstream sets so the
# non-root user can still bind 80/443.
RUN apk upgrade --no-cache \
    && apk add --no-cache --upgrade "brotli-libs>=1.2.1-r0" "curl>=8.23.0-r0" "libcurl>=8.23.0-r0" \
    && setcap cap_net_bind_service=+ep /usr/bin/caddy \
    && addgroup -S -g 10001 caddy \
    && adduser -S -D -h /home/caddy -s /sbin/nologin -u 10001 -G caddy caddy \
    && install -d -o caddy -g caddy -m 0750 /home/caddy /data /config \
    && chown -R caddy:caddy /data /config \
    && chmod -R u=rwX,g=rX,o= /data /config

ENV HOME=/home/caddy

USER 10001:10001
