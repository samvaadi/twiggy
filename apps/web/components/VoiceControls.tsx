"use client";
import type { SpeechLang } from "@/lib/speech";
import type { useVoice } from "@/lib/useVoice";

type Voice = ReturnType<typeof useVoice>;
const LANGS: Array<{ id: SpeechLang; label: string; name: string }> = [{ id: "en-IN", label: "English", name: "English" }, { id: "hi-IN", label: "हिंदी", name: "Hindi" }];

export function MicButton({ voice }: { voice: Voice }) {
  if (!voice.canListen) return null;
  return <button type="button" className="mic" aria-label="Speak to Genie" title="Speak to Genie" onClick={voice.listen}><MicIcon size={20} /></button>;
}

function MicIcon({ size }: { size: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></svg>;
}

/** Replaces the message box while the microphone is open, so it is obvious that Genie is listening. */
export function Listening({ voice }: { voice: Voice }) {
  return (
    <div className="listening" onKeyDown={(e) => { if (e.key === "Escape") voice.hush(); }}>
      <p className="heard" lang={voice.lang} aria-live="polite">{voice.interim || "Listening… say what you feel like eating"}</p>
      <button type="button" className="mic big" aria-label="Stop and send" title="Stop and send" onClick={voice.listen} autoFocus><MicIcon size={52} /></button>
      <p className="muted">Tap when you are done</p>
      <button type="button" className="link" onClick={voice.hush}>Cancel</button>
    </div>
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
