# Deploy on Vercel (separate project, not the NestJS backend)

1. Vercel: New Project, import the repo, set **Root Directory = ai-layer (or leave empty if the repo contains only the ai-layer files)**. Framework: Other.
2. Environment Variables (Production): `AI_SERVICE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, optional `GEMINI_BACKUP_MODEL`.
   Do NOT set `DEMO_FIXTURES` or `MOCK_SCAN`.
3. Deploy. `vercel.json` already sets region bom1 (Mumbai), a 60 s function limit, and the paths `/healthz`, `/v1/recommendations`.
4. Test: `check-remote.bat https://<project>.vercel.app <AI_SERVICE_KEY>` (expect 200/200/401/401/200 only with DEMO_FIXTURES; with real search expect 200 or 502 UPSTREAM_SEARCH_FAILED).

Limits on Vercel (serverless): the rate limit and same-request_id cache live in memory per running instance, so they are best-effort, not strict.
If the plan's function time limit is below ~30 s, long scans can be cut off. Not tested on Vercel from here (no network): first deploy needs the check above.
