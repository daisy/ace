import i18n, { type Resource, type TOptions } from 'i18next';
import winston from 'winston';

/**
 * A translation catalogue: nested key/value pairs, e.g.
 * `{ hello: "Hello", nav: { toc: "Table of contents" } }`.
 */
export interface TranslationCatalog {
  [key: string]: string | TranslationCatalog;
}

/** The resources of a single language. */
export interface LanguageResources {
  /** Human-readable language name, e.g. "English". */
  name?: string;
  /** Marks the default (fallback) language. */
  default?: boolean;
  /** The translation catalogue, i.e. the default i18next namespace. */
  translation: TranslationCatalog;
}

/** The languages supported by a localizer, keyed by language tag. */
export type LocalizeResources = Record<string, LanguageResources>;

/** Options of `localize()`, i.e. i18next `t()` options plus Ace specifics. */
export type LocalizeOptions = TOptions & {
  /** Do not report the key as missing when it has no translation. */
  ignoreMissingKey?: boolean;
};

/** Invoked once the requested language has been activated. */
export type LanguageChangeCallback = () => void;

export interface Localizer {
  /** The resources this localizer was created with, keyed by language tag. */
  readonly LANGUAGES: LocalizeResources;
  /** The language marked with `default: true` in the resources. */
  getDefaultLanguage(): string | undefined;
  /** The language currently in use. */
  getCurrentLanguage(): string | undefined;
  /** Activates `language`, or the default language when `language` is unknown. */
  setCurrentLanguage(language: string, doneCallback?: LanguageChangeCallback): void;
  /** Translates `msg`, falling back to English for empty translations. */
  localize(msg: string, options?: LocalizeOptions): string;
  /** All the resources, as given to `newLocalizer()`. */
  getRawResources(): LocalizeResources;
  /** The translations of the language currently in use. */
  getRawResourcesForCurrentLanguage(): TranslationCatalog;
}

// EXAMPLE `resources` initialization parameter:
// {
//     en: {
//         name: "English",
//         default: true,
//         translation: { hello: "Hello" },
//     },
//     fr: {
//         name: "Français",
//         translation: { hello: "Bonjour" },
//     },
// }
export function newLocalizer(resources: LocalizeResources): Localizer {
  const LANGUAGE_KEYS = Object.keys(resources);
  const DEFAULT_LANGUAGE = LANGUAGE_KEYS.find((lang) => {
    return resources[lang].default;
  });
  let _currentLanguage = DEFAULT_LANGUAGE;

  const i18nextInstance = i18n.createInstance();
  // https://www.i18next.com/overview/configuration-options
  i18nextInstance
    .init({
      // compatibilityJSON: 'v4',
      interpolation: {
        skipOnVariables: false,
      },
      nsSeparator: ':',
      keySeparator: '.',
      ignoreJSONStructure: false,
      debug: false,
      // `LanguageResources` adds Ace-specific `name` / `default` markers on top
      // of the i18next namespace structure, hence the assertion.
      resources: resources as unknown as Resource,
      // lng: undefined,
      // An undefined `fallbackLng` (no default language) amounts to omitting the
      // option, in which case i18next applies its own default.
      ...(DEFAULT_LANGUAGE !== undefined && { fallbackLng: DEFAULT_LANGUAGE }),
      // whitelist: LANGUAGE_KEYS,
      // nonExplicitWhitelist: true,
      // load: "all",
      // preload: LANGUAGE_KEYS,
      // lowerCaseLng: false,
      saveMissing: true,
      missingKeyHandler: (
        _lngs: readonly string[],
        _ns: string,
        key: string,
        _fallbackValue: string,
        _updateMissing: boolean,
        options: LocalizeOptions | null,
      ) => {
        if (!options?.ignoreMissingKey) {
          winston.info('i18next missingKey (ACE REPORT AXE): ' + key);
        }
        return key;
      },
    })
    .then((_t) => {
      // noop
    })
    .catch((err) => {
      console.log(err);
    });
  const i18nextInstanceEN = i18nextInstance.cloneInstance();
  i18nextInstanceEN
    .changeLanguage('en')
    .then((_t) => {
      // noop
    })
    .catch((err) => {
      console.log(err);
    });

  function ensureLanguage(doneCallback?: LanguageChangeCallback): void {
    if (i18nextInstance.language !== _currentLanguage) {
      // https://github.com/i18next/i18next/blob/master/CHANGELOG.md#1800
      // i18nextInstance.language not instantly ready (because async loadResources()),
      // but i18nextInstance.isLanguageChangingTo immediately informs which locale i18next is switching to.
      i18nextInstance
        .changeLanguage(_currentLanguage)
        .then((_t) => {
          doneCallback?.();
        })
        .catch((err) => {
          winston.info('i18next changeLanguage reject: ' + _currentLanguage);
          winston.info(err);
          doneCallback?.();
        });
    } else {
      doneCallback?.();
    }
  }

  return {
    LANGUAGES: resources,

    getDefaultLanguage: function () {
      return DEFAULT_LANGUAGE;
    },

    getCurrentLanguage: function () {
      return _currentLanguage;
    },

    setCurrentLanguage: function (language, doneCallback) {
      for (const lang of LANGUAGE_KEYS) {
        if (language === lang) {
          _currentLanguage = language;
          ensureLanguage(doneCallback);
          return;
        }
      }
      // fallback
      _currentLanguage = DEFAULT_LANGUAGE;
      ensureLanguage(doneCallback);
    },

    localize: function (msg, options) {
      const opts = options ?? {};

      // ensureLanguage();

      const label = i18nextInstance.t(msg, opts);
      if (!label || !label.length) {
        // fallbackLng: "en" does not take into account empty string (which we output to normalise JSON locales)
        return i18nextInstanceEN.t(msg, opts);
      }
      return label;
    },

    getRawResources: function () {
      return resources;
    },

    getRawResourcesForCurrentLanguage: function () {
      if (_currentLanguage !== undefined && resources[_currentLanguage]) {
        return resources[_currentLanguage].translation;
      }
      if (DEFAULT_LANGUAGE === undefined) {
        throw new Error(
          'Cannot localize without a default language: no entry in `resources` is marked with `default: true`.',
        );
      }
      return resources[DEFAULT_LANGUAGE].translation;
    },
  };
}
