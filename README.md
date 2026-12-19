# Earthworks public site

The showcase site a business owner sees. Static: no server and no build step. GitHub Pages publishes this folder as it is (`.github/workflows/pages.yml`).

## Preview

```bash
python3 -m http.server 9151 --directory site
# open http://127.0.0.1:9151
```

Add `?still` to the address to see the version without 3D (the same one people get with reduced motion switched on, or with no WebGL).

## Where things are

| What | Where |
|---|---|
| The contact email, one place only | `data-email` on `<body>` in `index.html` |
| A phone number, when there is one | `data-phone` on `<body>`. Empty for now, so nothing about calling shows anywhere |
| The owner's first name | `data-owner` on `<body>`. Empty for now. Filled in, the "Why us" section adds "I'm <name>. I run Earthworks and I do the work myself." |
| All words on the page | `index.html` (the example conversations are in `assets/js/main.js`, under `DEMOS`) |
| Colours, type, layout | `assets/css/site.css` (the accent is `--signal`, shared with HQ) |
| The scroll storyboard: when each caption and camera move happens | `assets/js/storyboard.js` |
| The 3D world: Earth, orbit lines, city, pins, sunrise, the lines of light between sections | `assets/js/scene.js` |
| The four small 3D scenes beside the services (map pin, page, phone, ad card) | `assets/js/props.js`, fetched only when the services come near |
| Page behaviour: scroll loop, captions, demos, the glass sheet, drag-to-turn, small motions | `assets/js/main.js` |
| Liquid Glass (nav, buttons, phones, cards, the free-check sheet) | `assets/glass/`, an exact copy of `web/shared/glass/` (how to use it: `web/shared/glass/README.md`) |
| The logo | In the nav it is the animated SVG from `brand/logo-horizontal-animated.svg`, pasted into `index.html`. Footer: `assets/img/logo.svg`. Icons: `assets/img/favicon*`, `apple-touch-icon.png`, `icon-192/512.png`, listed in `site.webmanifest`. All from `brand/` (see `brand/USAGE.md`) |
| three.js 0.187, minified from `web/shared/vendor/three` | `assets/vendor/three/` |
| Earth textures, resized from `web/shared/earth` | `assets/earth/` (`-2k` loads first, `-4k` after on a desktop) |
| Stills for no-3D (`hero`, `city`, `dawn`, `prop-*`), and the link preview image | `assets/img/` |
| The faint star tile behind the plain sections | `assets/img/stars.webp`, drawn by `qa/site-final/make_stars.py` |

## The free-check button

Every "free check" button still opens the visitor's mail app, and also opens a sheet of glass that grows out of the button pressed (a bottom sheet on a phone) that says "Email us", with "Open my mail app", a "Copy address" button, the address in small type and the three things to send. People with no mail app set up are not left with a dead button. Escape, the close button or a click outside closes it and focus goes back to the button. With `data-phone` filled in, the sheet also shows "or call".

## The 3D look, in short

