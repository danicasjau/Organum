/** Password of every fixture account in this run (set by the Playwright config). */
export const PASSWORD = (() => {
  const value = process.env.ORGANUM_E2E_PASSWORD;
  if (!value) throw new Error('ORGANUM_E2E_PASSWORD is not set: run the tests through Playwright.');
  return value;
})();
