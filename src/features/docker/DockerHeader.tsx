import { Container, RefreshCw } from "lucide-react";
import { useApp } from "../../hooks/AppStateProvider";
import { t } from "../../i18n";
import { isLive } from "./dockerUtils";

export function DockerHeader() {
  const { setActiveTab, docker } = useApp();
  const containers = docker.snapshot.containers;
  const running = containers.filter(isLive).length;
  return (
    <div className="flex items-center justify-between w-full">
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-xl bg-[#1c1b18] text-white">
          <Container size={20} />
        </div>
        <div>
          <div className="text-sm font-bold text-[#1c1b18]">{t("docker.title")}</div>
          <div className="text-[11px] text-[#7e7565]">
            {!docker.loaded
              ? t("docker.loading")
              : docker.snapshot.status === "ok"
                ? t("docker.subtitle", { running, total: containers.length })
                : ""}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void docker.refresh()}
          className="p-2 rounded-xl bg-[#ede9de] hover:bg-[#e2dcce] text-[#36322b] transition"
          title={t("docker.refresh")}
          aria-label={t("docker.refresh")}
        >
          <RefreshCw size={14} className={docker.busy ? "animate-spin" : ""} />
        </button>
        <button
          onClick={() => setActiveTab("chat")}
          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#ede9de] hover:bg-[#e2dcce] text-[#36322b] transition"
        >
          {t("docker.back")}
        </button>
      </div>
    </div>
  );
}
