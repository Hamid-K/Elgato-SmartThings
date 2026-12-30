# SmartThingie

Control lights, switches, plugs and manual routines from an Elgato Stream Deck on macOS. SmartThingie operates the controls on [SmartThings Web](https://my.smartthings.com/). It doesn't require a SmartThings developer token or browser extension.

## Get started

Requires macOS 14 or later, Stream Deck 7.1 or later, and a Samsung account. The Light action needs a Stream Deck with dials and a touch strip.

1. Double-click `com.hamidk.smartthingie.streamDeckPlugin` and approve installation in Stream Deck. If you have the source code instead, [build the installer](#build-the-installer).
2. Drag **SmartThingie → Light** onto a dial or into a Dial Stack. For a key, choose **Device** or **Run Scene**.
3. Click **Sign in to SmartThings** and complete Samsung sign-in. When the dashboard appears, close the window and choose the device or routine in Stream Deck.

| Action | Controls |
| --- | --- |
| Light | Tap the display for power. Double-tap to switch brightness and warmth. Turn right for brighter or warmer light. The physical dial press remains available to the Dial Stack. |
| Device | Toggle power, turn on, turn off, or set a supported brightness level. |
| Run Scene | Run a manual routine shown on the dashboard. |

See the [quick guide](docs/quick-start.md) for dashboard setup, sign-in options, upgrades and troubleshooting.

## Build the installer

On a Mac with Xcode selected, Node.js 24.15+ and npm:

```sh
npm ci
npm run check
npm run pack
```

Open `dist/com.hamidk.smartthingie.streamDeckPlugin`. The installer includes the JavaScript runtime code and a universal Apple silicon/Intel WebKit helper. No separate Node.js installation is needed to use it. Local builds are ad hoc signed, not notarized or Marketplace-reviewed.

## Scope and privacy

The plugin uses the English dashboard and the device controls it exposes. Changes to Samsung's website can affect compatibility. It does not provide direct local control when SmartThings is offline.

Sign in directly with Samsung. The built-in browser uses its own WebKit profile; Brave is optional. Stream Deck stores action selections and connection preferences, not your Samsung password. As with other Stream Deck profiles, exported profiles may include device names and identifiers.

Independent project, not affiliated with Samsung or Elgato.
