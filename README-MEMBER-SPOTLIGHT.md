# Batu Kunci — Member Spotlight update

## Included
- Operator-only Member Spotlight manager inside `app.html` Settings.
- Fields: transparent PNG portrait, separate background image, name, position, division, personal quote, display order, and active/inactive status.
- Public View carousel in `view.html`, placed **above** the existing “Ide tim, jadi karya yang bisa dilihat” hero.
- Portrait uses `object-fit: contain` so its transparent edges remain intact and the cutout can overlap slightly into the copy column. The stage does not clip the portrait; only the outer rounded card clips at its edges.
- Background image is separate per member and uses `cover` so it automatically fills/crops to the available card area.
- Photo transition: current cutout exits left, next cutout enters from above; previous/next buttons remain available.
- Auto-advance interval configurable from 3 to 20 seconds.
- Spotlight members are archived by setting `active=false`; records are not deleted.
- Public read / workspace-admin write Firestore rules.
- Spotlight-only Google Drive link sharing in Apps Script finalization; other normal uploads do not change their sharing behavior.

## Files to replace/add
Replace:
- `app.html`
- `app.js`
- `view.html`
- `firestore.rules`
- `Code.gs`

Add:
- `member-spotlight-admin.js`
- `member-spotlight-view.js`
- `member-spotlight.css`

All other files are retained from the Build v36 full archive.

## Deployment order
1. Back up the active repository and current Apps Script project.
2. Replace/add the frontend files in the GitHub Pages repository, preserving the root paths.
3. Publish `firestore.rules` from Firebase Console or with Firebase CLI (`firebase deploy --only firestore:rules`).
4. Open the existing Apps Script project used by `UPLOAD_SCRIPT_URL`, replace its code with this `Code.gs`, then Deploy → Manage deployments → Edit → New version → Deploy. This is required so Spotlight portrait/background uploads can be set to Anyone with the link — Viewer without changing sharing on other uploads.
5. Sign in to Batu Kunci as Workspace Admin → Settings → Member Spotlight. Upload each portrait as a PNG with real transparency (alpha channel), then upload that member’s background separately. Fill name/position/division/quote/order and save. The portrait uploader checks the PNG signature and, where supported by the browser, checks that the image contains transparent pixels.
6. Enable “Tampilkan Spotlight” and save the display settings when the roster is ready.
7. Open `view.html` in a private/incognito window to verify public reads and transitions.

## Notes
- Default Spotlight visibility is OFF; the section stays hidden until an Admin enables it and at least one active, complete member record exists.
- Images are uploaded to the existing Batu Kunci profile/media folder via the resumable Drive uploader. Spotlight assets are individually shared by link at finalization. The portrait is displayed from the original Drive file URL rather than a generated thumbnail to preserve PNG alpha. This permission is needed because the public page is read-only and does not require login.
- Public View only reads `workspaceSettings/memberSpotlight` and active `spotlightMembers`. It cannot create or edit records.
- Auto-slide pauses while the card is hovered/focused or the browser tab is hidden. Manual navigation restarts the timer.
- Existing project, gallery, calculator, schedule, chat, and operator pages are otherwise retained from Build v36.

## Smoke checks
- Admin can add/edit an entry, upload transparent PNG portrait/background, change order, disable and re-enable a member.
- Non-admin member cannot see the management panel or write Spotlight documents.
- Anonymous/private-window Public View can read the enabled section and uploaded images after Firestore Rules and Apps Script are deployed.
- Previous/next buttons switch members; the old portrait exits left and the new portrait enters from above.
- Auto-slide honors the selected duration; only one member disables navigation/auto-slide.
- Section remains above the existing public hero and responsive layouts avoid horizontal overflow at 360px, 390px, tablet, and desktop widths.
