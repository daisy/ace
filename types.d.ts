import 'winston';
declare module 'winston' {
  /**
   * Logs `msg` at `level`, then resolves once every transport has flushed its
   * pending writes (see https://github.com/winstonjs/winston/issues/228).
   */
  function logAndWaitFinish(level: string, msg: string): Promise<void>;
}