- One canvas sits behind the whole page. `main.js` tells it each frame which act belongs to which part of the screen (descent, planet behind the plain sections, night window, sunrise), and `scene.js` draws each in its own strip with a line of light and sparks where two meet. The one exception is the end of the descent: there is no line there. As the city is carried off, cloud closes over the whole screen and opens on the planet from high up (`JOIN` in `main.js`).
- In the hero the globe can be dragged (it coasts, then goes back to turning slowly), three orbit lines carry satellites, and a small light on the water follows the pointer.
- Each service group has an empty box (`.prop` in `index.html`). The canvas draws that group's 3D scene exactly there, driven by how far the group has been scrolled. They are illustrations of an idea, not anyone's results. Without 3D the box shows a rendered still. The box is wider than its column on purpose (`.prop` in `site.css`), so the scene leans out into the margin.
- The brand has a moment at each end, both in `assets/js/brand.js` with the 3D mark from `assets/js/mark.js` (a sphere with the two night bands cut into it and the green seam, drawn by one small shader). The opening plays once per visit to the top of the page: the mark is cut from its sphere, the seam runs out as the hero's orbit line and the lockup travels into the nav. Add `?nointro` to the address to skip it. The page closes on the name set very large, lit from above by the sunrise.
- The cloud pass between orbit and the city is three decks that slide against each other (`VEIL_FRAG` in `scene.js`). It takes 8% of the descent; `veil` in `storyboard.js` sets when.
- The examples on the phones are labelled "Example". On the map one, the pin drops, the business climbs from fifth to second as the three jobs are ticked, and the stars fill. On the website one, a glass handle is dragged across to wipe between the old page and the tuned-up one (arrow keys work too).
- Glass bends what is behind it only in Chromium browsers (Chrome, Edge, Arc, Brave). Safari and Firefox get the kit's frosted fallback.
- Two rules when editing: never put `opacity`, `filter`, `mask` or `clip-path` on something that has glass inside it (the glass goes flat). Fade glass with `--lg-o` on the glass itself, or `--fade` on the hero and closing blocks, as `site.css` does.
- The whole descent is `.stage` (680 screen-heights of scroll). `assets/js/storyboard.js` says when each caption and camera move happens.
- Desktop gets a light bloom (the glow around the sun, city lights and pins). Phones do not, and a desktop that cannot keep up drops it by itself first, then drops sharpness (`lowerDetail()` in `scene.js`).
- Pin labels move out of each other's way and out of the way of the words. Amber means a customer was missed, green means won. Green is not used for anything else in the city.

## The stills are rendered from the site itself

`hero`, `city`, `dawn` (wide `-d` and tall `-m`), the four `prop-*` stills and `og.jpg` are screenshots of the live 3D. After changing the 3D look, render them again (site served on 9171, see below):

```bash
.venv/bin/python qa/site-r2/stills.py            # writes PNGs into qa/site-r2/stills (or name one job: hero, props, og)
cd qa/site-r2/stills
I=../../../site/assets/img
for f in hero city dawn; do cwebp -q 80 $f-d.png -o $I/$f-d.webp; cwebp -q 78 $f-m.png -o $I/$f-m.webp; done
for n in found site answer grow; do cwebp -q 72 -alpha_q 55 -m 6 -resize 560 560 prop-$n.png -o $I/prop-$n.webp; done
ffmpeg -y -i og.png -q:v 3 $I/og.jpg
```

## Checking it

All in `qa/site-r2/`, with the site served on 9171 (`python3 -m http.server 9171 --bind 127.0.0.1 --directory site`). `URL=...` points any of them at another address.

| Script | What it does |
|---|---|
| `snap.py desktop tag 0 0.36 sel:#how night:0.5 final:1` | Screenshots at chosen points (`phone` for 390x844, or `1024x768`). `tag?still` for the no-3D version, `click:` and `mouse:` to press and point, `GPU=1` for the real graphics card |
| `probe.py` | Walks the page live and still at both sizes (errors, failed requests, sideways scroll, broken images), then presses things: the sheet, Copy, Escape, the globe drag, the nav, Before/After, the conversation tabs, Tab order, and a browser with no WebGL |
| `fps.py` | Frame times on the real graphics card, standing still and scrolling. 16.7 ms a frame is 60 a second |
| `stills.py` | Renders the site's own still images (see above) |
| `sheet.py out.png a.png b.png` | Joins screenshots side by side |

## Before it goes public

- `og:image` is a relative address. Once the real address is known, make it absolute (for example `https://user.github.io/earthworks/assets/img/og.jpg`), because link previews need the full address.
- Everything marked "Example" on the page is illustrative. Keep it that way: no invented clients, reviews or results.
- If `web/shared/glass/` changes, copy `glass.css` and `glass.js` into `assets/glass/` again. If the logo changes, paste the new `brand/logo-horizontal-animated.svg` into the nav in `index.html` and copy the icon files.
