# Matomo stack

Self-hosted multi-site Matomo 5.5+ analytics (`matomo:5-apache` on `0.0.0.0:8600`, `mariadb:11.4` internal only, compose project `matomo`).

- **LAN URL:** `http://192.168.1.10:8600`
- **Public URL:** `https://stats.zakariafadli.com`
  - Dashboard (`/`, `/index.php`) is behind Cloudflare Access (`Matomo` app).
  - Tracking endpoints (`/matomo.js`, `/matomo.php`) are bypassed (`Matomo tracker` app).
- **Credentials:** stored in the git-crypted `.env` file (`MARIADB_*`, `MATOMO_SUPERUSER_*`).

## Quick start

```bash
make -C services/matomo install  # check docker/compose, validate, pull images
make -C services/matomo start    # start containers and install backup/archive timers
make -C services/matomo status   # container and timer status
make -C services/matomo logs     # tail container logs
make -C services/matomo verify   # assert containers are running and healthy
make -C services/matomo backup   # run an immediate MariaDB dump
make -C services/matomo archive  # run console core:archive
make -C services/matomo upgrade  # pull, recreate changed containers, core:update --yes, verify
make -C services/matomo stop     # stop containers and remove timers
make -C services/matomo test     # run offline tests
```

## Backups & restore

- **Automated backup:** `matomo-backup.timer` runs `make -C services/matomo backup` nightly.
- **Output:** `services/matomo/backups/matomo-YYYY-MM-DD.sql.gz` (git-ignored), dumped via `mariadb-dump --single-transaction`.
- **Retention:** dumps older than 14 days are pruned only after a dump succeeds. Each run appends `[OK] <date> <file> <size>` or `FAILED <date> <reason>` to `services/matomo/backup.log`.

To restore from a dump:

```bash
set -a; . services/matomo/.env; set +a
gunzip -c services/matomo/backups/matomo-YYYY-MM-DD.sql.gz \
  | docker compose -p matomo -f services/matomo/docker-compose.yml exec -T db \
    mariadb -u "$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"
```

## Matomo configuration & CNIL settings

### Tunnel, updates & archiving (`config/config.ini.php`)

- `trusted_hosts[]`: `192.168.1.10:8600`, `stats.zakariafadli.com`
- `proxy_client_headers[]`: `HTTP_CF_CONNECTING_IP` (preserves real visitor IP behind `cloudflared`)
- `assume_secure_protocol = 1`
- `enable_auto_update = 0` (updates come from `make upgrade` pulling `matomo:5-apache` + `console core:update --yes`)
- `enable_browser_archiving_triggering = 0` and `browser_archiving_disabled_enforce = 1` (reports are archived hourly by `matomo-archive.timer` running `console core:archive`)
- **Geolocation:** GeoIP2 (`geoip2php`) with DB-IP City Lite (`geoip2.updater_period = month`)

### CNIL consent-exempt settings

Configured in Matomo (`PrivacyManager` / `matomo_option`):

- **IP anonymisation:** 2 bytes masked (`PrivacyManager.ipAddressMaskLength = 2`, `PrivacyManager.ipAnonymizerEnabled = 1`), and anonymised IP used for visit enrichment (`PrivacyManager.useAnonymizedIpForVisitEnrichment = 1`).
- **No User ID:** `setUserId` is not used.
- **No cross-site / cross-domain tracking.**
- **No ecommerce tracking.**
- **No heatmaps or session recording.**
- **Cookie lifetime:** tracking cookies capped at 13 months.
- **Data retention:** raw visit logs older than 13 months (395 days) are deleted on schedule (`delete_logs_enable = 1`, `delete_logs_older_than = 395`); aggregated reports are never deleted (`delete_reports_enable = 0`).

### Self-contained opt-out snippet

Matomo 5's self-contained opt-out runs purely in the browser (no request back to `stats.zakariafadli.com`, so Cloudflare Access does not block it). Embed this on each site's privacy page:

