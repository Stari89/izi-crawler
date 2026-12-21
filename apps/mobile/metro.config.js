const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const config = getDefaultConfig(__dirname);

// expo-sqlite on the web is WebAssembly.
config.resolver.assetExts.push('wasm');

// SQLite on the web needs the page to be cross-origin isolated: these two headers on every
// response of the dev server. config.server.enhanceMiddleware is not enough: Expo runs its own
// middleware (the one that serves public/index.html at "/") before it, so those responses
// would go out without the headers. The headers are therefore added where every response of
// this process is written. (A deployed web image sets them in its own web server.)
const http = require('node:http');
const isolationPatched = Symbol.for('izi.isolationHeaders');
if (!http.ServerResponse.prototype[isolationPatched]) {
  const writeHead = http.ServerResponse.prototype.writeHead;
  http.ServerResponse.prototype.writeHead = function patchedWriteHead(...args) {
    if (!this.headersSent) {
      this.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      this.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    return writeHead.apply(this, args);
  };
  http.ServerResponse.prototype[isolationPatched] = true;
}

// withUniwindConfig must be the outermost wrapper.
module.exports = withUniwindConfig(config, { cssEntryFile: './global.css' });
