import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/** PDF.js asks for these fonts, CMaps, profiles and codecs by their upstream names. */
export function localPdfAssets(): Plugin {
  const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const files = new Map<string, string>();
  for (const group of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
    for (const entry of readdirSync(join(root, group), { withFileTypes: true })) {
      if (entry.isFile())
        files.set('pdf-assets/' + group + '/' + entry.name, join(root, group, entry.name));
    }
  }
  files.set('pdf-assets/LICENSE', join(root, 'LICENSE'));
  return {
    name: 'local-pdf-resources',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = (request.url ?? '').split('?')[0]!.slice(1);
        const file = files.get(pathname);
        if (!file || !['GET', 'HEAD'].includes(request.method ?? '')) return next();
        response.setHeader(
          'Content-Type',
          pathname.endsWith('.wasm')
            ? 'application/wasm'
            : pathname.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream',
        );
        if (request.method === 'HEAD') response.end();
        else createReadStream(file).on('error', next).pipe(response);
      });
    },
    generateBundle() {
      for (const [fileName, file] of files)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) });
    },
  };
}
