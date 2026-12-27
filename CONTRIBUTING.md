# Contributing to FrameTally

A useful bug report includes a few invented filenames and byte sizes, the expected range and step, and the result you expected. Please keep real client data out of issues.

## Local development

Use Node.js 20 or later. The build and tests use only built-in modules.

- Run `npm test` for unit and command-line tests.
- Change the sources in `src/`, then run `npm run build` to regenerate `FrameTally.html`.
- Run `npm run check` to check the built file and tests together.
- Commit the updated portable file alongside any source changes.

The browser and CLI share `src/core.mjs`. Keep file reads, writes and DOM operations out of that module. The offline build inlines the browser entry point, planner and CSS into a single HTML file. Do not add external fonts, analytics, network calls or automatic writes to render folders.

## Before a pull request

1. Test the built-in demo. It should show 44 of 48 frames found, three overlaps and four missing frames.
2. Resolve the overlaps, switch to Blender and check that the output is `-f 1025..1026,1043,1048`.
3. Import the two example files together, set the range to 1–8 and verify the table in the README.
4. Add a regression test for changed behavior and describe the user-visible result.

The planner must account for every expected frame exactly once as assigned, missing or awaiting a choice. Never assume equal file sizes mean equal content.
