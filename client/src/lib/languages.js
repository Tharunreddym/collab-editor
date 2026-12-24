import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';

const LANGUAGES = {
  javascript: () => javascript({ jsx: true }),
  typescript: () => javascript({ typescript: true }),
  python,
  rust,
  html,
  css,
};
export const LANGUAGE_NAMES = Object.keys(LANGUAGES);
export const languageOf = (name) => (LANGUAGES[name] ?? LANGUAGES.javascript)();
