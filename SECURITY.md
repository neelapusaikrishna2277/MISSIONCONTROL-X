# Security Notes

This is a local demo/MVP, not a hardened multi-user service.

- Keep `GEMINI_API_KEY` only in the server environment; never place it in `public/`.
- Do not commit `.env`, database files, user data or secrets.
- CORS uses an allow-list configured by `CORS_ORIGINS`; CORS is not authentication.
- There is no login, user identity, workspace isolation or authorization. Do not expose this server to the public internet or store sensitive information.
- The demo operation is a bounded in-memory report operation; no arbitrary shell or code execution is provided.
- Mission objectives and provider responses are untrusted input. The text heuristic is not a comprehensive prompt-injection defense.
- Gemini output is structurally validated, but the verifier does not prove factual correctness.
- Before any public deployment, implement authentication, authorization, rate limiting, secure session handling, CSRF protections where applicable, production logging/monitoring, secret management and a security review.
