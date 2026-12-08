# stack42 LAN Scanner (macOS, Apple Silicon)

Formerly called *Johnny Bravo LAN Scanner*; renamed in version 1.4.0.

A local network scanner for Macs with an M-series chip. It finds the devices on one or more
subnets and can check which TCP ports they have open.

## Features

- **Automatic network detection**: picks the active local connection (Wi-Fi or Ethernet) and fills
  in its subnet. If the default route runs through a VPN tunnel, it uses the physical interface.
- **One or more subnets**: separate them with commas. CIDR (`192.168.1.0/24`), single addresses and
  ranges (`10.0.0.10-50`) all work, up to 65,536 addresses per scan.
- **Play and stop**: start a scan with the play button, stop it at any time with the stop button
  or Esc.
- **Columns**: IPv4 address, IPv6 address, MAC address, hostname, ping (green or red dot with
  response time), vendor, DNS name and open ports.
- **Port scan**: most common ports (121), all ports (1–65535) or your own selection, such as
  `22, 80, 443, 8000-8100`. It scans the selected devices, or all devices found if none are selected.
- **Languages**: Dutch, English and German, switchable in the title bar. On first start it follows
  the system language.
- **Light and dark mode**: follows the macOS setting.
- **Updates**: a few seconds after start the app checks this repository for a newer release. If
  there is one, a yellow "Update available" chip appears in the title bar; you can also use
  **stack42 LAN Scanner › Check for Updates…**. Install downloads the new DMG, checks its
  SHA-256 against the checksum GitHub publishes for the file, verifies the code signature, replaces
  the app and restarts it.

### How devices are found

- A ping sweep, plus the ARP table, so devices that ignore ping still show up (with a red dot).
- Hostnames come from mDNS (Bonjour), NetBIOS and reverse DNS.
- Vendors are looked up in the bundled IEEE OUI list, so this works offline. Randomized private
  MAC addresses (iPhone, Android, Windows) are labelled as such.
- IPv6 addresses come from the neighbor table (NDP) after an all-nodes ping.

MAC address, vendor and IPv6 address are only available for devices on a directly connected
subnet. For routed subnets you see only the devices that reply to ping.

## Download

Download `stack42-LAN-Scanner-1.4.0-arm64.dmg` from the
[latest release](../../releases/latest), or directly:
[stack42-LAN-Scanner-1.4.0-arm64.dmg](../../releases/latest/download/stack42-LAN-Scanner-1.4.0-arm64.dmg).

Open the DMG and drag the app to Applications.

This build is ad-hoc signed, not notarized by Apple. On first launch macOS blocks it: go to
**System Settings > Privacy & Security** and click **Open Anyway**. On the first scan, allow access
to the local network.

## Upgrading from Johnny Bravo LAN Scanner

Up to version 1.3.0 the app was called *Johnny Bravo LAN Scanner*. If you have 1.3.0, the update
button installs 1.4.0 for you: on its first start the app renames itself to
*stack42 LAN Scanner* in Applications and restarts. Your language setting is kept. Because the app
has a new identity, macOS asks once more for access to the local network.

If you have 1.2.0 or older, download the DMG above and delete the old app from Applications.

## Install without any macOS warning (recommended)

Build the app on your own Mac. An app you build yourself gets no quarantine flag, so it opens
without a Gatekeeper prompt.

1. Install Node.js (`brew install node`).
2. Clone this repository and run, in its folder:

   ```bash
   ./install-on-mac.command
   ```

The script installs dependencies, runs the tests, builds the app and DMG, verifies the signature
and installs the app in /Applications. The DMG for other Macs ends up in `release/`.

## A DMG that opens on any Mac without a warning

This needs an Apple Developer Program account.

1. Put the **Developer ID Application** certificate in the keychain of the Mac you build on.
2. Create an API key in App Store Connect (Users and Access > Integrations) and set:

   ```bash
   export APPLE_API_KEY=/path/to/AuthKey_XXXXXXXXXX.p8
   export APPLE_API_KEY_ID=XXXXXXXXXX
   export APPLE_API_ISSUER=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   ```

3. Run `./install-on-mac.command`.

The app is then signed with the hardened runtime, notarized by Apple and stapled. You can share
the DMG in `release/` freely.

## Deploying with Jamf Pro

Software that a Jamf Pro policy installs gets no quarantine flag, so even an ad-hoc signed build
starts without a prompt. Package the app from `release/mac-arm64` into a .pkg with Jamf Composer
(target: /Applications) and deploy it through a policy.

## Publishing a release (for the update button)

1. Raise `version` in `package.json` (for example with `npm version 1.4.0 --no-git-tag-version`) and
   commit.
2. Build on the Mac with `./install-on-mac.command`. The DMG lands in
   `release/stack42-LAN-Scanner-<version>-arm64.dmg`.
3. Create a GitHub release with tag `v<version>` and attach that DMG, under exactly that name.
   A zipped DMG (`.dmg.zip`) works too.
4. As long as people may still run 1.3.0, also attach a copy of the same DMG named
   `Johnny-Bravo-LAN-Scanner-<version>-arm64.dmg`. The update button in 1.3.0 only recognizes the
   old name; 1.4.0 and later recognize both and prefer the new one.

The app reads the version from the file name. GitHub publishes a SHA-256 for every file you attach,
and the updater checks the download against it. If the app sits in a folder you cannot write to,
the update button opens the release page instead.

## Development

```bash
npm ci
npm start          # run the app
npm test           # unit tests for parsing, vendor lookup and the port scanner
npm run dist:mac   # build the app and DMG (on a Mac)
```

| Path | Contents |
| --- | --- |
| `main.js`, `preload.js` | Electron main process and the bridge to the interface |
| `lib/` | Network detection, host scan, name resolution, vendor lookup, port scan, updater, rename from the old app name |
| `renderer/` | Interface, styling and translations (`i18n.js`) |
| `build/` | App icon, entitlements for notarization, and a script to build a DMG on Linux |

Built with Electron 44 and electron-builder. Requires macOS 13 or later.