```html
<div id="matomo-opt-out"></div>
<script>
  var settings = {"showIntro":true,"divId":"matomo-opt-out","useSecureCookies":true,"cookiePath":null,"cookieDomain":null,"cookieSameSite":"Lax","OptOutComplete":"Opt-out complete; your visits to this website will not be recorded by the Web Analytics tool.","OptOutCompleteBis":"Note that if you clear your cookies, delete the opt-out cookie, or if you change computers or Web browsers, you will need to perform the opt-out procedure again.","YouMayOptOut2":"You may choose to prevent this website from aggregating and analyzing the actions you take here.","YouMayOptOut3":"Doing so will protect your privacy, but will also prevent the owner from learning from your actions and creating a better experience for you and other users.","OptOutErrorNoCookies":"The tracking opt-out feature requires cookies to be enabled.","OptOutErrorNotHttps":"The tracking opt-out feature may not work because this site was not loaded over HTTPS. Please reload the page to check if your opt out status changed.","YouAreNotOptedOut":"You are not opted out.","UncheckToOptOut":"Uncheck this box to opt-out.","YouAreOptedOut":"You are currently opted out.","CheckToOptIn":"Check this box to opt-in."};
  document.addEventListener('DOMContentLoaded', function() {
    window.MatomoConsent.init(settings.useSecureCookies, settings.cookiePath, settings.cookieDomain, settings.cookieSameSite);
    showContent(window.MatomoConsent.hasConsent());
  });
  function showContent(consent, errorMessage = null, useTracker = false) {
    var errorBlock = '<p style="color: red; font-weight: bold;">';
    var div = document.getElementById(settings.divId);
    if (!div) return;
    if (!navigator || !navigator.cookieEnabled) {
      div.innerHTML = errorBlock + settings.OptOutErrorNoCookies + '</p>';
      return;
    }
    if (errorMessage !== null) {
      div.innerHTML = errorBlock + errorMessage + '</p>';
      return;
    }
    var content = '';
    if (location.protocol !== 'https:') {
      content += errorBlock + settings.OptOutErrorNotHttps + '</p>';
    }
    if (consent) {
      if (settings.showIntro) content += '<p>' + settings.YouMayOptOut2 + ' ' + settings.YouMayOptOut3 + '</p>';
      content += '<input id="trackVisits" type="checkbox" checked="checked" />';
      content += '<label for="trackVisits"><strong><span>' + settings.YouAreNotOptedOut + ' ' + settings.UncheckToOptOut + '</span></strong></label>';
    } else {
      if (settings.showIntro) content += '<p>' + settings.OptOutComplete + ' ' + settings.OptOutCompleteBis + '</p>';
      content += '<input id="trackVisits" type="checkbox" />';
      content += '<label for="trackVisits"><strong><span>' + settings.YouAreOptedOut + ' ' + settings.CheckToOptIn + '</span></strong></label>';
    }
    div.innerHTML = content;
    var tV = document.getElementById('trackVisits');
    if (consent) {
      tV.addEventListener("click", function () {
        if (useTracker) { _paq.push(['optUserOut']); showContent(false, null, true); }
        else { window.MatomoConsent.consentRevoked(); showContent(false); }
      });
    } else {
      tV.addEventListener("click", function () {
        if (useTracker) { _paq.push(['forgetUserOptOut']); showContent(true, null, true); }
        else { window.MatomoConsent.consentGiven(); showContent(true); }
      });
    }
  }
  window.MatomoConsent = {
    cookiesDisabled: (!navigator || !navigator.cookieEnabled),
    CONSENT_COOKIE_NAME: 'mtm_consent', CONSENT_REMOVED_COOKIE_NAME: 'mtm_consent_removed',
    cookieIsSecure: false, useSecureCookies: true, cookiePath: '', cookieDomain: '', cookieSameSite: 'Lax',
    init: function(useSecureCookies, cookiePath, cookieDomain, cookieSameSite) {
      this.useSecureCookies = useSecureCookies; this.cookiePath = cookiePath;
      this.cookieDomain = cookieDomain; this.cookieSameSite = cookieSameSite;
      if (useSecureCookies && location.protocol === 'https:') this.cookieIsSecure = true;
    },
    hasConsent: function() {
      var consentCookie = this.getCookie(this.CONSENT_COOKIE_NAME);
      var removedCookie = this.getCookie(this.CONSENT_REMOVED_COOKIE_NAME);
      if (!consentCookie && !removedCookie) return true;
      if (removedCookie && consentCookie) { this.setCookie(this.CONSENT_COOKIE_NAME, '', -129600000); return false; }
      return (consentCookie || consentCookie !== 0);
    },
    consentGiven: function() {
      this.setCookie(this.CONSENT_REMOVED_COOKIE_NAME, '', -129600000);
      this.setCookie(this.CONSENT_COOKIE_NAME, new Date().getTime(), 946080000000);
    },
    consentRevoked: function() {
      this.setCookie(this.CONSENT_COOKIE_NAME, '', -129600000);
      this.setCookie(this.CONSENT_REMOVED_COOKIE_NAME, new Date().getTime(), 946080000000);
    },
    getCookie: function(cookieName) {
      var m = new RegExp('(^|;)[ ]*' + cookieName + '=([^;]*)').exec(document.cookie);
      return m ? window.decodeURIComponent(m[2]) : 0;
    },
    setCookie: function(cookieName, value, msToExpire) {
      var d = new Date(); d.setTime((new Date().getTime()) + msToExpire);
      document.cookie = cookieName + '=' + window.encodeURIComponent(value) +
        (msToExpire ? ';expires=' + d.toGMTString() : '') +
        ';path=' + (this.cookiePath || '/') +
        (this.cookieDomain ? ';domain=' + this.cookieDomain : '') +
        (this.cookieIsSecure ? ';secure' : '') + ';SameSite=' + this.cookieSameSite;
    }
  };
</script>
```

