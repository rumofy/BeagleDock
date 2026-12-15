import { beagleApi } from "../../api/beagleApi";
import { CompanyIcon } from "../../components/CompanyIcon";
import { useApp } from "../../hooks/AppStateProvider";
import type { AIProviderId, AppSettings } from "../../types";
import { disabledClis } from "../../../shared/cli-selection.mjs";

import { t } from "../../i18n";
/** CLIs in use: one turned off leaves the sidebar and pickers and is never queried in the background. */
export function CliSelectionCard() {
  const { settings, setSettings, setAppError, providers } = useApp();
  const disabled: AIProviderId[] = disabledClis(settings);

  const toggle = async (id: AIProviderId, on: boolean) => {
    const next = on ? disabled.filter((x) => x !== id) : [...disabled, id];
    const previous = settings;
    setSettings({ ...settings, disabledClis: next });
    try {
      const result = await beagleApi.saveAppSettings({ disabledClis: next } as Partial<AppSettings> as AppSettings);
      if (!result?.success) throw new Error(result?.error || t("settings.saveFailed"));
    } catch (error) {
      setSettings(previous);
      setAppError((error as Error).message);
    }
  };

  return (
    <div className="bg-[#ffffff] border border-[#ded8cb] rounded-2xl p-6 shadow-xs">
      <h2 className="font-bold text-lg text-[#1c1b18] mb-1">{t("cliSelection.title")}</h2>
      <p className="text-xs text-[#7d7565] mb-5">{t("cliSelection.intro")}</p>
      <div className="space-y-3">
        {providers.map((p) => {
          const on = !disabled.includes(p.id);
          // At least one CLI stays in use.
          const last = on && disabled.length === providers.length - 1;
          return (
            <label key={p.id} className="flex items-start gap-3 text-sm text-[#2c2822]">
              <input
                type="checkbox"
                checked={on}
                disabled={last}
                onChange={(e) => void toggle(p.id, e.target.checked)}
                className="mt-1"
              />
              <CompanyIcon id={p.id} size={18} />
              <span>
                {p.name}
                <span className="block text-xs text-[#7d7565]">
                  {last
                    ? t("cliSelection.lastOne")
                    : p.installed
                      ? t("cliSelection.installed")
                      : t("cliSelection.notInstalled")}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
