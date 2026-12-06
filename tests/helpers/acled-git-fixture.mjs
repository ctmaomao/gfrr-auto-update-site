// These tests run in isolated Node test processes with temporary repositories.
// Start each synthetic fixture with an explicit Git environment. Tests introducing
// their own overrides still exercise the unchanged production rejection path.
export function isolateFixtureGitEnvironment(t) {
  const inherited = Object.entries(process.env).filter(([key]) => /^GIT_/i.test(key));
  for (const [key] of inherited) delete process.env[key];
  t.after(() => {
    for (const key of Object.keys(process.env)) {
      if (/^GIT_/i.test(key)) delete process.env[key];
    }
    for (const [key, value] of inherited) process.env[key] = value;
  });
}
