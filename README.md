# Fisheye Card

Home Assistant dashboard card that dewarps fisheye cameras in the browser (WebGL), with live WebRTC video.

- Views: quad (each pane moves independently), single virtual PTZ, panorama, original
- Drag to pan/tilt, wheel or pinch to zoom, double-click a pane to enlarge it
- Optional HD stream switch; framings are saved per browser
- Live badge (LIVE / STALLED / PAUSED / REC); a frozen stream is restarted automatically
- Audio on/off button (one camera at a time)
- Initial framings from YAML; version shown in the card
- Reolink SD card recordings (📼) with the same dewarped views; requires the Reolink integration
- Pause button for live view and recordings
- No external libraries, no server-side transcoding

## Compatibility

Tested with **Reolink FE-P, ceiling mounted**. Wall mode and other cameras are untested: reports are welcome.
Your camera must be playable through WebRTC in Home Assistant, and your browser must support its codec (H.265 may not play).
This project is not affiliated with Reolink.

## Installation (HACS)

Add `https://github.com/fvolpe83/ha-fisheye-card` as a custom repository (type: Dashboard), download it and reload the browser.

## Configuration

```yaml
type: custom:fisheye-card
entity: camera.my_camera_fluent
entity_hd: camera.my_camera_clear   # optional
hd_toggle: input_boolean.my_camera_hd   # optional
mount: ceiling   # or wall
```

| Option | Default | Meaning |
|---|---|---|
| `center_x` | 0.503 | Circle centre, fraction of frame width |
| `center_y` | 0.499 | Circle centre, fraction of frame height |
| `radius` | 0.478 | Circle radius, fraction of frame height |
| `fov` | 180 | Lens angle in degrees |

### Recordings

The card looks for a folder under *Media → Reolink* named like the camera entity (`camera.front_door_fluent` → `front door`). If yours differs, set `recordings: <folder name>`. Playback uses the HLS player built into Home Assistant, so a Home Assistant update may affect it. Your browser must support the recording codec.

### Streaming

Live video comes from Home Assistant's own camera stream component, which picks WebRTC or HLS. This is an internal frontend component, so a Home Assistant update may affect it. A picture unchanged for 10 seconds restarts the stream: keep the camera's on-screen clock enabled, otherwise a completely still scene could look frozen. After a camera reboot, recovery takes as long as Home Assistant needs to reopen the stream.

### Initial framings

```yaml
views:
  quad:   # pan, tilt, zoom in degrees
    - [-90, 50, 90]
    - [0, 50, 90]
    - [90, 50, 90]
    - [180, 50, 90]
  single: [-90, 52, 92]
```

Framings saved in the browser take precedence; **Reset** returns to the YAML ones.

### Troubleshooting

Add `debug: true` to show a connection log under the card and write it to the Home Assistant log (`fisheye_card`). Remove it for normal use.

### Width

In a sections view, set `column_span` on the section and `grid_options: {columns: full}` on the card.

### Full camera panel example

A dashboard section for one camera: dewarped live view with HD and audio buttons, plus two tiles to turn push notifications and recording on or off.

Replace `my_camera` with your own entity names. The two switches follow the naming of the Reolink integration. For the HD button, first create a Toggle helper named `my_camera_hd`, or remove the `entity_hd` and `hd_toggle` lines.

```yaml
type: grid
cards:
  - type: heading
    heading: Camera
    icon: mdi:cctv
  - type: custom:fisheye-card
    entity: camera.my_camera_fluent
    entity_hd: camera.my_camera_clear
    hd_toggle: input_boolean.my_camera_hd
    grid_options:
      columns: full
  - type: tile
    entity: switch.my_camera_push_notifications
    name: Notifications
  - type: tile
    entity: switch.my_camera_record
    name: Recording
```

WebRTC uses the ICE servers configured in Home Assistant, which may include an external STUN server.

Developed with the help of an AI assistant. MIT license.
