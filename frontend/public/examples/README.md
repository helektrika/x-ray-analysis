# X-ray examples

Drop images (`.png`, `.jpg`, `.jpeg`, `.webp`) of chest X-rays here: they automatically appear as clickable thumbnails in the "Examples" section of the UI, no manual upload needed.

- The filename becomes the displayed label: `cardiomegaly-01.png` → "Cardiomegaly 01".
- The list is regenerated on every page load (route `/examples-list`): no rebuild needed, just add/remove a file here. In dev mode (`docker compose up`), this folder is bind-mounted, so it's picked up immediately, including inside the container.
- Make sure you have usage rights for any images you add (e.g. public datasets like NIH ChestX-ray14, CC0/public domain images). This repo ships with no images by default.
