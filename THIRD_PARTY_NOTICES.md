# Added parsing dependencies and grammar notices

The local build stages 27 WASM assets and package license texts in `dist/grammars`. `manifest.json` records package versions, artifact hashes, transformations, and original grammar provenance. Every staged language WASM must have an original grammar notice; the build fails if one is missing. The 25 original grammar sources cover 26 language assets because TypeScript and TSX share a source repository. The core WASM is covered by web-tree-sitter's license.

Runtime packages: web-tree-sitter 0.25.10 (MIT), jsonc-parser 3.3.1 (MIT), CoffeeScript 2.7.1 (MIT); only CoffeeScript's lexer/helpers are used. Grammar distributors: @vscode/tree-sitter-wasm 0.3.1 (MIT packaging), tree-sitter-wasms 0.1.13 (Unlicense packaging), tree-sitter-c 0.24.1 (MIT), tree-sitter-haskell 0.23.1 (MIT), @tree-sitter-grammars/tree-sitter-yaml 0.7.1 (MIT), and pinned @lumis-sh/wasm-perl 0.26.9 / wasm-r 0.26.5 / wasm-dockerfile 0.26.5 / wasm-lua 0.26.5 (MIT packaging). Original grammar copyrights and MIT license texts are included separately; distributor licenses do not replace them.

WABT 1.0.39 (Apache-2.0) is a build tool. It canonicalizes selected grammar instruction encodings for older V8; decoded WAT must remain identical. It is not executed in the extension. Its license is included for attribution.

See `third_party/grammar-licenses/provenance.json` and README for exact source revisions, evidence and hashes. Fixed source metadata and npm integrity are recorded; this is not an independent byte-for-byte rebuild of upstream source. No proprietary Copilot resources were copied. The SQL candidate and its original license remain research evidence and are not staged as a production parser.
