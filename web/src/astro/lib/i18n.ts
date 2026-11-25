// The UI strings (messages/<lang>.json, compiled by tools/i18n.mjs into src/astro/paraglide/), looked up by key at
// build time. A key that is not in messages/en.json fails the build; a key with no Hindi falls back to English, and
// tools/i18n.mjs fails the build when that happens on a page marked translated (D4).
import { m } from '../paraglide/messages.js';

export type Locale = 'en' | 'hi';
type Message = (inputs: Record<string, string | number>, options: { locale: Locale }) => string;

/** The text of message `key` in `locale`, with its {variables} filled in. */
export function msg(key: string, locale: Locale = 'en', inputs: Record<string, string | number> = {}): string {
  const f = (m as unknown as Record<string, Message | undefined>)[key];
  if (!f) throw new Error(`i18n: no message ${key} in messages/en.json`);
  return f(inputs, { locale });
}

/** A lookup bound to one locale, for a component's template: t('shell_about'). */
export const translator = (locale: Locale) => (key: string, inputs?: Record<string, string | number>) => msg(key, locale, inputs);
