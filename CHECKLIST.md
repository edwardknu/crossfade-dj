# Development checklist

Last updated 23 December 2026. "Tested" means an automated test measures the result, usually the sound coming out.

## Completed features

- [x] **Decks:** load, eject, play, pause, stop, cue (set, return, hold to listen), jog wheel with scratch and nudge, tempo fader with five ranges, key lock, slip, quantize, position and time left. Tested.
- [x] **Waveforms:** scrolling pair and full-track overview, colour by frequency, beat and bar lines, zoom, drag to seek, cues and loops shown. Tested.
- [x] **Beatgrid and tempo:** automatic BPM, first beat and bar line; tap, nudge, halve and double to correct them. Tested on 8 generated songs.
- [x] **Sync:** matches tempo and lines up beats, including half and double time. In a recorded two-song mix the worst beat gap was 3 ms. Tested.
- [x] **Loops and jumps:** beat loops, in and out, halve, double, reloop, beat jump. Tested.
- [x] **Pads:** 8 hot cues with names, colours and stored loops; rolls; slicer; 16-slot sampler. Tested, including several fingers at once (stored loops on pads: built, no automated test).
- [x] **Board:** the Hercules DJControl Inpulse 300 MK2 drawn to its own measurements, with working buttons, knobs, faders, jog wheels, SHIFT functions, eight pad modes and beatmatch lights. Tested: every control does something, plus the SHIFT functions, pad modes, guide lights and browser knob.
- [x] **Software window like DJUCED:** effect strip, waveforms, decks, mixer, browser and status bar, in five layouts. Tested: every layout and pad mode at three window sizes, and every button does something.
- [x] **Effect racks:** three effects per rack, each with its own switch and knob, sent to deck 1, deck 2 or the mix. Tested by sound.
- [x] **Key shift:** up to 12 semitones either way at the same speed. Tested by sound.
- [x] **Mix-in and mix-out hints:** worked out from how loud a song is. Tested on made-up songs, not on a real collection.
- [x] **Two windows:** board in one, software in the other, sharing one session. Tested, including closing and reopening the second window while music plays.
- [x] **Sampling a song:** puts the beats playing now, or the running loop, on a sampler pad. Tested.
- [x] **TonePlay:** the last hot cue at eight different notes, from pads or keyboard. Tested to a twentieth of a semitone.
- [x] **Built-in sampler kits:** five kits of eight sounds (Starter, Drum machine, Transitions, Party, Beat loops). Beat loops are made at the tempo that is playing. Tested: loops stay within 2 ms of the deck's beat.
- [x] **Mixer:** gain with automatic level, 3-band EQ that fully removes a band, filter, faders, crossfader with adjustable curve, master, meters with clip lights, limiter. Tested.
- [x] **Effects:** echo, delay, reverb, flanger, phaser, high-pass, low-pass, bitcrusher. Wet/dry, settings, beat timing, send to deck 1, deck 2 or master, any order. Each one tested for changing the sound and for routing.
- [x] **Library:** many files or folders, drag and drop, tags and artwork, search, sort, playlists, favourites, recent, tags, delete, 5,000 tracks without slowing. MP3, WAV, FLAC and AAC tested in Chromium.
- [x] **Preview** in headphones, kept out of the recording. Tested.
- [x] **Recording:** pause and resume, timer, WAV or compressed, saved list, export. Tested.
- [x] **Storage:** everything survives a reload; backup, restore and reconnecting files. Tested.
- [x] **Keyboard:** shortcuts for every main control, all changeable, silent while typing. Tested.
- [x] **Layouts:** desktop, tablet and compact, at 12 screen sizes, from phone to full HD, with nothing cut off or overlapping. Tested.
- [x] **Offline** after the first visit, on a trusted https address or localhost. Tested.
- [x] **iPad or phone as the controls** while the computer plays: QR code, whole board on iPad, deck 1, mixer and deck 2 screens, several devices at once, knobs turned by swiping sideways, lets go of held buttons when a device drops out. Tested with simulated devices.
- [x] **The same from the website, with nothing installed:** the two browsers connect directly, reconnect by themselves, and the relays they meet through see only encrypted notes. Tested with simulated devices, and by hand through the real relays.

## Partially implemented features

- [ ] **Linked iPad or phone:** tested on one computer with simulated touch, **not yet on a real iPad or iPhone, or over real Wi-Fi.**
- [ ] **iPad:** layout, touch, library and storage are tested at iPad sizes, and in Safari's engine where possible. **Sound has not been tried on a real iPad.** The Windows build of Safari's engine has no audio support, so it could not be tested here.
- [ ] **USB interfaces and second sound devices:** built, but only the splitter-cable output has been measured. No hardware was available.
- [ ] **Key detection:** on generated songs it was exact for 3 of 8. The other 5 came out as the relative major, which has the same Camelot number and still mixes well. Correct it under Edit info.

## Known limitations

- With your own copy, a linked device's screen can go dark, because browsers only let secure (https) pages keep it on. Change Auto-Lock in its settings.
- On the website, linking an iPad or phone depends on free public relays to connect. Eight are used at once, so some may be down. Networks that keep devices apart (guest Wi-Fi, some offices, VPNs) block it.
- Wi-Fi adds a small delay to a linked device, so fast scratching is less exact than on the computer.
- Beatgrids assume a steady tempo. Live drumming or drifting old recordings will slip; the app warns when a beat was hard to follow.
- Tempo detection was tested on generated music, not a large collection of commercial songs. Expect some to need halve or double.
- Songs protected by a streaming service cannot be opened. Only files you have can be played.
- Effects are heard in the mix, not in the headphone cue.
- With a second sound device, headphones run slightly late.
- Looped samples play at their own speed. Built-in beat loops match the tempo at the moment you load them; load the kit again after a tempo change.
- Safari has no "Link to original files", so songs are copied in.
- iPad stops web audio when it decides to, such as during calls. Tap the screen to resume.
- The compact layout hides artist, song length and the favourite button in the library list to make room.
- No MIDI controller support yet, so a real board does not control the app. Safari has no MIDI at all.
- The drawn board has its own name in place of the maker's logos. The BROWSER ring flashes to the beat; on the real one the maker's software can also show a song's energy there.
- The second window needs a computer. On an iPad the board and the software take turns on the same screen.

## Remaining bugs

None known. Bugs found by testing and fixed: imports failing where the browser refuses to store files (Private Browsing in Safari), a blank page offline on some web hosts, controls freezing for a third of a second while loading a song, overlapping buttons on laptop-sized windows, quick small nudges of a knob counting as a double tap and resetting it, and the computer's screen lagging while a linked iPad moves several controls.
