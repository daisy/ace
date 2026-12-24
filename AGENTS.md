# AGENTS.md

The documentation is for Ai coding harnesses and LLM brains, but also for humans!

## Project description

This software project is a NodeJS command line tool written in TypeScript and compiled to Javascript.

NodeJS 22+ and NPM 11+ are required to work on this project.

The tool is called "Ace", otherwise known as "Ace by Daisy" (a reference to the DAISY Consortium which is the organisation that created and is maintaining this project), or internally known as "Ace CLI" (Command Line Interface).

In addition to this CLI there is a GUI (Graphical User Interface). The GUI project is located in a separate GitHub repository. The application is formally known as "Ace App by Daisy", and internally known as "Ace GUI".

Both Ace CLI and GUI provide a core function: they evaluate the accessibility of EPUB publications by checking their OPF XML package files (metadata, etc.), and by analysing the (X)HTML documents in their ebook spine. The document analysis is performed by a third-party library called Axe (an open-source product created and maintained by Deque Labs).

This GUI is built with the Electron application framework (i.e. the frontend is made with HTML, CSS, Javascript, etc., and the backend is NodeJS).

Internally the core Ace component that powers the CLI is also based on Electron, but it is used in a headless fashion to render HTML and XHTML documents inside hidden webviews. The documents do not need to be visible to the end-user, instead they are evaluated in rapid succession and in parallel, by Ace.

Ace's responsibility is to orchestrate Axe instances inside a pool of Chromium renderers (Axe itself is a Javascript standalone program that runs inside the individual spawned webviews). Ace is also responsible for aggregating results, in order to produce a final report that includes both document-level and publication-level accessibility violations graded on a severity scale.

Ace generates machine-readable JSON data as well as a human-readable HTML report.

Note that Puppeteer is a secondary Chromium instrumentation tool that is used in this project. By default, only the Electron "runner" is used, but a Puppeteer "runner" remains available for legacy reasons in Ace CLI (Ace GUI **only** uses Electron, it is not capable of driving Puppeteer).

## How to install software dependencies, SBOM (Software Bill Of Materials)

This project uses NPM (not PNPM, not Bun, not Yarn, etc.).

A convenient script in `./package.json` is available to perform both install and post-install steps: `npm run npmi:dev` (or `npm run npmi:prod` to skip `devDependencies`).

