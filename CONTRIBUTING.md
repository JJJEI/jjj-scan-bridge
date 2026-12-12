# Contribute to JJJ Scan Bridge

Thank you for your help. This file tells you how to send a change.

## How to send a change

1. Fork this repository on GitHub: select **Fork**.
2. Clone your fork. Make a branch for one change, for example `fix-empty-feeder-message`.
3. Make the change. Keep it small: one fix or one feature in each pull request.
4. Run the checks (below). All must pass.
5. Push the branch to your fork.
6. Open a pull request to `main` of this repository. Say what changes, why, and how you tested it.
7. The maintainers review it. The workflow runs the tests on Windows and Linux. A maintainer merges it when the review and the workflow are green.

## The checks

```bash
npm test                  # all unit tests, no scanner needed (Node.js 20 or later, no packages)
```

- Test with the simulated scanner: set `"driver": "simulated"` in `config.json` (see **Try it without a scanner** in the README).
- Tell us in the pull request if you tested with a real scanner, and which model.
- Do not run `npm run test:installed` on a PC that has the bridge installed. It changes the real start at sign-in. The workflow runs it on a clean test machine.

## Rules for a change

- Plain Node.js only. Add no npm packages.
- Keep the protocol. A new field in an answer or a new ability in `features` is fine. A change that an old web app or an old bridge cannot read needs a new protocol number, and a change in JJJ ERP too: open an issue first. The README section **The contract with JJJ ERP** explains this.
- Keep Windows line ends (CRLF) in `setup.cmd`, `start-scan-bridge.cmd`, `install.ps1` and `setup/get-node.ps1`. `install.ps1` must stay plain ASCII.
- A new version: change `version` in `package.json` and `VERSION` in `core/config.mjs`, and add it to `CHANGELOG.md`. A maintainer usually does this when the change is merged.
- Put no secrets, passwords, tokens or personal data in the code, the tests, the logs or the pull request.
- Write the texts for people in short, plain sentences.

## Report a problem or ask for a feature

Open an issue on GitHub. Tell us:

1. The version of the bridge (the status page or `setup.cmd status` shows it).
2. The scanner model and its driver.
3. What you did, what happened, and what you expected.
4. The last lines of the log (**Check logs** in `setup.cmd`). Remove any personal data first.

## Licence

By sending a change, you agree that it is published under the MIT licence of this repository (see `LICENSE`).
