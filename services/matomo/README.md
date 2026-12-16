# Matomo stack

Self-hosted multi-site Matomo 5.5+ analytics (`matomo:5-apache` on `0.0.0.0:8600`, `mariadb:11.4` internal only).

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
```

_(Full configuration, CNIL settings, self-contained opt-out snippet, "Add a new site" guide, and AI Crawl Control findings will be populated after live provisioning.)_
