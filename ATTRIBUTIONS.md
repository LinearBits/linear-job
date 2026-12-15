# Third-party notices

Copyright (C) 2026 Ahmed Abdelmaaboud. Linear Bits LLC operates Linear Jobs. The [application](LICENSE-MAP.md#application-code) uses [BUSL-1.1](LICENSE). Preserve [Canvas terms](LICENSE-CANVAS.md), [earlier grants](LICENSE-MAP.md#earlier-grants) and the applicable [notices](NOTICE). Third-party code and documents keep their own license terms. Linear Jobs is not affiliated with, endorsed by, or sponsored by any government agency or job board.

## Work Search forms

Job Companion can fill blank state-agency PDF work-search forms. Those templates are maintained privately and are omitted from this repository pending confirmation of their redistribution terms. Without them, Job Companion offers a generic PDF log and CSV export. Source URLs are recorded in [`stateRegistry.ts`](web/apps/jobs/shell/hub/workSearch/stateRegistry.ts) and, for the Tennessee form, in [`state-work-search-research.json`](web/apps/jobs/shell/hub/workSearch/research/state-work-search-research.json).

## Dependencies

npm and Go dependencies keep the licenses recorded in their package metadata and shipped with their sources.

## Location services

The default [forward geocoder](backend/jobs/ingest/geocoder_config.go) uses [Open-Meteo](https://open-meteo.com/en/docs/geocoding-api) location data based on [GeoNames](https://www.geonames.org/). Jobs selects matching places and reformats results for location search. Open-Meteo supplies data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Preserve attribution and identify changes when reusing the data. The [free API terms](https://open-meteo.com/en/terms) limit service access to noncommercial use.

When configured, the [reverse geocoder](backend/jobs/geo_handler.go) resolves coordinates through BigDataCloud’s [server API](https://www.bigdatacloud.com/docs/reverse-geocoding/reverse-geocode-to-city-api). Use an account authorized for that service. BigDataCloud’s [free client endpoint](https://www.bigdatacloud.com/docs/free-api/free-reverse-geocode-to-city-api) prohibits proxying. See [location settings](README.md#location-services) for credentials and the coordinates-only fallback.
