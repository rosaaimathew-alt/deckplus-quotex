# Drawing playbook: what we learned from DeckBuild

Research for the design editor (`public/design-editor.html`). The owner's direction:
**follow DeckBuild's drawing workflow fairly closely; do better on mapping the house
(Google Solar API) and on editable structure (framing and footings, finished after the
job is won).** The build plan is in [STRUCTURE_EDITING_SPEC.md](STRUCTURE_EDITING_SPEC.md).

Source: the DeckBuild YouTube channel (youtube.com/@DeckBuild-Software), 15 videos. We read
the transcripts of 7. YouTube rate-limited the other 8 (listed at the end), so read them next
time. Each rule names the video and minute it came from. We read words, not screens; check
the on-screen details against the videos before copying anything exactly.

| Key | Video |
|---|---|
| **SKETCH** | [Drawing a Deck from Sketch to Plans Step by Step](https://www.youtube.com/watch?v=tffDbwKOUNM) (14 min) |
| **FIVE** | [From Deck Drawing to Signed Proposal in 5 Minutes](https://www.youtube.com/watch?v=WlWzX-OKs2k) (7 min) |
| **FRAME** | [Deck Framing Options](https://www.youtube.com/watch?v=4zhndvsbcj8) (14 min) |
| **ZONES** | [Decking Mode, Zones, Framing, Skirting, Benches](https://www.youtube.com/watch?v=6ErI77wTEGI) (14 min; the captions are machine-translated and garbled in places) |
| **STAIRS** | [How to Add Deck Stairs, Landings, Ramps](https://www.youtube.com/watch?v=7QFQcUGXf-k) (16 min) |
| **ROOFS** | [Roofs Mode](https://www.youtube.com/watch?v=MleI-Nyca6I) (11 min) |
| **DEMO** | [DeckBuild Virtual Demo](https://www.youtube.com/watch?v=SBw2l3aF0n0) (72 min; transcript saved, only skimmed) |

## 1. Drawing the deck

1. **The house goes at the top of the plan.** The top edge gets no railing by default; it is
   taken to be the ledger or the house side. (FRAME 0:19–0:52)
2. **Draw by typing lengths.** Point the line where it goes, type `6-8`, press Enter: 6′8″.
   `14` means 14′. Do sums in your head ("23′3 less a 5′ bump-out: 18-3"). (FRAME 1:02–2:55;
   SKETCH 0:35–0:47)
3. **Snap angle is a user setting.** 45° by default; 15° or 22.5° when the job needs it;
   "freestyle" for any angle. (FRAME 1:57–2:28; ZONES 1:33)
4. **Edge and corner snapping.** A dotted guide shows when the cursor lines up with an earlier
   corner; clicking anywhere near it lands exactly on the line. Can be turned off.
   (FRAME 1:28–1:51, 3:03–3:15)
5. **Backspace or the "remove last point" button takes the last corner back.** (FRAME 1:51–1:57)
6. **Finish** by clicking the first corner or the Finish deck button. (FRAME 3:15–3:19; SKETCH 0:51–0:58)
7. **Pan with the middle mouse button, zoom with the wheel**, plus zoom buttons bottom right.
   (SKETCH 0:12–0:33; STAIRS)
8. **Height is typed in the side panel.** It defaults to 3′. Tab, Enter or clicking away saves
   it. (FRAME 4:37–4:53; SKETCH 1:52–2:05)

## 2. Structure is automatic, then editable

9. **When the deck closes, framing solves itself.** It runs "dozens, for larger decks hundreds
   of iterations" and picks the cheapest code-compliant layout from the company's costs, code and
   build methods. It is plain math, not AI. (SKETCH 1:00–1:20; FRAME 3:21–3:40; FIVE 1:34–1:49)
10. **Changing the height re-solves the framing.** A taller deck means dearer posts and footings,
    so fewer footings with bigger beams and joists can come out cheaper. It also prefers fewer
    posts on tall decks (walkouts). (SKETCH 2:05–3:00)
11. **Mark as ledger.** Click an edge by the house and press the green "Mark as ledger" button.
    It guesses which other edges are ledgered too, then removes the beam and posts nearest the
    house. How the ledger attaches (brick veneer, cut siding…) is a company setting.
    (FRAME 3:48–4:33; SKETCH 3:05–3:29)
12. **Set slope.** In the elevation view, click once where the slope starts, then move the
    mouse: the height from grade to deck top shows live. Click again to finish. Posts and stairs
    get longer, and the takeoff orders longer posts. (FRAME 4:56–5:45; SKETCH 4:01–4:45)
13. **Structure type** on the deck: new construction, resurface (keep the framing),
    reskin, existing deck with new railing only. It removes the framing and footings from the
    takeoff and proposal to match. (FRAME 7:03–7:35)
14. **Footings:** select one or all and change the type to any enabled footing (concrete,
    helical, ground screw, Diamond Pier…). **Drag a footing along its beam**, e.g. out of a
    walkout's way. Add footings. Knee bracing options are here too. (FRAME 7:42–8:24)
15. **Beams:** in beam mode, draw a new beam from one footing to another. Select a beam
    (labelled B1, B2…) to set drop or flush, size, plies and material (PT, LVL, glulam, steel).
    (FRAME 8:26–9:21)
16. **Warn, never block.** Out-of-code spans or cantilevers show a warning; "you're the expert,
    you can override". (FRAME 9:23–9:48; STAIRS)
17. **Regenerate beam** re-solves one selected beam and its footings as if drawn fresh.
    **Distribute footings** spaces a beam's footings evenly, keeping the right cantilever.
    (FRAME 9:50–10:29)
18. **Reset** appears once anything has been edited and re-solves the whole frame from
    scratch. (FRAME 10:31–11:08)
19. **Joist tab:** joist spacing and joist size. (FRAME 11:11–11:18)
20. **Joist spacing follows the decking.** Angled decking in a zone switched the joists to
    12″ o.c. automatically; the joists and beams also get joist tape. (ZONES 3:06–3:52)
21. **Post load schedule on the plans:** the load on each footing (tributary area) and what
    each footing type can carry for the soil. Permit offices like it. (SKETCH 12:06–12:49;
    FIVE 6:15–6:25)

## 3. Reshaping a drawn deck (the "what if it were 2′ wider?" moment)

22. **Handles:** squares at the corners and bars on the sides. Drag a side in or out; Esc
    cancels mid-drag. (FRAME 12:38–13:04)
23. **Chamfer a corner:** click the corner, press "Chamfer", drag the green handle to the size
    you want. Ctrl-click several corners to chamfer them the same. (FRAME 11:33–12:25;
    SKETCH 7:10–7:49)
24. **Lasso** several corners, then drag them all together; the new sizes show live.
    (FRAME 13:04–13:52)
25. **Breakpoints:** split one edge so railing, fascia, picture frame and skirting can change
    partway along it, e.g. where the house wall ends. It is added automatically when an edge
    half-touches the house. (FRAME 6:08–7:00; ZONES 9:24–10:07)
26. Every reshape re-solves the framing in a couple of seconds. (FRAME 12:14–12:25, 13:43–13:56)

## 4. Stairs, landings, ramps

27. **Stair width is measured from cut tread end to cut tread end.** Code needs 36″ clear. A
    sleeved 4×4 post on each side eats about 7″, so about 50″ is needed, and past 48″ you may as
    well go to 60″. **The default is 60″** (a company setting). (STAIRS; SKETCH 5:32–5:41)
28. **Live preview while placing.** It snaps to corners and wraps round inside and outside
    corners ("waterfall"). Rails adjust when stairs are placed. (STAIRS)
29. **Slope makes stairs longer automatically.** Total rise is auto, or overridden by hand.
    (STAIRS)
30. **Stair panel (ST1):** stringer spacing defaults to what the tread material needs, not a
    flat 12″. Top step flush or one down. Stair footings, middle supports (two posts with a beam,
    notched posts, one post with Y-bracing), railing on or off per side, graspable handrail
    left/right/both or a crossover bracket. (STAIRS)
31. **+ Landing:** confirm the deck height, landing shape (square, rectangle, 45°) and stair
    width. Then move the mouse: the preview shows the landing height and **risers above and
    below**. Move it right up to the deck for a **flush landing**, which reframes the deck as a
    bump-out. The upper flight overlaps the landing to bear on it. Then the **lower flight is
    offered straight away**. (STAIRS; SKETCH 5:09–6:49)
32. **Ramps:** a 1:12 slope by default; click the runs and landings, then it frames them with
    a concrete pad at the bottom. **Box steps** come off a door sill (sill height → risers).
    (STAIRS)

## 5. Decking, zones, extras

33. **Zones:** draw a zone inside the deck (snaps, typed lengths); each zone has its own
    decking direction (45°, herringbone…) and joist direction. (ZONES 1:17–3:06)
34. **Picture frame:** mitred or interlocking, number of boards, on or off per edge. It
    upgrades to a double frame or divider board when a run passes the longest board (20′).
    (ZONES 4:00–6:26, 6:36–6:46)
35. **Divider board:** placed at the cheapest spot for least waste, lined up with bump-outs and
    house corners. You can drag it (live board lengths shown), add more, make it single, double
    or triple, or "auto replace". (ZONES 6:46–9:04)
36. **Skirting per edge** (with breakpoints); the framing behind it gets painted black and
    charged. (ZONES 9:04–10:50)
37. **Benches:** click a corner and drag along the edges; set the boards, height, post spacing
    and frame. (ZONES 11:21–12:56)
38. **Roofs:** two clicks on opposite corners. Gable, shed or hip; pitch; house attachment
    (ledger, roof tie-in, on the wall, freestanding). Roof columns replace rail posts, and
    railing re-spaces around them. Roof posts get their own footings when the deck is low;
    otherwise the load path is checked into the deck framing. (ROOFS 1:09–8:06)

## 6. After the drawing

39. One drawing feeds everything: 3D, AI render, takeoff with cut list and board map, plot
    plan, proposal with signature, and a permit PDF with plan, elevation, connection details,
    post load schedule and plot plan. (FIVE whole video; SKETCH 9:54–13:38)
40. **Export page defaults are starred**, so every job prints the same permit package.
    (SKETCH 10:36–11:15)

## Where we differ on purpose

- **House mapping:** we trace the house from Google's Solar API (`api/_solar.js`) and must get
  it really accurate. DeckBuild's videos only show the house drawn by hand.
- **Structure after the sale:** the rep sells from the drawing on auto framing; once the job is
  won, framing and footings are finished on the same drawing without changing the sold price.
- **Money stays Knowify-shaped** (CLAUDE.md): none of this changes Invoices, Bills, Purchases
  or Vendors.

## Videos still to read (YouTube rate-limited them)

| Video | Why it matters |
|---|---|
| [Accurate Deck Takeoffs and Cut Lists](https://www.youtube.com/watch?v=okHEwEARMrw) | takeoff from edited framing |
| [Drawing Your First Deck](https://www.youtube.com/watch?v=sK6cyCiMp8Y) | basics |
| [Custom Deck Railing, Gates, Privacy Panels](https://www.youtube.com/watch?v=aGtiebiQ5C4) | railing per section |
| [Finishes Mode, Railing, Decking and Lighting](https://www.youtube.com/watch?v=5CwjnRGAqI8) | finishes panel |
| [House Mode, Doors, Windows in 3D](https://www.youtube.com/watch?v=2rOczUmw5Fw) | **house drawing: compare with our Solar mapping** |
| [Creating Automatic Plot Plans for Permits](https://www.youtube.com/watch?v=5jafJ31jZ_0) | plot plan |
| [Interactive Deck Proposals On The Spot](https://www.youtube.com/watch?v=GKIN3MXfDCw) | proposal |
| [Furnishings and Landscaping Guide](https://www.youtube.com/watch?v=P0t34dE_ukY) | low priority |

How the transcripts were pulled: `yt-dlp --skip-download --write-auto-subs --sub-langs en`
from a home connection (cloud IPs get "confirm you're not a bot"), with `--sleep-subtitles 45`
or more. More than about 6 in a row gets HTTP 429.
