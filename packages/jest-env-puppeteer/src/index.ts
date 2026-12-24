import { TestEnvironment } from 'jest-environment-node';
import type { Browser } from 'puppeteer';
import puppeteer from 'puppeteer';

// npm run test -t="packages/ace-core/src/scripts/ace-extraction.test.js"

export default class HeadlessChromeEnvironment extends TestEnvironment {
  // constructor(config: JestEnvironmentConfig, context: EnvironmentContext) {
  //   super(config, context);
  //   // console.log(config.globalConfig);
  //   // console.log(config.projectConfig);
  //   // this.testPath = context.testPath;
  //   // this.docblockPragmas = context.docblockPragmas;
  // }
  override async setup(): Promise<void> {
    // if (process.platform !== 'win32' && process.platform !== 'darwin') {
    //   args.push('--no-sandbox');
    // }
    const args = ['--no-sandbox', '--disable-setuid-sandbox'];
    // --disable-gpu ?

    await super.setup();

    this.global.browser = await puppeteer.launch({ args, headless: true });
  }

  override async teardown(): Promise<void> {
    await (this.global.browser as Browser).close();
    await super.teardown();
  }

  // override getVmContext() {
  //   return super.getVmContext();
  // }

  // async handleTestEvent(event, state) {
  //   if (event.name === 'test_start') {
  //     // ...
  //   }
  // }
}
