// Which CLIs the user works with (Settings → CLIs in use). Pure rules, no I/O: shared by the
// main process (via require) and the renderer (via Vite import).
export const CLI_IDS = ["claude", "codex", "antigravity"];

/** The CLIs turned off, valid ids only; never all of them (at least one stays in use). */
export function disabledClis(settings) {
  const list = Array.isArray(settings?.disabledClis) ? settings.disabledClis : [];
  const disabled = CLI_IDS.filter((id) => list.includes(id));
  return disabled.length === CLI_IDS.length ? [] : disabled;
}

export function cliEnabled(settings, id) {
  return !disabledClis(settings).includes(id);
}

export function enabledClis(settings) {
  const disabled = disabledClis(settings);
  return CLI_IDS.filter((id) => !disabled.includes(id));
}
