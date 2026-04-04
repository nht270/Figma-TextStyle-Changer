# TextStyle Changer — Figma Plugin

A small Figma plugin to quickly change text styles and replace bound text variables for selected text layers.

## Features
- Replace text styles on selected text layers
- Replace bound variables (STRING / FLOAT) for text properties on nodes without applied text styles
- Handles multi-segment (styled) text ranges and preserves unaffected segments
- Searchable dropdown UI for easy selection of styles and variables

## Prerequisites
- Node.js (recommended LTS) and `npm`
- Figma desktop app for local plugin development

## Quick start (development)
1. Clone this repository and open the project folder.

2. Install dependencies:

```bash
npm install
```

3. Build (compile TypeScript to JavaScript):

```bash
npm run build
# or for continuous development:
npm run watch
```

4. Lint (optional):

```bash
npm run lint
npm run lint:fix
```

5. Load the plugin in Figma (development):
   - Make sure `code.js` is up-to-date by running the build step.
   - In the Figma desktop app: Menu → Plugins → Development → "Import plugin from manifest..." and select [manifest.json](manifest.json).

See Figma's plugin docs for more on running and testing local plugins: https://www.figma.com/plugin-docs/plugin-quickstart-guide/

## Usage
1. Select one or multiple text layers in your Figma document.
2. Run the plugin (Plugins → Development → TextStyle Changer).
3. The UI lists text styles and bound variables detected in the current selection.
4. Choose replacement targets from the searchable dropdowns.
5. Click "Apply Changes" — the plugin will update the selection and display a brief notification with counts.

Notes and behavior details:
- Only variables with `resolvedType` `STRING` or `FLOAT` are considered for replacement.
- Variable replacement runs only on text nodes that do not have an applied text style (styles control their own bindings).
- Missing or remote text styles are shown as "Missing or Remote Style" in the UI.
- The plugin operates on the current selection only.

## Project structure & important files
- Entry (compiled): [code.js](code.js)
- Source (TypeScript): [code.ts](code.ts)
- UI: [ui.html](ui.html)
- Plugin manifest: [manifest.json](manifest.json)
- TypeScript config: [tsconfig.json](tsconfig.json)
- Scripts and dev deps: [package.json](package.json)

Main npm scripts (from `package.json`):
- `npm run build` — compile TypeScript (`tsc -p tsconfig.json`)
- `npm run watch` — compile in watch mode (use during development)
- `npm run lint` / `npm run lint:fix` — ESLint checks

## Contributing
Contributions are welcome. Suggested workflow:

1. Fork the repository and create a branch: `git checkout -b feat/your-change`
2. Install dependencies and build locally: `npm install && npm run build`
3. Run the linter and fix issues: `npm run lint` / `npm run lint:fix`
4. Commit with a clear message and open a Pull Request with a description and screenshots if the UI changed.

Guidelines:
- Use TypeScript for new code; follow existing patterns (async/await, no-unused-vars rules, try/catch for async calls).
- Add small, focused commits. For larger features, open an issue first to discuss design.