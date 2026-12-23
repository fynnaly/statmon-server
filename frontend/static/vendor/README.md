# Vendored libraries

## Chart.js

- File: `chart.umd.min.js`
- Version: 4.6.3
- License: MIT, header preserved in the file
- Source: https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js
- SHA-256: `aa7281a46b2bee72d57d87f710ff7d4e085b6c44681b0eb79556dd2513c96ea8`
- Size: 222343 bytes

Vendored instead of loaded from a CDN so the console keeps working with no
network dependency beyond the node itself. It is loaded lazily by
`static/js/components/metric-chart.js` only on pages that draw charts.

To update: download the new pinned release, verify its checksum, replace the
file, and update the version, size, and hash above in the same commit.
