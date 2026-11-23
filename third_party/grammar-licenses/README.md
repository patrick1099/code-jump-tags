# Original grammar license provenance

Copyright notices and complete license text are preserved. Dockerfile and Ruby copies remove one extra blank line at EOF only; their upstream and distributed hashes are recorded separately. All bytes before final newline whitespace remain unchanged. The source registry records 26 original grammar sources; 25 are staged for active parsers. The SQL candidate is retained for research only.

Microsoft distribution evidence: [v0.3.1 build manifest](https://github.com/microsoft/vscode-tree-sitter-wasm/blob/78c97c860ddd965b9617f0e30962ad1da08c4c91/build/main.ts) and [its lockfile](https://github.com/microsoft/vscode-tree-sitter-wasm/blob/78c97c860ddd965b9617f0e30962ad1da08c4c91/package-lock.json). Npm grammar versions in that lock resolve to their published git revisions; directly checked-out grammars use the fixed build-manifest revisions.

Supplemental distribution evidence: tree-sitter-wasms 0.1.13 publishes git revision `3e88dc9e36b4e8bf752ce53bea61e4b67282a2bb`; [its pnpm lockfile](https://github.com/Gregoor/tree-sitter-wasms/blob/3e88dc9e36b4e8bf752ce53bea61e4b67282a2bb/pnpm-lock.yaml) resolves the original grammar versions/revisions. The old Lua asset has been replaced by the current Lumis artifact.

Lumis packages include README source repository/revision and `lumis.json` input binary SHA-256. The build verifies those hashes before staging derived compatible artifacts. Input and output hashes are separate in the generated manifest. Original licenses were retrieved at the declared source revisions. C, Haskell and YAML original notices are copied from their exact pinned original grammar npm packages.

The build checks each license hash and requires every staged language WASM to have an original notice. On first staging it retrieves the TOML license from the pinned upstream revision, then caches the verified original bytes locally for offline reuse. This reconciles attribution against published metadata; it does not claim independently reproducible upstream compilation. Runtime/core, JSONC and CoffeeScript package licenses are also staged. The build-only WABT license is included.
