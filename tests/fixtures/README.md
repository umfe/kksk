# CFST Test Fixtures

`cfst-cli.cjs` replaces TCP and HTTPS transports only in child-process tests.
It never runs in the shipped CLI.

`cfst-cert.pem` and `cfst-key.pem` are a self-signed local test certificate and
its test-only private key for the reserved `download.invalid` hostname. They are
not production credentials. The certificate is trusted only by the HTTPS test
child process using `NODE_EXTRA_CA_CERTS`. The fixtures are excluded from the npm
package by the package's `files` list.
