import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const SCRIPT_NAME = 'YouTube Recommendation History';
const SCRIPT_NAME_ZH = 'YouTube推荐内容回溯';
const NAMESPACE = 'https://github.com/Kibidango086/YouTube-Recommendation-History/';
const GREASYFORK_ID = '538958';
const FILE_NAME = 'youtube-recommendation-history.user.js';

const METADATA = `// ==UserScript==
// @name         ${SCRIPT_NAME}
// @name:zh-CN   ${SCRIPT_NAME_ZH}
// @namespace    ${NAMESPACE}
// @version      ${pkg.version}
// @description  Snapshot YouTube feed recommendations and revisit them later. Non-destructive: never rebuilds YouTube's own DOM.
// @description:zh-CN  保存 YouTube 推荐流快照并可随时回溯。非破坏式实现，不重建 YouTube 自身的 DOM。
// @author       Kibidango086
// @license      MIT
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// @noframes
// @downloadURL  https://update.greasyfork.org/scripts/${GREASYFORK_ID}/${encodeURIComponent(
  `${SCRIPT_NAME}.user.js`,
)}
// @updateURL    https://update.greasyfork.org/scripts/${GREASYFORK_ID}/${encodeURIComponent(
  `${SCRIPT_NAME}.meta.js`,
)}
// ==/UserScript==
`;

/** Prepends the userscript metadata block to the single emitted bundle. */
function userscriptBanner(): Plugin {
  return {
    name: 'ytrec:userscript-banner',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') {
          output.code = `${METADATA}\n${output.code}`;
        }
      }
    },
  };
}

export default defineConfig({
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
    emptyOutDir: true,
    lib: {
      entry: 'src/main.ts',
      name: 'YTRecHistory',
      formats: ['iife'],
      fileName: () => FILE_NAME,
    },
  },
  plugins: [userscriptBanner()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
