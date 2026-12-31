---
name: deploy-sop
description: >-
  Standard Operating Procedure (SOP) for deploying changes in mikhmon-node.
  Always apply this skill before committing, pushing to GitHub, or deploying to
  the production VPS (31.59.119.176).
---

# Deployment & Push SOP (`mikhmon-node`)

Follow these rules strictly on every code or configuration change:

1. **Local only by default.** Edit files and verify syntax/behavior locally only.
2. **Wait for explicit push instruction for GitHub.**
   - Do NOT run `git push` until the user explicitly writes **`push to github`**.
3. **Wait for explicit deploy instruction for VPS Prod.**
   - Do NOT run `git pull`, `pm2 restart`, or modify files on the production VPS (`adminuser@31.59.119.176`) until the user explicitly writes **`push to VPS Prod`**.
4. **Update timestamp on every release.**
   - The login page displays `Updated DD MMM YYYY HH:MM:SS WIB` sourced from the latest Git commit timestamp via `GET /api/health` (`updatedAtWib`).
   - After every approved deploy to VPS Prod, verify `/api/health` returns the new `updatedAtWib` and status `"ok"`.
5. **VPS Production Reference**
   - Host: `adminuser@31.59.119.176`
   - App path: `/home/adminuser/mikhmon-node`
   - Runtime: Node.js & PM2 in `~/.local/node/bin` (`mikhmon-node`, fork mode, 1 instance, `HOST=127.0.0.1`, `PORT=3000`, `TRUST_PROXY=1`)
   - Reverse proxy: Nginx on port `80` → `http://127.0.0.1:3000`
