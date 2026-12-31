# Company logos

These locally bundled SVGs identify companies mentioned in historical interview reports. They are not sponsor or endorsement marks. `CompanyAvatar` keeps the original artwork on a white tile so both monochrome and multicolor logos remain legible in either application theme; surrounding UI supplies the accessible company name.

[sources.json](sources.json) records each asset's exact upstream revision, source and local SHA-256 checksums, and any changes. The sources are [SVG Logos](https://github.com/gilbarbara/logos/tree/a5b65275e761a8347a99eded1101c6b130a06e52) (11 assets), [Simple Icons 11.15.0](https://github.com/simple-icons/simple-icons/tree/0af835e2949a9222965522780e5e0810d3c53382) (Amazon and Uber), and [UX Aspects](https://github.com/UXAspects/UXAspects/tree/562e22f2ffa7e76e8b80632fa0496884430dc46d) (Bloomberg). NVIDIA uses the eye symbol, Oracle uses the O contours, and Uber uses the U contour from the upstream artwork, with their viewBoxes fitted to the symbols for small badges.

The repository licenses are retained in [SVG-LOGOS-LICENSE.txt](SVG-LOGOS-LICENSE.txt), [SIMPLE-ICONS-LICENSE.md](SIMPLE-ICONS-LICENSE.md), and [UX-ASPECTS-LICENSE.md](UX-ASPECTS-LICENSE.md). Company names and marks remain the property of their respective owners; these collection licenses do not grant trademark rights.

Import assets through Vite with `?url&no-inline` so production filenames are hashed and cached locally. Do not introduce a remote logo service or inline SVG markup at runtime. When updating artwork, update the corresponding source record and checksum and review it at the 20, 26, 32, and 48 pixel display sizes.
