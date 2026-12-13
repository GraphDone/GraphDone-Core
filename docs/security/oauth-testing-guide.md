# Testing the OAuth Sign-In Flows

GraphDone signs people in with Google, GitHub and LinkedIn through the server's OAuth strategies
(`packages/server/src/auth/oauth-strategies.ts`, callback in `packages/server/src/auth/oauth-callback.ts`).
This page says which parts are tested automatically, which are not, and how to check a provider by hand.

## What is tested automatically

| Test | What it checks |
| --- | --- |
| `packages/server/tests/oauth-strategies.test.ts` | For Google, GitHub and LinkedIn through Passport: the authorize redirect and its session-bound state, the callback with a stubbed token exchange and profile fetch, replay refused, malformed, failed, oversized or aborted profile responses refused, and start-up failing when a provider is only partly configured |
| `packages/server/tests/oauth-identity.test.ts` | Linking a provider identity to an account, refusing unsafe links, and the real HTTP callback handler through to the sign-in handover |
| `packages/server/tests/oauth-profiles.test.ts` | Reading provider profiles, and trusting a provider email only when it is verified and the provider is authoritative for it |
| `tests/e2e/admin/oauth-provider-config.spec.ts` | The admin panel's OAuth Providers tab shows the three providers, their toggles, client ID and secret inputs, callback URLs and a Save button |

Run the server tests with `npm test -w @graphdone/server`. The admin spec runs against a running stack with
`npx playwright test tests/e2e/admin/oauth-provider-config.spec.ts`; no CI sequence runs it. The identity rules
these tests hold the server to are in [OAUTH_IDENTITY.md](../quality/OAUTH_IDENTITY.md).

## What is not automated

No test signs in through a real provider, and none drives a browser through a provider sign-in to the signed-in
page. Check a provider by hand when you change its app settings or the sign-in page.

## Checking a provider by hand

Sign-in reads each provider from the server's environment at start-up, not from the admin panel: the panel's
OAuth tab stores values that sign-in does not use.

1. Create a test OAuth app with the provider. Set `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`
   (`GOOGLE_`, `GITHUB_` or `LINKEDIN_`) in `.env`, as [the setup guide](oauth-setup-guide.md) describes.
2. Give the app the callback URL the server uses: `<PROVIDER>_CALLBACK_URL` if you set it, otherwise the default
   in `packages/server/src/auth/oauth-strategies.ts` (`https://localhost:4128/auth/<provider>/callback` for
   Google and GitHub, `http://localhost:4127/auth/linkedin/callback` for LinkedIn).
3. Restart the server, then sign in with the provider from the sign-in page.
4. Check that the account was created, or linked to the existing account with the same verified email.
5. Sign out, sign in again, and check that you reach the same account.

## Troubleshooting

| Message or symptom | Cause | Fix |
| --- | --- | --- |
| `Google OAuth client secret required` (or GitHub, LinkedIn) at start-up | The provider has a client ID but no secret | Set both, or neither |
| `Verified provider email required; use an existing sign-in method` | The provider's email is not verified, or the provider does not vouch for it (for example a Google account with an address outside Google and no hosted domain) | Sign in with an existing method (email or password) instead |
| The provider's sign-in button is greyed out, or there are no provider buttons at all | The server started without that provider's client ID and secret (with no provider set, the buttons are hidden) | Set them in `.env` and restart the server |
| The provider reports a redirect URI mismatch | The app's callback URL differs from the one the server uses | Use the URL from step 2 exactly, including `http` or `https` and the port |

## Links

- [How OAuth is implemented](oauth-implementation.md) and [how to set it up](oauth-setup-guide.md)
- Google: [OAuth 2.0](https://developers.google.com/identity/protocols/oauth2), [credentials console](https://console.cloud.google.com/apis/credentials)
- GitHub: [OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps), [scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), [developer settings](https://github.com/settings/developers)
- LinkedIn: [Sign in with LinkedIn (OpenID Connect)](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2), [developer apps](https://www.linkedin.com/developers/apps)

Up: [Security docs](README.md)
