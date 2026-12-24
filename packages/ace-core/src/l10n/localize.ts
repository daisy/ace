import {
  type LanguageChangeCallback,
  type LocalizeOptions,
  type Localizer,
  newLocalizer,
} from '@daisy/ace-localize';

import da from './locales/da.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import ptBR from './locales/pt_BR.json' with { type: 'json' };
import zhTW from './locales/zh_TW.json' with { type: 'json' };

export const localizer: Localizer = newLocalizer({
  en: {
    name: 'English',
    default: true,
    translation: en,
  },
  de: {
    name: 'Deutsch',
    translation: de,
  },
  fr: {
    name: 'Français',
    translation: fr,
  },
  pt_BR: {
    name: 'Português do Brasil',
    translation: ptBR,
  },
  es: {
    name: 'Español',
    translation: es,
  },
  da: {
    name: 'Dansk',
    translation: da,
  },
  ja: {
    name: 'Japanese',
    translation: ja,
  },
  zh_TW: {
    name: 'Traditional Chinese',
    translation: zhTW,
  },
});

/** Translates `msg` in the language currently in use. */
export const localize = (msg: string, options?: LocalizeOptions): string =>
  localizer.localize(msg, options);

/** Activates `language`, or the default language when it is unknown. */
export const setCurrentLanguage = (
  language: string,
  doneCallback?: LanguageChangeCallback,
): void => {
  localizer.setCurrentLanguage(language, doneCallback);
};

/** The language currently in use. */
export const getCurrentLanguage = (): string | undefined => localizer.getCurrentLanguage();
