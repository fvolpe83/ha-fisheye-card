# Fisheye Card

Home Assistant dashboard card that dewarps fisheye cameras in the browser (WebGL), with live WebRTC video.

- Views: quad (each pane moves independently), single virtual PTZ, panorama, original
- Drag to pan/tilt, wheel or pinch to zoom, double-click a pane to enlarge it
- Optional HD stream switch; framings are saved per browser
- Audio on/off button (one camera at a time)
- Automatic reconnection; redraws only on new frames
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

WebRTC uses the ICE servers configured in Home Assistant, which may include an external STUN server.

Developed with the help of an AI assistant. MIT license.
