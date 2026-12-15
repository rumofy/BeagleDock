export type CliId = "claude" | "codex" | "antigravity";
type WithDisabled = { disabledClis?: string[] } | null | undefined;
export const CLI_IDS: CliId[];
export function disabledClis(settings: WithDisabled): CliId[];
export function cliEnabled(settings: WithDisabled, id: string): boolean;
export function enabledClis(settings: WithDisabled): CliId[];
