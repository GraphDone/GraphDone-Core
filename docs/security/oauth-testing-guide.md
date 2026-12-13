# Testing the OAuth Sign-In Flows

GraphDone signs people in with Google, GitHub and LinkedIn through the server's OAuth strategies
(`packages/server/src/auth/oauth-strategies.ts`, callback in `packages/server/src/auth/oauth-callback.ts`).
This page says which parts are tested automatically, which are not, and how to check a provider by hand.

## What is tested automatically

| Test | What it checks | Run it |
| --- | --- | --- |
| `packages/server/tests/oauth-identity.test.ts` | Linking a provider identity to an account, and refusing unsafe links | `npm test -w @graphdone/server` |
| `packages/server/tests/oauth-profiles.test.ts` | Reading provider profiles, trusting only a verified provider email | same |
| `packages/server/tests/oauth-strategies.test.ts` | Start-up fails when a provider is only partly configured | same |
| `tests/e2e/admin/oauth-provider-config.spec.ts` | The admin panel's OAuth Providers tab: the three providers, enable toggles, client ID and secret inputs, callback URLs, saving | `npx playwright test tests/e2e/admin/oauth-provider-config.spec.ts` |

The identity rules these tests hold the server to are in [OAUTH_IDENTITY.md](../quality/OAUTH_IDENTITY.md).

## What is not automated

No test runs a full round trip with a provider, real or mocked: authorize, callback, token exchange, profile
fetch and the signed-in page. A change to that path needs the manual check below with each provider it touches.

## Checking a provider by hand

1. Create a test OAuth app with the provider and set its callback URL to the one the admin panel shows for it.
   [The setup guide](oauth-setup-guide.md) lists the credentials and environment variables.
2. Start GraphDone, enable the provider in the admin panel, and enter the client ID and secret.
3. Sign in with the provider from the sign-in page.
4. Check that the account was created, or linked to the existing account with the same verified email.
5. Sign out, sign in again, and check that you reach the same account.

## Troubleshooting

| Message or symptom | Cause | Fix |
| --- | --- | --- |
| `Google OAuth client secret required` (or GitHub, LinkedIn) at start-up | The provider has a client ID but no secret | Set both, or neither |
| `Verified provider email required; use an existing sign-in method` | The provider account's email is not verified, or not shared | Verify the email with the provider and make it visible, or sign in another way |
| `OAuth account linking requires a persistent authentication database` | The auth database is in memory, not in a file | Point the auth database at a file |
| The provider reports a redirect URI mismatch | The app's callback URL differs from GraphDone's | Copy the callback URL exactly, including `https` and any trailing slash |
| LinkedIn refuses more test users | A LinkedIn app in development mode allows 100 users | Submit the app for LinkedIn's verification |

## Links

- [How OAuth is implemented](oauth-implementation.md) and [how to set it up](oauth-setup-guide.md)
- Google: [OAuth 2.0](https://developers.google.com/identity/protocols/oauth2), [credentials console](https://console.cloud.google.com/apis/credentials)
- GitHub: [OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps), [scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), [developer settings](https://github.com/settings/developers)
- LinkedIn: [Sign in with LinkedIn (OpenID Connect)](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2), [developer apps](https://www.linkedin.com/developers/apps)

Up: [Security docs](README.md)
