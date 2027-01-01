# PlotVista

## Open the homepage

From this folder run `python3 server.py` with Python 3.12, or double-click **Start.command** on macOS. Open [PlotVista](http://127.0.0.1:8731/) in a WebGL 2 browser. Keep the server running while using either interface. Press Ctrl+C to stop. The included build works without Node. The example and existing projects work without the PDF or image libraries.

**Try the demo** opens the shared workspace. You can also use **Log in** with username `demo` and password `123456789`. On a new installation it contains Kilmanambedu (655 plots) and Siruvani Avenue (272 plots). The demo is shared and editable. A change to a published demo project affects its customer link. Keep private plans out of the demo.

**Sign up free** creates a separate empty workspace on this server. Choose a username and a password of 8 to 128 characters. Use **My projects → New project** to start. The logo in the editor takes you back to the workspace. Use **Log out** there or under **Projects**. Each account has its own list, projects, edits and publication controls. Buyers need only the published link.

The React homepage and account pages require the Python server. The offline HTML examples below do not support signup or login.

## Manage projects

1. **New project** creates a separate draft. Enter the name customers should see. Choose **Use the example layout** to try publishing now, or install the upload dependencies below and select a PDF, PNG or JPEG. Each import creates independent plot records, even for the same drawing.
2. Every plot starts **Available**, including those with unknown numbers or dimensions. The example has 655 plots. Select a plot and choose **Edit details → Availability** to set Available, Reserved, Sold or On hold. **Save changes** updates that project. Restoring a plot removes all its edits and resets its availability.
3. Review the actual outlines, numbers and dimensions. **Publish → Publish project** generates a read-only customer link. **Share → Copy link** retrieves it again. Open the customer link in a second window and select the same plot. Changes saved by the admin appear on the same link, usually within two seconds while the viewer is active. The selection and camera stay in place. If the viewer says Reconnecting, displayed data can be stale.
4. **Share → Unpublish project** revokes the link. Open online viewers see a notice on their next refresh. Republishing generates a different link. Previously viewed or downloaded data cannot be recalled.

The customer map uses green for Available, gold for Reserved, red for Sold and purple for On hold. Selecting a sold plot keeps it red and shows a Sold badge. Other selections turn orange. The admin map keeps its drawing review colors. **Admin** shows the availability counts. Saving a status never confirms an inferred number or size by itself.

## Review warnings in 3D

An amber dot on a plot label marks a warning. Unnumbered plots show their boundary reference. Select **Review** under the search field or open **Plan check** to filter by number, size or outline. Selecting a warning focuses the plot in the model. The details card explains the issue. You can publish immediately or make corrections in 3D. Customers do not receive the warning report.

Checks include missing or suggested values, conflicting numbers, overlapping plots, and differences from an explicit printed plot count or recorded site area. Shared edges are allowed. A saved availability change leaves unresolved warnings visible. Existing rules for saving edits, including unique plot numbers, still apply.

On new vector PDF imports with a comparison image, the importer samples contrast along plot outlines. This check can flag faint or shifted lines and cannot certify boundary accuracy. **Compare PDF** opens the source overlay when available. Older projects retain their original extraction data. Partial overlaps between individually filled lots can be reviewed in 3D. Files without usable geometry or with ambiguous nested outlines can still fail conversion.

## Explore in 3D

Open a customer link or the standalone **customer.html** sample. In the sample, search for **33**, choose **Villa**, switch to **Street**, then try the moon and rain controls. The standalone sample starts with every plot available. Use a published project to see saved availability.

* **Plot** frames the selected plot from above. **Street** gives a ground-level view of its frontage. Drag to orbit and scroll or pinch to zoom. **Park** appears on layouts with mapped parkland.
* **Walk** starts by the selected plot, on a park path when entered from Park, or on a street when available. Drag to look around. Use W/S to move, A/D to step sideways, or the arrow keys to move and turn. On touchscreens, hold the on-screen arrows. Exit with **Exit** or Escape. **3D view** returns to the complete layout. **Top view** hides buildings, street activity and rain for boundary review.
* Switch day and night, toggle rain, or pause the trees, people, cars and rainfall. Motion starts paused if your device requests reduced motion. Cars follow suitable marked roads. People use mapped road edges and park paths. A drawing without road markings can still show a home from the front, but has no simulated traffic.
* In **Customer View**, compare **2 BHK**, **3 BHK**, **Villa** and **Duplex** exteriors. Each sold plot gets a consistent villa or duplex based on its boundary ID. Choose **Reset** to restore that model or **Remove** to clear a preview on another plot. Choices stay local to the current selection. They never change availability, project data or another customer's view. Admin View keeps the plots clear for editing.

The buildings are illustrative exterior designs scaled to the drawn outline, even where a printed size is missing. Direction is estimated from nearby road markings when available. A model does not establish what is actually built, room sizes, legal setbacks or construction feasibility. The streetscape is generated from the plan.

## Live plot viewers

The details card on a published link shows how many active browser sessions have selected this plot, including the current viewer. The same plot on a different share link has a separate count. Admin pages and offline copies do not report views. Tabs in one browser share a session cookie scoped to the link. Separate browsers or devices count separately. If cookies are blocked, each tab counts separately.

Counts use the existing two-second update request. Switching plots, hiding the tab or closing the card releases the old selection. An interrupted connection expires after 10 seconds. The server keeps this activity in memory and sends only the count to other customers. For a deployment with several server processes, use a shared store with expiring entries. A reverse proxy must preserve the session cookie and the X-Plot-View and X-Plot-Viewers headers.

## Customer interest form

In Customer View select a plot and choose **I'm interested**. The form shows the project, current availability and the selected plot or boundary. Customers can enter their name and phone number, check the preview and correct either field. Closing the form clears the inputs. An enquiry never edits the layout or reserves a plot. Sold plots hide the interest button. If a plot is marked Sold while the form is open, the viewer closes the form. Available, Reserved and On hold keep the existing enquiry option.

This build includes the frontend only. Published links and downloaded HTML files open in preview mode. No contact data is stored by the app or posted in this mode.

### Connecting a future API

The integration is in `interest.cjs`. To enable sending for published projects, the customer page must include `interestEnabled: true` alongside the version in its `live` object. Enable it only after adding the following endpoint to the customer service. The supplied read-only server still rejects POST requests.

~~~http
POST /p/{publicationToken}/interests
Content-Type: application/json

{"plotUid":"aabbccdd00112233","name":"Mira Test","phone":"+12025550113"}
~~~

Resolve the published project from the URL and the boundary from `plotUid` within that project. Labels such as ~34 or B007 can change. The form trims names and accepts phone numbers containing 7 to 15 digits with an optional leading plus. It removes common formatting separators before submission. Validate the data again on the server.

The frontend shows **Interest registered** only after a successful 2xx response with `{"received":true}`. It keeps the form open for a manual retry after errors or a timeout. Use HTTPS for customer contact details, keep submissions out of the public plan and live update responses, and avoid logging names or phone numbers. Offline HTML always uses preview mode.

## Upload your own plans

Install the importer dependencies once in a Python 3.12 virtual environment. Stop any earlier server before restarting.

~~~sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python server.py
~~~

On Windows the interpreter in the virtual environment is .venv\Scripts\python.exe. The macOS launcher uses .venv/bin/python when present. Use only trusted plans with this local converter. Files are limited to 8 MB and images to 12 megapixels. Poppler's optional pdftoppm command enables the original drawing comparison for supported CAD and brochure sheets. The bundled comparison needs no extra installation.

## Optional OpenAI fallback for uploads

The default setup works locally without a key. To enable AI on this computer, run `python3 ai_config.py` in the project directory and enter an [OpenAI API key](https://platform.openai.com/api-keys) at the hidden prompt. Reload the workspace. The helper writes a private plaintext file at `data/openai_api_key` outside Git. Exclude it from shared backups. Alternatively, set `OPENAI_API_KEY` in the server environment before starting it. The environment takes precedence. To disable AI for the whole server, remove the key file, unset the variable and restart.

The key serves **all accounts on this local server**, including the shared demo. API usage is billed separately. With a key configured, **Use AI if needed** defaults to on for uploaded plans. Uncheck it to keep a file local. An eligible request sends the entire single-page vector PDF or the full deskewed image for scans, PNGs and JPEGs, along with candidate positions to OpenAI's Responses API using GPT-5.4 mini with `store: false`. Only upload plans you have permission to share. Existing projects, bundled samples and clean conversions skip AI.

* On uncertain imports the model can suggest missing numbers and sizes, or flag land uses. Review checks up to 200 candidate outlines per upload. Triggers include missing values, conflicting labels, weak PDF alignment, existing extraction warnings and an explicit plot count mismatch.
* If local extraction declines a sheet, recovery needs 2–200 usable closed vector shapes. AI chooses among their IDs. PlotVista constructs a draft only when the returned regions form a connected, non-overlapping site with at least two lots. The resulting land-use assignments and geometry are part of the draft and are visible if published. Review them in 3D before sharing. If no usable outlines are found on a scan, upload a sharper copy. AI cannot draw new boundaries.
* Suggested numbers and sizes stay private until saved through **Edit details**. Publication remains available with warnings. The server attempts at most one call per upload, with a 30-second socket timeout and no retries. If AI is busy, unavailable or returns unusable data, PlotVista retains the local result or original conversion error.

## Where links work

The default configuration keeps both interfaces on this computer. The local homepage, signup and workspace listen at 127.0.0.1 on port 8731. This is a local pilot with public demo credentials and open signup. Never forward that port or host the project directory as a public website. Only the customer listener on port 8732 serves published layouts. Anyone with a working link can read and copy those details.

**Another device on a trusted local network** can reach the viewer when started with the computer's private IPv4 address. Replace the example address below with the actual address of the server. Use one configuration at a time.

~~~sh
PLOT_LAN_IP=192.168.1.20 .venv/bin/python server.py
~~~

This uses plain HTTP within the network. Keep the computer awake and allow access to port 8732 only from the trusted network. Open Admin on the server computer and copy the link again after changing the address.

**Remote customers** need a reachable HTTPS host. Set up an HTTPS reverse proxy on the server that forwards only /p/ requests, including the changes query string, to http://127.0.0.1:8732. Disable response caching and redact access links from logs. Set the origin to your own HTTPS domain without a path and restart.

~~~sh
PLOT_PUBLIC_ORIGIN=https://plots.example.com .venv/bin/python server.py
~~~

Setting the origin changes generated links. It does not register a domain, configure a proxy or deploy anything. This is a local pilot. For a production rollout, use a managed web service with access controls, request limits, monitoring and backups. Keep conversion isolated from public requests.

## Project data and backups

**Upgrading a previous single-user installation** assigns its existing projects to the shared demo account. Existing names, saved edits, IDs and published links remain intact. Back up an old database before upgrading. Only use this migration on data intended for the demo.

Login uses local usernames, randomly salted scrypt password verifiers and a session cookie. Sessions expire after 12 hours or a server restart. There is no email verification or password recovery in this version.

Accounts, project geometry, source comparison, edits and links persist in **data/projects.sqlite3**. Set PLOT_DB to choose a different file. Each save checks the current project version, so a stale tab cannot overwrite newer changes. Reload if another window has saved first.

To transfer all live projects, stop the server and copy the database securely with the app. Keep the same customer origin to preserve existing URLs. Protect the database and admin downloads. The distributed ZIP includes the application and both samples. Saved accounts and the local project database stay on your computer. The original standalone HTML files and their browser edits remain separate from the database.

## Drawing review and offline files

Open **index.html** directly to edit a standalone copy of the example. Opening an HTML file skips the project service and publishing. **customer.html** is an offline customer snapshot. Select **Inspect plot 33 → Compare PDF** to see the original lines. Toggle outlines or choose **Whole site** and pick a plot. Close the comparison and choose **Edit details**.

Admin View and Customer View display the same plot numbers at every zoom level. The sample opens with 329 printed numbers and 318 suggestions marked with `~`. The eight remaining plots stay selectable without a number. Use the **#** button to hide or restore labels. Zoom in to enlarge small labels in dense rows. Customers can search either 34 or ~34 to find a suggested number. Saving a confirmed number takes precedence over a suggestion. Dismissing a suggestion removes it from both views. Customers have read-only access and see availability colors. Suggested dimensions and the drawing review evidence remain private.

| Group | Initial count | Meaning |
| --- | ---: | --- |
| Green · Matched | 59 | A printed number and two lengths supported by the plan, including complete shared edges |
| Blue · Suggested | 260 | A provisional number, length or both complete the pair of dimensions and number |
| Sand · Review | 336 | A number or size is still missing |
| Purple · Edited | 0 | The admin has changed details or dismissed a suggestion |

An edited plot may still have missing information. **Plan check** groups each outline once. Search by printed number, provisional number or boundary reference such as B007. A tilde marks a provisional number. Select **Admin → Find blank plot** to locate a boundary with no saved number. All 655 plots can be selected. Plots 374 and 377 have separate outlines.

Click **Edit details** to enter a number, size with units, availability, facing, price with currency or customer notes. To accept a suggestion, select **Use** in the edit form and save. You can also type a correction or dismiss the suggestion and save. An edit to one field leaves the other fields unconfirmed unless you explicitly enter or accept values. Editing details never resizes the plot. To undo an edit, choose **Edit details → Restore original details** and confirm.

**Admin → View edits** lists the plots you have changed. **Plan check** also shows the original extraction evidence. Estimates come from the original drawing. Editing a plot does not automatically propagate your value down the row. If a saved ID conflicts with a proposed ID, it takes priority. Duplicate saved numbers are blocked.

## Download snapshots

- **Admin → Download admin draft** saves a standalone editable HTML file with the current values, suggestions and source comparison if available. Open that file in a browser on the other computer. Keep it private. After further edits, download a fresh draft to carry them to another device.
- **Admin → Download customer view** saves a separate HTML file with the public details. Suggested numbers are marked with a tilde. The copy omits the PDF crop, inference evidence, suggested dimensions and admin controls. The bundled **customer.html** is the initial customer view. Recipients can inspect the data in their downloaded file. Send only the intended customer copy.

Standalone edits use browser storage. Download an admin backup before changing devices or clearing storage. Downloads do not synchronize with live projects.

Drag to orbit, right-drag to pan and scroll to zoom. On touch screens use a one-finger drag and a two-finger pinch. The top view follows the sheet orientation.

## What the importer handles

The importer keeps the layered CAD reader and tries the brochure reader first for clipped sheets. If a sheet has one rectangular clipping mask and the brochure reader declines it, the simple grid reader checks whether all drawn lines fit inside that mask. It still rejects broken grids and unsupported artwork. The server logs drawing counts, reader choices, rejection reasons and timing. These counts describe PDF instructions, so a rectangle count is not a plot count.

Once the importer finds usable outlines, the project opens in the 3D editor. Use **Plan check** to review missing numbers or dimensions. You can publish with those fields blank or upload a revised PDF as a new project.

If those readers decline a vector sheet with at most one clipping mask, the filled-plot reader looks for separately filled polygons with selectable numbers or dimensions. It uses shared boundaries and labelled roads and parks to distinguish the site from detached annotations. Unitless dimensions can inherit units from an exact match in the printed size key. Duplicate numbers remain blank for review. This reader needs connected land, distinct plot numbers and either mapped roads or repeated dimension evidence. Scanned artwork and unlabelled fills alone are insufficient.

To exercise the image reader, run `TWO_ACRE_PLAN=/path/to/plot-layout-2-acre.pdf FIVE_ACRE_PLAN=/path/to/plot-layout-5-acre.pdf .venv/bin/python -m unittest -v test_scan`. These tests render each original as a PNG, JPEG and image-only PDF and verify all numbered positions, sizes and separation with external requests intercepted.

To check the two-acre source drawing, set `TWO_ACRE_PLAN` to the path of `plot-layout-2-acre.pdf` when running the Python tests. The regression checks all 40 numbered positions, dimensions, distinct boundaries, road and park areas and total site coverage.

* The layered CAD reader targets this specific 270° rotated AutoCAD export with the same line layers, site stroke encoding and font conventions. It extracts the two perimeter rings and the network of shared plot edges. It snaps nearby endpoints with a 0.11 m tolerance at the sample scale and nodes intersections on a 0.003 m grid. A short subdivision stroke may close an existing connection only when both ends already coincide with drawing nodes. This separates 374 from 377. Narrow strips, isolated land, roads, park space and labelled non-residential sites are treated separately. The thresholds and land-use rules are specific to this profile. Missing land-use tags can change classification.
* The brochure reader supports single-page vector layouts with a filled site outline, selectable road labels and at least two blocks containing straight dividers clipped to their outlines. It follows drawing transforms and the clipping boundaries, including curved corners. Artwork outside the site stays separate. Confirm the imported site, plots, parks, utilities and other land against the drawing. An X over a number has no assumed meaning. All plots start Available.
* A printed square-foot table outside the layout can supply areas by number or number range. The reader checks the drawing's area per square foot against the median of at least six unambiguous matches. At least 70% of the matches must agree within 5%. Conflicts and outliers go to **Plots → Review** in the admin. Enter corrected values using **Edit details**. Areas are printed totals. The model's relative scale cannot establish dimensions or legal boundaries. If the table is missing or inconsistent, the outlines remain usable without sizes.
* The simple vector reader is a draft mode for one closed, straight-line site subdivided into plots. It supports a clean line grid and nested plot outlines. It does not interpret decorative borders, complex roads, clipping masks, embedded images or curves. All eligible closed cells are treated as candidate plots, so check the land uses. A separate number and a size like `30 x 40 ft` can be read from selectable text. No scale is assigned.
* PNG, JPEG and single-page scanned PDFs work best with sharp rectangular grids on a light background. After the vector readers decline an unlayered PDF, PDFium checks for images covering at least half the page (40 megapixels of embedded image data maximum) and renders the sheet at 3000 pixels on its long side. The local reader corrects small rotations, finds closed interiors, aligns shared edges and reads labels with RapidOCR. It can distinguish labelled parks and road gaps. Dimensions require supporting text. Missing or duplicate numbers stay blank for review. Select a plot in 3D and use **Compare image** to inspect the private overlay. These drafts use approximate display scale. Broken dividers, irregular parcels, perspective distortion and blurry printing can still cause missing or incorrect plots.
* A failed conversion keeps the previous plan visible. When lines are broken or ambiguous, obtain the source CAD or a clean vector export. This prototype does not provide vertex editing, merging or splitting.

## Example verification

The example has 655 selectable residential polygons, 23 separately drawn other sites, two site components, roads and a park. 329 residential numbers are printed and 326 start blank. 132 plots have a pair of interior measurements and 104 more use a complete shared edge. That leaves 419 without a complete pair. An unnumbered plot may already have a size. Partial marked sides are shown separately when verified against the geometry. A row-based number or size remains a suggestion until the editor saves it.

The outer rings enclose about 129,158 m² at the printed scale. The document lists 128,446 m². That difference of about 712 m² is unresolved. The renderer follows the drawn exterior without rescaling it to match the total. Review exclusions, land-use boundaries and measurements with the source owner. The overlay checks alignment to the sheet. It cannot certify survey accuracy. Height, trees, paths, kerbs and lane markings are illustrative.

## Development

The Python server serves a shared shell from `shell.html` and injects the appropriate state for each request. `projects.py` handles SQLite storage and selects customer-visible fields. `projects.jsx` manages the projects, publishing controls and live updates. React renders the details and editing controls in `app.jsx`. The shared logic in `records.cjs` separates source values, proposals, overrides and customer data. Three.js in `scene.js` uses the full polygon for selection. Thin decorative insets create visible dividers on top of the 3D plots. The PDF overlay uses the original rings. `convert.py`, `plain_pdf.py` and `raster.py` build footprints. `row_rules.py` handles separate dimension evidence and provisional row information. `reference.py` renders the optional PDF crop. `landscape.py` adds visual context. `scene.json` contains the bundled sample and editor-only comparison crop. The source PDF itself is not included.

In the 3D viewer, `site.cjs` calculates building placement and lanes. `houses.js` generates the four models and reuses their geometry across sold plots. `life.js` animates people, trees and cars. `climate.js` manages lighting, sky and rain. `walk.js` handles keyboard and touch movement. Run `node --test site.test.mjs` after installing dependencies to check model bounds, sample placements, sold previews and road routes.

To rebuild the included example after changing the viewer, run the following in the project folder.

```sh
npm ci
npm run build
npm test
.venv/bin/python -m unittest -v
```

For the additional original PDF regression checks, set the path in the command below. One test masks the printed labels individually. Another removes the residential numbers and size labels, keeps land-use labels and compares all 655 outlines. The other tests cover the bundled geometry and PDF ink alignment, open lines, blank and rotated plans, shared edges, conflicting data and row direction changes.

```sh
CAD_PLAN="/path/to/12-2023 (3).pdf" .venv/bin/python -m unittest -v
```

For the optional Siruvani Avenue regression, run `BROCHURE_PLAN="/path/to/brochure.pdf" .venv/bin/python -m unittest test_layout.BrochureChecks`. It checks unique numbers, printed areas, parks and non-overlapping land uses. The source sheet is not bundled.

To replace the bundled example, run `.venv/bin/python make_scene.py plan.pdf --title "Project name"` followed by `npm run build`. Fixture-specific tests in both suites target the original example.

### Supabase project persistence

The server reads `PLOT_DATABASE_URL` or the local private configuration written by **Connect Supabase.command**. Without either, it uses SQLite. On macOS, open the command and paste the Session pooler URI from the Supabase **Connect** dialog, then enter the database password at the hidden prompt. The helper checks the encrypted connection and saves the setting under the ignored data directory.

For cutover, pause writes to the source database, then run `.venv/bin/python migrate_persistence.py data/projects.sqlite3` before starting the service with Postgres. Supply the active SQLite path if the server uses a custom `PLOT_DB`. The migration verifies records in one database transaction and aborts if a matching ID has different contents. Keep the SQLite file as the pre-migration backup. Startup and migration use the private `plotvista` schema. Existing comparison images travel with their project plans. Login sessions still expire on server restart.

### Neighbourhood explorer

Saved projects with a location offer Nearby, Drive time and Commute in the online viewer.

#### Google Maps and Geoapify beta

The loopback server reads the browser demo key from `data/google_maps_demo_key` and the server-only Geoapify key from `data/geoapify_api_key`. Both files are Git ignored. Restart Python after configuration. The environment variables `GOOGLE_MAPS_BROWSER_KEY` and `GEOAPIFY_API_KEY` take precedence. Hosted deployments need their own environment settings. Never put the Geoapify key into a client bundle. Use a separate website-restricted Google browser key for deployment. The [Google demo key](https://developers.google.com/maps/documentation/javascript/demo-key) is for prototypes only.

With both services configured, Google provides the interactive map, satellite imagery and personal commute searches. Select **Use standard map** for Leaflet and Geoapify commute search. Personal searches and routes go to the selected provider on demand and stay out of the project cache. Without Geoapify, Google mode uses Google Places and Routes on demand.

Shared landmarks come from OpenStreetMap via Overpass. Geoapify provides landmark driving routes and the 5- and 15-minute areas in one combined isoline request. The 30-minute option is local only and uses the public Valhalla demo. Distances in the landmark list are straight-line estimates. Drive times exclude live traffic.

The first successful lookup saves public landmarks, routes and areas in the neighbourhood table in SQLite or Supabase. Cache keys use the project coordinates, destination and provider as applicable. Moving a pin selects a different dataset. Identical pins can reuse public results. No scheduled refresh runs, so results can become outdated. The cache excludes Google data, buyer addresses and personal routes. Map loads still count toward the map provider quota.

### Original layouts

Open **Original** in an admin project. Use **Split view** at widths of 960 px and above to keep the source on the left while editing on the right. On smaller screens toggle views. The plot editor also offers **View original layout** and **Back to edit**. Use the wheel, pinch or the zoom buttons and drag to pan.

New project uploads retain the exact file. Older projects may have only an importer crop. Use **Choose original** and **Attach original** to add a matching file once without reimporting or overwriting edits. Check the file before attaching. The workspace serves rendered page previews only to the project owner. All demo logins share that account, so use public samples there. Customers and exported customer layouts do not receive the file.

The default is the private project database (SQLite locally or the private Postgres schema on Supabase). The project_originals table is created at startup. To use Supabase Storage for future files, create a dedicated private bucket without public read policies, allow PDF, PNG and JPEG up to 8 MB, and set the Python service variables PLOT_ORIGINALS_BUCKET, SUPABASE_URL and SUPABASE_SECRET_KEY. Keep the bucket and credentials configured while files are stored there. Only the server accesses Storage. Project deletion removes the retained file. Original previews require Pillow and pypdfium2 from requirements.txt.
