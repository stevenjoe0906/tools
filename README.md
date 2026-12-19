# Tools

A collection of small, browser-based utilities. Each tool is self-contained and files are processed locally, without uploads, accounts, or a backend.

## EPUB Converter

Open **EPUB Converter** from the tools directory.

- **TXT to EPUB:** upload plain text, set the book title, optional author, language and optional JPG/PNG cover, then download an EPUB 3 book. UTF-8 is the default; UTF-16 BOMs are detected automatically. Other supported encodings can be selected. Long books are split into parts at paragraph boundaries, with a generated table of contents.
- **Edit EPUB cover:** open an EPUB 2 or EPUB 3 book, preview the current cover when available, choose a JPG/PNG image and download a separate updated file. The editor updates EPUB cover metadata and adds or updates a cover page, preserving other content wherever possible.

Limits: TXT and cover images up to 20 MB, EPUB archives up to 100 MB. DRM-encrypted, digitally signed, and multi-package EPUBs are not supported. Unusual books that use CSS backgrounds or nonstandard cover layouts may retain an older decorative cover page. The app does not intentionally upload or retain files after leaving the tool.

## Development

Requires Node.js 22.12+ and pnpm.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL Vite prints. To create a production build:

```bash
pnpm build
pnpm preview
```

Deploy the generated `dist/` directory on any static host, including an IPFS gateway. The app uses relative asset URLs and hash-based routes, so no server-side routing or API is required.

## Docker deployment

With Docker Engine and Docker Compose installed, run:

```bash
docker compose up -d --build
```

Open `http://localhost:3004` (or your server's IP address). The multi-stage image builds the app with Node.js/pnpm and serves only the generated static files with Nginx. No data directory or backend service is necessary.

The default host port is 3004, bound to IPv4 interfaces. Set `TOOLS_PORT` to change the port, or set `TOOLS_BIND_ADDRESS=127.0.0.1` to bind only locally behind a reverse proxy:

```bash
TOOLS_BIND_ADDRESS=127.0.0.1 TOOLS_PORT=3004 docker compose up -d --build
```

To publish on IPv6, set `TOOLS_BIND_ADDRESS=[::]` where Docker and the host support IPv6. If both IPv4 and IPv6 bindings are needed explicitly, add the second port mapping in the Compose configuration according to your Docker network setup. For an internet-facing deployment, configure HTTPS in your reverse proxy.

To redeploy after updating the repository:

```bash
git pull
docker compose up -d --build
```

Stop the service with `docker compose down`.

## Tests

```bash
pnpm exec playwright install chromium
pnpm test
```

Set `CHROMIUM_PATH` to an existing Chromium executable if needed. The test command first type-checks and builds the app, then exercises the production UI and checks the resulting EPUB archives.

## Add a tool

Create a directory in `src/tools/<tool-name>/` for the tool's UI and processing logic. Register its route, name, category, description, and mount function in the `tools` array in `src/main.ts`. The mount function receives the tool's root element and returns a cleanup function. The directory, navigation and shared styling are provided by the app shell.
