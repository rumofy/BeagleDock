import { CliSettingsCard } from "./CliSettingsCard";
import { CliSelectionCard } from "./CliSelectionCard";
import { ApiKeysCard } from "./ApiKeysCard";
import { AppearanceCard } from "./AppearanceCard";
import { BackgroundCard } from "./BackgroundCard";
import { NewChatDefaultsCard } from "./NewChatDefaultsCard";
import { ConversationModeCard } from "./ConversationModeCard";
import { VoiceDictationCard } from "./VoiceDictationCard";
import { RemoteAccessCard } from "../remote/RemoteAccessCard";

export function SettingsTab() {
  return (
            <div className="flex-1 overflow-y-auto p-6">
              <div className="max-w-4xl w-full mx-auto space-y-6">
                <AppearanceCard />
                <BackgroundCard />
                <RemoteAccessCard />
                <ConversationModeCard />
                <NewChatDefaultsCard />
                <VoiceDictationCard />
                <CliSelectionCard />
                <CliSettingsCard />
                <ApiKeysCard />
              </div>
            </div>
  );
}
