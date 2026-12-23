# Crossfade

A two-deck DJ practice setup that runs in the browser. Load your own songs, mix them on a working drawing of a real DJ board, and use an iPad or phone as the controls. Music stays on your device: there is no account, cloud or subscription.

**[Open Crossfade in your browser](https://edwardknu.github.io/crossfade-dj/)**, nothing to install. Your songs stay in your own browser and are never uploaded. An iPad or phone can be the controls there too, also with nothing to install.

![The board](docs/board.png)

![The software window](docs/software.png)

<img src="docs/phone-mixer.png" alt="The mixer on a phone" width="260"> <img src="docs/phone-deck.png" alt="A deck on a phone" width="260">

Main features: tempo and key detection, beat sync, jog wheels, hot cues, loops, slicer, sampler with built-in kits, eight effects, three-band EQ and filters, headphone cue, recording, playlists, and nine-step help for a first mix. What is tested and what is not is listed in [CHECKLIST.md](CHECKLIST.md).

## Run it on this computer

Needs [Node.js](https://nodejs.org) 22.12 or newer. Download this project with **Code, Download ZIP** and unpack it, or clone it with git.

**On Windows, double-click `Start Crossfade.cmd`.** It installs what is missing, starts the app and opens your browser. Keep its window open while you play.

**On a Mac,** type `bash ` in Terminal with a space after it, drag `Start Crossfade.command` into the window and press Return. That starts the app and adds the `crossfade` command to new Terminal windows. If you move the folder later, delete the two Crossfade lines from `~/.zshrc` and do this again. Each computer and browser has its own library; use Export backup and Restore backup to carry over cues and playlists.

Or run it by hand. `npm.cmd` is used because Windows blocks plain `npm` in PowerShell by default; on a Mac, leave off `.cmd`.

```powershell
npm.cmd install
```

```powershell
npm.cmd start
```

Open the address it prints. Choose **Use practice tracks**, then **?** at the top right for a nine-step first mix.

## The board and the software

On a large enough window Crossfade opens on the board, a working drawing of the Hercules DJControl Inpulse 300 MK2. **Open software in a new window** puts the waveforms, library and everything else in a second window for another screen. **Show software here** switches the same window instead, and **Board** switches back. Keep the first window open: it plays the sound. **Full screen** makes the board as big as the screen allows, and Escape leaves it.

On a computer the software window is arranged like DJUCED, the program that comes with the board: menu bar, two effect racks, waveforms, decks with the mixer between them, and the browser. The menu at the top left has five layouts (horizontal, vertical, with samplers, browser, prepare), and **FX** and **MIXER** show or hide those parts. Drag the bar under the waveforms to resize them. Not included: stems, streaming services, four decks, automatic mixing and video.

## Use an iPad or phone as the board

The computer keeps the songs, the software window and the sound. The iPad or phone becomes the controls, so you can use both hands.

1. Put the iPad or phone on the same Wi-Fi or router as the computer.
2. On the computer, choose **Use an iPad or phone**, above the board or at the top right of the software window.
3. Point the device's camera at the square and tap the link, or type the address shown there. Nothing is installed.

An iPad shows the whole board. A phone shows deck 1, the mixer or deck 2, one at a time, and an iPad has those screens too. Several devices can be connected at once, for example an iPad for the board and a phone for the mixer.

**Touch a knob and swipe right to turn it up or left to turn it down.** Tap it twice to put it back. The BROWSER knob works the same way: right is the next song.

This works the same on the website and in your own copy, but the two are connected differently:

| | Website | Your own copy |
| --- | --- | --- |
| How they meet | An encrypted note through public relay servers (Nostr), then a direct connection (WebRTC) | Your own computer passes everything along |
| Needs internet | To connect, not after that | No |
| Encrypted | Yes | No, so use it on a network you trust |
| Screen stays on | Yes, where the device allows it | No, change Auto-Lock |

On the website, the relays see that two internet addresses are talking, but not the code, the controls or your music. A public address-lookup server (STUN, from Cloudflare or Google) also sees the addresses.

If it does not work:

- **"The network keeps the two apart":** put both on the same Wi-Fi, not a guest network, and turn off any VPN.
- **The page doesn't open (own copy):** when Windows asks about Node.js, choose Allow. If the computer has several addresses, press **Try another address**. Guest Wi-Fi often keeps devices apart, so use the normal one.
- **The screen goes dark:** on the device, open Settings, Display & Brightness, Auto-Lock.
- **Safari's bars are in the way:** use the full screen button at the top right on an iPad. iPhones don't allow it for web pages.
- **It says it lost the computer:** it reconnects by itself. Anything held down is let go; the music goes on.

Anyone who has the link can use your decks; for your own copy they also have to be on your network. **Make a new code** locks out devices used before, and **Turn off** closes the link. The rest of the app is not reachable from the network.

## Run it on an iPad without the computer

**Easiest:** open [the website](https://edwardknu.github.io/crossfade-dj/) on the iPad. The rest of this part is for running your own copy there.

Browsers only allow this kind of audio on a secure (https) address, so plain `http://192.168...` will not work.

**Quick way, same Wi-Fi.** Run the command below and open the `https://` Network address it prints in Safari. The certificate is made on the spot, so Safari warns first: choose Show Details, then visit the website. Offline use does not work this way, because Safari requires a trusted certificate for that.

```powershell
npm.cmd run dev:lan
```

**Lasting way.** Build it and put the `dist` folder on any static https host. Then in Safari use Share, Add to Home Screen. It then opens full screen, works offline, and Safari is less likely to clear its data.

```powershell
npm.cmd run build
```

## Where your music is kept

| Mode | Works in | What happens |
| --- | --- | --- |
| Copy into the browser (default) | All browsers, iPad included | Songs are stored inside the browser. They work offline, and take up space twice. |
| Link to original files | Chrome and Edge on a computer | Uses no extra space. The browser may ask for permission again after a restart. |

What to know:

- Browser storage is not permanent. Clearing website data deletes the library. Safari also clears sites you have not visited for about seven days of use, unless the app is on the Home Screen. A device short of space may clear it too.
- **Settings, Library and backup, Ask it to keep my library** requests lasting storage. The browser decides.
- Private windows delete everything when closed.
- **Export backup** saves cues, loops, beatgrids, tempo, playlists, tags and settings, but not the audio.
- If audio goes missing, its tracks are listed under **Missing files**. Choose **Reconnect files** and pick the songs again. They are matched by name and size, and all your preparation comes back.
- Always keep your original music files.

## Headphones

Hearing the next song privately needs a second way out for the sound. In **Settings, Sound and headphones**:

| Option | Works on | Notes |
| --- | --- | --- |
| One output | Everything | Hear the mix *or* the cued deck through the same output. Not private. |
| DJ splitter cable | Everything, iPad included | Cheap Y-cable. Left side is the mix, right side is headphones, both in mono. |
| Controller or USB interface | Browsers that report 4 or more outputs | Mix on outputs 1-2, headphones on 3-4. Turned off when the browser reports only 2. |
| Second sound device | Chrome and Edge, where output choice is supported | Headphones run slightly late, so line up beats using Cue / Mix inside the headphones. |

Options the browser cannot do are greyed out, with the reason.

## Tests

```powershell
npm.cmd test
```

```powershell
npm.cmd run build
```

```powershell
npm.cmd run test:e2e
```

To change the code, use `npm.cmd run dev`, which reloads as you edit. It is slower, so play with `npm.cmd start`. Browser tests use the built version, so build first. The first time, run `npx playwright install chromium webkit`.

## How it is organised

| Folder | Holds |
| --- | --- |
| `src/engine` | Sound: deck player, sync, effects, limiter, outputs, recorder. No interface code. |
| `src/engine/dsp` | The signal processing itself. Plain TypeScript, tested without a browser. |
| `src/analysis` | Tempo, beatgrid, key, loudness and waveform detection, run in a worker. |
| `src/library` | Database, search, tags, backup. |
| `src/state` | App state and every control action. |
| `src/ui`, `src/input` | Interface, touch and keyboard. |
| `src/remote` | The page an iPad or phone opens. |
| `src/link`, `server` | The connection between that page and the computer, and the list of what a device may do. |

Both decks run inside one AudioWorklet, on the browser's audio thread. That keeps sync accurate and lets music continue while the screen is busy.

## Licence

[MIT](LICENSE). The font is Archivo, under the SIL Open Font License.

This is an independent hobby project. It is not made, approved or supported by Hercules, Guillemot or DJUCED. Their names are used only to say which board the drawing is modelled on and which program the layout resembles. No artwork, logos or code of theirs are included.
