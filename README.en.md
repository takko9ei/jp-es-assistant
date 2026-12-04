# JP ES Form Assistant 2.1.0

[日本語](README.md) | **English** | [简体中文](README.zh-CN.md)

A Chrome extension that drafts answers for Japanese job-hunting entry sheets (ES) from your own Markdown materials. Registered personal details — name, phone, address, education, qualifications — can also be copied from the side panel.

**v2.1.0** Major extraction and reliability improvements: more character-counter formats (remaining-count, bare N/M, English), question descriptions (aria-describedby) are now passed to generation, radio/checkbox fields are grouped with their options, drafts are kept and labelled by source page, empty answers count as "insufficient material" instead of completions, contradictory length limits are caught before sending, phone numbers are normalized across formats, and duplicate material titles / encoding problems are detected. **The native host changed — please re-run the install script.**

## How to use

1. Open an application form in Chrome and open the side panel from the extension icon.
2. Under "Materials", import a UTF-8 `.md` file. Imported sources can be previewed, copied, and deleted; choosing a file with the same name replaces it. Content is indexed along its `#`–`###` heading hierarchy.
3. Press "Analyze form". Questions, field types, names, IDs, placeholders, and character limits are listed in form order. Codex then drafts an answer for each field from that list and your Markdown index. You can change the model and reasoning effort; "Default" uses the installed Codex CLI's own defaults.
4. Review each answer and the materials it cites. The extension counts characters itself: over the limit is shown in red, under the minimum in yellow. Use "Copy answer" on each card and paste it into the form yourself. "Regenerate" re-drafts a single field from the current materials.

Personal details edited and saved under "Edit details" become available in the "Copy" tab. Details saved by the original version, split/international phone formats, and joined name/address fields keep working. If Codex is not detected, the Analyze button is disabled and the copy features and material previews remain available. After setting up the host, press "Re-detect Codex". If generation fails, the extracted fields stay on screen so you can copy what you need from your materials manually.

## Install in Chrome

1. Clone this fork:

   ```bash
   git clone https://github.com/takko9ei/jp-es-assistant.git
   ```

2. Open `chrome://extensions/`, enable Developer mode, choose "Load unpacked", and select the `smart-formfilled-chrome/` folder.

The extension ID is fixed to `kbjamkkcihacdimbicccmbnjjcdlaihk`.

To use "Analyze form" on a local `file://` page, first open this extension's "Details" in `chrome://extensions/` and turn on "Allow access to file URLs". This is not needed on real `https://` ES sites.

## Prerequisites: Node.js and the Codex CLI

Answer generation runs **on the same computer as Chrome**, through your own Codex CLI. The extension alone still covers copying personal details and previewing materials, but generating answers with "Analyze form" requires the two tools below. Both are free and together take about 10 minutes to set up.

### 1. Node.js 22 or later

Required to run the Native Messaging Host (below).

#### macOS

Pick one method:

