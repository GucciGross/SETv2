# Teach from a shared canvas

An owner enables **Canvas** under **Settings → Work surfaces**. Switch to **Studio** and open **Canvas**. Every member can explore and present the workspace board. Editors and owners can save it. **Save makes the entire board visible to workspace members, including speaker notes.** The board stays private to that workspace.

## Make a lesson

1. Start with existing page cards or choose **Add → Color study template** on a board with no placed objects or frames. Try **Present** for a two-frame art lesson. Each color, shape and line of text remains editable.
2. Drag the background to pan. Scroll to zoom around the pointer, or use the zoom buttons and **Fit all**. Choose a card, shape, image or text object on the canvas or from the object list at the bottom. Double-click a page to open it.
3. Drag an object or enter its position and size. Use the arrows in its properties to change the layer. **Connect to** draws a line between placed objects. Page links also appear automatically. Add an image description for people using the text view.
4. Choose **Frame this view** in the toolbar or the **Add** menu. This places a 16∶9 viewport around the center of the current view. Adjust its coordinates and width, or drag its title. Moving or deleting a frame leaves the objects in place. Page cards inside a new frame become placed objects. Move other graph cards to place them.
5. Add a title and optional shared notes. Select an existing published H5P activity to make it playable from that frame. Use **Move frame earlier** and **Move frame later** to change the sequence. The frame order in the list is the presentation order.
6. **Present** previews the current layout, including unsaved changes. Use **Text view** for the full object text, image descriptions, shape colors and links. On phones, slide text also appears beneath the artwork. **Play activity** launches the currently published H5P revision through SET's existing player. An unavailable activity can be detached by selecting **None**. Practice results do not certify a learner or complete a path.
7. **Save** commits the layout. Creating a page or uploading an image saves the source immediately. Undoing or removing its placement leaves the source in the workspace.

| Keyboard action | Result |
| --- | --- |
| Tab to the object list and select an item | Center it and focus the canvas |
| Arrow keys on the canvas | Move the selection one pixel for an editor, otherwise pan |
| Shift and an arrow key | Move the selection ten pixels |
| Ctrl or Cmd + Z, add Shift to redo | Undo or redo a layout edit outside a text field |
| Ctrl or Cmd + S within Canvas | Save |
| Right or Page Down, Left or Page Up | Next or previous frame in presentation |
| Home or End | First or last frame in presentation |
| Escape | Exit presentation or clear selection |

The controls work without AI. The current board is shared, with explicit saves and no live merging. If a request fails, keep the board open and retry **Save**. An exact retry after a lost response returns the same version. If another editor won, **Download canvas JSON** first, then **Reload** and reconcile with their version. The download contains layout, text, notes and referenced IDs. Protect it like workspace content. It excludes image bytes, pages, H5P packages, access grants and automatically displayed graph cards. It is a layout export, and cannot restore an entire workspace.

## Headless contract

Use `GET /api/v1/spaces/{spaceId}/canvas` with `canvas:read` and `PUT` on the same path with `canvas:write`. Use workspace grants without a document or course restriction. Access to the canvas does not grant separate access to page text or image bytes. The web app uses the session form at `/api/spaces/{spaceId}/canvas`. Both paths and the MCP tools share the persistence service. The generated contract at `/api/v1/openapi.json` and the MCP catalog at `/api/mcp/docs.json` describe the object fields.

An MCP client calls `read_canvas` with an empty object under `mcp:read`. To change the board, preserve other objects, supply the last version and pass the complete result to `save_canvas` under `mcp:write`. A current owner or editor role is required. Below is a first save for an **empty** canvas.

```json
{
  "version": 0,
  "board": {
    "format": 1,
    "objects": [
      { "id": "10000000-0000-4000-8000-000000000001", "kind": "ellipse", "x": 90, "y": 90, "width": 280, "height": 280, "color": "#db5238" },
      { "id": "10000000-0000-4000-8000-000000000002", "kind": "text", "x": 450, "y": 180, "width": 420, "height": 160, "text": "Mix a cooler red.", "size": 36, "color": "#223850" }
    ],
    "links": [],
    "frames": [
      { "id": "10000000-0000-4000-8000-000000000003", "x": 0, "y": 0, "width": 960, "title": "Color temperature", "notes": "Compare two samples." }
    ]
  }
}
```

A successful write returns the new `version`. The next write must use that value. HTTP 409 requires a fresh read. A stale write never replaces another editor's work. A save emits a workspace `canvas_updated` event containing the version, plus a best-effort activity entry. Retries by the same actor with the same board and original version are recognized while that revision remains current.

- Coordinates are integer pixels from the upper left in canvas space. IDs are unique lowercase UUIDs. Objects render back to front. Links use two distinct object IDs as `source` and `target`.
- A board supports 500 placed objects, 100 frames, 1,000 connectors and 1 MiB of compact JSON. The editor uploads PNG, JPEG, WebP, GIF and AVIF images up to 10 MiB through workspace file storage. Only completed workspace image uploads, active pages and published, unarchived activities can be referenced on save.
- A presentation reads the current board. It has no independent publication snapshot, assignment or submission workflow. References stay live. If a source disappears, detach or replace the unavailable reference before saving again.
- Migration `112_canvas.sql` adds one versioned JSONB layout per workspace and follows the pending-upload columns in `111_attachment_storage.sql`. Existing layouts have no server row. On first open the editor uses valid coordinates from legacy browser storage as hints. It only shares page positions when a card is placed and the board is saved.

## Design and verification

The existing React elements and SVG links keep page navigation, keyboard controls, touch handling and the same rendered objects for editing and playback. A raster scene would require a separate accessible representation of the interactive controls. The ordinary DOM remains practical for the bounded placed-object model. Large graph performance and simultaneous editing need further testing before raising those limits. This change adds no rendering dependency.

Run the server and web unit tests for `canvas.test.ts` and `components/canvas/model.test.ts`. With Vite on loopback run `python web/scripts/canvas-smoke.py` for synthetic editor, viewer, recovery and presentation checks. Set `SET_DESIGN_SCREENSHOTS` to an existing directory outside the checkout for captures. The browser test intercepts H5P launch and checks unavailable activity handling. For real API, agent and H5P checks, follow the isolated stack guardrails in [AGENTS.md](../AGENTS.md) and run `server/content-smoke.mjs` and `server/training-game-smoke.mjs` with the disposable flag and port. The separate `server/smoke.mjs` suite expects a fresh demo-seeded CI instance.
