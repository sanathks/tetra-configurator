# Tetra configurator

A web page that changes the keys, the trackball, its light and the display of the Tetra keyboard.

**Open it: https://sanathks.github.io/tetra-configurator/**

Use Chrome, Edge or another Chromium browser on a computer (Firefox and Safari have no WebHID). Click **Connect** and choose Tetra. The page talks to the keyboard directly over USB; it sends nothing to a server.

The browser remembers the permission per address. After the keyboard is unplugged you may have to click Connect again, because its firmware has no USB serial number to recognise it by.

## Linux permission

On Linux the browser may only open the keyboard with the rule [70-tetra-via.rules](70-tetra-via.rules). Download it, then:

    sudo cp 70-tetra-via.rules /etc/udev/rules.d/
    sudo udevadm control --reload-rules

Then unplug the keyboard and plug it in again. A Snap or Flatpak browser may still be blocked. macOS and Windows need nothing.

## Offline

Download this repository and run `./start.sh` (needs `python3`), then open http://127.0.0.1:8137.

## Good to know

- **Keys**: a change is stored in the keyboard at once. Use Export first if you want a way back.
- **Trackball and Display**: a change works at once, but is lost when the keyboard loses power until you click "Save to keyboard". If you reload the page with unsaved changes, it can no longer tell that they are unsaved; Save still keeps them.
- The top of the Trackball page explains right click, click and drag, and scrolling with a key. The trackball keys (Ball slow, Ball scroll, Drag lock) and the mouse buttons are in the key picker under "Mouse and trackball".
- Export and Import cover keys and settings. Import also saves the settings. Exports with settings version 1 can still be imported; newer settings then stay as they are.
- The Trackball and Display sections need Tetra firmware with matching settings. With other firmware only Keys works.
- New firmware resets the keys to the standard layout only if it was built on a **different day** than the old one. After a same-day build, use "Reset to standard".
- Holding Esc (or Backspace, if the USB cable is in the right half) while plugging in also resets the keys and the settings. The keyboard then waits in flashing mode: plug it in again.
- Each half stores its own copy of the keys and settings, and the half with the USB cable is in charge, so changes may not follow if you move the cable to the other half.
- Of the mouse keys only the buttons are offered; the firmware has no keys for moving the pointer or scrolling.
- If it does not connect, "Copy log" copies every step for troubleshooting.

## For changes

- `node test.js` tests against a pretend keyboard (`mock.js`). The page uses that keyboard with `?mock=1`, and also `&fail=open`, `&fail=silent`, `&fail=webhid`, `&authorised=0` or `&firmware=old` (no settings).
- `data.js` (key positions, standard keymap, settings, keycode names) is generated from the keyboard's firmware sources, which are not in this repository.
