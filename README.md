# Football Elite

Download page and installers for Football Elite, a desktop app for fantasy football analysis (Premier League and La Liga).

- Download page: https://akash2002.github.io/football-elite/
- Installers: [Releases](https://github.com/Akash2002/football-elite/releases/latest)

The page is a single `index.html`. It reads the latest release from the GitHub API, so a new release updates the links, sizes and checksums on the page.

## Builds

The app's source is in a private repository. Every push to its `main` branch pushes a `build-<commit>` tag here, and `.github/workflows/build.yml` builds that commit on macOS and Windows and publishes the installers as the release for the app's version. Pushing again with the same version replaces that release's files; a new version in the app's `package.json` makes a new release. The workflow can also be run by hand from the Actions tab.

Football Elite is an independent project and is not affiliated with the Premier League, LaLiga or their fantasy games.
