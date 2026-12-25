import puppeteer from 'puppeteer';

export default {
  name: 'puppeteer',
  viteEnvironment: 'ssr' as const,
  async setup(global: typeof globalThis & { browser?: unknown }) {
    global.browser = await puppeteer.launch({
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      headless: true,
    });
    return {
      async teardown() {
        const browser = global.browser as Awaited<ReturnType<typeof puppeteer.launch>>;
        await browser?.close();
      },
    };
  },
};
