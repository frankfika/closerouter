# Security policy

## Supported versions

CloseRouter is currently an alpha release. Security fixes are applied to the
latest alpha branch only.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting for this repository. Do
not open a public issue containing provider keys, CloseRouter keys, prompts,
responses, database contents, or exploit details.

Include the affected version, reproduction steps, expected impact, and whether
the issue can expose credentials or transmit local-only content to a remote
provider.

## Deployment guidance

- Keep the default `127.0.0.1` binding unless remote access is explicitly
  required.
- Do not expose CloseRouter directly to the internet in this alpha.
- Use independent, high-entropy administrator, master-key, key-pepper, and
  bootstrap-key values.
- Keep `.env` and the SQLite database out of source control and backups that do
  not also protect the encryption key.
- Content logging is disabled by default and should remain disabled unless the
  retention and access implications are understood.
