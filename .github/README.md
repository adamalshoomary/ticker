<div align="center">

<a href="https://adamalshoomary.github.io/ticker/#gh-light-mode-only"><picture><source media="(prefers-reduced-motion: reduce)" srcset="/.github/readme/still.png"><img src="/.github/readme/logo.webp" alt="ticker. A farmer stands on the name and holds a lamp behind a giant egg, which is the dot of the i. Something alive moves inside the egg." width="838"></picture></a><a href="https://adamalshoomary.github.io/ticker/#gh-dark-mode-only"><picture><source media="(prefers-reduced-motion: reduce)" srcset="/.github/readme/still-dark.png"><img src="/.github/readme/logo-dark.webp" alt="ticker. A farmer stands on the name and holds a lamp behind a giant egg, which is the dot of the i. Something alive moves inside the egg." width="838"></picture></a>

**See what a long command is doing, in plain words.**

<a href="https://adamalshoomary.github.io/ticker/"><img src="/.github/site/install-button.svg" alt="Install ticker" height="44"></a>

</div>

<a href="https://adamalshoomary.github.io/ticker/#gh-light-mode-only"><picture><source media="(prefers-reduced-motion: reduce)" srcset="/.github/readme/line-still.png"><img src="/.github/readme/line.webp" alt="A chat with a running command: Installing the packages and running the tests, 48s. Under it, ticker's orange wave and its line: Step 2 of 2, pytest: 319 of 361 tests done, 1 failed (test_refund_twice)." width="838"></picture></a><a href="https://adamalshoomary.github.io/ticker/#gh-dark-mode-only"><picture><source media="(prefers-reduced-motion: reduce)" srcset="/.github/readme/line-still-dark.png"><img src="/.github/readme/line-dark.webp" alt="A chat with a running command: Installing the packages and running the tests, 48s. Under it, ticker's orange wave and its line: Step 2 of 2, pytest: 319 of 361 tests done, 1 failed (test_refund_twice)." width="838"></picture></a>

A command that runs for 30 seconds gets a line under it. The line says which step runs, how far it is and what failed. For a command that only waits, it says what it waits for. The line goes when the command ends. Commands in the background get the line too.

### Install

Paste this into Claude Code:

```
Install the ticker mod from https://github.com/adamalshoomary/ticker.
```

<details>
<summary>Another way to install</summary>

In the desktop app: click **+** next to the prompt box, then **Plugins**, then **Add marketplace**. Type `adamalshoomary/ticker`, then click **Add plugin**.

</details>

### More

<details>
<summary>Privacy</summary>

- ticker reads the output and the command's process list on your computer. It sends neither anywhere.
- Keys, tokens and passwords that ticker recognises show as `[hidden]` in the line.

</details>

<details>
<summary>Updates</summary>

Once a day, ticker checks GitHub for a new version. When one is out, a line above the prompt shows **Update** and **Later**. Nothing installs until you click **Update**.

</details>

<details>
<summary>What ticker adds to a command</summary>

A command such as `npm test | tail -20` prints nothing until it ends. ticker adds a step before the pipe that copies the output to a file, and reads the file.

- The command's output and exit code stay the same. The test runs 44 kinds of command with and without the step, in zsh and bash.
- Only a command that is already allowed to run gets the step. Your permission rules judge the command that Claude wrote.
- Only your user account can read the copy. It holds 1 MB at most, and ticker deletes it when the command ends. A command under 20 seconds leaves no copy.
- When a command writes to a log file, ticker reads the log and adds nothing.

</details>

<details>
<summary>Limits</summary>

- A command that ends within 30 seconds gets no line.
- A command that waits for your approval, or for auto mode's, runs without the copy step. If it pipes into `tail` or `grep`, the line names the program that runs, with no count.
- When Claude folds several commands into one box, the closed box shows the line of one command: the latest that still runs.
- ticker reads a file that Claude Code does not document. An update to Claude Code can blank the line. Commands still run.
- Tested in the desktop app on macOS, Claude Code 2.1.354. Linux and Windows are untested.

</details>

<details>
<summary>How it works</summary>

1. Every 5 seconds, ticker reads the new output of each running command: Claude Code's own file, ticker's copy, or the command's log. It also lists the command's own processes, to see which step runs.
2. Its rules count tests, files and packages for Python, pytest, Go, cargo, jest, vitest, Node, Bun, C compilers, make, ninja, cmake, Gradle, npm and pip. They count the `PASS` and `FAIL` lines of your own scripts too. For other tools, the line is the last printed line.
3. At 30 seconds, the line shows. It changes when a count, a step or the last printed line changes.

To check the mod, run `claude plugin validate ticker` and `claude plugin test ticker` in this repository.

</details>

<details>
<summary>For agents</summary>

If a user asks you to install ticker from this page:

1. Run `claude plugin install ticker --marketplace adamalshoomary/ticker`.
2. Tell the user to start a new session.
3. Tell the user that the line shows after a command runs for 30 seconds.

</details>

MIT licence. See [LICENSE](/ticker/LICENSE).
