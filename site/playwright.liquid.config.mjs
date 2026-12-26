export default {
  testDir: './tests',
  testMatch: 'liquid-cards.spec.mjs',
  outputDir: '../test-results/liquid-cards',
  use: {
    channel: 'chrome',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
};
