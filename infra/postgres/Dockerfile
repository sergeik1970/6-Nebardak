# The official PostgreSQL image plus the Alpine security updates it has not
# been rebuilt with yet. Trivy flagged BusyBox, krb5, OpenSSL, libxml2 and
# libxslt in 16.15-alpine3.24, and even the newest upstream build still lags
# Alpine's krb5 fix. Upgrading within the same Alpine branch keeps every
# library ABI-compatible, and the major version is unchanged, so the existing
# data directory is used as is.
#
# The floors pin the fixed versions: they document what this layer is for,
# invalidate the build cache when raised (a bare upgrade would stay cached on
# the server), and fail the build on a stale mirror instead of shipping the
# vulnerable packages.
FROM postgres:16.16-alpine3.24@sha256:39c81b2e7ff2cfdfbe6397eb75bffe03963fe596e17cfe73c0836fc6a8a79ca3

RUN apk upgrade --no-cache \
    && apk add --no-cache --upgrade \
        "busybox>=1.37.0-r35" "busybox-binsh>=1.37.0-r35" "ssl_client>=1.37.0-r35" \
        "krb5-libs>=1.22.5-r0" "libcrypto3>=3.5.10-r0" "libssl3>=3.5.10-r0" \
        "libxml2>=2.13.9-r5" "libxslt>=1.1.43-r4"
