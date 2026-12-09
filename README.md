# Football Elite

Download page and installers for Football Elite, a desktop app for fantasy football analysis for the Premier League.

- Download page: https://akash2002.github.io/football-elite/
- Installers: [Releases](https://github.com/Akash2002/football-elite/releases/latest)

The page is a single `index.html`. It reads the latest release from the GitHub API, so a new release updates the links, sizes and checksums on the page.

## Web version

https://akash2002.github.io/football-elite/app/ is the same app built for the browser. A web page cannot call the public data sources itself, so `.github/workflows/pages.yml` copies them into `/data` about every half hour (`scripts/mirror-data.mjs`) and publishes the page, the web app and that copy together. The web app is built from the same source commit as the latest release. Draft and automatic updates are desktop-only.

## Builds

The app's source is in a private repository. Every push to its `main` branch pushes a `build-<commit>` tag here, and `.github/workflows/build.yml` builds that commit on macOS and Windows and publishes the installers as the release for the app's version. Pushing again with the same version replaces that release's files; a new version in the app's `package.json` makes a new release. The workflow can also be run by hand from the Actions tab.

Each release also carries `latest.json` (version, source commit, build time, recent changes and the SHA-256 of every file) and a `.zip` of each Mac build. The app's Settings page reads `latest.json` to check for updates, and verifies what it downloads against those checksums before installing.

Football Elite is an independent project and is not affiliated with the Premier League or Fantasy Premier League.
