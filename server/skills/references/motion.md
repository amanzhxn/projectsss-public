Выдержка для справки · Melvynx/video-agent-skills · motion (адаптировано)

## Motion

- Calm is the easing, never the content: springs that never overshoot, and on every beat an action (the creator 2026-10-21: no screenshot, no still illustration, no lone logo; a software idea is played in a recreated UI, the hook is a 2 or 3 act mini story). SKILL step 3 and the style's notes hold the bar.
- `S(x, w)` is a critically damped spring: it never overshoots and settles in about 4.7/w s. `w = 9..16` suits UI, and `w = 24..30` suits captions and typing.
- `track(t, keys, w)` retargets smoothly between keyframes.
- Enter: rise 20 to 90 px plus a fade. Exit: fade plus a 30 to 50 px lift. Scale changes stay within 0.965 to 1.

### Premium choreography (built into the engine, every spec gets it)

- **Exits are shorter than entrances and end clean.** Every scene, board item, cutout, ring and arrow leaves with `leave(x)` (kit.js): a .26 s smoothstep to exactly 0, translating on an accelerating curve. Never a spring exit: `S(x, 16)` leaves a 5 to 17% ghost for .2 to .4 s that muddies the next beat.
- **Beats are sequential, never an in-place crossfade.** A scene that starts within .35 s of the previous scene's exit on the same layer enters at `prev.to + .16` (`linkScenes` gate; `gate: false` opts out). Two board items in the same slot (within .6 s, |dx| < 300, |dy| < 90) hand off: the new one waits until the old is gone (`to + .24`; `slot: false` opts out). Two numbers never stack.
- **No parked zeros.** A counter enters with its count (`countFrom - .12`), never sits on "0 $" while the voice has not said the number (`hold: true` keeps the authored entrance).
- **One look per role.** The same kind of beat moves the same way all along the short (each hero number enters at the same slot with the same rise), so the eye learns the grammar.
