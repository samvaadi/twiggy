"use client";
import type { SpeechLang } from "@/lib/speech";
import type { useVoice } from "@/lib/useVoice";

type Voice = ReturnType<typeof useVoice>;
const LANGS: Array<{ id: SpeechLang; label: string; name: string }> = [{ id: "en-IN", label: "English", name: "English" }, { id: "hi-IN", label: "हिंदी", name: "Hindi" }];

export function MicButton({ voice }: { voice: Voice }) {
  if (!voice.canListen) return null;
  const label = voice.listening ? "Stop listening" : "Speak to Genie";
  return (
    <button type="button" className="mic" aria-label={label} title={label} aria-pressed={voice.listening} onClick={voice.listen}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></svg>
    </button>
  );
}

/** The line under the message box: spoken language, reading aloud, and anything that went wrong. */
export function VoiceBar({ voice }: { voice: Voice }) {
  if (!voice.canListen && !voice.canSpeak) return null;
  return (
    <div className="voice">
      {voice.canListen && (
        <span role="group" aria-label="Language you speak">
          {LANGS.map((l) => <button key={l.id} type="button" className="link" lang={l.id} aria-label={`Speak in ${l.name}`} aria-pressed={voice.lang === l.id} onClick={() => voice.setLang(l.id)}>{l.label}</button>)}
        </span>
      )}
      {voice.canSpeak && <label><input type="checkbox" checked={voice.aloud} onChange={(e) => voice.setAloud(e.target.checked)} /> Read replies aloud</label>}
      <span role="status">{voice.listening ? "Listening…" : voice.notice}</span>
    </div>
  );
}
