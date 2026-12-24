import { newLocalizer } from '@daisy/ace-localize';

import da from './locales/da.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import ptBR from './locales/pt_BR.json' with { type: 'json' };
import zhTW from './locales/zh_TW.json' with { type: 'json' };

export const localizer = newLocalizer({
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