## Sites

| Site | Site ID | Main URL | Timezone | Currency |
|---|---|---|---|---|
| `sbksocial.com` | `1` | `https://sbksocial.com` | `Europe/Paris` | `EUR` |

## Add a new site

1. **Create the site in Matomo** (either in the UI under **Administration → Websites → Manage → Add a new measurable**, or via the API):
   ```bash
   set -a; . services/matomo/.env; set +a
   curl -sS -X POST "http://192.168.1.10:8600/index.php" \
     -d "module=API&method=SitesManager.addSite&format=JSON" \
     -d "token_auth=$MATOMO_SUPERUSER_TOKEN_AUTH" \
     -d "siteName=example.com&urls[]=https://example.com&timezone=Europe/Paris&currency=EUR"
   ```
2. **Copy the tracking snippet** (replace `<SITE_ID>` with the new site ID) and keep CNIL-exempt rules intact (do **not** call `setUserId`, cross-domain linking, ecommerce, or heatmaps):
   ```html
   <!-- Matomo -->
   <script>
     var _paq = window._paq = window._paq || [];
     _paq.push(['trackPageView']);
     _paq.push(['enableLinkTracking']);
     (function() {
       var u="//stats.zakariafadli.com/";
       _paq.push(['setTrackerUrl', u+'matomo.php']);
       _paq.push(['setSiteId', '<SITE_ID>']);
       var d=document, g=d.createElement('script'), s=d.getElementsByTagName('script')[0];
       g.async=true; g.src=u+'matomo.js'; s.parentNode.insertBefore(g,s);
     })();
   </script>
   <!-- End Matomo Code -->
   ```
3. **Wire it into the app repo** (one app ticket per repo):
   - **`lacommu`:** add the per-community Matomo config (`trackerUrl` + `siteId`) next to `webAnalyticsToken` in the community config and load `matomo.js` only on the production host.
   - **Privacy page:** include the self-contained opt-out snippet above on the site's privacy page.
4. **Ad blockers:** some browser extensions and ad blockers block `matomo.js` or `matomo.php` by name. This is accepted; no custom proxy or filename obfuscation is used.

## AI Crawl Control (view-only)

Checked on 2026-12-17 across all zones on Cloudflare account `b0c1519f0f5c67ab7be966573e02153e` using a temporary `homelab-ai-crawl-check` token (`Zone Read` + `Analytics Read`, home-IP limited, deleted immediately after):

| Zone | Plan | `bot_management` API | 24h AI Crawlers (`httpRequestsAdaptiveGroups`) | Dashboard |
|---|---|---|---|---|
| `farahlycee.com` | Free Website | `403` (not accessible with `Zone Read` + `Analytics Read` on Free plan; no settings changed) | **2 requests**: `OAI-SearchBot/1.4` (1), `GPTBot/1.4` (1) | [AI Crawl Control](https://dash.cloudflare.com/b0c1519f0f5c67ab7be966573e02153e/farahlycee.com/ai-crawl-control) |
| `sbksocial.com` | Free Website | `403` (same) | **135 requests**: `GPTBot/1.4` (49), `OAI-SearchBot/1.4` (39, incl. 3 `robots.txt`), `Applebot/0.1` (35), `Amazonbot/0.1` (7), `PerplexityBot/1.0` (2), `OAI-SearchBot/1.0` (2), `ChatGPT-User/1.0` (1) | [AI Crawl Control](https://dash.cloudflare.com/b0c1519f0f5c67ab7be966573e02153e/sbksocial.com/ai-crawl-control) |
| `zakariafadli.com` | Free Website | `403` (same) | **1,260 requests**: `Claude-User` (1214), `Applebot/0.1` (28), `PerplexityBot/1.0` (5), `OAI-SearchBot/1.4` `robots.txt` (4), `GPTBot/1.4` (4), `Amazonbot/0.1` (3), `OAI-SearchBot/1.0` (2) | [AI Crawl Control](https://dash.cloudflare.com/b0c1519f0f5c67ab7be966573e02153e/zakariafadli.com/ai-crawl-control) |
