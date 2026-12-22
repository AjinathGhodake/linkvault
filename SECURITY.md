# Security policy

Please report vulnerabilities privately through **Security → Report a vulnerability** on this repository, not in a public issue. This is a small project maintained in spare time, so replies are best-effort.

Only the latest release gets fixes.

## Known limitations

- Login tokens do not expire. Changing your password signs out other devices.
- Opening a `/?url=…` link while signed in saves that link without asking.
- The password-guess limit counts by connecting address and is kept in memory. Behind a reverse proxy all clients share one address, so limit there too.
- Images are served without sign-in under random, unguessable IDs.
