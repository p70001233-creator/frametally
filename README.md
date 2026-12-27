# FrameTally

**Find missing animation frames across computers before transferring the renders.**

Split a shot between a laptop and a workstation? One folder might have a gap that the other machine already rendered. FrameTally compares small lists of filenames and sizes, assigns one source per frame and gives you the exact gaps to send back to the renderer.

![Two machines cover five of eight frames. Frame 3 needs a choice. Only frames 5, 6 and 8 are missing.](docs/coverage.svg)

## Try it in a minute

1. Download the repository from **Code → Download ZIP** and extract it.
2. Open [FrameTally.html](FrameTally.html) in a recent desktop browser. It runs offline with no install.
3. The built-in demo has 48 frames spread across three computers. Click **Review** and choose a copy for each overlap. The total assigned rises from 41 to 44.
4. Click **Blender** to get `-f 1025..1026,1043,1048`. These four frames have no nonempty copy.

## Check your own shot

- **On each machine**, select **Add folder** and choose the folder containing numbered images. The first import replaces the demo. Click the machine name to give it a clear label. Use the download arrow beside it to save a JSON inventory.
- **On one machine**, use **Import inventory** to select the inventories together. If every folder is available locally, just use **Add folder** for each one.
- **Set the shot range** from your render settings. The inferred range cannot see absent frames before the first file or after the last one. Use step 2 for renders on twos.
- **Review overlaps** and compare the images yourself when necessary. Even identical sizes can hide different renders. A zero-byte file never wins.
- **Collect the files** with the copy button beside each transfer list or use **Save plan** for the optional command-line tool below. After collection, scan the final folder again and check the images visually.

Inventories contain machine labels, image basenames and sizes. They exclude parent paths and image bytes. Review labels and filenames before sharing them. Reloading clears the session. Changing machines or switching sequences resets overlap decisions.

## Worked example

Import [studio.json](examples/studio.json) and [laptop.json](examples/laptop.json) together, then set the range to 1–8. These are sample inventories with no image data. They reproduce the diagram above.

| Frames | What happened | Action |
| --- | --- | --- |
| 1–2 | Only Studio has them | Collect from Studio |
| 3 | Both machines rendered it | Pick the correct copy |
| 4 | Studio wrote an empty placeholder | Collect from Laptop |
| 5–6, 8 | Neither machine has them | Re-render these three frames |
| 7 | Only Laptop has it | Collect from Laptop |

## Optional command line

Use Node.js 20 or later. No dependencies or installation are required. From the repository root, try the example.

```sh
node cli.mjs plan examples/studio.json examples/laptop.json --start 1 --end 8
```

The report lists the overlap at 3, the empty file at 4 and the gaps as `5-6,8`. With the correct scene and output settings, the corresponding [Blender arguments](https://docs.blender.org/manual/en/latest/advanced/command_line/arguments.html) are `-f 5..6,8`. The plain list uses [Deadline frame list syntax](https://docs.thinkboxsoftware.com/products/deadline/10.3/1_User%20Manual/manual/job-submitting.html).

### Collect real files

Run the scan commands on the corresponding machines. Substitute your own folders and expected range. Use a unique inventory filename on each machine.

```sh
node cli.mjs scan ./renders --name Studio > studio.inventory.json
node cli.mjs scan ./frames --name Laptop > laptop.inventory.json
```

Bring both inventories together. For manual choices, import them into the HTML tool and save a plan. If the first listed machine should always win an overlap, you can do this instead.

```sh
node cli.mjs plan studio.inventory.json laptop.inventory.json --start 1 --end 8 --prefer-first --json > shot.plan.json
```

Give each contributor the resulting plan. On Studio, copy just the assigned files from the original folder into a **new** directory.

```sh
node cli.mjs pack shot.plan.json Studio ./renders ./send-studio
```

Repeat for Laptop with its own label, source directory and new destination. Transfer the resulting folders through your usual channel. The tool never uploads the renders. Use a stable source folder while packing. A failed copy may leave partial output, so check the error and retry with a new destination.

| Option | Effect |
| --- | --- |
| `--sequence "take.#.exr"` | Choose a single sequence if multiple names are present. One # represents all final digits. |
| `--start 1 --end 96 --step 2` | Expect frames 1, 3, …, 95. Both bounds are inclusive. |
| `--prefer-first` | Choose the first nonempty candidate in input order, then inventory order. |
| `--json` | Export a plan. Unresolved choices block export. Missing frames are listed separately. |
| `--check` | Return exit code 2 for gaps or unresolved overlaps. Errors return 1. A clean check returns 0. |

The planner also accepts local directories directly, e.g. `node cli.mjs plan ./Studio ./Laptop --start 1 --end 8`. Use distinct folder names, or generate inventories with explicit labels.

## Scope and limits

- One flat folder per source. Only the final digit run before a supported extension is a frame number. In `take-001.png`, the dash is a separator. Negative frame numbers and filenames containing literal # or colons are unsupported.
- Prefix and extension are case-sensitive grouping keys. Padding may vary and is preserved on copy. Check padding before importing into an editor. Compare the same shot, version and pass on every machine.
- Supported extensions include EXR, DPX, PNG, JPEG, TIFF, TGA, BMP, WebP, HDR, CIN, SGI, IFF, AVIF, PIC and PSD.
- Up to 32 sources, 100,000 files per inventory, 250,000 files per session and 100,000 expected frames per plan. Frame numbers run from 0 to 999,999,999.
- The checker uses file metadata. It cannot detect black images, damaged pixels, partial writes with nonzero size, or an incorrect render version. Packing checks file sizes and skips no assigned entry silently. It cannot detect same-size edits.

## Why this project exists

[An animator splitting work across computers](https://blender.stackexchange.com/questions/5010/how-to-render-specific-frames-of-an-animation) described needing to render just the gaps. [Existing sequence checkers](https://www.cgtools.app/sequence) can already spot gaps in a folder. FrameTally adds a step before the large files move. It combines inventories from independent machines and returns a separate pickup list to each contributor.

## Contribute

See [CONTRIBUTING.md](CONTRIBUTING.md) for local checks, the shared planner and how to rebuild the portable file. Released under the [MIT License](LICENSE).