- Read the ["sfw" skill](./.agents/skills/sfw/SKILL.md) (Socket Security Firewall to safely install dependencies from the NPM package supply chain).
- Read the ["taze" skill](./.agents/skills/taze/SKILL.md) (Taze to check for updates and apply them selectively once approved for the package lockfile).
- Read the ["npx" skill](./.agents/skills/npx/SKILL.md) (NPM "exec" to safely run arbitrary code from the NPM registry, as part of this project's approved dependencies).

Implementation details (useful for troubleshooting):

This is a monorepo, there is a common `./package.json` (and associated `./package-lock.json`) inside the root working directory, and there are multiple software packages in the `./packages/` subfolder, each with their own independent `./package.json` (but no separate `./package-lock.json`). All the package dependencies are hoisted to the root working directory `./node_modules` folder, and each package from the `./packages/` subfolder is itself referenced via symbolic links across the entire project.

If the `./node_modules` folder does not exist, project dependencies can be installed by calling the shell command `sfw npm install --ignore-scripts --min-release-age=3 --allow-git=root --foreground-scripts`. Change the CLI argument `install` to `ci` in order to strictly respect an existing NPM lockfile, as opposed to the `install` variant which may update the `./package-lock.json` if there are available minor version bumps (compatible as per semantic versioning rules).

Note that running `npm install` inside a package folder is safe, because `npm` walks up to the workspace root automatically. Dependencies can be added to specific monorepo packages using the `-w` command line argument. For example: `sfw npm install --ignore-scripts --min-release-age=3 --allow-git=root --foreground-scripts --save-dev PACKAGE_NAME -w @daisy/puppeteer-utils`

- For Electron, because of `ignore-scripts` and in case of lack of `allow-scripts` (`npm install-scripts approve [electron|puppeteer]` + `npm install-scripts list`), the `postinstall` script must be called manually: `cd ./node_modules/electron/ && npm run postinstall && cd ../../`. In modern Electron versions, the `postinstall` script is actually no longer available, as the NPM ecosystem is moving away from automatic NPM lifecycle hook scripts. Instead, there is now a `./node_modules/electron/install.js` script that can be invoked manually with `node`, or will be invoked automatically on first Electron launch.

- For Puppeteer, similar story: `cd ./node_modules/puppeteer/ && npm run postinstall && cd ../../` (or `node ./node_modules/puppeteer/install.mjs`), but make sure that the environment variables `PUPPETEER_EXECUTABLE_PATH` and `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD` are not set. TROUBLESHOOTING TIPS: `rm -rf "$HOME/.cache/puppeteer/" && rm -rf chrome/ && npm exec --no --offline -- puppeteer browsers install chrome` ... or `DEBUG=* NODE_DEBUG="puppeteer:browsers:*" npm exec --no --offline --  @puppeteer/browsers install chrome` followed by `npm exec --no --offline -- @puppeteer/browsers list` then `export CHROME_BIN="/PATH/TO/CHROME_EXE"` or `export PUPPETEER_EXECUTABLE_PATH="/PATH/TO/CHROME_EXE"`.

## How to build and run the software

- To run any `./packages/**/src/*.ts` TypeScript program, simply invoke the `node` executable (the `--experimental-strip-types` command line argument is not needed with modern NodeJS).
- The TypeScript compilation can be performed with the shell command `npm run build-tsrs` (the new Rust TypeScript v7 compiler) or `npm run build-ts7` (the original Go v7 implementation) or `npm run build-ts6` (the original Javascript slow implementation). These commands transpile source code from `./packages/**/src/**/*.ts` to `./packages/out/src/**/*.js` (and copy some artifacts too, if needed).
- The Javascript file tree inside the `./out/` folder matches the TypeScript file hierarchy inside the `./src/` directory (the Javascript output folder also contains the generated TypeScript type definitions and sourcemaps). Once compilation succeeds, the Javascript program can be run with the shell command `node ./packages/**/out/src/*.js` in any specific monorepo package.
- The command `npm run clean` deletes all the `./out/` Javascript folders inside the `./packages/` directory.
- Compilation of a single package is possible using the `-w` command line argument for `npm run build`, for example `npm run build -w @daisy/puppeteer-utils`. Same with other supported NPM scripts such as `npm run clean`.
- Invoke `source ./script/compareAxeRunners.sh /PATH/TO/EPUB` (or the `compareAxeRunners_VERBOSE.sh` variant) to execute Ace CLI and compare the output of the Electron and Puppeteer runners.
- The script `./scripts/gen-js.sh` generates normalized Javascript files in `./packages/**/gen-js/` sufolders, based on the Javascript files created by the TypeScript compiler (i.e. `./packages/out/src/**/*.js` files). Ignore the "gen-js" Javascript files, they are used in another experimental project, they are irrelevant here, and sometimes they are out of date.

## How to format and lint the source code

- Format the source code with the shell command `npm run fmt` (only check without modifying files with `npm run fmt:check`).
- Lint the source code with the shell command `npm run lint` (fix issues automatically with `npm run lint:fix`).

Internally, linting is performed with `oxlint` connected to the type-aware Go or Rust implementations of the Typescript compiler.

- To format or lint individual files as opposed to the entire codebase, use the command `npm exec --no --offline -- [oxfmt|oxlint] FILEPATH && echo "[Formatting|Linting] success."` (note the added `echo` to make sure that in addition to exit code zero, the command signals its success with a text message).

## Codebase organisation

The Typescript source tree is located in the `./src` directory of each package in this monorep.

You must ignore the `./.git/` directories inside the current working directory, unless explicitly instructed by the user to do so.

You are not allowed to read or write files outside the project folder. Your read/write access to the filesystem is strictly limited to the current working folder, and the operating system's temporary directory.

Code styling rules are checked by linting tools executed during a build. The deterministic ESLINT ruleset is combined with a few project-specific ad-hoc checks, for example to flag incorrect usage of `import { xxx } from "src/**/*"` statements instead of `import { xxx } from "readium-desktop/**/*"` Your role is to help remediate reported linting issues, and to apply additional constraints not already expressed via linting:

- Do not introduce unnecessary single-use function wrappers when the code could be inlined instead.
- Avoid writing small trivial tests, focus your tokens on tricky edge cases.
- Refrain from over-commenting when the source code is already sufficiently expressive.
- Prefer `undefined` over `null` for absent optional values when the existing type or runtime contract allows it (note that the TypeScript compiler settings currently do not enforce `strictNullChecks`).

To learn how to organise additional project folders in order to work on features and fixes inside separate worktrees / branches, read the ["git" skill](./.agents/skills/git/SKILL.md).

## Localization / internationalization

TODO.

- Read the ["localize" skill](./.agents/skills/localize/SKILL.md)
- Read the ["weblate" skill](./.agents/skills/weblate/SKILL.md)

## Testing

TODO.

- `npm run test` is not working yet.
