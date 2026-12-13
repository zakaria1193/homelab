Read [AGENTS.md](AGENTS.md). It holds the rules; this file only points at it.

## Browser automation

Always use the `playwright` (headless) or `playwright-headful` MCP for browser automation, UI checks, and screenshots. For local services, hit `http://localhost:<port>` rather than Cloudflare Access tunnel URLs.

Do **not** use `claude-in-chrome` unless you specifically need the user's already logged-in browser session (e.g., an external auth/Cloudflare Access wall with no local equivalent). Using `claude-in-chrome` requires a manual validation gate: get the user's explicit approval once, before starting the `claude-in-chrome` task, describing what you're about to do (site, account, goal). That single approval covers the ordinary actions of that task (navigating, clicking, typing) — do not re-ask before each individual click or keystroke. Ask again mid-task only if the task's scope changes (a different site/account, or an action beyond what was approved, e.g. a payment, a delete, a credential entry).

