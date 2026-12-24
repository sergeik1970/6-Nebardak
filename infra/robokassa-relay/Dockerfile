# Narrow egress for Robokassa: Nest stays on internal-only networks and reaches
# auth.robokassa.ru (recurring charges) through this TCP pass-through. TLS runs
# end to end between Nest and Robokassa (Nest sets the SNI and Host itself); the
# relay never sees plaintext, passwords or signatures.
FROM alpine:3.24@sha256:be2656061b536c1883c4034790e21d0a09c5aaaf51968b89368a3c0371ea2c9a

RUN apk add --no-cache socat

USER 10001:10001

# The upstream is fixed on purpose: this container can reach one host:port only.
# docker-compose.yml runs the image twice, the second time for ws.roboxchange.com.
# While payments are off nothing connects to it, so it just idles.
ENTRYPOINT ["socat", "-d", "TCP-LISTEN:8443,fork,reuseaddr,max-children=16", "TCP:auth.robokassa.ru:443,connect-timeout=10"]
