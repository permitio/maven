# Security policy

## Reporting a problem

Report these in private, not in a public pull request:

- a file on `https://maven.permit.io` that looks wrong or was tampered with, or a way around the
  checks of this repository: [report it here][maven]
- a vulnerability in the SDK itself: [report it in permit-java][java]

If a form is unavailable, write to <support@permit.io>. Name the version and the file, and add its
SHA-256 if you can. Leave API keys and customer data out of the report.

The maintainers answer a report within 7 days. They confirm the impact in private, and publish a fix
or an advisory within 90 days of the report. They agree on the date with you. Please keep the
details private until then.

## What is supported

The site as `main` serves it. A published version never changes, so a fix always comes as a new
version. The [security policy of permit-java][policy] says which versions of the SDK get fixes.

## Checking a download

The release workflow of permit-java attests every file it builds and every signature, so you can
check where one comes from:

```sh
gh attestation verify permit-java-3.0.0.jar --repo permitio/permit-java
```

[maven]: https://github.com/permitio/maven/security/advisories/new
[java]: https://github.com/permitio/permit-java/security/advisories/new
[policy]: https://github.com/permitio/permit-java/security/policy
