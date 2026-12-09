# Test fixtures

`test-cert.pem` and `test-key.pem` are a self-signed certificate for `secure.example` and its key.
They exist only so tests can run a local TLS server. The key protects nothing.

Regenerate with:

```
openssl req -x509 -newkey rsa:2048 -nodes -keyout test-key.pem -out test-cert.pem -days 36500 -subj "/CN=secure.example" -addext "subjectAltName=DNS:secure.example"
```
