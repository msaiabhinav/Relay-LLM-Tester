# Security

## Credentials

- Configure OpenRouter credentials in `.env.local`, which is ignored by Git.
- The example environment file contains only empty placeholders.
- API keys are read by server-side inference code. Do not prefix them with `NEXT_PUBLIC_`.
- Do not publish real credentials, request dumps containing sensitive prompts, or local environment files.

## Deployment boundary

Relay is intended for local experimentation. Do not expose an instance configured with private API keys to untrusted users without implementing authentication, authorization, prompt size limits, rate limits, bounded retries, and spending controls.

A public repository exposes source code, not a running service. The application sends selected prompts to OpenRouter and its providers; do not submit confidential content unless appropriate safeguards are in place.

## Reporting

If a credential is exposed, revoke or rotate it through the provider immediately. Removing it from the current Git tree alone does not remove it from prior commits.
