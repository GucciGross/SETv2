import { expect, it } from 'vitest';
import { nativeScope, scopeEditorCSS } from './native-styles';

it('keeps CKEditor toolbar variables inside the native editor and its popups', () => {
  const css = ':root{--icon:16px}.ck-icon{height:var(--icon)}:root {--color:white}';
  expect(scopeEditorCSS(css)).toBe(nativeScope + ' {\n:scope{--icon:16px}.ck-icon{height:var(--icon)}:scope {--color:white}\n}');
});
