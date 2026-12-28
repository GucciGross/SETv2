import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve as pathResolve } from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { buildSync } from 'esbuild';

const nodeRequire = createRequire(import.meta.url);

// Tell the sign-in form about the largest static workspace dependency without
// importing it, following lazy routes, or relying on a particular hashed name.
function workspaceHint(): Plugin {
  return {
    name: 'set-workspace-hint',
    apply: 'build',
    transformIndexHtml(_, { bundle }) {
      if (!bundle) return;
      const workspace = normalizePath(pathResolve(__dirname, 'src/Workspace.tsx'));
      const shell = Object.values(bundle).find(file => file.type === 'chunk' && file.moduleIds.includes(workspace));
      if (shell?.type !== 'chunk') return;
      let largest = shell;
      for (const name of shell.imports) {
        const dep = bundle[name];
        if (dep?.type === 'chunk' && !dep.isEntry && dep.code.length > largest.code.length) largest = dep;
      }
      if (largest.code.length < 256 * 1024) return;
      return [{ tag: 'meta', attrs: { name: 'set-workspace-script', content: '/' + largest.fileName } }];
    },
  };
}

// Ship readable, standalone add-ons in the setup dialog. No web app, user
// token, or remote scripts are included in either package.
function memoryAddons() {
  const name = 'virtual:memory-addons';
  return {
    name: 'memory-addons',
    resolveId(id: string) {
      if (id === name) return '\0' + name;
    },
    load(id: string) {
      if (id !== '\0' + name) return;
      return ['worker', 'options', 'obsidian'].map(entry => {
        const output = buildSync({
          entryPoints: [pathResolve(__dirname, 'memory', entry + '.js')],
          bundle: true,
          write: false,
          target: 'es2022',
          platform: entry === 'obsidian' ? 'node' : 'browser',
          external: ['obsidian'],
        });
        return 'export const ' + entry + ' = ' + JSON.stringify(output.outputFiles[0].text);
      }).join(';\n');
    },
  };
}

// CopilotKit v2's stylesheet is Tailwind v4 output (@layer …). Our Tailwind v3
// PostCSS pipeline rejects it, and even ?raw imports of .css go through the
// vite:css plugin — so serve it as a virtual string module instead; Workspace.tsx
// injects it as a <style> tag at runtime.
function copilotkitRawStyles() {
  const pkgDir = nodeRequire.resolve('@copilotkit/react-core/package.json').replace(/package\.json$/, '');
  const pkgCss = normalizePath(`${pkgDir}dist/v2/index.css`);
  return {
    name: 'copilotkit-raw-styles',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      if (source === 'virtual:copilotkit-v2-styles') return '\0virtual:copilotkit-v2-styles';
      // Match the stylesheet however it arrives: the package's own relative
      // self-import ("./index.css" from dist/v2/), or the ABSOLUTE path the
      // dep optimizer rewrites it to after pre-bundling — without the second
      // form, dep-optimized dev runs push the v4 css into vite:css → postcss
      // explodes on @layer. Compare resolved paths, not specifier strings.
      const candidate = source.startsWith('.') && importer
        ? pathResolve(importer, '..', source)
        : source;
      if (normalizePath(candidate) === pkgCss) return '\0virtual:copilotkit-v2-styles';
      return null;
    },
    load(id: string) {
      if (id === '\0virtual:copilotkit-v2-styles') {
        const css = readFileSync(pkgCss, 'utf8');
        return `export default ${JSON.stringify(css)}`;
      }
      return null;
    },
  };
}

// HTTPS_DEV=1 npm run dev  → https (required for iOS to honor the PWA manifest —
// iOS ignores display:standalone over plain http on LAN IPs).
// npm run dev              → plain http (local dev / tooling).
export default defineConfig({
  plugins: [react(), copilotkitRawStyles(), memoryAddons(), workspaceHint(), ...(process.env.HTTPS_DEV === '1' ? [basicSsl()] : [])],
  server: {
    host: true, // expose on the LAN for phone / other-device testing
    port: 5173,
    proxy: {
      '/.well-known/oauth-': { target: 'http://localhost:4000', changeOrigin: true },
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
      // Match the web container's /ws alias, including the session query.
      '/ws': { target: 'ws://localhost:4000', ws: true, rewrite: path => '/api' + path },
    },
  },
  build: { chunkSizeWarningLimit: 4000 },
});
