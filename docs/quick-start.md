# SmartThingie quick guide

## Choose a light

1. In SmartThings, add the light to **Favorites** and check that its power control appears on the web dashboard. Use distinct names for devices in the same room.
2. In Stream Deck, drag **SmartThingie → Light** onto a dial or add it to a Dial Stack. Select the action to open its settings.
3. Choose **Sign in to SmartThings**. Complete Samsung's sign-in and any verification prompts. Close the window once the dashboard loads; this hides it without signing out.
4. Choose **Device → Room · Light name**. For a shorter display name, enter a **Key label**. This does not rename the device in SmartThings.

## Use the touch strip

| Gesture | Result |
| --- | --- |
| Tap the display once | Toggle power after a short pause to distinguish a double-tap. |
| Double-tap the display | Switch between brightness and warmth without toggling power. Both controls must be available. |
| Turn the dial | Clockwise raises brightness or makes the light warmer (lower Kelvin). Counterclockwise reverses it. |
| Press the physical dial | Advance the Dial Stack when using a stack. |

A lit yellow bulb means brightness mode; a lit orange bulb means warmth mode. An outlined grey bulb means **off**, even if a brightness or temperature setting remains visible. A white outline with a status message means power is unknown. A dash means no current value is available; click **Refresh** in the dial settings to read it.

## Set up keys

- **Device:** choose a device and an **On press** action. Use **Turn on** or **Turn off** instead of **Toggle power** when the result should be the same on every press. **Set brightness** is available for dimmers.
- **Run Scene:** choose a manual routine on the dashboard. **Sent** confirms the dashboard button was clicked, not that every device finished. Check SmartThings before repeating a missing or delayed action.

## Sign-in and upgrades

The default login uses a dedicated browser shared by all SmartThingie actions. **Open dashboard** brings it back. **Connection → Disconnect** deliberately clears the built-in browser's login for all actions, but keeps key assignments. Don't disconnect or uninstall to update.

To upgrade, open the newer `.streamDeckPlugin` file and approve the update in Stream Deck. Starting with **0.1.0.3**, the browser waits up to two minutes for the plugin to reconnect after it stops. Upgrading **from** an earlier build may require signing in once. A longer shutdown or a session expired by Samsung can also require sign-in.

**Optional Brave mode:** choose **Use an existing Brave login → Use Brave**. Keep the dedicated dashboard tab open. This mode requires macOS Automation permission and Brave's **View → Developer → Allow JavaScript from Apple Events**. That option applies to the whole browser; use the built-in login if you prefer to leave it off. Disconnecting Brave detaches the plugin without signing you out of Brave.

## Troubleshooting

- **No devices or routines:** open the dashboard, check the selected location and Favorites, and click **Refresh**. The plugin recognizes English power, dimmer and color-temperature controls, not every SmartThings capability.
- **Check device:** verify the device is online and has a unique name in its room. If it moved, was renamed or replaced, clear the selection and select it again. The plugin checks the device ID before sending a command.
- **Sign in:** choose **Open dashboard** and complete the Samsung prompt. Don't remove and re-add the action.