- **Official installer**: download the LTS `.pkg` from [nodejs.org](https://nodejs.org/) and run it.
- **Homebrew**:

  ```bash
  brew install node@22
  ```

#### Windows

Pick one method:

- **Official installer**: download the LTS `.msi` from [nodejs.org](https://nodejs.org/) and run it (adding Node to `PATH` is enabled by default).
- **winget** (PowerShell or Command Prompt):

  ```powershell
  winget install OpenJS.NodeJS.LTS
  ```

#### Verify

Open a **new** terminal (Terminal on macOS, PowerShell on Windows) after installing and run:

```bash
node --version
```

Success means it prints `v22` or later. A terminal that was already open will not see the updated `PATH` and may report "command not found" — just open a fresh one.

### 2. Codex CLI

This is the generation engine. It requires signing in with a ChatGPT account (Codex runs within your ChatGPT plan's allowance, free or paid, and usage counts against your account's Codex limits).

#### Install

After Node.js is installed, run in a terminal:

```bash
npm install -g @openai/codex
```

On macOS, Homebrew works too:

```bash
brew install --cask codex
```

#### Verify and sign in

```bash
codex --version
codex login
```

`codex login` opens a browser; sign in with your own ChatGPT account. On a machine where a browser cannot open (for example a remote host), use device-code sign-in instead:

```bash
codex login --device-auth
```

Open the printed URL (`https://auth.openai.com/codex/device`) in a browser on any device, sign in, and enter the one-time code.

Check the sign-in state with:

```bash
codex login status
```

Sign-in is stored in `~/.codex/auth.json` and survives reinstalling the CLI. However, choosing "Log out of all devices" on the ChatGPT side revokes this sign-in too — if that happens, run `codex login` again.

## Install the Native Messaging Host

Once the prerequisites are in place, run the host registration script from the clone.

### macOS

```bash
./native-host/install-macos.sh
```

The script records the current terminal's Node.js and `PATH` in a launcher and registers the host manifest in `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`.

### Windows

```powershell
.\native-host\install-windows.ps1
```

Run this in PowerShell. The script installs the host into `%LOCALAPPDATA%\JP ES Assistant\NativeMessagingHosts\` and registers it under `HKCU\Software\Google\Chrome\NativeMessagingHosts`. Node.js and the Codex CLI must be on a user or system `PATH` that Chrome can also see. Right after changing `PATH`, fully quit Chrome and reopen it.

By default the host accepts connections from the fixed extension ID. For a different ID, pass it as a positional argument on macOS or with `-ExtensionId` on Windows. After updating the host, re-run the install command, then reopen the side panel or press "Re-detect Codex". On macOS, also re-run it whenever Node.js moves or your `PATH` changes. See [Chrome's Native Messaging documentation](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

## Architecture and data handling

| Layer | Role |
| --- | --- |
| Chrome side panel | Stores personal details and Markdown in `chrome.storage.local`. Shows the field list and answers, counts characters, copies to the clipboard. |
| Read-only extraction script | Runs only when you press Analyze; reads the structure of `input`, `textarea`, and `select` elements in the active tab, including same-origin iframes and accessible shadow DOM. |
| Node.js Native Messaging Host | Checks startup with `codex --version`. Splits the form into batches of at most 8 fields and sends all materials with each batch; from the second batch on, it also sends the titles of materials cited so far. Validates answers against a JSON schema and returns each batch as it completes. The per-batch limit is 600 seconds. |

The side panel updates the elapsed generation time every 30 seconds. Answers appear in form order and can be copied as soon as their field completes; waiting fields show as pending and failed fields show a reason. Failed fields can be regenerated individually.

If generation times out or the CLI fails, the side panel shows a diagnostic summary from stderr. `host.log` records one line per invocation: timestamp, arguments, field and material counts, duration, exit code, and CLI diagnostics extracted from the last 4 KB of stdout and stderr. Material text, questions, and answers are never logged.

- macOS `~/Library/Logs/JP-ES-Assistant/host.log`
- Windows `%LOCALAPPDATA%\JP ES Assistant\host.log`
- Linux `${XDG_STATE_HOME:-$HOME/.local/state}/jp-es-assistant/host.log`

**The extension never modifies the application form's DOM or fields.** You paste everything into the page yourself. Values already typed into the form and the contents of the personal-details tab are not included in the analysis task. During generation, the form's questions/structure and your imported Markdown are sent to Codex through your own Codex CLI.

Cross-origin iframes, closed shadow DOM, and Chrome internal pages are out of scope. Hidden, disabled, and read-only fields, plus special fields such as passwords and file pickers, are skipped. Questions are matched to fields via labels, ARIA attributes, and nearby text, so review the extracted list. Character limits written in the page text are counted in Unicode code points; HTML `maxlength` uses UTF-16 code units, same as the browser.

## Verifying as a developer

On Linux, prepare Node.js and a Chrome for Testing or Chromium build that can load the extension. Playwright is used only to run the tests.

```bash
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" playwright-core
export NODE_PATH="$test_dir/node_modules"
export CHROME_PATH=/path/to/chrome

node tests/native.cjs
node tests/extraction.cjs
node tests/browser.cjs
# With a signed-in Codex, verify against the real CLI
node tests/browser.cjs --codex
```

The browser tests use a temporary profile. They compare questions, character limits, and field order on hand-made forms, and verify that form values, the DOM, and events are never modified. Normal tests use a mock CLI, and one form page is also opened over `file://`. A 70-field form exercises per-batch display, copying, and failure behavior. `--codex` uses the development machine's installed CLI with fictional Markdown materials.

## About this fork

This repository is an independent rework of the upstream JP ES Assistant: it keeps the personal-details management and adds a Markdown material library, read-only form analysis, and Codex integration. [Upstream JP ES Assistant](https://github.com/yuki2002penguin/JP-ES-assistant)
