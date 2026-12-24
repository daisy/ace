import Conf from 'conf';
import merge from 'lodash.mergewith';

/**
 * When truthy, the default value is deep-merged with the stored value (as
 * opposed to only being used when the key does not exist). Arrays are
 * concatenated instead of being replaced.
 */
export type MergeMode = boolean | null;

export default class ConfigStore extends Conf {
  override get<Key extends string, Value = unknown>(
    key: Key,
    defaultValue?: Value,
    mergeMode?: MergeMode,
  ): Value {
    if (mergeMode && typeof defaultValue === 'object' && defaultValue !== null) {
      return merge(
        {},
        defaultValue,
        super.get(key) as object,
        (objValue: unknown, srcValue: unknown): unknown => {
          if (Array.isArray(objValue)) {
            return objValue.concat(srcValue);
          }
          return undefined;
        },
      ) as Value;
    }
    return super.get(key, defaultValue) as Value;
  }
}
