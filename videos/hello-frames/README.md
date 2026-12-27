# hello-frames

`hello-frames` is the reference film of code-video-lab: an 8-second, 1920×1080@30fps motion study drawn entirely in one HTML file with Canvas 2D. No images, no footage, no timeline.

- Source: [`index.html`](index.html)
- Render: `npm run render -- hello-frames`
- Stills: `npm run stills -- hello-frames --stills 0.5,2.5,4,6,7.6`

## Timeline

| Time | Scene |
|---|---|
| 0.0–2.2s | Title: CODE IS THE CAMERA + orbiting lens |
| 2.0–4.7s | The rule: EVERY FRAME IS A FUNCTION OF TIME + signal bars |
| 4.5–7.0s | The loom: live frame counter + 240-tile grid filling one tile per frame |
| 6.88–8.0s | End card |

All motion is a pure function of `t` (`window.renderAt(t)`), so any frame can be rendered independently and in parallel.

## Credits

- Typeface: [Jost](https://github.com/indestructible-type/Jost) by Owen Earl / indestructible type*, SIL Open Font License 1.1 (`assets/fonts/OFL.txt`).
